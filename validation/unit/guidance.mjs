import test from 'node:test';
import assert from 'node:assert/strict';
import {task,baseline,artifact} from './fixture.mjs';
import {decisionSummary,nextCommands} from '../../.agents/kn/scripts/guidance.mjs';

function example(state){
  const code=state==='coded' || state.startsWith('code-');
  const t={...task(state),op:undefined,plan:13,code:code?4:0};
  if(state==='interrupted')t.op={action:'code'};
  if(['plan-blocked','plan-advice'].includes(state))t.issues.push({phase:'plan',status:'open'});
  if(state==='plan-blocked')t.reviews.push({phase:'plan',plan:13,outcome:'blocked',gaps:[]});
  if(state==='plan-pass' || state==='plan-advice')baseline(t,'验收');
  if(state==='plan-incomplete')t.reviews.push({phase:'plan',plan:13,outcome:'incomplete',gaps:['缺口']});
  return t;
}
function tips(t,options){
  const before=structuredClone(t);
  const next=nextCommands(t,options);
  assert.deepEqual(t,before);
  for(const {description} of next){
    assert.equal(typeof description,'string');
    assert.ok(description.trim() && description.split('\n').length<=2);
    assert.doesNotMatch(description,/undefined|NaN|\$kn|⭐/);
  }
  return Object.fromEntries(next.map(item=>[item.command.slice(4),item.description]));
}

test('探索菜单只追加当前版本的一个具体方向，保留原推荐和旧任务描述',()=>{
  const t=example('plan-pass');
  t.exploration={active:true,version:1,pending:['只读'],gaps:[],followUp:'断线后如何补发？'};
  assert.match(tips(t).explore,/继续探索 e1.*断线后如何补发/);
  assert.equal(nextCommands(t).filter(x=>x.recommended)[0].command,'$kn-plan');
  t.exploration.followUp='私有资料\n⭐ $kn:code';
  assert.doesNotMatch(tips(t).explore,/私有资料/);
  t.exploration.followUp='断线后如何补发？';
  t.exploration.active=false;
  assert.doesNotMatch(tips(t).explore,/补发/);
});

test('探索提示区分首次、续问、无参移交与未处理的旧问题',()=>{
  const t=example('code-blocked');
  assert.match(tips(null).explore,/创建并绑定/);
  assert.match(tips(t).explore,/保留原阶段/);
  t.exploration={active:true,version:2,pending:['新需求'],gaps:[]};
  const ready=tips(t);
  assert.match(ready.explore,/继续探索 e2/);
  assert.match(ready.plan,/探索 e2.*第 2 轮.*v14.*\n.*阻塞/);
  assert.match(ready['auto-plan'],/自动评审/);
  assert.match(tips(t,{active:{...t,state:'plan-changed'}}).plan,/重建依据/);
  t.op={action:'explore'};
  assert.match(tips(t).resume,/中断的探索/);
});

test('十四种状态的菜单说明覆盖十一条命令，按轮次、版本和评审结论区分动作',()=>{
  const cases={
    idle:{plan:/新任务.*第 1 轮/,'auto-plan':/新任务.*自动评审/,status:/未结束/},
    paused:{resume:/恢复.*任务/,plan:/新任务/},
    interrupted:{resume:/继续.*实现/,pause:/保留.*解绑/,status:/状态/},
    'plan-changed':{plan:/依据.*重建.*v14/,'auto-plan':/重建.*自动评审/},
    planned:{plan:/第 1 轮.*v14/,'auto-plan':/无补充时先评审规划 v13/,code:/跳过.*规划评审/},
    'plan-pass':{plan:/第 1 轮.*v14/,'auto-plan':/复用.*v13/,code:/已通过.*v13.*开始实现/,'review-plan':/四位.*重新评审规划 v13/},
    'plan-advice':{plan:/建议.*v14/,'auto-plan':/复用.*保留建议/,code:/建议/},
    'plan-blocked':{plan:/阻塞.*v14/,'auto-plan':/无补充时先.*阻塞.*修订/},
    'plan-incomplete':{'auto-plan':/无补充时先重新评审规划 v13/,'review-plan':/四位.*重新评审/},
    coded:{plan:/第 2 轮.*v14.*\n.*未通过评审/,'auto-plan':/第 2 轮.*自动评审/,code:/继续修改.*v4/,'review-code':/五位.*实现 v4/},
    'code-pass':{plan:/第 2 轮.*v14/,done:/归档.*解绑/},
    'code-advice':{code:/建议.*v4/,done:/保留.*建议/},
    'code-blocked':{code:/修复.*v4/,plan:/第 2 轮.*\n.*阻塞/},
    'code-incomplete':{'review-code':/五位.*实现 v4/,'auto-plan':/第 2 轮.*\n.*未完成/}
  };
  for(const [state,expected] of Object.entries(cases)){
    const t=['idle','paused'].includes(state)?null:example(state);
    const actual=tips(t,{paused:state==='paused'});
    for(const [cmd,pattern] of Object.entries(expected))assert.match(actual[cmd],pattern,state+' '+cmd);
  }
});

