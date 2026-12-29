import {check,hasText} from './rules.mjs';
import {rootOf} from './convergence.mjs';
import {hash} from './workspace.mjs';
import {compatible,record,load} from './panel.mjs';
import {requireAnswered} from './questions.mjs';
import {reported} from './runtime.mjs';
import {threadWindow} from './threads.mjs';

const blockers=t=>t.issues.filter(i=>i.phase==='plan' && i.level!=='P3' && i.status!=='closed');
const current=t=>t.op?.action==='code'?t.op.consultant:
  t.op?.action==='plan' && t.autoPlan?.advisor?.plan===t.plan?t.autoPlan.advisor:null;
const decision=(t,d)=>typeof d==='string' && /^D[1-9]\d*$/.test(d) && Number(d.slice(1))<=t.decisions.length;

export function requestAdvisor(t){
  const run=t.autoPlan;
  const stall=t.reviews.at(-1)?.convergence?.stall;
  if(run.contract===2 && stall && !run.advisor)
    run.advisor={status:'pending',plan:t.plan,stall};
}

// 仅将 advisorInput 作为交付材料。候选方案和失败历史在独立报告保存后才可交付。
export function advisorInput(t){
  const a=current(t);
  if(!a)return;
  if(a.role==='CA'){
    const issues=t.issues.filter(i=>i.phase==='code' && i.status!=='closed' && i.level!=='P3');
    if(a.status==='registered')return {requirements:t.requirements,decisions:t.decisions,
      conditions:issues.map(({basis,trigger,location,evidence,impact})=>({basis,trigger,location,evidence,impact}))};
    if(a.status==='first')return {attempts:issues.map(({id,mechanism,repairs,fix})=>({id,mechanism,repairs,fix}))};
    return;
  }
  if(a.status==='registered'){
    const conditions=blockers(t).map(({requiredProperty,trigger,evidence,impact})=>({requiredProperty,trigger,evidence,impact}));
    return {requirements:t.requirements,decisions:t.decisions,conditions};
  }
  if(a.status==='first'){
    const roots=new Set(blockers(t).map(i=>rootOf(t.issues,i)??i.id));
    const attempts=t.issues.filter(i=>roots.has(rootOf(t.issues,i)??i.id))
      .flatMap(({attempts=[],requiredProperty,fix,response})=>[...attempts,{requiredProperty,fix,response}]);
    return {attempts};
  }
}

export function advisorStep(t,stage,data){
  if(t.op.action==='code' && t.op.diagnosis && !t.op.repair && !t.op.consultant &&
    (stage==='register'||stage==='unavailable'))t.op.consultant={role:'CA',status:'pending'};
  const a=current(t);
  const role=a?.role??'PA';
  check(a && !t.op.repair && a.status!=='unavailable','当前没有待处理的 '+role+' 步骤');
  if(a.status==='complete'){
    let intact=true;
    try{load(t,a.first);load(t,a.final);}catch{intact=false;}
    check(stage==='unavailable' && !intact,'不能替换或丢弃已完成的 '+role+' 报告');
  }
  requireAnswered(t.op);
  if(stage==='unavailable'){
    check(hasText(data),'必须记录 '+role+' 缺口');
    a.status='unavailable';
    a.gap=data;
    return;
  }
  const {agent,independent,runtime,main}=data;
  if(stage==='register'){
    check(a.status==='pending' && independent===true && hasText(agent) && agent===agent.trim(),'必须新建一位独立 '+role);
    const used=t.reviewAgents??=[];
    check(hash(agent)!==t.owner && !used.includes(agent) &&
      !t.reviews.some(r=>r.agent===agent || r.agents?.includes(agent)),role+' 不可复用主会话或评审者');
    compatible([main,runtime]);
    used.push(agent);
    Object.assign(a,{agent,main:reported(main),runtime:reported(runtime),threadWindow:threadWindow(t.op),
      status:'registered',folder:'evidence/'+t.op.id});
    return;
  }
  check(agent && agent===a.agent,role+' 身份不符');
  if(stage==='first'){
    check(a.status==='registered' && hasText(data.analysis),'先登记 '+role+' 并提交独立分析');
    a.first=record(t,a,{role,agent,analysis:data.analysis},stage);
    a.status='first';
    return;
  }
  check(stage==='final' && a.status==='first','须先保存 '+role+' 独立分析');
  load(t,a.first);
  const {rootCause,alternatives,decisions,recommendation,verification}=data;
  check([rootCause,recommendation,verification].every(hasText) && Array.isArray(alternatives) && alternatives.length &&
    alternatives.every(v=>hasText(v?.solution) && hasText(v?.tradeoffs)) &&
    Array.isArray(decisions) && decisions.every(d=>decision(t,d)),'须列出根因、替代设计与取舍、关联决定、推荐和验证方法');
  a.final=record(t,a,{role,agent,rootCause,alternatives,decisions,recommendation,verification},stage);
  a.status='complete';
}

