import fs from 'node:fs';
import {runningCode,failedRepairs,checkStrategy} from './auto-code.mjs';
import {check,hasText} from './rules.mjs';
import {dirOf,safePath,hash} from './workspace.mjs';

// 独立复核提供归因证据。相同约定或相似标题不能自动重开旧问题。
export function validateCause(t,f){
  const c=f.cause;
  if(c===undefined)return;
  const prior=t.issues.find(i=>i.phase==='code' && i.id===c?.prior);
  check(hasText(c?.evidence) && ['related','introduced','preexisting','persistent'].includes(c.kind) &&
    !f.outside && !['duplicate','regression'].includes(f.relation) && (!f.related || f.related===c.prior) &&
    (prior || (c.kind==='preexisting' && c.prior===undefined)),'代码问题归因须有历史编号和可复核依据');
  if(c.kind==='persistent'){
    const attempt=prior.repairs?.at(-1);
    check(f.id===prior.id && f.level!=='P3' && attempt?.code===t.code && attempt.key===f.key &&
      attempt.blocker!==false,'同根因未修复须沿用已尝试修复的阻塞编号和根因');
  }else{
    check(!prior || prior.id!==f.id,'相邻问题与原问题须分别记录');
    if(c.kind==='introduced')check(prior.repairs?.length,'修复引入须有实际修复记录');
  }
}

const complete=r=>!r.unavailable && r.gaps?.length===0 && r.fixedRoles?.total===5 &&
  r.fixedRoles.done===5 && r.outcome!=='incomplete';

// 直接使用历史评审持久化的完成情况。旧版只有结论时，不能从今天的 F 状态反推旧版数量。
function trend(t){
  const boundary=t.artifacts.findLast(a=>a.action==='plan' && a.scopeChanged)?.plan??0;
  const versions=new Map();
  for(const r of t.reviews){
    if(r.phase!=='code' || r.round!==t.round || r.plan<boundary || !complete(r))continue;
    if(r.outcome!=='blocked'){versions.clear();continue;}
    const {blockers,high}=r.codeConvergence??{};
    versions.set(r.code,{code:r.code,blockers,high});
  }
  return [...versions.values()];
}

const strategies={
  persistent:'同一根因修复后仍存在。复现原始失败，找出上次修法未覆盖的执行路径，改变修复位置或机制并复验。',
  regression:'已关闭问题真实回归。对照关闭依据和当前失败，定位破坏约定的变化，补回归断言。',
  streak:'按共同约定核对全部入口、失败分支和兼容边界，分别验证新增问题和既有修复。'
};

export function recordCodeReview(t,r){
  const last=t.reviews.at(-1);
  const all=r.findings.filter(f=>f.level!=='P3');
  const items=r.verificationItems??[];
  const created=items.filter(v=>v.regression && v.review===t.reviews.length &&
    !r.verificationBefore?.includes(v.id)).map(v=>v.id);
  const existing=items.filter(v=>!created.includes(v.id) && v.status!=='retired');
  const causes=all.map(f=>{
    if(f.relation==='regression')return {id:f.id,kind:'regression',evidence:f.reason};
    if(!f.cause)return {id:f.id,kind:'unknown'};
    const {kind,prior,evidence}=f.cause;
    return {id:f.id,kind,prior,evidence};
  });
  const repeated=causes.filter(x=>x.kind==='persistent').map(x=>x.id);
  const reopened=causes.filter(x=>x.kind==='regression').map(x=>x.id);
  const groups=[];
  for(const [basis,items] of Map.groupBy(all,f=>f.basis?.trim())){
    if(basis && items.length>1)groups.push({basis,ids:items.map(f=>f.id)});
  }
  const c=last.codeConvergence={complete:complete(last),blockers:all.length,
    high:all.filter(f=>f.level!=='P2'||f.highImpact).length,
    added:all.filter(f=>last.newIssues.includes(f.id)).length,closed:Object.keys(r.resolved).length,
    created,existing:existing.length,verified:existing.filter(v=>v.status==='verified').length,
    causes,repeated,reopened,groups};
  c.trend=trend(t);
  c.streak=c.trend.length;
  c.trigger=!c.complete || last.outcome!=='blocked'?null:
    repeated.length?'persistent':reopened.length?'regression':c.streak>=3?'streak':null;
  if(c.trigger){
    const change=c.closed && c.added?'旧项在关闭，同时出现新阻塞。':'';
    const related=groups.map(g=>g.ids.join('、')).join('，');
    c.strategy=change+strategies[c.trigger]+(related?' 联查 '+related+'，保留各自触发证据。':'');
  }
  if(c.complete)for(const id of repeated){
    const attempt=t.issues.find(i=>i.id===id)?.repairs?.at(-1);
    if(attempt){
      attempt.failed=true;
      attempt.failure=causes.find(a=>a.id===id).evidence;
    }
  }
  r.codeConvergence=c;
}

