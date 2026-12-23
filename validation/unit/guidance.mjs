import test from 'node:test';
import assert from 'node:assert/strict';
import {task,baseline,artifact} from './fixture.mjs';
import {nextCommands} from '../../.agents/kn/scripts/guidance.mjs';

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

test('十四种状态的菜单说明覆盖十条命令，按轮次、版本和评审结论区分动作',()=>{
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