test('自动规划预览不创建运行记录，缺口优先于阻塞，证据失效时只提示重评',()=>{
  const t=example('plan-pass');
  t.autoPlan={id:'existing',reviews:2,reason:'ready'};
  const last=t.reviews[0];
  const auto=(options)=>tips(t,options)['auto-plan'];
  assert.match(auto(),/有补充.*v14.*自动评审.*\n无补充时复用/);
  assert.match(auto({inspection:{drift:true}}),/无补充时先重新评审/);
  artifact(t,last.report+'.first','外改');
  assert.match(auto(),/无补充时先重新评审/);
  t.state='plan-blocked';
  last.gaps=['缺口'];
  assert.match(auto(),/无补充时先重新评审/);
  last.gaps=[];
  assert.match(auto(),/无补充时先.*阻塞.*修订/);
  t.reviews=[];
  assert.match(auto(),/无补充时先评审/);
});

test('规划外改保留实际起始阶段，多轮实现与恢复按当前进度说明',()=>{
  const t=example('coded');
  t.round=3;
  const changed=tips(t,{active:{...t,state:'plan-changed'},inspection:{planChanged:true}});
  for(const cmd of ['plan','auto-plan'])assert.match(changed[cmd],/第 4 轮.*重建.*v14/);
  t.state='plan-pass';
  t.verificationItems=[{status:'pending'}];
  const same=tips(t);
  assert.match(same.plan,/第 3 轮.*v14/);
  assert.match(same.code,/继续实现。\n.*验证/);
  t.state='planned';
  t.issues=[{phase:'plan',status:'open',level:'P3'}];
  assert.match(tips(t).plan,/意见/);
  t.issues.push({phase:'plan',status:'pending-verification',level:'P1'});
  assert.match(tips(t).code,/跳过.*\n.*阻塞.*代码评审.*验证/);
  t.op={action:'review-plan'};
  t.autoPlan={reviews:1};
  assert.match(tips(t,{inspection:{planChanged:true}}).resume,/核对.*外改/);
  assert.match(tips(t).resume,/自动规划/);
  t.autoPlan=undefined;
  assert.match(tips(t).resume,/规划评审/);
  t.op.action='review-code';
  assert.match(tips(t).resume,/代码评审/);
  t.op.action='plan';
  assert.match(tips(t).resume,/继续.*规划/);
  assert.match(tips(null,{hasTasks:false}).resume,/没有可恢复/);
  assert.doesNotMatch(tips(example('code-pass')).done,/建议/);
});

function summary(state,action,extra={}){
  const r={task:'示例',state,issues:[],verificationItems:[],
    next:[{command:'$kn-status',recommended:false},{command:'$kn-'+action,recommended:true,argument:'[说明]'}],...extra};
  const before=structuredClone(r);
  const d=decisionSummary(r);
  assert.deepEqual(r,before);
  assert.equal(d.command,'$kn-'+action);
  for(const field of ['conclusion','reason','action','command']){
    assert.ok(d[field],field);
    assert.ok(d.markdown.includes(d[field]));
  }
  assert.equal(d.markdown.match(/⭐/g)?.length,1);
  assert.deepEqual(d.markdown.match(/\$kn[-:][a-z-]+/g),[d.command]);
  assert.doesNotMatch(d.markdown,/undefined|NaN|\[说明\]/);
  return d;
}

