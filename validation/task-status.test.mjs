import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,report,issue} from './fixture.mjs';

const fields=['任务 ID','任务状态','需求轮次','探索版本','规划版本','实现版本','待移交需求','探索缺口',
  '阻塞问题','非阻塞建议','关键行为验证','回归验证','移交验证'];

function table(result,state){
  const md=result.taskStatusMarkdown;
  assert.equal(typeof md,'string','应由脚本返回任务状态表');
  const rows=md.split('\n').slice(2).map(line=>line.split('|').slice(1,-1).map(s=>s.trim()));
  assert.deepEqual(rows.map(([key])=>key),fields);
  assert.ok(rows.every(r=>r.length===2 && r[1]));
  const values=Object.fromEntries(rows);
  assert.ok(values.任务状态.includes('（`'+state+'`）'),md);
  assert.ok(values['任务 ID'].includes(result.task??result.released));
  return values;
}

test('规划、评审、修订与实现使用固定状态表，报告第八节保留评审时快照',ctx=>{
  const s=sandbox(ctx);
  const read=file=>fs.readFileSync(path.join(s.dir(),file),'utf8');
  const archive=r=>read(r.completed).split('## 八、任务状态\n\n')[1].split('\n\n## 九、')[0];
  s.ok('explore','确认只读');
  const explored=s.finish(null,{exploration:{topic:'范围',summary:'只读',coverage:[],change:{basis:'input',add:['只读']}}});
  const before=table(explored,'explore-ready');
  assert.equal(before.需求轮次,'第 0 轮（尚未规划）');
  assert.equal(before.待移交需求,'1 项');
  s.ok('plan');
  const initial=s.finish();
  const plan=table(initial,'planned');
  assert.equal(plan.规划版本,'v1');
  assert.equal(plan.探索版本,'e1（已结束）');
  assert.equal(plan.待移交需求,'0 项');
  assert.equal(plan.回归验证,'0/0（无适用项）');
  assert.doesNotMatch(read(initial.completed),/任务状态/);
  s.ok('review-plan');
  const review=s.finish(report([issue('P3')]));
  assert.equal(table(review,'plan-advice').非阻塞建议,'1 项待处理');
  assert.equal(archive(review),review.taskStatusMarkdown);
  assert.equal(review.reviewMarkdown.match(/## 八、任务状态/g).length,1);
  assert.doesNotMatch(review.reviewMarkdown,/\| 项目 \| 当前状态 \|/);
  const reuse=s.ok('auto-plan');
  assert.equal(reuse.taskStatusMarkdown,review.taskStatusMarkdown);
  s.ok('plan');
  const revision=s.finish(null,{handled:{F1:'已补充示例'}});
  const v2=table(revision,'planned');
  assert.equal(v2.需求轮次,'第 1 轮');
  assert.equal(v2.规划版本,'v2');
  assert.equal(v2.非阻塞建议,'1 项已处理，待复核');
  assert.equal(s.ok('status').taskStatusMarkdown,revision.taskStatusMarkdown);
  assert.equal(s.fail('done').taskStatusMarkdown,revision.taskStatusMarkdown);
  s.ok('review-plan');
  const pass=s.finish(report([],{resolved:{F1:'示例符合要求'}}));
  assert.equal(table(pass,'plan-pass').非阻塞建议,'0 项');
  table(s.doCode(),'coded');
  s.ok('review-code');
  const cr=s.finish(report([issue('P3')]));
  table(cr,'code-advice');
  assert.equal(archive(cr),cr.taskStatusMarkdown);
  const done=s.ok('done');
  assert.equal(table(done,'done').非阻塞建议,'1 项待处理');
  assert.equal(done.task,null);
  assert.equal(archive(review),review.taskStatusMarkdown);
  assert.equal(archive(cr),cr.taskStatusMarkdown);
  assert.doesNotMatch(s.ok('status').taskStatusMarkdown,/KN-|规划版本/);
});

test('待答、中断、暂停和恢复均显示真实任务，未绑定不伪造任务',ctx=>{
  const s=sandbox(ctx);
  const idle=s.ok('status');
  assert.match(idle.taskStatusMarkdown,/当前会话未绑定任务.*`idle`/);
  const start=s.ok('plan','首次需求');
  assert.equal(start.taskStatusMarkdown,undefined);
  const q=s.ok('ask',start.operation.id,'text','如何显示？','列表','卡片').pendingQuestion;
  const waiting=s.ok('status');
  assert.match(table(waiting,'interrupted').任务状态,/规划.*待答/);
  assert.doesNotMatch(waiting.taskStatusMarkdown,/未绑定|如何显示/);
  assert.equal(s.fail('code').taskStatusMarkdown,waiting.taskStatusMarkdown);
  const pause=s.ok('pause');
  assert.equal(table(pause,'paused').规划版本,'v0');
  assert.equal(pause.released,start.task);
  const free=s.ok('status');
  assert.equal(free.taskStatusMarkdown,idle.taskStatusMarkdown);
  assert.equal(free.tasks[0].id,start.task);
  const resume=s.ok('resume',start.task);
  assert.equal(resume.pendingQuestion.id,q.id);
  s.ok('answer',resume.operation.id,q.id,'1');
  assert.doesNotMatch(table(s.ok('status'),'interrupted').任务状态,/待答/);
  const plan=s.finish();
  table(plan,'planned');
  s.ok('pause');
  assert.equal(s.ok('resume',start.task).taskStatusMarkdown,plan.taskStatusMarkdown);
  fs.appendFileSync(path.join(s.dir(),plan.latestPlan),'外部修改');
  table(s.ok('status'),'plan-changed');
});

test('自动规划仅最终回执有表，重新探索知识时保留原门禁与新探索版本',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','金额计算');
  assert.equal(s.finish().taskStatusMarkdown,undefined);
  const pass=s.finish(report());
  table(pass,'plan-pass');
  s.ok('explore','解释精度');
  const extra=s.finish(null,{exploration:{topic:'精度',summary:'学习',coverage:[]}});
  assert.equal(table(extra,'plan-pass').探索版本,'e1（探索中）');
  const unavailable=s.ok('unavailable',s.ok('review-plan').operation.id,'未能启动评审');
  assert.equal(table(unavailable,'plan-incomplete').探索版本,'e1（已结束）');
  const md=fs.readFileSync(path.join(s.dir(),unavailable.completed),'utf8');
  assert.ok(md.includes('## 八、任务状态\n\n'+unavailable.taskStatusMarkdown+'\n\n## 九、'));
});
