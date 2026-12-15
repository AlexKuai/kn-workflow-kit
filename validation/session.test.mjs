import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,report} from './fixture.mjs';

// 每次调用均启动新的 Node 进程。模拟宿主传递的标识，不依赖运行测试的 Codex 会话。
const original={CODEX_THREAD_ID:'thread-a',CODEX_SESSION_ID:'session-a'};
const reopened={CODEX_THREAD_ID:'thread-a',CODEX_SESSION_ID:'session-b'};

test('重开原线程自动识别已完成的规划，新线程不自动认领唯一任务',ctx=>{
  const {bind,doPlan,ok,fail,at,doCode}=sandbox(ctx);
  bind(original);
  const plan=doPlan();
  bind({CODEX_THREAD_ID:'thread-b',CODEX_SESSION_ID:'session-a'});
  const fresh=ok('status');
  assert.equal(fresh.task,null);
  assert.equal(fresh.next[0].command,'$kn-plan');
  assert.deepEqual(fresh.tasks.map(t=>[t.id,t.bound]),[[plan.task,true]]);
  fail('resume',plan.task);
  bind(reopened);
  const status=ok('status');
  assert.equal(status.task,plan.task);
  assert.deepEqual([status.round,status.plan,status.code,status.state],[1,1,0,'planned']);
  assert.equal(status.revision,plan.revision);
  assert.equal(status.next[0].command,'$kn-review-plan');
  fail('resume');
  const code=doCode();
  assert.deepEqual([code.task,code.round,code.plan,code.code],[plan.task,1,1,1]);
  assert.deepEqual(fs.readdirSync(at('.kn','tasks')),[plan.task]);
});

test('重开线程保留中断检查点，显式恢复后只完成一次',ctx=>{
  const {bind,doPlan,ok,fail,dir,finish}=sandbox(ctx);
  bind(original);
  const {task}=doPlan();
  const {operation}=ok('code');
  fs.writeFileSync(path.join(dir(),operation.draft),'未完成的草稿');
  ok('checkpoint',operation.id,'完成第一步');
  bind(reopened);
  const status=ok('status');
  assert.equal(status.task,task);
  assert.equal(status.operation.id,operation.id);
  assert.equal(status.next[0].command,'$kn-resume');
  fail('code');
  const restored=ok('resume');
  assert.equal(restored.continueAction,'code');
  assert.equal(restored.operation.previous,operation.id);
  assert.notEqual(restored.operation.id,operation.id);
  assert.deepEqual(restored.operation.notes.map(n=>n.note),['完成第一步']);
  assert.equal(fs.readFileSync(path.join(dir(),restored.operation.draft),'utf8'),'未完成的草稿');
  fail('finish',operation.id);
  assert.equal(finish().code,1);
  fail('finish',restored.operation.id);
  assert.equal(ok('status').code,1);
});

test('重开原线程不会撤销暂停或归档',ctx=>{
  const {bind,doPlan,ok,fail,doCode,finish}=sandbox(ctx);
  bind(original);
  const {task}=doPlan();
  ok('pause');
  bind(reopened);
  const paused=ok('status');
  assert.equal(paused.task,null);
  assert.equal(paused.next[0].command,'$kn-resume');
  assert.deepEqual(paused.tasks.map(t=>[t.id,t.paused,t.bound]),[[task,true,false]]);
  assert.equal(ok('resume',task).task,task);
  doCode();
  ok('review-code');
  finish(report());
  ok('done');
  bind(original);
  const archived=ok('status');
  assert.equal(archived.task,null);
  assert.deepEqual(archived.tasks,[]);
  assert.equal(archived.next[0].command,'$kn-plan');
  fail('resume',task);
});

test('仅有会话标识时可重连，标识丢失时不按目录猜测绑定',ctx=>{
  const {bind,doPlan,ok,fail}=sandbox(ctx);
  bind({CODEX_SESSION_ID:'fallback'});
  const {task}=doPlan();
  assert.equal(ok('status').task,task);
  bind({});
  assert.match(fail('status').error,/KN_SESSION_ID/);
  bind({CODEX_SESSION_ID:'different'});
  assert.equal(ok('status').task,null);
});
