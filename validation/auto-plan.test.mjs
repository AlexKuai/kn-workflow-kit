import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,issue,report} from './fixture.mjs';

const blocker=()=>report([issue('P1')]);
const fix={handled:{F1:'修订精度约束'},revisions:{F1:{kind:'technical'}}};
function skipPA(s,r){
  assert.equal(r.autoPlan.advisor.status,'pending');
  return s.ok('advisor',r.operation.id,'unavailable','宿主没有可用名额');
}
const pass=()=>report([],{resolved:{F1:'验收要求与算法一致'}});
const task=s=>JSON.parse(fs.readFileSync(path.join(s.dir(),'task.json')));
function active(r,action,reviews){
  assert.equal(r.decisionSummary,undefined);
  assert.equal(r.reviewMarkdown,undefined);
  assert.equal(r.receiptMarkdown,undefined);
  assert.equal(r.operation.action,action);
  assert.equal(r.autoPlan.reviews,reviews);
  assert.equal(r.autoPlan.limit,3);
  assert.equal(r.autoPlan.reason,undefined);
  assert.deepEqual(r.next.map(x=>x.command),['$kn-resume','$kn-pause','$kn-status']);
}
function stopped(r,reason,state,reviews){
  assert.equal(r.state,state);
  assert.equal(r.operation,undefined);
  assert.equal(r.autoPlan.reason,reason);
  assert.ok(r.reviewMarkdown.includes('完整评审 '+reviews+'/3'));
  assert.equal(r.reviewMarkdown.match(/## 十、接下来可以执行/g).length,1);
  for(const step of r.autoPlan.steps)assert.ok(r.reviewMarkdown.includes(step.path));
  assert.equal(r.decisionSummary.command,r.next.find(n=>n.recommended).command);
  assert.equal(r.autoPlan.reviews,reviews);
  if(reason==='ready')assert.equal(r.next[0].command,'$kn-code');
}

test('自动规划创建具名任务，首评通过仅推荐实现，手动命令仍为单步',ctx=>{
  const s=sandbox(ctx);
  s.fail('auto-plan');
  const a=s.ok('auto-plan','--title','整数加倍','--','精确加倍');
  assert.match(a.task,/整数加倍$/);
  active(a,'plan',0);
  const b=s.finish();
  active(b,'review-plan',0);
  s.fail('finish',a.operation.id);
  s.fail('auto-plan','不应重复');
  s.fail('code');
  const c=s.finish(report());
  stopped(c,'ready','plan-pass',1);
  assert.deepEqual(c.autoPlan.steps.map(x=>x.action),['plan','review-plan']);
  assert.equal(c.code,0);
  assert.equal(c.runtime.reviewers.length,4);
  stopped(s.ok('auto-plan'),'ready','plan-pass',0);
  assert.equal(task(s).reviews.length,1);
  assert.equal(task(s).requirements.length,1);
  assert.equal(s.doCode().autoPlan,undefined);
  s.fail('auto-plan');
  const d=s.ok('auto-plan','补充负数');
  assert.equal(d.task,a.task);
  assert.equal(s.finish().round,2);
  stopped(s.finish(report()),'ready','plan-pass',1);
  s.ok('plan','手动修订');
  assert.equal(s.finish().operation,undefined);
});

test('已有规划从评审开始，聚焦复审关闭阻塞，不重复写需求或重用角色',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  active(s.ok('auto-plan'),'review-plan',0);
  const a=s.finish(blocker());
  active(a,'plan',1);
  assert.equal(a.operation.input,'');
  s.finish(undefined,{},true);
  const b=s.finish(undefined,fix);
  active(b,'review-plan',1);
  assert.equal(b.operation.panel.planning.mode,'focused');
  const c=s.finish(pass());
  stopped(c,'ready','plan-pass',2);
  assert.match(c.reviewMarkdown,/评审 v1.*阻塞.*1-plan.md[\s\S]*规划 v2.*plans\/v2.md[\s\S]*评审 v2.*通过.*2-plan.md/);
  assert.match(c.reviewMarkdown,/阻塞变化.*v1 1 项.*v2 0 项/);
  assert.equal(c.plan,2);
  assert.equal(task(s).requirements.length,1);
  assert.equal(new Set(task(s).reviews.flatMap(x=>x.agents)).size,8);
  assert.deepEqual(c.autoPlan.steps.map(x=>x.path),['reviews/1-plan.md','plans/v2.md','reviews/2-plan.md']);
});

test('第三次通过优先于次数上限，回执丢失可只读找回每一步的配置',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','精确加倍');
  s.finish();
  s.finish(blocker());
  s.finish(undefined,fix);
  skipPA(s,s.finish(report([{...issue('P1'),id:'F1'}])));
  s.finish(undefined,fix);
  const finished=s.finish(pass());
  stopped(finished,'ready','plan-pass',3);
  assert.match(finished.reviewMarkdown,/PA.*宿主没有可用名额/);
  const before=task(s);
  const r=s.ok('status');
  assert.equal(r.reviewMarkdown,undefined);
  assert.equal(r.state,'plan-pass');
  assert.equal(r.operation,undefined);
  assert.deepEqual(r.autoPlan,finished.autoPlan);
  assert.equal(r.decisionSummary.command,r.next.find(n=>n.recommended).command);
  assert.equal(r.next[0].command,'$kn-code');
  assert.deepEqual(task(s),before);
  assert.equal(r.autoPlan.steps.length,6);
  for(const step of r.autoPlan.steps){
    const data=JSON.parse(fs.readFileSync(path.join(s.dir(),step.path+'.json')));
    assert.equal(data.runtime.main.source,'fixture');
    if(step.action==='review-plan')assert.equal(data.runtime.reviewers.length,4);
  }
});

