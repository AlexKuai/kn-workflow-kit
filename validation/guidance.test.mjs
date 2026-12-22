import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,issue,report} from './fixture.mjs';

function tip(result,command){
  const item=result.next.find(x=>x.command==='$kn-'+command);
  assert.ok(item,command);
  assert.ok(item.description,command+' 缺少下一步说明');
  return item.description;
}

test('同一轮规划修订、复用结论与实现后下一轮的菜单和实际结果一致',ctx=>{
  const s=sandbox(ctx);
  const unbound=s.ok('status');
  assert.match(tip(unbound,'plan'),/新任务.*第 1 轮/);
  const planned=s.doPlan();
  assert.match(tip(planned,'code'),/跳过.*规划评审/);
  assert.match(tip(planned,'auto-plan'),/无补充时先评审规划 v1/);
  assert.equal(s.ok('auto-plan').operation.action,'review-plan');
  const pass=s.finish(report());
  const taskFile=path.join(s.dir(),'task.json');
  const snapshot=fs.readFileSync(taskFile);
  for(const state of [pass,s.ok('status'),s.fail('plan')]){
    assert.equal(state.next[0].command,'$kn-code');
    assert.match(tip(state,'plan'),/第 1 轮.*规划 v2/);
    assert.match(tip(state,'auto-plan'),/有补充.*第 1 轮.*v2.*自动评审.*\n无补充时复用.*v1/);
    assert.match(tip(state,'review-plan'),/四位.*重新评审规划 v1/);
  }
  assert.deepEqual(fs.readFileSync(taskFile),snapshot);
  const reuse=s.ok('auto-plan');
  assert.equal(reuse.autoPlan.reviews,0);
  assert.equal(reuse.plan,1);
  assert.equal(reuse.operation,undefined);
  s.ok('plan','增加动画');
  const revision=s.finish();
  assert.deepEqual([revision.round,revision.plan],[1,2]);
  const coded=s.doCode();
  for(const cmd of ['plan','auto-plan']){
    assert.match(tip(coded,cmd),/开启第 2 轮.*规划 v3/);
    assert.match(tip(coded,cmd),/未通过评审.*未决问题/);
  }
  assert.match(tip(coded,'review-code'),/五位.*实现 v1/);
  assert.equal(s.ok('auto-plan','增加导出').operation.action,'plan');
  const next=s.finish();
  assert.deepEqual([next.task,next.round,next.plan,next.code],[planned.task,2,3,1]);
  assert.equal(next.operation.action,'review-plan');
});

test('自动规划区分阻塞、评审缺口和失效证据，查看菜单不会启动修订或评审',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('review-plan');
  const blocker=issue('P1');
  const gap=s.finish(report([blocker],{complete:false,gap:'待补证据'}));
  assert.match(tip(gap,'auto-plan'),/无补充时先重新评审规划 v1/);
  assert.equal(s.ok('auto-plan').operation.action,'review-plan');
  const blocked=s.finish(report([{...blocker,id:'F1'}]));
  assert.equal(blocked.operation.action,'plan');
  const revision=s.finish(null,{handled:{F1:'改用整数'},revisions:{F1:{kind:'technical'}}});
  assert.equal(revision.operation.action,'review-plan');
  const pass=s.finish(report([],{resolved:{F1:'已解决'}}));
  assert.match(tip(pass,'auto-plan'),/无补充时复用/);
  fs.appendFileSync(path.join(s.dir(),pass.completed+'.json'),' ');
  const status=s.ok('status');
  assert.match(tip(status,'auto-plan'),/无补充时先重新评审规划 v2/);
  assert.equal(status.revision,pass.revision);
  assert.equal(s.ok('auto-plan').operation.action,'review-plan');
});

test('中断时保留检查点，暂停后可恢复旧任务，归档后新建任务从第 1 轮开始',ctx=>{
  const s=sandbox(ctx);
  const start=s.ok('plan','修复输入');
  assert.match(tip(start,'resume'),/继续.*规划/);
  const paused=s.ok('pause');
  assert.match(tip(paused,'resume'),/恢复.*任务/);
  assert.match(tip(paused,'plan'),/新任务/);
  const restored=s.ok('resume',start.task);
  assert.equal(restored.next.length,3);
  assert.match(tip(restored,'pause'),/解绑/);
  s.finish();
  s.doCode();
  s.ok('review-code');
  assert.match(tip(s.finish(report()),'done'),/归档.*解绑/);
  const done=s.ok('done');
  assert.match(tip(done,'auto-plan'),/新任务.*第 1 轮/);
  assert.match(tip(done,'resume'),/没有可恢复/);
  assert.match(tip(s.fail('resume'),'resume'),/没有可恢复/);
});

test('实现后规划被外改时仍按实际阶段换轮，预览、拦截和成功重建的编号一致',ctx=>{
  const s=sandbox(ctx);
  const planned=s.doPlan();
  s.doCode();
  fs.appendFileSync(path.join(s.dir(),planned.latestPlan),'外改');
  for(const result of [s.ok('status'),s.fail('auto-plan'),s.fail('plan')]){
    assert.equal(result.state,'plan-changed');
    for(const cmd of ['plan','auto-plan']){
      assert.match(tip(result,cmd),/第 2 轮.*依据重建规划 v2/);
      assert.match(tip(result,cmd),/未通过评审/);
    }
  }
  s.ok('plan','按原需求重建并增加验收条件');
  const next=s.finish(null,{testMatrix:'输入输出边界'});
  assert.deepEqual([next.round,next.plan,next.code],[2,2,1]);
  assert.equal(next.testMatrix,'plans/v2.tests.md');
  const task=JSON.parse(fs.readFileSync(path.join(s.dir(),'task.json')));
  assert.match(task.requirements.at(-1),/^## R2 \/ v2/);
  assert.equal(task.history.findLast(h=>h.event==='code-review-not-passed').round,1);
});
