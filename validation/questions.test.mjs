import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,report} from './fixture.mjs';

const title='首次启动时显示哪个页面？';
const choices=['工作台，便于定位','总览，便于浏览','空白页，按需打开'];
const readDecisions=dir=>fs.readFileSync(path.join(dir(),'decisions.md'),'utf8').trim();

test('优先同步问答，异步卡片与文字选项一致，终端提示不泄露到其他客户端',ctx=>{
  const {ok,dir}=sandbox(ctx);
  const op=ok('plan','设计首页').operation.id;
  for(const [available,tool,shortcut] of [
    ['cli,async,sync','request_user_input',false],
    ['cli,async','request_user_input_async',true],
    ['async','request_user_input_async',false],
    ['text',null,false],
    ['cli',null,false]
  ]){
    const {pendingQuestion:q,delivery}=ok('ask',op,available,title,...choices);
    assert.equal(delivery.tool,tool);
    assert.equal(q.title,title);
    assert.deepEqual(q.options,choices);
    assert.equal(q.recommended,1);
    assert.equal(delivery.notice.includes('Shift + ←'),shortcut);
    if(tool==='request_user_input')assert.equal(delivery.notice,'');
    else assert.ok(delivery.notice.includes(q.text));
    assert.ok(q.text.includes(title));
    for(const [i,label] of choices.entries())assert.ok(q.text.includes((i+1)+'. '+label));
    assert.equal(q.text.match(/⭐/g).length,1);
    assert.ok(q.text.split('\n').find(line=>line.includes(choices[0])).includes('⭐'));
    ok('answer',op,q.id,'2');
  }
  assert.ok(readDecisions(dir).includes(choices[1]));
  assert.ok(!readDecisions(dir).includes(choices[0]));
});

test('卡片标签和编号文字各显示一次编号和推荐标记，保留数值本身',ctx=>{
  const {ok}=sandbox(ctx);
  const id=ok('plan','设置缩放比例').operation.id;
  const {pendingQuestion:q}=ok('ask',id,'async','请选择比例','1. 1.5 倍（推荐）','2. 2.5 倍');
  assert.deepEqual(q.options,['1.5 倍','2.5 倍']);
  assert.deepEqual(q.text.split('\n').slice(1),['1. 1.5 倍 ⭐ 推荐','2. 2.5 倍']);
});

test('等待时拒绝提交、重复问题、伪应答和错号，恢复后只接受当前问题的真实回答',ctx=>{
  const {ok,fail,finish,dir,bind,install}=sandbox(ctx);
  const {task,operation:{id}}=ok('plan','设计首页');
  fail('ask',id,'text',title,'重复','重复');
  fail('ask',id,'text',title,'只有一项');
  const {pendingQuestion:q}=ok('ask',id,'async',title,...choices);
  const before=ok('status');
  assert.deepEqual(before.pendingQuestion,q);
  assert.equal(before.plan,0);
  assert.deepEqual(before.next.map(x=>x.command),['$kn-resume','$kn-pause','$kn-status']);
  fail('ask',id,'text',title,...choices);
  for(const reply of ['','4','0','{"accepted":true}','{"accepted": false}','accepted: true'])
    fail('answer',id,q.id,reply);
  fail('answer',id,'old','1');
  assert.match(finish(undefined,{decisions:['已默认推荐项']},true).error,/待答/);
  assert.deepEqual(ok('status'),before);
  assert.equal(readDecisions(dir),'');
  ok('checkpoint',id,'已调查无关资料');
  ok('pause');
  install();
  bind('other');
  const restored=ok('resume',task);
  assert.deepEqual(restored.pendingQuestion,q);
  const next=restored.operation.id;
  fail('answer',id,q.id,'1');
  const answer=ok('answer',next,q.id,'2');
  assert.equal(answer.pendingQuestion,undefined);
  assert.equal(answer.answer.raw,'2');
  assert.equal(answer.answer.value,choices[1]);
  fail('answer',next,q.id,'1');
  const second=ok('ask',next,'text','夜间主题？','浅色','深色').pendingQuestion;
  fail('answer',next,q.id,'2');
  ok('answer',next,second.id,'跟随系统，不强制深色');
  assert.equal(ok('resume').pendingQuestion,undefined);
  assert.equal(finish().state,'planned');
  const decisions=readDecisions(dir);
  assert.ok(decisions.includes('跟随系统，不强制深色'));
  assert.equal(decisions.split(choices[1]).length,2);
});

test('实现和两种评审中的待答问题跨重启保留，评审原答可转交且不能替代独立报告',ctx=>{
  const {doPlan,ok,fail,finish}=sandbox(ctx);
  doPlan();
  for(const action of ['review-plan','code','review-code']){
    const op=ok(action).operation.id;
    const {pendingQuestion:q}=ok('ask',op,'text',title,...choices.slice(0,2));
    const restarted=ok('restart',op,'重新核验');
    assert.deepEqual(restarted.pendingQuestion,q);
    assert.equal(restarted.delivery.tool,null);
    assert.ok(restarted.delivery.notice.startsWith(q.text+'\n'));
    const id=restarted.operation.id;
    assert.match(finish(report(),{},true).error,/待答/);
    const raw='选择总览，保留工作台入口';
    assert.equal(ok('answer',id,q.id,raw).answer.raw,raw);
    if(action!=='code')assert.ok(finish(undefined,{},true).error);
    const result=finish(action==='code'?undefined:report());
    assert.equal(result.state,action==='code'?'coded':action.slice(7)+'-pass');
  }
  fail('answer','old','old','1');
});