test('连阻三次立即停止，重新启动先修订且保留历史，新额度独立',ctx=>{
  const s=sandbox(ctx);
  const a=s.ok('auto-plan','首次需求');
  let r;
  for(let i=1;i<=3;i++){
    active(s.finish(undefined,i===1?{}:fix),'review-plan',i-1);
    r=s.finish(i===1?blocker():report([{...issue('P1'),id:'F1'}]));
    if(i<3)active(r,'plan',i);
    if(i===2)skipPA(s,r);
  }
  stopped(r,'limit','plan-blocked',3);
  assert.equal(r.plan,3);
  assert.equal(r.lastReview.convergence.stalled,true);
  s.fail('code');
  const b=s.ok('auto-plan');
  active(b,'plan',0);
  assert.notEqual(b.autoPlan.id,a.autoPlan.id);
  skipPA(s,b);
  assert.equal(b.task,a.task);
  s.finish(undefined,fix);
  stopped(s.finish(pass()),'ready','plan-pass',1);
  assert.equal(task(s).reviews.length,4);
  assert.equal(task(s).issues[0].status,'closed');
});

test('仅建议、仅移交或两者并存立即结束，手动建议仍优先修订',ctx=>{
  const s=sandbox(ctx);
  const v={...issue(),verification:{target:'cli',expected:'输出精确'}};
  s.doPlan();
  s.ok('review-plan');
  assert.equal(s.finish(report([issue()])).next[0].command,'$kn-plan');
  stopped(s.ok('auto-plan'),'ready','plan-advice',0);
  assert.equal(s.ok('status').next[0].command,'$kn-code');
  active(s.ok('auto-plan','补充范围'),'plan',0);
  s.finish();
  const mixed=s.finish(report([{...issue(),id:'F1'},v]));
  stopped(mixed,'ready','plan-advice',1);
  assert.equal(mixed.verificationItems[0].status,'pending');
  s.ok('review-plan');
  assert.equal(s.finish(report([{...issue(),id:'F1'}])).next[0].command,'$kn-plan');
  s.ok('auto-plan','新验收');
  s.finish();
  stopped(s.finish(report([],{resolved:{F1:'已采纳'}})),'ready','plan-pass',1);
  s.ok('code');
  s.finish(undefined,{},true);
});

