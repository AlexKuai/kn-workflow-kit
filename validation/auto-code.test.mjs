import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {sandbox,issue,report,main} from './fixture.mjs';

const bug={...issue('P2'),key:'precision',title:'丢失小数'};
const repeat={...bug,id:'F1',cause:{kind:'persistent',prior:'F1',evidence:'相同金额仍被舍入'}};
const strategy={analysis:'仅修改展示，写入时仍有损失',change:'改为原文写入',verification:'原样读回金额'};
function submit(s,op,data,bad=false){
  fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify(data));
  return (bad?s.fail:s.ok)('repair',op.id);
}
function fix(s,n){
  s.write('amounts.js','// 修复 '+n);
  return s.finish(null,{handled:{F1:'修复方案 '+n}});
}
function initial(ctx){
  const s=sandbox(ctx);
  s.doPlan();s.doCode();s.ok('review-code');
  return [s,s.finish(report([bug]))];
}

test('显式启动可跳过规划评审，仅剩建议推荐归档，手动流程不自动接续',ctx=>{
  const s=sandbox(ctx);
  s.fail('auto-code','新需求');
  const plan=s.doPlan();
  assert.match(plan.next.find(x=>x.command==='$kn-auto-code').description,/跳过.*规划评审/);
  const start=s.ok('auto-code','修复时保留接口');
  assert.equal(start.operation.action,'code');
  s.write('cli.js','// 公开入口');
  const next=s.finish();
  assert.equal(next.operation.panel.scope.C1,'cli.js');
  assert.equal(next.autoCode.reviews,0);
  assert.equal(next.reviewMarkdown,undefined);
  const r=s.finish(report([issue()]));
  assert.deepEqual([r.task,r.round,r.plan,r.code,r.state,r.autoCode.reason,r.autoCode.reviews],
    [plan.task,1,1,1,'code-advice','ready',1]);
  assert.equal(r.next[0].command,'$kn-done');
  assert.equal(s.ok('status').next[0].command,'$kn-done');
  assert.match(r.decisionSummary.markdown,/保留.*建议.*归档/);
  assert.equal(r.reviewMarkdown.match(/^## /gm).length,10);
  for(const step of r.autoCode.steps)assert.ok(r.reviewMarkdown.includes(step.path));
  assert.match(r.reviewMarkdown,/自动实现.*1\/3/);
  assert.match(r.reviewMarkdown,/实现 v1.*主会话/);
  s.fail('auto-code');
  s.ok('review-code');
  const manual=s.finish(report([],{resolved:{F1:'保留建议'}}));
  assert.equal(manual.autoCode,undefined);
  assert.equal(manual.operation,undefined);
  s.ok('done');
});

test('待评版本必须先评，第二次完整评审后恢复仅剩一次，第三次通过可归档',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.doCode();
  const before=s.ok('status');
  assert.match(s.fail('auto-code','先改超时校验再评审').error,/\$kn-code/);
  assert.match(s.fail('auto-code','增加导出功能').error,/\$kn-plan/);
  assert.equal(s.ok('status').revision,before.revision);
  const note='重点核验超时边界，修复时不新增依赖';
  const start=s.ok('auto-code',note);
  assert.equal(start.operation.action,'review-code');
  const fix1=s.finish(report([bug]));
  assert.equal(fix1.operation.action,'code');
  assert.equal(fix1.reviewMarkdown,undefined);
  assert.match(s.finish(null,{},true).error,/F1/);
  fix(s,1);
  const second=s.finish(report([repeat]));
  assert.equal(second.autoCode.reviews,2);
  assert.equal(second.operation.diagnosis.trigger,'persistent');
  s.ok('pause');
  s.bind('other');
  const resume=s.ok('resume',start.task);
  assert.equal(resume.autoCode.input,note);
  assert.equal(resume.autoCode.reviews,2);
  assert.equal(resume.operation.action,'code');
  s.fail('finish',second.operation.id);
  s.fail('auto-code');
  submit(s,resume.operation,strategy);
  fix(s,2);
  const done=s.finish(report([],{resolved:{F1:'已复验'}}));
  assert.deepEqual([done.autoCode.reason,done.autoCode.reviews,done.code,done.operation],['ready',3,3,undefined]);
  assert.deepEqual(done.autoCode.steps.map(x=>x.action),['review-code','code','review-code','code','review-code']);
  assert.equal(new Set(done.autoCode.steps.flatMap(x=>x.runtime.reviewers?.map(a=>a.agent)??[])).size,15);
  assert.equal(done.next[0].command,'$kn-done');
  assert.equal(s.ok('status').autoCode.reviews,3);
});

test('缺口优先，阻塞与缺口共存时重新评审，独立评审不可用也立即停下',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.doCode();s.ok('auto-code');
  const r=s.finish(report([bug],{entry:'playwright'}));
  assert.deepEqual([r.state,r.autoCode.reason,r.autoCode.reviews,r.operation],['code-blocked','incomplete',0,undefined]);
  assert.match(r.reviewMarkdown,/playwright/i);
  const again=s.ok('auto-code');
  assert.equal(again.operation.action,'review-code');
  const stopped=s.ok('unavailable',again.operation.id,'无法启动新角色');
  assert.equal(stopped.autoCode.reviews,0);
  assert.equal(stopped.autoCode.reason,'incomplete');
  assert.equal(stopped.operation,undefined);
  assert.match(stopped.reviewMarkdown,/无法启动新角色/);
});

