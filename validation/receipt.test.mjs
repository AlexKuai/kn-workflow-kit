import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,report,issue} from './fixture.mjs';

// macOS 的临时目录可从 /var 和 /private/var 访问，子进程的工作目录会解析别名。
function checkLinks(md,dir,expected){
  const files=[...md.matchAll(/\]\(([^)]+)\)/g)].map(([,url])=>{
    const link=decodeURIComponent(url);
    assert.ok(path.isAbsolute(link),link);
    assert.doesNotMatch(link,/\\/);
    return fs.realpathSync(link);
  });
  assert.deepEqual(files,expected.map(file=>fs.realpathSync(path.join(dir,file))));
}

function compact(md){
  assert.doesNotMatch(md,/\| 项目 \| 当前状态 \|/);
  for(const title of ['任务状态','本次推理配置','接下来可以执行'])
    assert.equal(md.split('## '+title+'\n').length,2,title);
  assert.equal(md.match(/⭐/g)?.length,1);
}
test('App 规划到 CLI 接续同一任务，当前文档可定位，旧档与归档保持可迁移',ctx=>{
  const s=sandbox(ctx);
  s.bind({KN_SESSION_ID:'one',KN_VIEW:'app'});
  const start=s.ok('plan','整数加倍');
  assert.equal(start.receiptMarkdown,undefined);
  const plan=s.finish(null,{testMatrix:'验收条件'});
  const md=plan.receiptMarkdown;
  assert.ok(md,'应生成公共回执');
  compact(md);
  assert.match(md,/\| 命令 \| 参数 \| 执行效果 \|/);
  assert.match(md,/\$kn-code.*选填.*跳过.*规划评审/);
  checkLinks(md,s.dir(),['plans/v1.md','plans/v1.tests.md']);
  const archive=()=>fs.readFileSync(path.join(s.dir(),r.completed),'utf8');
  s.ok('review-plan');
  const r=s.finish(report());
  assert.ok(r.receiptMarkdown.includes('完整评审报告'));
  assert.match(r.receiptMarkdown,/八、任务状态[\s\S]*九、本次推理配置[\s\S]*十、接下来可以执行/);
  const before=archive();
  assert.ok(before.includes(r.taskStatusMarkdown));
  assert.doesNotMatch(before,/接下来可以执行|\.kn\/tasks\//);
  const reuse=s.ok('auto-plan');
  assert.match(reuse.receiptMarkdown,/复用.*1-plan\.md/);
  assert.match(reuse.receiptMarkdown,/历史/);
  const paused=s.ok('pause');
  assert.ok(paused.receiptMarkdown.includes(paused.taskStatusMarkdown));
  s.bind('console');
  const resumed=s.ok('resume',start.task);
  assert.ok(resumed.receiptMarkdown.includes(resumed.taskStatusMarkdown));
  assert.match(resumed.receiptMarkdown,/最近评审.*1-plan\.md/);
  const code=s.doCode();
  compact(code.receiptMarkdown);
  assert.ok(code.receiptMarkdown.includes('.kn/tasks/'+start.task+'/implementations/v1.md'));
  assert.doesNotMatch(code.receiptMarkdown,/\| 命令 \||\]\(/);
  s.ok('review-code');
  const review=s.finish(report());
  assert.equal(review.receiptMarkdown,undefined);
  assert.match(review.reviewMarkdown,/完整评审报告.*2-code\.md/);
  assert.equal(archive(),before);
  const copy=sandbox(ctx,undefined,'迁移 (工作区) #100%-');
  fs.cpSync(s.at('.kn'),copy.at('.kn'),{recursive:true});
  copy.bind({KN_SESSION_ID:'console',KN_VIEW:'app'});
  const moved=copy.ok('status').receiptMarkdown;
  assert.match(moved,/迁移%20%28工作区%29%20%23100%25-/);
  checkLinks(moved,copy.at('.kn','tasks',start.task),
    ['plans/v1.md','plans/v1.tests.md','implementations/v1.md','reviews/2-code.md']);
  assert.doesNotMatch(moved,/\$kn:done/);
  assert.match(moved,/⭐ 推荐 .\$kn-done/);
  const done=s.ok('done');
  assert.ok(done.receiptMarkdown.includes(done.taskStatusMarkdown));
  assert.match(done.receiptMarkdown,/summary\.md/);
  assert.doesNotMatch(done.receiptMarkdown,/当前会话未绑定/);
});
test('终端默认及未知环境不猜测桌面，外部改动与拦截不能沿用旧推荐',ctx=>{
  const s=sandbox(ctx);
  s.bind({KN_SESSION_ID:'one',KN_VIEW:'unrecognized'});
  const idle=s.ok('status');
  assert.match(idle.receiptMarkdown,/未绑定/);
  assert.doesNotMatch(idle.receiptMarkdown,/\| 命令 \|/);
  const auto=s.ok('auto-plan','需求');
  assert.equal(auto.receiptMarkdown,undefined);
  assert.equal(s.finish().receiptMarkdown,undefined);
  const pass=s.finish(report());
  assert.match(pass.receiptMarkdown,/规划 v1.*plans\/v1.md/);
  assert.match(pass.receiptMarkdown,/评审 v1.*PR1/);
  const run=s.ok('auto-code');
  assert.equal(run.receiptMarkdown,undefined);
  assert.equal(s.finish().receiptMarkdown,undefined);
  const code=s.finish(report());
  assert.match(code.reviewMarkdown,/评审 v1.*CR1/);
  s.write('app.js','changed');
  const status=s.ok('status');
  assert.match(status.receiptMarkdown,/最近评审.*历史.*2-code\.md/);
  for(const current of [status,s.fail('done')]){
    assert.doesNotMatch(current.receiptMarkdown,/\$kn-done/);
    assert.match(current.receiptMarkdown,/已实现，待评审/);
    assert.match(current.receiptMarkdown,/⭐.*\$kn-review-code/);
  }
});
test('探索双入口和缺失提示，未答和普通错误保留恢复途径',ctx=>{
  const s=sandbox(ctx);
  s.bind({KN_SESSION_ID:'a',KN_VIEW:'app'});
  const {operation}=s.ok('explore','首页设计');
  const q=s.ok('ask',operation.id,'text','首页？','工作台','总览');
  assert.equal(q.receiptMarkdown,undefined);
  const fail=s.fail('code');
  assert.match(fail.receiptMarkdown,/主会话.*未完成/);
  assert.match(fail.receiptMarkdown,/待答/);
  assert.match(fail.receiptMarkdown,/\$kn-resume/);
  s.ok('answer',operation.id,q.pendingQuestion.id,'1');
  const r=s.finish(null,{exploration:{topic:'首页',summary:'工作台',coverage:[]}});
  for(const file of ['topics/001.md','summary.md'])assert.ok(r.receiptMarkdown.includes(file));
  fs.unlinkSync(path.join(s.dir(),r.completed));
  const status=s.ok('status');
  assert.match(status.receiptMarkdown,/文档缺失/);
  assert.doesNotMatch(status.receiptMarkdown,/001\.md\)/);
  assert.ok(status.receiptMarkdown.includes(status.taskStatusMarkdown));
});
test('有阻塞时保留参数差异、变更轮次和自动修复限制',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.doCode();
  s.ok('review-code');
  const {reviewMarkdown}=s.finish(report([issue('P2')]));
  assert.match(reviewMarkdown,/\$kn-plan.*必填.*第 2 轮.*阻塞/);
  assert.match(reviewMarkdown,/\$kn-auto-code.*选填.*修复.*三次.*不自动归档/);
  assert.doesNotMatch(reviewMarkdown,/\$kn-done/);
});
