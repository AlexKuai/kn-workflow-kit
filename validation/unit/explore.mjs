import test from 'node:test';
import assert from 'node:assert/strict';
import {task,main,artifact} from './fixture.mjs';
import {authorize,menu} from '../../.agents/kn/scripts/rules.mjs';
import {autoEntry} from '../../.agents/kn/scripts/auto-plan.mjs';
import {ask,answer} from '../../.agents/kn/scripts/questions.mjs';
import {prepareExplore,archiveTopic,planningInput,leaveExplore,consult} from '../../.agents/kn/scripts/explore.mjs';

function sample(state='coded'){
  const t=task(state);
  t.op={action:'explore',input:'确认单机优先',id:'one',notes:[]};
  prepareExplore(t);
  return t;
}
const result=(exploration={},more={})=>({runtime:{main},exploration:{topic:'部署',summary:'本期单机',...exploration},...more});
const change={basis:'input',add:['单机优先']};

test('探索方向与实际采纳可在同一主题分别作答，只有明确采纳的内容移交',()=>{
  const t=sample('plan-pass');
  t.op.input='先了解工具调用';
  const choose=(title,options,value)=>{
    ask(t.op,['text',title,...options],1);
    return answer(t,[t.op.notes.at(-1).question.id,value],2);
  };
  const direction=choose('想先了解什么？',['超时重试','日志留存'],'1');
  assert.equal(t.op.notes.at(-1).note,'想先了解什么？\n用户答复：超时重试');
  const adoption=choose('本期遇到超时如何处理？',['确认停止并提示','继续讨论'],'1');
  const data=result({topic:'工具调用',summary:'已讨论重试。日志保留期限未选。',
    change:{basis:adoption.id,add:['超时即停止并提示']}});
  archiveTopic(t,data);
  assert.deepEqual(data.discussion.notes.filter(n=>n.answer).map(n=>n.answer),[direction,adoption]);
  assert.deepEqual(t.exploration.pending,['超时即停止并提示']);
  assert.deepEqual(t.decisions,[]);
  assert.deepEqual(t.requirements,['精确保存金额']);
  assert.doesNotMatch(planningInput(t,''),/重试|日志/);
});

test('补充检查和概念解释保留未解决的关键缺口，非必需建议不进入规划',()=>{
  const t=sample('plan-pass');
  archiveTopic(t,result({change,gaps:['断网时是否允许写入']}));
  const next=()=>menu({...t,op:null})[0].command;
  t.op.input='先解释离线写入的代价';
  archiveTopic(t,result({topic:'写入冲突',summary:'解释两台设备同时写入的后果。可选增强为冲突预览。'}));
  assert.deepEqual(t.exploration.gaps,['断网时是否允许写入']);
  assert.equal(next(),'$kn-explore');
  t.op.input='确认断网只读';
  archiveTopic(t,result({change:{basis:'input',add:['断网只读']},gaps:[]}));
  t.op.input='全面检查现有方案';
  archiveTopic(t,result({topic:'完整性',summary:'已覆盖断网读取。可选增强为显示缓存大小，未来考虑多端同步。'}));
  assert.equal(next(),'$kn-plan');
  assert.deepEqual(t.exploration.pending,['单机优先','断网只读']);
  assert.deepEqual(t.issues,[]);
  assert.deepEqual(t.decisions,[]);
  assert.doesNotMatch(planningInput(t,''),/缓存大小|预览|多端同步/);
});

