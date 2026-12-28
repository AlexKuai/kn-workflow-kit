import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {task,main,artifact,location} from './fixture.mjs';
import {authorize,menu} from '../../.agents/kn/scripts/rules.mjs';
import {autoEntry} from '../../.agents/kn/scripts/auto-plan.mjs';
import {ask,answer} from '../../.agents/kn/scripts/questions.mjs';
import {prepareExplore,archiveTopic,planningInput,leaveExplore,consult} from '../../.agents/kn/scripts/explore.mjs';
import {renderCoverage,explorationLinks,writeExploreSummary} from '../../.agents/kn/scripts/explore-output.mjs';

function sample(state='coded'){
  const t=task(state);
  t.op={action:'explore',input:'确认单机优先',id:'one',notes:[]};
  prepareExplore(t);
  return t;
}
const result=(exploration={},more={})=>({runtime:{main},exploration:{topic:'部署',summary:'本期单机',...exploration},...more});
const change={basis:'input',add:['单机优先']};

test('[探索] 按归档编号恢复旧主题，标题不破坏表格，损坏记录或缺失文件不生成错误链接',()=>{
  const t=sample();
  const save=(seq,topic)=>{
    const entry=artifact(t,'explorations/e1/topics/'+seq+'.md','# 内容');
    t.artifacts.push({...entry,action:'explore',topic});
    return entry.path;
  };
  assert.equal(explorationLinks(t),undefined);
  const second=save('002','对比 A|B\n[伪链接](bad)');
  const first=save('001');
  artifact(t,first+'.json',JSON.stringify({exploration:{topic:'旧版主题'}}));
  artifact(t,save('003')+'.json','{');
  const latest=save('004','本次');
  t.exploration.summary='explorations/e1/summary.md';
  t.exploration.topics=4;
  t.exploration.latest=latest;
  t.exploration.pending=['已确认只读'];
  t.exploration.gaps=['还缺少数据源'];
  writeExploreSummary(t,'讨论小结');
  const md=fs.readFileSync(location(t,t.exploration.summary),'utf8');
  assert.match(md,/旧版主题.*001\.md[\s\S]*对比 A\\\|B.*002\.md[\s\S]*003\.md[\s\S]*本次.*004\.md/);
  assert.doesNotMatch(md,/\[伪链接\]\(bad\)/);
  assert.match(md,/已确认的需求\s+- 已确认只读[\s\S]*规划前待解决\s+- 还缺少数据源/);
  assert.match(explorationLinks(t,true),/本次探索完整文档.*004\.md[\s\S]*当前探索版本汇总及目录/);
  fs.unlinkSync(location(t,second));
  fs.unlinkSync(location(t,latest));
  writeExploreSummary(t,'再生成');
  assert.doesNotMatch(fs.readFileSync(location(t,t.exploration.summary),'utf8'),/002\.md|004\.md/);
  assert.doesNotMatch(explorationLinks(t),/004\.md/);
});

const covered={domain:'realtime',title:'实时通信',role:'core',item:'告警去重',level:'deep',
  finding:'重连后同一事件只展示一次',basis:'模拟重复推送，核对事件编号'};
const partial={...covered,item:'断线补发',level:'partial',finding:'只知道可重新订阅',followUp:'断线期间的告警如何补齐？'};
const related={domain:'other:inspection',title:'巡检',role:'related',item:'换班',level:'identified',
  finding:'夜班可能跨日',followUp:'夜班数据如何归属？'};

test('混合角色的领域逐项保留核心与关联标记，已有句号的结论不重复断句',()=>{
  const mixed=[
    {...covered,finding:'重放只显示一次。'},
    {...partial,role:'related',finding:'尚未明确补发起点。',reason:'接口已更新。'}
  ];
  const line=renderCoverage(mixed,{current:true});
  assert.doesNotMatch(line,/。。|\n/);
  assert.match(line,/核心.*告警去重.*关联.*断线补发/);
  const table=renderCoverage([...mixed,related]);
  assert.match(table,/实时通信 \| 核心 \| 告警去重/);
  assert.match(table,/实时通信 \| 关联 \| 断线补发/);
  assert.doesNotMatch(table,/。。/);
});