test('完整旧结论只在同一对象、证据和入口下用于修复，外改需确认后重评',ctx=>{
  const [s,r]=initial(ctx);
  assert.match(r.next.find(x=>x.command==='$kn-auto-code').description,/先修复/);
  const evidence=path.join(s.dir(),r.completed+'.json');
  const body=fs.readFileSync(evidence);
  fs.writeFileSync(evidence,'{}');
  assert.match(s.ok('status').next.find(x=>x.command==='$kn-auto-code').description,/先.*评审/);
  fs.writeFileSync(evidence,body);
  s.write('cli.js','// 手改');
  const ext=s.fail('auto-code');
  s.accept(ext.fingerprint);
  const next=s.ok('auto-code');
  assert.equal(next.operation.action,'review-code');
  assert.equal(next.operation.panel.scope.C1,'cli.js');
  s.finish(report([],{resolved:{F1:'已修复'}}));
  s.write('cli.js','// 外改后先评');
  const stale=s.fail('auto-code');
  s.accept(stale.fingerprint);
  assert.equal(s.ok('auto-code').operation.action,'review-code');
});

test('补充 Playwright 要求会重新评审且不能降级为单测，规划外改则终止原循环',ctx=>{
  const [s]=initial(ctx);
  const start=s.ok('auto-code','必须通过 Playwright 验证');
  assert.equal(start.operation.action,'review-code');
  const stop=s.finish(report([{...bug,id:'F1'}]));
  assert.equal(stop.autoCode.reason,'incomplete');
  assert.match(stop.lastReview.gaps.join(),/playwright/i);
  s.ok('auto-code');
  fs.appendFileSync(path.join(s.dir(),'plans/v1.md'),'外改');
  const invalid=s.ok('resume');
  assert.equal(invalid.autoCode.reason,'plan-changed');
  assert.equal(invalid.operation,undefined);
  s.fail('auto-code');
});