test('[探索] 旧任务菜单按待移交内容和关键缺口切换，外改优先，重试不丢失',()=>{
  const t=sample();
  archiveTopic(t,result({change,gaps:['明确容量']}));
  const menuOf=()=>menu({...t,op:null}).map(x=>x.command);
  assert.deepEqual(menuOf(),['$kn-explore','$kn-status','$kn-pause']);
  prepareExplore(t);
  archiveTopic(t,result());
  assert.deepEqual(t.exploration.gaps,['明确容量']);
  archiveTopic(t,result({gaps:[]}));
  assert.deepEqual(menuOf(),['$kn-plan','$kn-auto-plan','$kn-explore','$kn-status','$kn-pause']);
  for(const action of ['plan','auto-plan','explore'])authorize({...t,op:null},action,'');
  assert.throws(()=>authorize({...t,op:null,state:'plan-changed'},'plan',''));
  assert.equal(autoEntry(t,'',{}),'plan');
  assert.match(planningInput(t,'补充'),/单机优先[\s\S]*补充/);
  leaveExplore(t,'plan');
  assert.equal(planningInput(t,'续写'),'续写');
  prepareExplore(t);
  assert.equal(t.exploration.version,2);
  archiveTopic(t,result());
  assert.equal(menuOf()[0],'$kn-review-code');
  leaveExplore(t,'review-code');
  prepareExplore(t);
  assert.equal(t.exploration.version,3);
});

test('探索拒绝伪造答复、非法证据、撤回未知事项与直接写正式决定',()=>{
  const t=sample();
  for(const invalid of [result({topic:''}),result({gaps:'无'}),result({change:{...change,basis:'unknown'}}),
    result({change:{basis:'input',remove:['没有此项']}}),result({sources:[{status:'verified'}]}),
    result({}, {decisions:['不允许']}),result({}, {advisor:{}}),result({}, {runtime:{main,advisor:main}})]){
    assert.throws(()=>archiveTopic(t,invalid));
  }
  t.op.notes.push({answer:{id:'q1',value:'改为离线读取'}});
  archiveTopic(t,result({change}));
  archiveTopic(t,result({change:{basis:['input','q1'],remove:['单机优先'],add:['改为离线读取']}}));
  assert.deepEqual(t.exploration.pending,['改为离线读取']);
  assert.equal(t.exploration.topics,2);
});

test('EA 两阶段独立分析、证据防篡改和不可用降级',()=>{
  const t=sample();
  const row={agent:'ea',main,runtime:main,independent:true,question:'部署形态',facts:['单机']};
  assert.throws(()=>consult(t,'unavailable',''));
  assert.throws(()=>consult(t,'register',{...row,independent:false}));
  t.reviews.push({agents:['retired']});
  assert.throws(()=>consult(t,'register',{...row,agent:'retired'}),/不可复用/);
  consult(t,'register',row);
  assert.throws(()=>consult(t,'final',row));
  assert.throws(()=>consult(t,'first',{agent:'other',analysis:'x'}));
  consult(t,'first',{agent:'ea',analysis:'本地部署'});
  assert.throws(()=>consult(t,'final',{agent:'ea'}));
  consult(t,'final',{agent:'ea',recommendation:'单机',tradeoffs:'资源受限',verification:'负载测试'});
  const data=result({sources:[{source:'容量说明',finding:'单机可承载',status:'verified'}]});
  archiveTopic(t,data);
  assert.equal(data.runtime.advisor.role,'EA');
  assert.throws(()=>consult(t,'unavailable','替换'));
  artifact(t,data.advisor.first.path,'changed');
  assert.throws(()=>archiveTopic(t,result()),/变化/);
  consult(t,'unavailable','证据损坏');
  const gap=result();
  archiveTopic(t,gap);
  assert.equal(gap.advisor.status,'unavailable');
  assert.equal(gap.runtime.advisor.status,'unavailable');
});

test('没有确认依据不能移交，单纯探索保留通过结论与原操作权限',()=>{
  const t=sample('plan-pass');
  t.op.input='';
  assert.throws(()=>archiveTopic(t,result({change})),/引用/);
  assert.throws(()=>archiveTopic(t,result({change:{basis:[],add:['一项']}})),/引用/);
  consult(t,'unavailable','无法启动');
  const data=result();
  archiveTopic(t,data);
  assert.equal(data.runtime.advisor,undefined);
  assert.equal(menu({...t,op:null})[0].command,'$kn-code');
  leaveExplore(t,'code');
  leaveExplore(t,'review-code');
  assert.equal(t.exploration.active,false);
});
