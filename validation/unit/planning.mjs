import test from 'node:test';
import assert from 'node:assert/strict';
import {beginAuto,advanceAuto} from '../../.agents/kn/scripts/auto-plan.mjs';
import {planningScope,validateBaseline,validatePlanFinding,rootOf,detectStall,recordConvergence} from '../../.agents/kn/scripts/convergence.mjs';
import {renderReview} from '../../.agents/kn/scripts/review-output.mjs';
import {task,finding,plan,baseline,artifact} from './fixture.mjs';

test('自动入口区分新增内容、修订、待复核、可复用结论及外部变化',()=>{
  const t=task('coded');
  assert.throws(()=>beginAuto(t,'',{}),/需要需求/);
  assert.equal(beginAuto(t,'新增需求',{planChanged:true,changedPlanHash:'外改'}),'plan');
  assert.equal(t.autoPlan.rebuildFrom,'外改');
  assert.equal(advanceAuto(t,'plan','v1'),'review-plan');
  assert.equal(t.autoPlan.rebuildFrom,undefined);
  t.state='planned';
  assert.equal(beginAuto(t,'',{}),'review-plan');
  const last=baseline(t,'验收');
  t.state='plan-pass';
  assert.equal(beginAuto(t,'',{}),undefined);
  assert.equal(t.autoPlan.reason,'ready');
  assert.equal(t.autoPlan.existing,last.report);
  assert.equal(beginAuto(t,'',{drift:true}),'review-plan');
  t.state='plan-blocked';
  assert.equal(beginAuto(t,'',{}),'plan');
  t.state='plan-advice';
  for(const change of [{phase:'code'},{outcome:'incomplete'},{gaps:['待补']},{plan:0},{coverageHash:'损坏'}]){
    const copy=structuredClone(t);
    Object.assign(copy.reviews[0],change);
    assert.equal(beginAuto(copy,'',{}),'review-plan');
    assert.equal(copy.autoPlan.existing,undefined);
  }
});

test('[自动] 完整阻塞最多三次，停止后不再写入，重新启动独立计数',()=>{
  const t=task();
  assert.equal(advanceAuto(t,'plan'),undefined);
  beginAuto(t,'',{});
  assert.throws(()=>advanceAuto(structuredClone(t),'code','x'),/不能执行/);
  const id=t.autoPlan.id;
  for(let round=1;round<=3;round++){
    t.reviews.push({phase:'plan',plan:t.plan,gaps:[],outcome:'blocked'});
    assert.equal(advanceAuto(t,'review-plan','r'+round),round===3?undefined:'plan');
    assert.equal(t.autoPlan.reviews,round);
    if(round<3){
      t.plan++;
      assert.equal(advanceAuto(t,'plan','p'+round),'review-plan');
    }
  }
  assert.equal(t.autoPlan.reason,'limit');
  const before=structuredClone(t.autoPlan);
  advanceAuto(t,'review-plan','r4');
  assert.deepEqual(t.autoPlan,before);
  t.state='plan-blocked';
  assert.equal(beginAuto(t,'',{}),'plan');
  assert.notEqual(t.autoPlan.id,id);
  assert.equal(t.autoPlan.reviews,0);
});

test('完整建议和移交可就绪，缺口优先且不消耗完整评审次数',()=>{
  for(const [outcome,gaps,ready,reason,count] of [
    ['pass',[],true,'ready',1],['advice',[],true,'ready',1],['advice',[],false,'incomplete',1],
    ['blocked',['证据不足'],false,'incomplete',0],['incomplete',[],false,'incomplete',0]
  ]){
    const t=task();
    beginAuto(t,'',{});
    t.reviews.push({outcome,gaps,convergence:{ready,transfers:['V1']}});
    assert.equal(advanceAuto(t,'review-plan','r1'),undefined);
    assert.equal(t.autoPlan.reason,reason);
    assert.equal(t.autoPlan.reviews,count);
    assert.equal(t.code,0);
  }
});

test('完整评审区分本轮首次、已有缺口和用户主动要求',()=>{
  const t=task();
  t.reviews.push({phase:'plan',round:0,outcome:'pass'},{phase:'code',round:1,outcome:'pass'});
  assert.equal(planningScope(t,'').reason,'本轮首次规划评审');
  t.reviews.push({phase:'plan',round:1,gaps:['缺少复核'],outcome:'blocked'});
  assert.match(planningScope(t,'').reason,/此前.*缺口.*无法复用/);
  t.op.input='完整重评';
  assert.equal(planningScope(t,'').reason,'用户要求全面复评');
});

test('[基线] 仅继承未修改章节，逐级检查矩阵和评审证据并拒绝循环引用',()=>{
  const t=task();
  const first=baseline(t,'# 要求\n精度\n## 示例\n1');
  const second=baseline({...t,plan:2},'# 要求\n精度\n## 示例\n```\n# 示例\n```',{P1:'P1'});
  const matrix=artifact(t,'cases.md','负数');
  t.artifacts.find(a=>a.action==='plan' && a.plan===2).matrix=matrix;
  t.plan=3;
  const body='# 要求\n精度\n## 示例\n2\n## 验收\n核对';
  plan(t,body);
  const scope=planningScope(t,body);
  assert.equal(scope.mode,'focused');
  assert.equal(scope.previousMatrix,'负数');
  assert.deepEqual(scope.carry,{P1:'P1',P2:'P2'});
  assert.equal(scope.changes.length,2);
  assert.equal(scope.baseReport,second.report);
  assert.equal(planningScope({...t,op:{input:'全面复核'}},body).mode,'full');
  const changed=structuredClone(t);
  changed.artifacts.at(-1).scopeChanged=true;
  assert.equal(planningScope(changed,body).mode,'full');
  const cycle={review:{members:{},planning:{carry:{P1:'P1'},baseReport:second.report}}};
  second.coverageHash=artifact(t,second.report+'.json',JSON.stringify(cycle)).hash;
  assert.throws(()=>validateBaseline(t,second),/可靠评审基线/);
  cycle.review.planning.baseReport='missing';
  second.coverageHash=artifact(t,second.report+'.json',JSON.stringify(cycle)).hash;
  assert.throws(()=>validateBaseline(t,second),/缺少历史覆盖来源/);
  cycle.review.planning.baseReport=first.report;
  second.coverageHash=artifact(t,second.report+'.json',JSON.stringify(cycle)).hash;
  assert.doesNotThrow(()=>validateBaseline(t,second));
  artifact(t,first.report+'.first','被修改');
  assert.equal(planningScope(t,body).mode,'full');
  artifact(t,'cases.md','验收改变');
  assert.throws(()=>validateBaseline(t,second),/快照已变化/);
});