test('待答、轮换编号、暂停及跨会话恢复不会消耗额外次数',ctx=>{
  const s=sandbox(ctx);
  const start=s.ok('auto-plan','加倍');
  const op=start.operation.id;
  const q=s.ok('ask',op,'text','选择范围','任意整数','安全整数').pendingQuestion;
  s.finish(undefined,{},true);
  s.ok('pause');
  s.bind('two');
  const a=s.ok('resume',start.task);
  assert.equal(a.pendingQuestion.id,q.id);
  s.fail('answer',op,q.id,'1');
  s.ok('answer',a.operation.id,q.id,'1');
  const b=s.finish();
  active(s.ok('resume'),'review-plan',0);
  s.fail('finish',b.operation.id);
  const c=s.finish(blocker());
  active(c,'plan',1);
  s.ok('pause');
  s.bind('three');
  const d=s.ok('resume',start.task);
  assert.equal(d.autoPlan.id,start.autoPlan.id);
  active(d,'plan',1);
  s.finish(undefined,{...fix,checkedDecisions:['D1']});
  stopped(s.finish(pass()),'ready','plan-pass',2);
  assert.equal(task(s).decisions.length,1);
});

test('评审缺口优先停止，含阻塞也不擅自修订，重试先补评',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','测试');
  s.finish();
  stopped(s.finish(report([issue('P1')],{complete:false,gap:'依赖不可用'})),'incomplete','plan-blocked',0);
  const b=s.ok('auto-plan');
  active(b,'review-plan',0);
  stopped(s.ok('unavailable',b.operation.id,'无法委派'),'incomplete','plan-blocked',0);
  active(s.ok('auto-plan'),'review-plan',0);
  stopped(s.finish(pass()),'ready','plan-pass',1);
});

test('委派不可用后可重新自动评审，规划被外改时必须明确重建依据',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  const a=s.ok('auto-plan');
  stopped(s.ok('unavailable',a.operation.id,'无法委派'),'incomplete','plan-incomplete',0);
  const b=s.ok('auto-plan');
  active(b,'review-plan',0);
  fs.appendFileSync(path.join(s.dir(),b.latestPlan),'外改');
  s.fail('finish',b.operation.id);
  const r=s.ok('resume');
  assert.equal(r.autoPlan.reason,'plan-changed');
  s.fail('auto-plan');
  active(s.ok('auto-plan','以原始需求为准'),'plan',0);
  s.finish();
  stopped(s.finish(report()),'ready','plan-pass',1);
});

test('自动修订期间原规划被外改，不能直接以空输入完成或重启',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  const a=s.finish(blocker());
  fs.appendFileSync(path.join(s.dir(),a.latestPlan),'新的外部约束');
  s.finish(undefined,fix,true);
  s.fail('restart',a.operation.id,'不得跳过');
  const b=s.ok('resume');
  assert.equal(b.invalidated,'plan');
  assert.equal(b.autoPlan.reason,'plan-changed');
  s.fail('auto-plan');
  s.ok('auto-plan','确认新依据');
  s.finish(undefined,fix);
  stopped(s.finish(pass()),'ready','plan-pass',1);
});

test('自动规划仅剩建议后发现工作区变化，取消已就绪的推荐并重评',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  stopped(s.finish(report([issue()])),'ready','plan-advice',1);
  s.write('external.txt','新约束');
  const a=s.ok('status');
  assert.equal(a.next[0].command,'$kn-review-plan');
  s.accept(a.fingerprint);
  active(s.ok('auto-plan'),'review-plan',0);
});

test('旧任务没有自动流程记录或评审凭据失效时，按现有任务重新全审',ctx=>{
  const s=sandbox(ctx);
  const a=s.doPlan();
  s.ok('review-plan');
  const b=s.finish(report());
  fs.appendFileSync(path.join(s.dir(),b.completed+'.json'),' ');
  const c=s.ok('auto-plan');
  assert.equal(c.task,a.task);
  active(c,'review-plan',0);
  assert.equal(c.operation.panel.planning.mode,'full');
});

test('工作区漂移拦截，确认后重启保持额度，既有通过结论不能替代重评',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  s.finish(blocker());
  const a=s.finish(undefined,fix);
  s.write('change.txt','外部编辑');
  s.finish(pass(),{},true);
  s.fail('restart',a.operation.id,'未确认');
  s.accept(s.ok('status').fingerprint);
  active(s.ok('restart',a.operation.id,'已确认'),'review-plan',1);
  stopped(s.finish(pass()),'ready','plan-pass',2);
  s.write('change.txt','再次变化');
  s.accept(s.fail('auto-plan').fingerprint);
  active(s.ok('auto-plan'),'review-plan',0);
});
