import test from 'node:test';
import assert from 'node:assert/strict';
import {ask,answer,pendingQuestion,requireAnswered,textDelivery} from '../../.agents/kn/scripts/questions.mjs';
import {taskLabel,isTaskId,localDay,nextId} from '../../.agents/kn/scripts/naming.mjs';
import {advisorInput,advisorStep,invalidateAdvisor,requestAdvisor,revisionQuestion,validateRevision} from '../../.agents/kn/scripts/advisor.mjs';
import {task,finding,main,artifact} from './fixture.mjs';

test('卡片优先级与文字回退，选项清理保留小数，原答仅分发给登记角色',()=>{
  for(const [available,tool,hint] of [
    ['cli,async,sync','request_user_input',/^$/],
    ['async,cli','request_user_input_async',/Shift/],
    ['async','request_user_input_async',/打开待答卡片/],
    ['text',null,/直接回复编号/]
  ]){
    const t=task();
    t.op.panel={members:{PR1:{},PR3:{}}};
    const {op}=t;
    const result=ask(op,['--roles=PR1,PR3,PR1',available,'精度','1. 1.5（推荐）','2、整数'],0,['F1']);
    assert.equal(result.tool,tool);
    assert.match(result.notice,hint);
    op.notes.push({note:'检查点'});
    const q=pendingQuestion(op);
    assert.deepEqual(q.options,['1.5','整数']);
    assert.equal(q.recommended,1);
    assert.throws(()=>requireAnswered(op),/待答/);
    for(const raw of ['','0','3','{"accepted":true}','accepted: false']){
      assert.throws(()=>answer(t,[q.id,raw],1),/答复|范围|受理/);
    }
    assert.throws(()=>answer(t,['旧编号','2'],1),/失效/);
    assert.deepEqual(answer(t,[q.id,' 2 '],1),{id:q.id,raw:' 2 ',value:'整数',decision:'D1',roles:['PR1','PR3'],issues:['F1']});
    assert.equal(pendingQuestion(op),undefined);
    assert.throws(()=>answer(t,[q.id,'1'],2),/已回答/);
    assert.deepEqual(t.decisions,['精度\n用户确认：整数']);
  }
});

test('同步不可用时只降级到已声明的工具，取消和失效只给原题文字',()=>{
  for(const mode of ['sync','sync,async','sync,async,cli']){
    const t=task();
    const d=ask(t.op,[mode,'启动页？','工作台，直达工具','总览，查看数据'],0);
    const q=pendingQuestion(t.op);
    assert.equal(d.notice,'');
    const fallback=textDelivery(q.text);
    assert.equal(fallback.tool,null);
    assert.match(fallback.notice,/启动页？\n1\. 工作台，直达工具 ⭐ 推荐\n2\. 总览，查看数据\n.*直接回复编号或文字/);
    assert.doesNotMatch(fallback.notice,/卡片|Shift/);
    if(mode==='sync')assert.equal(d.alternate,undefined);
    else {
      assert.equal(d.alternate.tool,'request_user_input_async');
      assert.ok(d.alternate.notice.startsWith(q.text+'\n'));
      assert.equal(d.alternate.notice.includes('Shift + ←'),mode.endsWith(',cli'));
    }
    assert.equal(t.op.notes.length,1);
    assert.throws(()=>answer(t,[q.id,'{"requestId":"card","accepted":true}'],1),/受理/);
    assert.throws(()=>answer(t,[q.id,'{"accepted":false,"reason":"unavailable"}'],1),/受理/);
    assert.deepEqual(pendingQuestion(t.op),q);
  }
});

test('保留结构化需求和提到回执的自由答复',()=>{
  for(const value of ['{暂未定义}','{"page":"home"}','显示 accepted: true 字样','{"body":{"accepted":true}}']){
    const t=task();
    ask(t.op,['text','内容？','甲','乙'],0);
    assert.equal(answer(t,[pendingQuestion(t.op).id,value],1).value,value);
  }
});

test('拒绝未知工具、角色和重复选项，自由答复保留换行',()=>{
  const t=task();
  for(const args of [['--roles=PR1','text'],['unknown'],['sync','范围','甲','甲（推荐）'],['text','范围','甲']]){
    assert.throws(()=>ask(t.op,args,1),/登记|可用性|选项/);
  }
  assert.deepEqual(t.op.notes,[]);
  ask(t.op,['text','精度','分','元'],1);
  const raw='保留 3 位\n允许负数';
  assert.equal(answer(t,[pendingQuestion(t.op).id,raw],2).value,raw);
});