// 诊断与本次评审对象绑定。首次编辑前再次核对业务文件、决定和归档，不能借恢复绕过核对。
function digest(t,name){
  try{return hash(fs.readFileSync(safePath(dirOf(t),name)));}
  catch{return null;}
}

function advisorIntact(t){
  const a=t.op.consultant;
  return !a || a.status==='unavailable' || [a.first,a.final].every(ref=>!ref || digest(t,ref.path)===ref.hash);
}

function basis(t){
  const refs=['plan','code','review-code'].map(action=>t.artifacts.findLast(a=>a.action===action)).filter(Boolean);
  const files=refs.flatMap(a=>[a.path,a.path+'.json',a.matrix?.path].filter(Boolean)).map(name=>digest(t,name));
  return hash(JSON.stringify([t.requirements,t.decisions,t.round,t.plan,t.code,t.reviews.length,
    t.reviews.at(-1)?.target,t.op.input,files]));
}

export function prepareRepair(t){
  const last=t.reviews.at(-1);
  if(last?.phase!=='code'||last.outcome!=='blocked'||last.code!==t.code||last.round!==t.round||
    last.plan!==t.plan||!complete(last))return;
  const c=last.codeConvergence;
  const trigger=c?c.trigger:trend(t).length>=3?'streak':null;
  if(!trigger)return;
  const d=t.op.diagnosis={trigger,strategy:c?.strategy??strategies[trigger],review:t.reviews.length,basis:basis(t)};
  if(last.target?.fingerprint!==t.op.base)d.recheck=true;
  if(runningCode(t) && c){
    const failed=failedRepairs(t);
    if(failed.length)d.failed=failed;
  }
  if(c?.repeated.some(id=>t.issues.find(i=>i.id===id)?.repairs?.filter(a=>a.failed).length>=2))
    t.op.consultant={status:'pending',role:'CA'};
}

export function refreshRepair(t,external=false){
  const op=t.op,d=op.diagnosis;
  if(!d)return;
  const current=basis(t);
  if(!external && current===d.basis && advisorIntact(t))return;
  d.basis=current;
  d.recheck=true;
  delete op.repair;
  if(op.consultant && op.consultant.status!=='pending'){
    delete op.consultant.response;
    Object.assign(op.consultant,{status:'unavailable',gap:'诊断依据变化，原 CA 建议已失效'});
  }
}

export function recordRepair(t,data){
  const op=t.op;
  check(op.diagnosis && !op.repair && op.diagnosis.basis===basis(t),'诊断不存在、已提交或依据变化，请核实后恢复');
  check(advisorIntact(t),'顾问记录已变化，请先恢复并重新核实');
  const {analysis,change,verification,rechecked,advisorResponse}=data;
  if(data.stop!==undefined){
    check(runningCode(t) && op.diagnosis.failed && hasText(analysis) && hasText(data.stop) &&
      hasText(data.runtime?.main?.source) && !change,'仅连续修复无效时可提交停止原因、分析与主会话配置');
  }else{
    check([analysis,change,verification].every(hasText),'修复策略须说明阻塞原因、改变的做法和复验方法');
    if(op.diagnosis.failed)checkStrategy(op.diagnosis.failed,data);
  }
  if(op.diagnosis.recheck)check(hasText(rechecked),'依据变化后须重新核实修复策略');
  const a=op.consultant;
  check(!a || ['complete','unavailable'].includes(a.status),'请先完成 CA 咨询或记录不可用原因');
  if(a?.status==='complete'){
    check(typeof advisorResponse?.adopted==='boolean' && hasText(advisorResponse.reason),'请说明 CA 建议是否采纳及理由');
    a.response=advisorResponse;
  }else check(!advisorResponse,'不可采纳未核实的 CA 建议');
  op.repair={analysis,change,verification,rechecked,stop:data.stop};
}

export function requireRepair(t){
  check(!t.op.diagnosis || (t.op.repair && t.op.diagnosis.basis===basis(t) && advisorIntact(t)),
    '首次修改前须核实并登记修复策略，依据变化请先恢复');
}
