import fs from 'node:fs';
import {check,hasText} from './rules.mjs';
import {dirOf,hash,safePath} from './workspace.mjs';

const snapshot=(t,a)=>{
  const body=fs.readFileSync(safePath(dirOf(t),a.path),'utf8');
  check(hash(body)===a.hash,'快照已变化');
  return body;
};
// 标题路径或块顺序变化时不推定等价。比较原文，P 编号只计非空行。
function sections(body){
  const blocks=[],stack=[];
  let n=0,fence;
  for(const text of body.split(/\r?\n/)){
    const heading=!fence && /^ {0,3}(#{1,6})\s+/.exec(text);
    const mark=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if(mark){
      if(!fence)fence=mark[1];
      else if(mark[1].startsWith(fence) && !mark[2].trim())fence=null;
    }
    if(heading){
      stack.length=heading[1].length-1;
      stack.push(text);
    }
    if(heading || !blocks.length)blocks.push({heading:stack.join(' / '),start:n+1,lines:[]});
    blocks.at(-1).lines.push(text);
    if(text.trim())n++;
  }
  return blocks;
}

// 已继承的覆盖可能跨越多轮。沿实际引用回溯，任一依据失效均不可沿用。
export function validateBaseline(t,last){
  const seen=new Set();
  while(last){
    check(last.coverageHash && !seen.has(last.report),'无可靠评审基线');
    seen.add(last.report);
    const plan=t.artifacts.find(a=>a.action==='plan' && a.plan===last.plan);
    snapshot(t,plan);
    if(plan.matrix)snapshot(t,plan.matrix);
    snapshot(t,t.artifacts.find(a=>a.path===last.report && a.plan===last.plan));
    const proof=fs.readFileSync(safePath(dirOf(t),last.report+'.json'));
    check(hash(proof)===last.coverageHash,'历史覆盖证据已变更');
    const {members,planning}=JSON.parse(proof).review;
    for(const member of Object.values(members)){
      snapshot(t,member.first);
      snapshot(t,member.final);
    }
    if(!Object.keys(planning.carry).length)return;
    last=t.reviews.find(r=>r.report===planning.baseReport);
  }
  check(false,'缺少历史覆盖来源');
}

export function planningScope(t,body){
  // 历史仅供复核阶段。旧任务没有稳定 key 时也保留位置、影响和关闭依据供人工比对。
  const history=t.issues.filter(i=>i.phase==='plan' && i.status==='closed')
    .map(({id,key,location,impact,proof})=>({id,key,location,impact,proof}));
  const full=reason=>({mode:'full',reason,history,carry:{}});
  const last=t.reviews.findLast(r=>r.phase==='plan' && r.round===t.round &&
    !r.gaps?.length && r.outcome!=='incomplete');
  if(!last)return full('本轮尚无完整评审');
  if(/全面|全量|完整重评|完整评审|full review/i.test(t.op.input))return full('用户要求全审');
  const plans=t.artifacts.filter(a=>a.action==='plan');
  if(plans.some(a=>a.plan>last.plan && a.scopeChanged))return full('需求或范围发生实质变化');
  try{
    const base=plans.find(a=>a.plan===last.plan);
    validateBaseline(t,last);
    const before=sections(snapshot(t,base)),after=sections(body);
    const carry={},changes=[];
    for(let i=0;i<Math.max(before.length,after.length);i++){
      const a=before[i],b=after[i];
      if(a && b && a.heading===b.heading && JSON.stringify(a.lines)===JSON.stringify(b.lines)){
        b.lines.filter(hasText).forEach((_,j)=>carry['P'+(b.start+j)]='P'+(a.start+j));
      }else changes.push({previous:a,current:b});
    }
    const previousMatrix=base.matrix?snapshot(t,base.matrix):undefined;
    return {mode:'focused',basePlan:last.plan,baseReport:last.report,history,changes,carry,
      ...(base.matrix?.hash!==plans.at(-1).matrix?.hash?{previousMatrix}:{})};
  }catch{
    return full('缺少完整快照或可信覆盖依据');
  }
}

export function validatePlanFinding(t,p,f){
  const related=t.issues.find(i=>i.phase==='plan' && i.id===f.related);
  if(f.relation!=null || f.related!=null){
    check(related && !f.id && hasText(f.reason) &&
      ['duplicate','rejected','derived','regression'].includes(f.relation),'请引用关联规划问题并说明判定依据');
    if(f.relation!=='derived')check(related.status==='closed' && hasText(related.proof),'只能对有关闭依据的历史项判重或重开');
    if(['duplicate','rejected'].includes(f.relation)){
      check(f.level==='P3' && !f.verification,'重复或已拒绝项不能同时阻塞或移交');
      if(f.relation==='rejected')check(related.level==='P3' && /^D\d+$/.test(f.decision) &&
        Object.hasOwn(p.scope,f.decision),'拒绝建议必须引用已确认的决定');
    }
  }
  const match=t.issues.find(i=>i.phase==='plan' && i.key===f.key);
  if(match && !f.id)check(related && related.key===f.key,'相同根因须沿用原编号或明确关联历史项');
  if(f.level!=='P3' || f.verification){
    check(Array.isArray(f.refs) && f.refs.some(k=>/^[RD]\d+$/.test(k)) && f.refs.every(k=>hasText(k) && Object.hasOwn(p.scope,k)) &&
      hasText(f.trigger),'规划阻塞或移交的 refs 须含需求 R 或决定 D 并给出具体 trigger');
    if(f.level!=='P3' && p.propertyRequired)check(hasText(f.requiredProperty),'规划阻塞须说明必须满足的条件 requiredProperty');
    if(f.level!=='P3')check(hasText(f.beforeCode),'请说明为何必须在实现前解决，不能留给实现或测试');
  }
}

export function rootOf(issues,item){
  const seen=new Set();
  while(item.relation==='derived'){
    if(seen.has(item.id))return;
    seen.add(item.id);
    item=issues.find(i=>i.id===item.related);
    if(!item)return;
  }
  return item.id;
}

// 不用标题相似度猜测关系。当前评审已写入 reviews，尚未写入本次统计。
export function detectStall(t,roots,regressions){
  const last=t.reviews.at(-1);
  if(last.outcome!=='blocked' || last.gaps.length || !roots.length)return;
  const previous=t.reviews.slice(0,-1).findLast(v=>v.phase==='plan' && v.round===t.round &&
    !v.gaps?.length && v.outcome!=='incomplete');
  if(previous?.plan===last.plan)return;
  if(previous && t.artifacts.some(a=>a.action==='plan' && a.plan>previous.plan && a.scopeChanged))return;
  const prior=previous?.convergence?.roots??[];
  let kind;
  if(regressions.length)kind='regression';
  else if(previous?.outcome==='blocked' && prior.length && prior.every(id=>roots.includes(id)))
    kind=roots.length>prior.length?'expanded':'repeat';
  if(kind)return {kind,previousPlan:previous?.plan,previousRoots:prior,roots,regressions};
}

export function recordConvergence(t,data,body){
  const r=data.review,last=t.reviews.at(-1);
  const versions=new Map(),roots=new Map();
  for(const v of t.reviews){
    if(v.round!==t.round || v.phase!=='plan' || v.gaps?.length || v.outcome==='incomplete')continue;
    if(v.outcome==='blocked'){
      versions.set(v.plan,v.convergence?.blockers??null);
      roots.set(v.plan,v.convergence?.roots??[]);
    }else{
      versions.clear();
      roots.clear();
    }
  }
  const open=t.issues.filter(i=>i.phase==='plan' && i.status!=='closed' && i.level!=='P3');
  const currentRoots=[...new Set(open.map(i=>rootOf(t.issues,i)??i.id))];
  const regressions=r.findings.filter(f=>f.relation==='regression' && f.level!=='P3').map(f=>f.id);
  const stall=detectStall(t,currentRoots,regressions);
  if(versions.has(t.plan) && !last.gaps.length){
    versions.set(t.plan,open.length);
    roots.set(t.plan,currentRoots);
  }
  const counts=new Map();
  for(const ids of roots.values())for(const id of ids)counts.set(id,(counts.get(id)??0)+1);
  const recurring=[...counts].filter(([,n])=>n>1).map(([id,versions])=>({id,versions}));
  const trend=[...versions].map(([plan,count])=>({plan,count}));
  const current=t.artifacts.findLast(a=>a.action==='plan');
  const text=snapshot(t,current);
  const sizes={characters:text.length,acceptance:text.split(/^##\s+/m)
    .filter(section=>/验收|验证|测试/.test(section.split('\n')[0])).join('').length};
  const prior=t.reviews.slice(0,-1).findLast(v=>v.phase==='plan' && v.round===t.round && v.convergence);
  const summary=last.convergence={
    mode:r.planning.mode,basePlan:r.planning.basePlan,streak:versions.size,stalled:versions.size>=3,
    blockers:open.length,trend,roots:currentRoots,recurring,stall,...sizes,previousSize:prior?.convergence.characters,
    previousAcceptance:prior?.convergence.acceptance,
    resolved:Object.keys(r.resolved).length,remaining:r.old.filter(id=>!r.resolved[id]).length,
    added:r.findings.filter(f=>!r.old.includes(f.id) && !f.relation).length,
    derived:[...r.findings,...r.transfers].filter(f=>f.relation==='derived').length,
    reopened:r.findings.filter(f=>f.relation==='regression').length,duplicates:r.duplicates.length,
    transfers:r.transfers.map(v=>v.id),ready:!open.length && !last.gaps.length
  };
  const lines=['','## 规划可实施性',summary.ready?'可进入实现':'尚未通过',
    (summary.mode==='full'?'完整评审 · '+r.planning.reason:'聚焦复审 · 基线 v'+summary.basePlan)+
    ' · 连续阻塞 '+summary.streak+' 版',
    '旧项已解决 '+summary.resolved+'，仍待处理 '+summary.remaining+'，新增 '+summary.added+
    '，回归 '+summary.reopened+'，衍生 '+summary.derived+'，重复或已拒绝 '+summary.duplicates];
  for(const f of r.duplicates)lines.push('- '+f.related+' '+f.reason);
  for(const v of r.transfers)lines.push('- '+v.id+' 移交 '+v.target+' · '+v.trigger+' → '+v.expected);
  for(const i of open)if(i.requiredProperty)lines.push('- '+i.id+' 必须满足 '+i.requiredProperty+'。可选修复建议 '+i.fix);
  if(stall)lines.push('提前停滞检测 · '+({repeat:'原根因全部保留',expanded:'原根因未减少且出现新根因',regression:'仲裁确认回归'})[stall.kind]+
    ' · '+stall.previousRoots.join('、')+' → '+stall.roots.join('、'));
  if(summary.stalled){
    lines.push('','## 连续阻塞分析','各版阻塞数 '+trend.map(x=>'v'+x.plan+' '+(x.count??'历史未记录')).join(' → '),
      '规划字符 '+(summary.previousSize??'未知')+' → '+sizes.characters+
      '，验收章节字符 '+(summary.previousAcceptance??'未知')+' → '+sizes.acceptance);
    for(const group of recurring)lines.push('- '+group.id+' 及关联根因阻塞 '+group.versions+' 版');
    for(const i of open)lines.push('- '+i.id+' '+(i.related?'关联 '+i.related+' ':'')+
      (i.roles??[]).join('、')+' · '+i.location+' · '+(i.beforeCode??i.impact));
    lines.push('优先处理共同根因。可实施的测试组合交给实现验证，不能因次数自动通过。');
  }
  return body+'\n'+lines.join('\n')+'\n';
}
