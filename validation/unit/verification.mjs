import test from 'node:test';
import assert from 'node:assert/strict';
import {activeItems,addVerification,implementation,validateChecks,verifyItems,checkArchive} from '../../.agents/kn/scripts/verification.mjs';
import {task,finding} from './fixture.mjs';

const issue={...finding('精度','P3'),id:'F2',verification:{target:'playwright',expected:'显示正确金额'}};
const pass={result:'pass',evidence:'已验证',run:'screen.png'};
function pair(){
  const t=task('coded');
  t.code=1;
  const item=addVerification(t,issue);
  const p={verificationItems:[structuredClone(item)],browserImpact:{},scope:{R1:'金额',R2:'移除金额',D1:'改为整数'}};
  const reports=['CR4','CR5'].map(role=>({role,checks:{V1:{...pass}},complete:true,findings:[],runs:[{kind:'playwright',evidence:'screen.png'}]}));
  return {t,p,item,reports};
}

test('验证移交按根因、目标、条件和预期去重，保留历史来源及编号',()=>{
  const t=task();
  assert.deepEqual(activeItems(t),[]);
  const item=addVerification(t,issue);
  assert.deepEqual([item.id,item.source,item.roles],['V1','F2',['CR4','CR5']]);
  assert.equal(addVerification(t,{...issue,id:'F9'}),item);
  for(const f of [{key:'符号'},{trigger:'零金额'},{verification:{...issue.verification,target:'api'}},
    {verification:{...issue.verification,expected:'返回整数'}}]){
    assert.notEqual(addVerification(t,{...issue,...f}),item);
  }
  item.status='retired';
  assert.equal(addVerification(t,issue).id,'V6');
  assert.equal(activeItems(t).length,5);
});

test('[证据] 失败关联本人阻塞，CR5 只能引用本轮对应实测，取消必须晚于移交',()=>{
  const {p,reports:[four,five]}=pair();
  const check=(row,change={})=>validateChecks(p,{...row,checks:{V1:{...pass,...change}}});
  check(five);
  check({...four,findings:[finding()]},{result:'fail',key:'精度'});
  check(four,{result:'retired',ref:'R2'});
  check(four,{result:'retired',ref:'D1'});
  for(const [row,change] of [
    [{...four,role:'CR1'},{}],[five,{run:'other.png'}],[{...five,runs:[{kind:'api',evidence:'screen.png'}]},{}],
    [four,{evidence:''}],[four,{result:'unknown'}],[four,{result:'retired',ref:'R1'}],[five,{result:'retired',ref:'D9'}],
    [four,{result:'fail',key:'精度'}],[{...four,findings:[finding('精度','P3')]},{result:'fail',key:'精度'}]
  ])assert.throws(()=>check(row,change),/核实|依据|移交|阻塞|证据/);
  assert.throws(()=>validateChecks(p,{...four,checks:{V2:pass}}),/未知/);
});

test('[归档] CR4 和 CR5 均通过才可归档，新实现清空旧证明并强制重新验证',()=>{
  const {t,p,item,reports}=pair();
  const gaps=[];
  verifyItems(t,p,reports,gaps);
  assert.deepEqual(gaps,[]);
  assert.equal(item.status,'verified');
  assert.doesNotThrow(()=>checkArchive(t));
  assert.throws(()=>checkArchive({...t,code:2}),/不能归档/);
  for(const verification of [{},[],{V1:' '},{V2:'未知'}]){
    assert.throws(()=>implementation(t,{verification}),/验证/);
  }
  implementation(t,{verification:{V1:'重跑金额测试'}});
  assert.equal(item.implementation.code,2);
  assert.equal(item.status,'pending');
  assert.equal(item.proof,undefined);
  assert.throws(()=>checkArchive(t),/不能归档/);
});

test('单方缺失、未完成、冲突或不可用保留缺口，撤销须双方引用相同依据',()=>{
  for(const mode of ['missing4','missing5','incomplete','gap','fail','unavailable','conflict','retire']){
    const {t,p,item,reports}=pair();
    const gaps=[];
    if(mode==='missing4')reports.shift();
    if(mode==='missing5')reports.pop();
    if(mode==='incomplete')reports[1].complete=false;
    if(['gap','fail'].includes(mode))reports[0].checks.V1.result=mode;
    if(['retire','conflict'].includes(mode)){
      reports[0].checks.V1={result:'retired',ref:'R2'};
      reports[1].checks.V1={result:'retired',ref:mode==='retire'?'R2':'D1'};
    }
    verifyItems(t,p,reports,gaps,mode==='unavailable');
    if(mode==='retire'){
      assert.equal(item.status,'retired');
      assert.deepEqual(gaps,[]);
      assert.doesNotThrow(()=>checkArchive(t));
    }else{
      assert.equal(item.status,'pending',mode);
      assert.match(gaps[0],/V1/);
      assert.deepEqual(p.targets,['playwright']);
      assert.equal(p.browserImpact.required,true);
      assert.throws(()=>checkArchive(t),/不能归档/);
    }
  }
});
