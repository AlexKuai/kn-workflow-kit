import test from 'node:test';
import assert from 'node:assert/strict';
import {menu,authorize,review,revise} from '../../.agents/kn/scripts/rules.mjs';
import {finding,task} from './fixture.mjs';

// 预期独立于 routes、手册及菜单返回值。首项为推荐，! 为必填，? 为可选。
const commands=['explore','plan','auto-plan','auto-code','review-plan','code','review-code','pause','resume','status','done'];
const matrix={
  idle:'plan! resume? auto-plan! explore! status',
  paused:'resume? plan! auto-plan! explore! status',
  exploring:'explore? status pause?',
  'explore-ready':'plan? auto-plan? explore? status pause?',
  interrupted:'resume? pause? status',
  'plan-changed':'plan! auto-plan! status pause?',
  planned:'review-plan? plan! code? auto-plan? auto-code? explore! status pause?',
  'plan-pass':'code? plan! review-plan? auto-plan? auto-code? explore! status pause?',
  'plan-advice':'plan? code? review-plan? auto-plan? auto-code? explore! status pause?',
  'plan-blocked':'plan? review-plan? auto-plan? explore! status pause?',
  'plan-incomplete':'review-plan? plan! auto-plan? explore! status pause?',
  coded:'review-code? code? plan! auto-plan! auto-code? explore! status pause?',
  'code-pass':'done plan! review-code? auto-plan! explore! status pause?',
  'code-advice':'code? plan! review-code? done auto-plan! explore! status pause?',
  'code-blocked':'code? plan! review-code? auto-plan! auto-code? explore! status pause?',
  'code-incomplete':'review-code? code? plan! auto-plan! auto-code? explore! status pause?'
};

test('[权限] 16 种状态逐一校验十一条命令、顺序、唯一推荐和参数',()=>{
  assert.equal(Object.keys(matrix).length,16);
  assert.equal(new Set(commands).size,11);
  for(const [state,spec] of Object.entries(matrix)){
    const t=['idle','paused'].includes(state)?null:{state,issues:[],op:state==='interrupted'?{}:null};
    if(['plan-advice','plan-blocked'].includes(state))t.issues.push({phase:'plan',status:'open'});
    if(state.startsWith('explor'))t.exploration={active:true,pending:['首期只读'],gaps:state==='exploring'?['目标']:[]};
    const expected=spec.split(' ');
    const actual=menu(t,state==='paused');
    assert.deepEqual(actual.map(x=>x.command.slice(4)+(x.argument.startsWith('<')?'!':x.argument?'?':'')),expected,state);
    assert.deepEqual(actual.filter(x=>x.recommended).map(x=>x.command),['$kn-'+expected[0].replace(/[!?]/,'')]);
    for(const action of [...commands,'unknown']){
      for(const input of ['','内容']){
        const allowed=expected.includes(action+'?') || expected.includes(action+(input?'!':''));
        const invoke=()=>authorize(t,action,input);
        if(allowed)assert.doesNotThrow(invoke,state+' '+action);
        else assert.throws(invoke,/不允许|请提供|不接受/,state+' '+action);
      }
    }
  }
  assert.throws(()=>authorize(null,'plan','  '),/请提供/);
  assert.throws(()=>authorize({state:'coded',issues:[]},'auto-plan','\t'),/请提供/);
  const ready={state:'plan-advice',issues:[],autoPlan:{reason:'ready'}};
  assert.deepEqual(menu(ready).map(x=>x.command),['$kn-code','$kn-plan','$kn-review-plan','$kn-auto-plan','$kn-auto-code','$kn-explore','$kn-status','$kn-pause']);
});

const submit=(t,phase,findings,more={})=>review(t,phase,{review:{findings,gaps:[],...more}},['A']);
test('[结论] 阻塞优先于缺口，历史问题必须明确复核，跳过规划复审仍追踪阻塞',()=>{
  const t=task();
  submit(t,'plan',[finding(),finding('提示','P3')],{planning:{},gaps:['未测']});
  assert.equal(t.state,'plan-blocked');
  assert.throws(()=>revise(t,'plan',{}),/修订依据 F1/);
  revise(t,'plan',{handled:{F1:'按分存储'}});
  assert.equal(t.issues[0].attempts[0].response,'按分存储');
  assert.equal(t.issues[0].status,'pending-verification');
  submit(t,'code',[]);
  assert.deepEqual(t.reviews.at(-1).gaps,['缺少历史问题复核 F1']);
  submit(t,'code',[{...finding(),id:'F1',browser:true}],{browserImpact:{required:true},targets:['playwright']});
  assert.equal(t.issues[0].origin,'plan');
  assert.equal(t.issues[0].browser,true);
  assert.deepEqual(t.reviews.at(-1).targets,['playwright']);
  revise(t,'code',{handled:{F1:'修复'}});
  assert.equal(t.state,'coded');
  submit(t,'code',[],{resolved:{F1:'实测通过'},gaps:['待验证']});
  assert.equal(t.state,'code-incomplete');
  submit(t,'code',[]);
  assert.equal(t.state,'code-pass');
  submit(t,'plan',[],{resolved:{F2:'已采纳'}});
  assert.equal(t.state,'plan-pass');
});

test('建议允许直接实现，回归沿用衍生关系，重复编号和无效等级被拦截',()=>{
  const t=task();
  submit(t,'plan',[{...finding('展示','P3'),relation:'derived',related:'F0',reason:'同源'}],{planning:{}});
  assert.equal(t.state,'plan-advice');
  revise(t,'plan',{});
  assert.equal(t.state,'planned');
  const prior={...finding(),id:'F1',relation:'regression',related:'F1'};
  submit(t,'plan',[prior],{planning:{}});
  assert.equal(t.issues[0].related,'F0');
  assert.equal(t.issues[0].relation,'derived');
  for(const rows of [[prior,prior],[{...prior,id:'F2'}],[finding('越界','P4')],[{...prior,fix:''}]]){
    assert.throws(()=>submit(structuredClone(t),'plan',rows),/旧问题编号|级别/);
  }
});

test('[证据] 代码裁定后给高影响缺陷绑定原编号，移交快照含新项和本轮退役项',()=>{
  const t=task('coded');
  t.code=1;
  t.verificationItems=[{id:'V1',status:'retired'},{id:'V2',status:'retired'}];
  const f={...finding('retry','P1'),basis:'单号唯一',mechanism:'计数两次',rootKey:'retry',relation:'derived',
    related:'F9',reason:'独立入口',regression:{target:'api',initial:'余额10',expected:'余额15',unchanged:'B'}};
  const r={quality:true,gaps:[],findings:[f],verificationItems:[{id:'V2'}]};
  review(t,'code',{review:r},[]);
  assert.equal(t.issues[0].item,'V3');
  assert.equal(t.issues[0].related,'F9');
  assert.equal(t.issues[0].key,'retry');
  assert.deepEqual(r.verificationItems.map(v=>v.id),['V2','V3']);
  assert.equal(r.verificationItems[1].source,'F1');
  review(t,'code',{review:{quality:true,gaps:[],findings:[{...finding('unrelated'),rootKey:'unrelated'}],
    verificationItems:r.verificationItems}},[]);
  assert.equal(t.issues[1].item,undefined);
  assert.equal(t.verificationItems.length,3);
});