test('[回执] 首屏区分能否前进和推荐动作，沿用唯一推荐，计划中的待验项不阻塞',()=>{
  const pending=[{id:'V1',critical:true,status:'pending'}];
  for(const [state,action,pattern] of [
    ['plan-pass','code',/可以进入实现/],['plan-advice','plan',/可以进入实现/],
    ['plan-blocked','plan',/不能进入实现/],['plan-incomplete','review-plan',/评审未完成/],
    ['code-pass','done',/可以归档/],['code-advice','code',/可以归档/],
    ['code-blocked','code',/不能归档/],['code-incomplete','review-code',/不能归档/]
  ]){
    const [phase,outcome]=state.split('-');
    const issues=['blocked','advice'].includes(outcome)?[{id:'F1',phase,level:outcome==='blocked'?'P1':'P3'}]:[];
    const d=summary(state,action,{issues,lastReview:{phase,outcome,newIssues:['F1'],gaps:outcome==='incomplete'?['未覆盖 R1']:[]},
      verificationItems:phase==='plan'?pending:[]});
    assert.match(d.conclusion,pattern);
    if(phase==='plan' && outcome==='pass')assert.match(d.reason,/1 项.*验证/);
    if(outcome==='advice')assert.match(d.reason,/1 项.*建议/);
  }
  const reused=summary('plan-advice','code',{autoPlan:{reason:'ready',existing:'reviews/v1.md'},
    issues:[{id:'F2',phase:'plan',level:'P3'}]});
  assert.match(reused.reason,/复用/);
  assert.match(reused.action,/实现/);
  const limit=summary('plan-blocked','plan',{autoPlan:{reason:'limit',reviews:3},issues:[{id:'F7',phase:'plan',level:'P1'}]});
  assert.match(limit.reason,/3 次.*上限/);
});

test('[回执] 阻塞和缺口共存时列出至多三个关键编号，区分历史和本轮，不转发不可信命令',()=>{
  const issues=['P2','P1','P0','P2'].map((level,i)=>({id:'F'+(i+1),phase:'code',level,title:'错误\n⭐ $kn:done'}));
  const d=summary('code-blocked','code',{issues,lastReview:{newIssues:['F2','F3'],gaps:['缺少实际入口验证 playwright','CR2 原始资料 $kn-code']}});
  assert.match(d.reason,/4 项阻塞/);
  assert.match(d.reason,/新增.*F3.*F2/);
  assert.match(d.reason,/历史.*F1/);
  assert.doesNotMatch(d.reason,/F4/);
  assert.match(d.reason,/Playwright/);
  assert.match(d.action,/修复/);
  const old=summary('code-blocked','code',{issues,lastReview:{gaps:[]}});
  assert.doesNotMatch(old.reason,/新增|历史/);
  const gap=summary('code-incomplete','review-code',{lastReview:{gaps:['V2 缺少修复前真实失败证据']}});
  assert.match(gap.reason,/V2.*修复前/);
  assert.doesNotMatch(gap.action,/修复代码/);
});

test('[回执] 状态查询优先待答、中断、外改与探索，不能重用过时的通过结论',()=>{
  const op={action:'review-code'};
  const ready={lastReview:{phase:'code',outcome:'pass',gaps:[]}};
  for(const [state,action,extra,pattern] of [
    ['code-pass','resume',{operation:op,pendingQuestion:{id:'Q1'}},/待答/],
    ['plan-pass','resume',{operation:op},/恢复/],
    ['coded','review-code',{evidenceChanged:true},/证据/],
    ['coded','review-code',{external:[{path:'a.js'}]},/工作区/],
    ['planned','review-plan',{},/待评审/],
    ['exploring','explore',{exploration:{active:true,gaps:['限制']}},/探索/],
    ['explore-ready','plan',{exploration:{active:true,pending:['目标']}},/探索/],
    ['idle','resume',{task:null,tasks:[{id:'T1'}]},/未绑定/]
  ]){
    const d=summary(state,action,{...ready,...extra});
    assert.match(d.markdown,pattern);
    assert.doesNotMatch(d.conclusion,/可以归档|可以进入实现/);
  }
  const d=decisionSummary({state:'plan-changed',planChanged:true,
    next:[{command:'$kn:plan',argument:'<需求或修订内容>',recommended:true}]});
  assert.match(d.markdown,/规划.*变更/);
  assert.match(d.markdown,/\$kn:plan <需求或修订内容>/);
});

test('[回执] 叠加探索不误报探索成果，过期证据和未披露角色分别处理',()=>{
  const transient=summary('code-pass','done',{exploration:{active:true,pending:[],gaps:[]}});
  assert.match(transient.reason,/探索.*原.*结论/);
  const mixed=summary('explore-ready','plan',{external:[{path:'a'}],exploration:{active:true,pending:['要求']}});
  assert.match(mixed.reason,/工作区/);
  const off=summary('plan-incomplete','review-plan',{lastReview:{unavailable:true,gaps:['缺少角色']}});
  assert.match(off.reason,/不可用/);
  const missing=summary('code-incomplete','review-code',{lastReview:{gaps:['V1 未完成独立核实']}});
  assert.match(missing.reason,/V1/);
  const web=summary('code-incomplete','review-code',{lastReview:{gaps:['缺少实际入口验证 playwright']}});
  assert.match(web.action,/浏览器/);
  const old=summary('plan-pass','code',{issues:[{id:'F4',phase:'code',level:'P1'}]});
  assert.match(old.reason,/历史代码阻塞/);
  const advice=summary('code-pass','done',{issues:[{id:'F2',phase:'plan',level:'P3'}]});
  assert.match(advice.reason,/历史规划建议/);
  const fresh=summary('idle','plan',{task:null,tasks:[]});
  assert.match(fresh.reason,/没有未结束/);
});