test('[收敛] 重复或已拒绝的提议不能重新阻塞，阻塞或移交必须可追溯',()=>{
  const t=task();
  t.issues=[{id:'F1',phase:'plan',key:'精度',level:'P3',status:'closed',proof:'D1 决定'}];
  const panel={scope:{R1:'金额',D1:'用户决定'},propertyRequired:true};
  const check=f=>validatePlanFinding(t,panel,f);
  const prior={...finding('精度','P3'),related:'F1',relation:'rejected',reason:'已决定',decision:'D1'};
  for(const change of [{},{relation:'duplicate'},{relation:'regression',level:'P1'},{relation:'derived',key:'展示'}]){
    assert.doesNotThrow(()=>check({...prior,...change}));
  }
  for(const change of [{decision:'D2'},{related:'F2'},{reason:''},{level:'P2'},{verification:{}},{id:'F1'}]){
    assert.throws(()=>check({...prior,...change}),/引用|重复|拒绝/);
  }
  assert.throws(()=>check(finding()),/相同根因/);
  for(const change of [{refs:[]},{refs:['R1','P9']},{trigger:''},{requiredProperty:''},{beforeCode:''},
    {level:'P3',verification:{},refs:[]}]){
    assert.throws(()=>check({...finding('新问题'),...change}),/规划阻塞|实现前/);
  }
  t.issues[0].status='open';
  assert.throws(()=>check(prior),/关闭依据/);
});

const blocked=plan=>({phase:'plan',round:1,plan,outcome:'blocked',gaps:[],convergence:{roots:['F1'],blockers:1}});
test('派生链缺失或成环不推测根因，区分停滞、扩展、回归及换轮',()=>{
  const a={id:'F2',related:'F1',relation:'derived'};
  assert.equal(rootOf([a],a),undefined);
  assert.equal(rootOf([a,{id:'F1',related:'F2',relation:'derived'}],a),undefined);
  assert.equal(rootOf([a,{id:'F1'}],a),'F1');
  const t={round:1,reviews:[blocked(1),blocked(2)],artifacts:[]};
  assert.equal(detectStall(t,['F1'],[]).kind,'repeat');
  assert.equal(detectStall(t,['F2','F1'],[]).kind,'expanded');
  assert.equal(detectStall(t,['F2'],['F2']).kind,'regression');
  assert.equal(detectStall(t,['F2'],[]),undefined);
  for(const prior of [{plan:2},{phase:'code'},{round:0},{outcome:'incomplete'},{gaps:['缺口']}]){
    assert.equal(detectStall({...t,reviews:[{...blocked(1),...prior},blocked(2)]},['F1'],[]),undefined);
  }
  t.artifacts.push({action:'plan',plan:2,scopeChanged:true});
  assert.equal(detectStall(t,['F1'],[]),undefined);
});

test('连续三版统计跳过缺口和同版复核，建议及已关闭项不增加阻塞数',()=>{
  const t=task();
  t.plan=3;
  plan(t,'## 验收\n正负数');
  t.reviews=[{...blocked(0),outcome:'pass'},blocked(1),blocked(1),blocked(2),{...blocked(2),gaps:['缺证据']},blocked(3)];
  t.issues=[{...finding(),phase:'plan',id:'F1',roles:['PR1']},{...finding('提示','P3'),phase:'plan',id:'F2'},
    {...finding(),phase:'plan',id:'F3',status:'closed'}];
  const review={planning:{mode:'focused',basePlan:2},resolved:{F3:'已改'},old:['F1','F3'],
    findings:[{id:'F1'},{id:'F4',relation:'derived'},{id:'F5',relation:'regression'}],
    duplicates:[{related:'F2',reason:'已处理'}],transfers:[{id:'V1',target:'cli',trigger:'负数',expected:'正确'}]};
  recordConvergence(t,{review});
  const text=renderReview({...review,roles:[],members:{},findings:review.findings.map(f=>({...f,level:'P1'}))},
    t.reviews.at(-1),review.transfers);
  const c=t.reviews.at(-1).convergence;
  assert.deepEqual(c.trend,[1,2,3].map(plan=>({plan,count:1})));
  assert.deepEqual(c.recurring,[{id:'F1',versions:3}]);
  assert.deepEqual([c.ready,c.stalled,c.derived,c.reopened,c.remaining],[false,true,1,1,1]);
  assert.match(text,/连续阻塞分析/);
  assert.match(text,/移交实现验证项[\s\S]*V1.*cli/);
  t.issues=[];
  t.reviews.push({...blocked(4),outcome:'pass'});
  recordConvergence(t,{review:{...review,planning:{mode:'full',reason:'首次'},findings:[]}});
  assert.equal(t.reviews.at(-1).convergence.ready,true);
  assert.equal(t.reviews.at(-1).convergence.streak,0);
});
