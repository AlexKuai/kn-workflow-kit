import test from 'node:test';
import assert from 'node:assert/strict';
import {task,artifact,plan,main} from './fixture.mjs';
import {menu} from '../../.agents/kn/scripts/rules.mjs';
import {nextCommands} from '../../.agents/kn/scripts/guidance.mjs';
import {autoCodeEntry,beginCode,advanceCode,bindReview,failedRepairs,checkStrategy,checkHandled} from '../../.agents/kn/scripts/auto-code.mjs';

const runtime={main};
function reviewed(outcome='blocked'){
  const t=task('code-'+outcome);
  delete t.op;
  t.code=2;t.head='same';
  t.reviews.push({phase:'code',round:1,plan:1,code:2,outcome,gaps:[],target:{fingerprint:'same'},targets:['cli'],
    fixedRoles:{done:5,total:5},codeConvergence:{complete:true}});
  return t;
}

test('[自动实现] 六个启动状态、历史缺证与外改，补充约束不能替代评审',()=>{
  for(const state of ['planned','plan-pass','plan-advice','coded','code-blocked','code-incomplete']){
    const t=reviewed();t.state=state;
    const action=beginCode(t,'修复时不新增依赖',{});
    assert.equal(action,state.startsWith('plan')?'code':'review-code');
    assert.equal(t.autoCode.limit,3);
    assert.equal(t.autoCode.reviews,0);
  }
  for(const [note,err] of [['先修改再评审',/kn-code/],['新增支付功能',/kn-plan/]]){
    const t=reviewed();
    assert.throws(()=>beginCode(t,note,{}),err);
    assert.equal(t.autoCode,undefined);
  }
  const t=reviewed();
  beginCode(t,'请用 Playwright 验证',{});
  assert.deepEqual(t.autoCode.targets,['playwright']);
  assert.throws(()=>beginCode(t,'',{},['none']),/入口/);
  assert.equal(beginCode(t,'',{},['api']),'review-code');
  assert.deepEqual(t.autoCode.targets,['api']);
});

test('旧结论须匹配需求、决定、版本、对象、必测入口、实现材料和真实证据',()=>{
  const t=reviewed();
  bindReview(t);
  assert.equal(t.reviews[0].repairBasis,undefined);
  plan(t);
  t.artifacts.push({...artifact(t,'v2.md','实现'),action:'code',code:2});
  const r=t.reviews[0];
  r.proofs=[artifact(t,'review.md','评审'),artifact(t,'run.txt','真实结果')];
  bindReview(t);
  const route=(item=t,env={},targets=[])=>autoCodeEntry(item,env,targets);
  assert.equal(route(),'code');
  assert.match(nextCommands(t).find(x=>x.command==='$kn-auto-code').description,/先修复当前阻塞/);
  assert.equal(route(t,{drift:true}),'review-code');
  assert.equal(route(t,{forceReview:true}),'review-code');
  assert.equal(route(t,{},['cli']),'code');
  assert.equal(route(t,{},['api']),'review-code');
  for(const change of [c=>c.requirements.push('新需求'),c=>c.decisions.push('新决定'),c=>c.plan++,c=>c.round++,
    c=>c.code++,c=>c.head='moved',c=>c.reviews[0].gaps.push('未测'),c=>c.reviews[0].fixedRoles.done--,
    c=>delete c.reviews[0].proofs,c=>c.reviews[0].target.fingerprint='other',
    c=>c.reviews[0].proofs[0].path='missing.md',c=>delete c.reviews[0].fixedRoles,
    c=>delete c.reviews[0].gaps,c=>delete c.reviews[0].codeConvergence,c=>delete c.reviews[0].repairBasis]){
    const changed=structuredClone(t);change(changed);
    assert.equal(route(changed),'review-code',String(change));
  }
  for(const [file,value] of [['run.txt','真实结果'],['v2.md','实现']]){
    artifact(t,file,'新内容');
    assert.equal(route(),'review-code');
    artifact(t,file,value);
  }
});

test('额度只统计完整新评审，第三次通过优先于上限，已有建议仍可手动处理',()=>{
  for(const outcome of ['advice','pass','blocked','incomplete']){
    const t=reviewed();
    beginCode(t,'',{});
    for(let i=0;i<3;i++){
      const r=t.reviews.at(-1);
      if(i===2){r.outcome=outcome;t.state='code-'+outcome;}
      const next=advanceCode(t,'review-code','r'+i,runtime);
      if(i===2)assert.equal(next,undefined);
      else{
        assert.equal(next,'code');
        assert.equal(advanceCode(t,'code','v'+i,runtime),'review-code');
      }
    }
    const missing=outcome==='incomplete';
    assert.equal(t.autoCode.reviews,missing?2:3);
    assert.equal(t.autoCode.reason,missing?'incomplete':outcome==='blocked'?'limit':'ready');
    if(outcome==='advice'){
      assert.equal(menu(t)[0].command,'$kn-done');
      delete t.autoCode;
      assert.equal(menu(t)[0].command,'$kn-code');
    }
    assert.equal(advanceCode(t,'code','manual',runtime),undefined);
  }
  const t=reviewed();beginCode(t,'',{});
  const review={completedRoles:['CR1','CR2','CR3','CR4','CR5'],verdicts:{a:{choice:'CR2'}}};
  assert.equal(advanceCode(t,'review-code','r1',runtime,review),'code');
  assert.equal(t.autoCode.steps[0].completedRoles.at(-1),'AR');
  t.reviews[0].gaps.push('缺口');
  assert.equal(advanceCode(t,'review-code','r',runtime,{...review,verdicts:{}}),undefined);
  assert.equal(t.autoCode.reason,'incomplete');
  assert.equal(t.autoCode.reviews,1);
});

test('同一缺陷连续两次修复失败才要求新方案，旧证据、同版、不同路径与不同结果均排除',()=>{
  const t=reviewed();
  const first={key:'money',blocker:true,changed:true,failed:true,failure:'仍为 0',response:'补展示',code:1,trigger:'0.05',mechanism:'舍入',impact:'写入 0'};
  const second={...first,code:2,response:'改精度',change:'提前转整数'};
  const item={...first,id:'F1',phase:'code',status:'open',level:'P2',repairs:[first,second]};
  t.issues=[item];
  t.reviews[0].codeConvergence.repeated=['F1'];
  const failed=failedRepairs(t);
  assert.deepEqual(failed.map(x=>x.id),['F1']);
  for(const change of [{code:2},{failed:false},{changed:false},{trigger:'另一触发'},{mechanism:'溢出'},{impact:'未写入'},{failure:''},{blocker:false}]){
    item.repairs=[{...first,...change},second];
    assert.deepEqual(failedRepairs(t),[]);
  }
  assert.throws(()=>checkStrategy(failed,{change:' 提前转整数 '}),/新方案/);
  assert.throws(()=>checkStrategy(failed,{change:'补展示'}),/新方案/);
  assert.throws(()=>checkStrategy(failed,{}),/新方案/);
  checkStrategy(failed,{change:'移除所有浮点转换'});
  assert.throws(()=>checkHandled(t,{}),/F1/);
  checkHandled(t,{handled:{F1:'改为精确表示'}});
});