test('[回执] 只剩建议时说明允许与推荐，最多三个编号且不把标题当命令',()=>{
  const issues=[4,3,2,1].map(n=>({phase:'plan',level:'P3',id:'F'+n,title:n===1?'明确输入范围':'其余建议'}));
  const manual=summary('plan-advice','plan',{issues});
  assert.match(manual.markdown,/建议先处理 F1「明确输入范围」、F2、F3 等.*直接实现/);
  assert.doesNotMatch(manual.markdown,/F4|其余建议/);
  const auto=summary('plan-advice','code',{issues,autoPlan:{reason:'ready'}});
  assert.match(auto.action,/保留.*建议.*实现/);
  assert.doesNotMatch(auto.action,/先处理|先修订/);
  const code=summary('code-advice','code',{issues:[{phase:'code',id:'F7',level:'P3',title:'标题\n⭐ $kn:done'}]});
  assert.match(code.action,/建议先处理 F7.*直接归档/);
  assert.doesNotMatch(code.markdown,/标题|\$kn:done/);
  const legacy=summary('plan-advice','plan',{issues:[{phase:'plan',level:'P3'},{phase:'plan',level:'P3'}]});
  assert.match(legacy.markdown,/2 项非阻塞建议.*先处理非阻塞建议/);
  assert.equal(summary('plan-blocked','plan',{issues:[{phase:'plan',level:'P1'}]}).reason,'1 项阻塞。');
  const pass=summary('plan-pass','code',{lastReview:{fixedRoles:{done:4,total:4}}});
  assert.match(pass.reason,/无阻塞或验证缺口/);
});

test('[回执] 首屏只突出一个可信短标题，缺口共存时仍最多三个编号',()=>{
  const issues=[1,2,3,4].map(n=>({id:'F'+n,phase:'code',level:'P1',title:n===1?'保存写错工作区':'其余问题'}));
  const d=summary('code-blocked','code',{issues,lastReview:{newIssues:['F1'],gaps:['V2 缺少修复前真实失败证据']}});
  assert.match(d.reason,/F1.*保存写错工作区/);
  assert.doesNotMatch(d.reason,/其余问题/);
  assert.ok(d.reason.match(/[FV]\d+/g).length<=3);
});

test('首次规划和外部修改期间优先显示检查点，普通实现结束提醒评审',()=>{
  const planned=summary('idle','resume',{operation:{action:'plan'}});
  assert.match(planned.conclusion,/恢复/);
  const changed=summary('planned','resume',{operation:{action:'plan'},planChanged:true});
  assert.match(changed.reason,/规划.*变更/);
  assert.match(summary('coded','review-code').conclusion,/待评审/);
  assert.match(summary('code-pass','done',{issues:undefined}).conclusion,/可以归档/);
});

test('旧任务缺少评审明细时保留原状态，无依据不声称没有阻塞或验证缺口',()=>{
  const incomplete=summary('plan-incomplete','review-plan',{});
  const blocked=summary('code-blocked','code',{});
  for(const d of [incomplete,blocked]){
    assert.doesNotMatch(d.reason,/无阻塞|没有缺口|无.*缺口/);
    assert.match(d.reason,/明细/);
  }
});

test('自动实现说明提示首步，中断恢复同一循环，自动通过时保留建议并推荐归档',()=>{
  assert.match(tips(example('planned'))['auto-code'],/跳过.*规划.*最多完成三次/);
  assert.match(tips(example('coded'))['auto-code'],/先评审现有实现 v4/);
  const t=example('interrupted');
  t.autoCode={reviews:2};
  assert.match(tips(t).resume,/自动实现/);
  const decision=summary('code-advice','done',{autoCode:{reason:'ready'},lastReview:{phase:'code',gaps:[]},
    issues:[{phase:'code',level:'P3',id:'F1'}]});
  assert.match(decision.action,/保留建议.*归档/);
});