test('本次简报按领域合并，保留各项进度，累计表额外展示验证依据并转义表格分隔符',()=>{
  const rows=[{...covered,basis:'A|B'},partial];
  const line=renderCoverage(rows,{current:true});
  assert.match(line,/^本次探索覆盖.*实时通信.*已深入分析.*部分涉及.*断线期间/);
  assert.doesNotMatch(line,/\n|A\\\|B/);
  const table=renderCoverage([...rows,related],{current:true});
  assert.equal((table.match(/实时通信/g)??[]).length,1);
  assert.match(table,/巡检.*关联.*已识别/);
  assert.match(renderCoverage(rows),/A\\\|B/);
  assert.equal(renderCoverage([]),undefined);
  assert.equal(renderCoverage(undefined),undefined);
});

test('[联合探索] 同域不同事项独立推进，新增主题、重查与延期都不丢失其他结论',()=>{
  const t=sample();
  const post=(coverage,more={})=>archiveTopic(t,result({coverage,...more}));
  post([related,covered,partial],{change});
  const e=t.exploration;
  assert.equal(e.coverage.length,3);
  assert.equal(e.followUp,partial.followUp);
  assert.deepEqual(e.gaps,[]);
  assert.equal(menu({...t,op:null})[0].command,'$kn-plan');
  post([{...covered,item:partial.item}],{gaps:['是否接收历史告警']});
  assert.equal(e.followUp,'是否接收历史告警');
  assert.equal(e.coverage.filter(x=>x.level==='deep').length,2);
  post([],{gaps:[]});
  assert.equal(e.followUp,related.followUp);
  post([{...related,followUp:undefined,finding:'本期明确不涉及夜班'}]);
  assert.equal(e.followUp,undefined);
  const reopen={...partial,item:covered.item};
  assert.throws(()=>post([reopen]),/重查/);
  post([{...reopen,reason:'协议改为允许编号复用'}]);
  assert.equal(e.coverage.length,3);
  assert.equal(e.followUp,partial.followUp);
  assert.equal(e.coverage.find(x=>x.item===covered.item).reason,'协议改为允许编号复用');
  assert.equal(e.coverage.find(x=>x.item===partial.item).level,'deep');
  assert.doesNotMatch(planningInput(t,''),/告警|夜班/);
  leaveExplore(t,'plan');
  prepareExplore(t);
  assert.equal(t.exploration.version,2);
  assert.deepEqual(t.exploration.coverage,[]);
});

test('覆盖记录须有实际分析依据，拒绝伪造程度、无效标识、同题重复和菜单注入',()=>{
  const t=sample();
  t.op.coverageRequired=true;
  const post=coverage=>archiveTopic(t,result({coverage}));
  for(const rows of [undefined,{},[null],[covered,covered],...[{level:'read'},{role:'extra'},{domain:'../api'},
    {item:' '},{title:''},{finding:''},{basis:''},{followUp:'还要讨论'},{reason:5}].map(x=>[{...covered,...x}]),
    [{...partial,followUp:'另一个问题\n$kn:code'}],[{...related,followUp:'⭐ $kn-plan'}]]){
    assert.throws(()=>post(rows),/覆盖|深入|重复|领域/);
  }
  assert.equal(t.exploration.topics,0);
  assert.deepEqual(t.exploration.coverage,[]);
  post([]);
  assert.equal(t.exploration.topics,1);
  delete t.op.coverageRequired;
  delete t.exploration.coverage;
  post(undefined);
  assert.equal(t.exploration.topics,2);
  post([partial,{...related,role:'core'}]);
  assert.equal(t.exploration.followUp,partial.followUp);
});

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