for(const proceed of [false,true])test('同一失败连续两次有独立证据，'+(proceed?'改变修法才可继续，第三次仍阻塞不再写入':'无新方案停在已评版本并保留诊断'),ctx=>{
  const [s]=initial(ctx);
  const begin=s.ok('auto-code');
  assert.equal(begin.operation.action,'code');
  assert.equal(begin.autoCode.reviews,0);
  fix(s,1);
  const one=s.finish(report([repeat]));
  submit(s,one.operation,strategy);
  fix(s,2);
  const two=s.finish(report([repeat]));
  assert.equal(two.autoCode.reviews,2);
  const op=two.operation;
  assert.deepEqual(op.diagnosis.failed.map(x=>x.id),['F1']);
  s.ok('advisor',op.id,'unavailable','独立顾问资源不足');
  assert.match(submit(s,op,strategy,true).error,/新方案/);
  if(!proceed){
    const stop=submit(s,op,{runtime:{main},analysis:'入口仍共用舍入逻辑',stop:'没有新的可验证方案'});
    assert.deepEqual([stop.code,stop.autoCode.reviews,stop.autoCode.reason,stop.operation],[3,2,'stalled',undefined]);
    assert.match(stop.reviewMarkdown,/没有新的可验证方案/);
    assert.match(stop.reviewMarkdown,/完整评审 2\/3[\s\S]*停止诊断.*diagnosis.json/);
    assert.doesNotMatch(stop.reviewMarkdown,/实现 v4 · 主会话/);
    assert.match(stop.reviewMarkdown,/修复方案 1.*修复方案 2/);
    assert.match(stop.reviewMarkdown,/相同金额仍被舍入/);
    assert.match(stop.reviewMarkdown,/独立顾问资源不足/);
    assert.equal(stop.next[0].command,'$kn-code');
    assert.equal(stop.reviewMarkdown.match(/^## /gm).length,10);
    return;
  }
  submit(s,op,{...strategy,change:'在解析阶段直接保留原始字符串'});
  fix(s,3);
  const last=s.finish(report([repeat]));
  assert.deepEqual([last.code,last.autoCode.reviews,last.autoCode.reason,last.operation],[4,3,'limit',undefined]);
  assert.match(last.reviewMarkdown,/完整评审 3\/3.*上限/);
  assert.match(last.reviewMarkdown,/评审 v2.*阻塞[\s\S]*评审 v3.*阻塞[\s\S]*评审 v4.*阻塞/);
  assert.equal(fs.existsSync(path.join(s.dir(),'implementations/v5.md')),false);
  const next=s.ok('auto-code');
  assert.equal(next.autoCode.reviews,0);
  assert.equal(next.operation.action,'code');
  assert.ok(next.operation.diagnosis.failed);
});

test('修复前恢复时证据失效或外部代码已变，保留计数并改为先评审',ctx=>{
  for(const external of [true,false]){
    const s=sandbox(ctx);
    s.doPlan();s.doCode();
    s.ok('auto-code','保持公开入口');
    const first=s.finish(report([bug]));
    const op=first.operation;
    assert.equal(op.action,'code');
    if(external)s.write('client.js','// 外部修改');
    else fs.writeFileSync(path.join(s.dir(),first.completed+'.json'),'{}');
    let resumed=s.ok('resume');
    if(external){
      assert.equal(resumed.operation.needsConfirmation,true);
      s.fail('finish',resumed.operation.id);
      s.accept(resumed.fingerprint);
      resumed=s.ok('confirm',resumed.operation.id);
    }
    assert.equal(resumed.operation.action,'review-code');
    assert.equal(resumed.autoCode.reviews,1);
    assert.equal(resumed.code,1);
    assert.equal(resumed.autoCode.id,first.autoCode.id);
    assert.equal(s.finish(report([],{resolved:{F1:'已核实'}})).autoCode.reviews,2);
  }
});

test('自动实现保留待答问题、实现检查点和已完成版本，评审中外改需确认后重启',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  const op=s.ok('auto-code','不新增依赖').operation;
  const question=s.ok('ask',op.id,'text','选哪种格式','文本','整数').pendingQuestion;
  const restored=s.ok('resume');
  assert.equal(restored.pendingQuestion.id,question.id);
  s.ok('answer',restored.operation.id,question.id,'1');
  s.write('main.js','// 实现');
  s.ok('checkpoint',restored.operation.id,'已完成主入口');
  const next=s.ok('resume');
  assert.equal(next.operation.action,'code');
  assert.equal(next.operation.needsConfirmation,undefined);
  const review=s.finish();
  s.write('main.js','// 用户修改');
  const old=review.operation.id;
  const denied=s.fail('restart',old,'评审对象变化');
  s.accept(denied.fingerprint);
  const current=s.ok('restart',old,'归属已确认');
  assert.equal(current.autoCode.reviews,0);
  assert.notEqual(current.operation.id,old);
  const end=s.finish(report());
  assert.equal(end.code,1);
  assert.equal(end.autoCode.reviews,1);
  assert.equal(end.autoCode.steps.length,2);
});

test('规划已通过，自动实现按真实 CLI 输出修复，保留完整报告与原任务，模拟评审不得替代实际断言',ctx=>{
  const s=sandbox(ctx);
  const run=()=>execFileSync(process.execPath,[s.at('cli.cjs'),'12.3400'],{encoding:'utf8'}).trim();
  s.ok('plan','金额命令行工具保留输入精度');
  s.finish();
  s.ok('review-plan');
  const plan=s.finish(report());
  assert.equal(s.ok('auto-code').operation.action,'code');
  s.write('cli.cjs','console.log(Number(process.argv[2]))');
  s.finish();
  assert.equal(run(),'12.34');
  const blocked=s.finish(report([{...bug,evidence:run()}]));
  assert.equal(blocked.operation.action,'code');
  s.write('cli.cjs','console.log(process.argv[2])');
  s.finish(null,{handled:{F1:'取消浮点转换'}});
  assert.equal(run(),'12.3400');
  const result=s.finish(report([],{resolved:{F1:'真实命令原样输出 '+run()}}));
  assert.equal(result.task,plan.task);
  assert.equal(result.autoCode.reviews,2);
  assert.equal(result.code,2);
  assert.equal(result.state,'code-pass');
  for(const {path:file} of result.autoCode.steps)assert.ok(fs.existsSync(path.join(s.dir(),file)));
  assert.equal(fs.existsSync(path.join(s.dir(),'summary.md')),false);
});

test('待答时保留旧问题，修复前外改获确认后不再按过期阻塞写入',ctx=>{
  const [s]=initial(ctx);
  const start=s.ok('auto-code');
  const question=s.ok('ask',start.operation.id,'text','使用哪种格式','文本','整数').pendingQuestion;
  s.write('new.js','// 另一位开发者');
  const resume=s.ok('resume');
  s.accept(resume.fingerprint);
  const confirmed=s.ok('confirm',resume.operation.id);
  assert.equal(confirmed.pendingQuestion.id,question.id);
  const answer=s.ok('answer',confirmed.operation.id,question.id,'1');
  assert.equal(answer.operation.action,'review-code');
  assert.equal(answer.autoCode.reviews,0);
  assert.match(answer.operation.panel.scope.D1,/文本/);
});