export function archiveRepair(t,data){
  check(!['advisor','advisorResponse','repair','diagnosis'].some(k=>Object.hasOwn(data,k)) &&
    !Object.hasOwn(data.runtime,'advisor'),'修复策略和顾问记录须由独立步骤生成');
  const {repair,diagnosis,consultant:a}=t.op;
  if(!diagnosis)return;
  check(!data.decisions?.length,'修复策略相关决定须先通过问答记录');
  Object.assign(data,{repair,diagnosis});
  if(!a)return;
  if(a.status==='complete'){
    compatible([data.runtime.main,a.main,a.runtime]);
    load(t,a.first);
    load(t,a.final);
  }
  data.advisor=a;
  if(a.agent)data.runtime.advisor={...reported(a.runtime),role:'CA',agent:a.agent,status:a.status,threadWindow:a.threadWindow};
}

export function invalidateAdvisor(t){
  const a=current(t);
  if(!a || a.status==='unavailable')return;
  if(a.status==='pending')return;
  a.status='unavailable';
  a.gap='工作区已变化，原 PA 依据失效';
}

// 对照已登记的决定及原始问答。自然语言是否真正兼容仍须由独立评审者验证。
export function validateRevision(t,data){
  check(!Object.hasOwn(data,'advisor') && !Object.hasOwn(data.runtime,'advisor'),'顾问记录只能由已登记的 PA 步骤生成');
  if(t.autoPlan?.contract!==2)return;
  check(!Object.hasOwn(data,'advisorResponse') || current(t)?.status==='complete','不能采纳未经核验的 PA 报告');
  const open=blockers(t);
  if(!open.length)return;
  check(!data.decisions?.length,'自动修订的新增决定须通过问答记录');
  const checked=data.checkedDecisions??[];
  check(Array.isArray(checked) && checked.every(d=>decision(t,d)) &&
    t.decisions.every((_,i)=>checked.includes('D'+(i+1))),'自动修订前须逐项核对全部已确认决定');
  for(const i of open){
    const r=data.revisions?.[i.id];
    check(hasText(data.handled?.[i.id]) && ['technical','equivalent','choice','conflict'].includes(r?.kind),
      '自动修订须逐项给出依据和决策分类 '+i.id);
    if(!i.requiredProperty){
      check(hasText(r.requiredProperty),'请根据旧问题原始证据补齐必须满足的条件 '+i.id);
      i.requiredProperty=r.requiredProperty;
    }
    const answer=t.op.notes.findLast(n=>n.answer?.issues?.includes(i.id))?.answer;
    if(answer || ['choice','conflict'].includes(r.kind)){
      check(answer && ['choice','conflict'].includes(r.kind) && r.decision===answer.decision,
        '取舍或冲突须引用该问题最新的实际答复 '+i.id);
    }else check(r.decision===undefined,'技术或等价修订不应指定新决定');
    if(r.kind==='conflict'){
      check(Array.isArray(r.conflicts) && r.conflicts.length && r.conflicts.every(ref=>
        (decision(t,ref) && Number(ref.slice(1))<Number(r.decision.slice(1))) ||
        (typeof ref==='string' && /^R[1-9]\d*$/.test(ref) && Number(ref.slice(1))<=t.requirements.length)),
        '冲突须引用被影响的原需求或决定 '+i.id);
    }else check(r.conflicts===undefined,'涉及原有约束冲突须先确认并标记 conflict');
  }
  const a=current(t);
  if(!a)return;
  check(['complete','unavailable'].includes(a.status),'请先完成独立规划分析，无法执行时登记 PA 缺口');
  if(a.status==='complete'){
    compatible([data.runtime.main,a.main,a.runtime]);
    load(t,a.first);
    load(t,a.final);
    const response=data.advisorResponse;
    check(typeof response?.adopted==='boolean' && hasText(response.reason),'请记录 PA 建议是否采纳及理由');
    a.response=response;
  }
  if(a.agent)data.runtime.advisor={...reported(a.runtime),role:'PA',agent:a.agent,status:a.status,threadWindow:a.threadWindow};
  data.advisor=a;
}

export function revisionQuestion(t,args){
  if(!args[0]?.startsWith('--issues='))return;
  const ids=[...new Set(args.shift().slice(9).split(','))];
  check(t.autoPlan?.contract===2 && t.op.action==='plan' && ids.every(id=>blockers(t).some(i=>i.id===id)),
    '请关联本次自动修订的阻塞编号');
  return ids;
}