test('本地日期、Unicode 边界、敏感内容和跨平台重名',ctx=>{
  ctx.mock.timers.enable({apis:['Date'],now:new Date(2026,0,2,0,0,1)});
  assert.equal(localDay(),'20260102');
  assert.equal(localDay(new Date(2025,11,31,23,59,59)),'20251231');
  assert.equal(nextId('API',['KN-20260102-api','KN-20260102-Api-2']),'KN-20260102-API-3');
  const unicode='甲'.repeat(23)+'𠀀';
  assert.equal(taskLabel(unicode+'乙').name,unicode);
  assert.deepEqual(taskLabel('更新登录\n细节','Ａ..Ｂ/ 登录.'),{name:'A.B登录',title:'更新登录'});
  for(const raw of ['令牌：123456','https://example.org','user@example.org','/home/dev/example','token=example']){
    assert.deepEqual(taskLabel(raw,'更新认证'),{name:'更新认证',title:'更新认证'});
    assert.equal(taskLabel(raw).name,'未命名任务');
  }
  for(const tail of ['.','..abc','a..b','a/b','甲'.repeat(25),'a.'])assert.equal(isTaskId('KN-20260102-'+tail),false);
  for(const tail of ['abc123ff','C++','订单-2',unicode])assert.equal(isTaskId('KN-20260102-'+tail),true);
});

function stalled(){
  const t=task('plan-blocked');
  t.op.action='plan';
  t.autoPlan={contract:2};
  t.issues=[{...finding(),id:'F1',phase:'plan',status:'open',attempts:[{fix:'不应提前泄露'}]}];
  t.reviews.push({convergence:{stall:{kind:'repeat'}},agents:['used']});
  requestAdvisor(t);
  return t;
}
const pa={agent:'new',independent:true,runtime:main,main};
const revision=()=>({runtime:{main},handled:{F1:'整数'},revisions:{F1:{kind:'technical'}}});

test('顾问先独立分析再获取历史修订，报告完整才可采纳，证据损坏后降为缺口',()=>{
  const t=stalled();
  assert.equal(advisorInput(t),undefined);
  assert.throws(()=>advisorStep(t,'register',{...pa,agent:'used'}),/不可复用/);
  advisorStep(t,'register',pa);
  const data=advisorInput(t);
  assert.deepEqual(Object.keys(data.conditions[0]).sort(),['evidence','impact','requiredProperty','trigger']);
  assert.ok(!JSON.stringify(data).includes('泄露'));
  assert.throws(()=>advisorStep(t,'final',pa),/先保存/);
  advisorStep(t,'first',{...pa,analysis:'精度丢失'});
  assert.equal(advisorInput(t).attempts[0].fix,'不应提前泄露');
  assert.throws(()=>validateRevision(t,revision()),/先完成/);
  const final={...pa,rootCause:'精度',alternatives:[{solution:'整数',tradeoffs:'需转换'}],
    decisions:[],recommendation:'按分计算',verification:'大整数'};
  assert.throws(()=>advisorStep(t,'final',{...final,decisions:['D1']}),/关联决定/);
  advisorStep(t,'final',final);
  assert.throws(()=>validateRevision(t,revision()),/采纳/);
  const payload={...revision(),advisorResponse:{adopted:true,reason:'保留精度'}};
  validateRevision(t,payload);
  assert.equal(payload.runtime.advisor.role,'PA');
  assert.throws(()=>advisorStep(t,'unavailable','缺失'),/不能替换/);
  artifact(t,t.autoPlan.advisor.final.path,'已损坏');
  advisorStep(t,'unavailable','缺失');
  assert.equal(t.autoPlan.advisor.status,'unavailable');
  assert.throws(()=>validateRevision(t,{...revision(),advisorResponse:{}}),/未经核验/);
});

test('工作区改变作废顾问依据，冲突修订须关联最新答复和旧约束',()=>{
  const t=stalled();
  delete t.issues[0].requiredProperty;
  advisorStep(t,'register',pa);
  invalidateAdvisor(t);
  assert.equal(t.autoPlan.advisor.status,'unavailable');
  assert.deepEqual(revisionQuestion(t,['--issues=F1,F1']),['F1']);
  assert.throws(()=>revisionQuestion(t,['--issues=F2']),/阻塞编号/);
  t.decisions=['旧决定','新选择'];
  t.op.notes=[{answer:{issues:['F1'],decision:'D2'}}];
  const payload={...revision(),checkedDecisions:['D1','D2']};
  assert.throws(()=>validateRevision(t,revision()),/核对/);
  assert.throws(()=>validateRevision(t,payload),/补齐/);
  payload.revisions.F1.requiredProperty='保留精度';
  assert.throws(()=>validateRevision(t,payload),/实际答复/);
  const response=payload.revisions.F1={kind:'conflict',decision:'D2',conflicts:['D2']};
  assert.throws(()=>validateRevision(t,payload),/原需求/);
  response.conflicts=['R1','D1'];
  validateRevision(t,payload);
  assert.equal(payload.advisor.status,'unavailable');
});
