import {causeLabels,planningMode,scopeCounts,sortedFindings,testLines,text} from './review-output.mjs';
import {renderFooter} from './receipt.mjs';
import {verificationSummary} from './verification.mjs';
import {testSummary} from './project.mjs';

// 只缩短标题和建议。问题位置、实际影响、未决状态、失败和证据缺口必须可逐项核对。
function brief(value,max=48){
  const chars=Array.from(String(value??'未记录').trim().replace(/\s+/gu,' '));
  return text(chars.length>max?chars.slice(0,max).join('')+'…':chars.join(''));
}

function block(title,body){
  return '## '+title+(body?'\n'+body:'');
}

function findings(title,rows,app,advice=false){
  const lines=[];
  if(app && rows.length)lines.push('| 编号 | 级别 | 位置 | '+(advice?'建议':'问题')+'与影响 |','| --- | --- | --- | --- |');
  for(const f of rows){
    const subject=advice?f.fix||f.title:f.title||f.description||f.trigger;
    const message=[subject && subject!==f.impact && brief(subject),text(f.impact)].filter(Boolean).join(' · ');
    const location=text(f.location);
    lines.push(app?'| '+[f.id,f.level,location,message].join(' | ')+' |':
      '- **'+f.id+' · '+f.level+'**　'+location+' · '+message);
  }
  return block(title+'（'+rows.length+'）',lines.join('\n'));
}

// 通过后连续阻塞统计会清零。跨版本比较只读同轮、同范围、已完成的评审快照。
function change(last,c,task){
  const phase=last.phase;
  const plan=phase==='plan';
  if(!c)return '收敛统计未记录';
  if(last.gaps.length || last.outcome==='incomplete' || c.complete===false)
    return '本次评审有缺口，不计入连续阻塞版本数。';
  let recent;
  if(task){
    const boundary=task.artifacts.findLast(a=>a.action==='plan' && a.scopeChanged)?.plan??0;
    const prior=task.reviews.findLast(v=>v.phase===phase && v.round===last.round && v.plan>=boundary &&
      v[phase]<last[phase] && v.gaps?.length===0 && ['blocked','pass','advice'].includes(v.outcome) &&
      v.fixedRoles?.done===(plan?4:5) && v.fixedRoles.total===v.fixedRoles.done &&
      (plan?v.convergence:v.codeConvergence?.complete));
    recent=prior?[[prior[phase],(plan?prior.convergence:prior.codeConvergence).blockers],[last[phase],c.blockers]]:[];
  }else{
    recent=(c.trend??[]).slice(-2).map(x=>[x[phase],plan?x.count:x.blockers]);
  }
  if(recent.length<2 || recent.some(([,n])=>!Number.isInteger(n)))return '暂无可比较的完整评审';
  return '阻塞变化 · '+recent.map(([v,n])=>'v'+v+' '+n+' 项').join(' → ');
}

function history(r,out,task){
  const last=out.lastReview,plan=last.phase==='plan';
  const old=r.old??[],c=plan?last.convergence:r.codeConvergence;
  const kept=old.filter(id=>!r.resolved?.[id]);
  const lines=['- '+(old.length?'旧项关闭 '+(old.length-kept.length)+'/'+old.length:'无旧项')+' · '+change(last,c,task)];
  const current=new Set(r.findings.map(f=>f.id));
  const open=kept.filter(id=>current.has(id));
  if(open.length)lines.push('- 仍待处理 · '+open.join('、'));
  for(const id of kept.filter(id=>!current.has(id))){
    const prev=out.issues?.find(f=>f.id===id)??r.previous?.[id];
    const details=prev?[prev.level,prev.title,prev.location,prev.impact].filter(Boolean).map(text):[];
    if(prev?.status==='pending-verification')details.push('已处理，待复核');
    lines.push('- 未核实，保留原项 · '+[id,...new Set(details)].join(' · '));
  }
  if(c && !plan){
    if(c.added || c.high || c.streak)
      lines.push('- 新增阻塞 '+c.added+' · 高影响 '+c.high+' · 连续完整阻塞 '+c.streak+' 版');
    for(const [kind,rows] of Map.groupBy(c.causes??[],a=>a.kind)){
      if(causeLabels[kind])lines.push('- '+causeLabels[kind]+' · '+rows.map(a=>a.id+
        (a.prior && a.prior!==a.id?'（关联 '+a.prior+'）':'')).join('、'));
    }
    for(const g of c.groups??[])lines.push('- 共同约定 · '+g.ids.join('、')+' · '+brief(g.basis));
    if(c.trigger)lines.push('- **收敛分析**　'+text(c.strategy));
  }
  return lines.join('\n');
}

function planning(r,last){
  if(!r.planning)return '旧版评审未记录检查方式和收敛统计。';
  const c=last.convergence;
  const lines=['- '+planningMode(r)];
  if(!c)lines.push('- 收敛统计未记录');
  else{
    if(c.streak || c.reopened || c.derived || c.duplicates)lines.push('- 连续完整阻塞 '+c.streak+' 版 · 新增 '+c.added+
      ' · 回归 '+c.reopened+' · 衍生 '+c.derived+' · 重复或已拒绝 '+c.duplicates);
    if(c.stall)lines.push('- 提前停滞 · 共同根因 '+c.stall.previousRoots.join('、')+' → '+c.stall.roots.join('、'));
    for(const g of c.recurring??[])lines.push('- '+g.id+' 及关联根因阻塞 '+g.versions+' 版');
  }
  return lines.join('\n');
}

function handoff(items){
  if(!items)return '旧版未记录移交验证项';
  const active=items.filter(v=>v.status!=='retired');
  if(!active.length)return '无适用项';
  const lines=[];
  for(const v of active){
    if(v.status==='verified')continue;
    const label=v.regression?'回归':v.critical?'关键行为':'待验证';
    lines.push('- '+v.id+' · '+label+' · '+text(v.target)+' · '+brief(v.trigger)+' → '+text(v.expected));
  }
  const done=active.length-lines.length;
  if(done)lines.push('- 已验证 '+done+'/'+active.length);
  return lines.join('\n');
}

function pending(v,r){
  const label=v.proof?.failed?'实测失败，待修复后复验':'待核实';
  const parts=[v.id+(/^F\d+$/.test(v.source)?'（'+v.source+'）':''),label];
  if(v.trigger)parts.push(brief(v.trigger));
  if(v.item)parts.push('共用 '+v.item);
  else for(const role of ['CR4','CR5']){
    const check=v.proof?.[role];
    if(check?.result==='gap'||check?.result==='fail')parts.push(role+' '+text(check.evidence));
  }
  if(v.proof?.failed && !v.item){
    const run=r.runs?.find(x=>x.item===v.id && x.evidence===v.proof.CR5?.run);
    if(run)parts.push('预期 '+text(run.expected)+'，实际 '+text(run.actual));
  }
  return '- '+parts.join(' · ');
}

function verification(r){
  const lines=[];
  if(r.verificationItems){
    const active=r.verificationItems.filter(v=>v.status!=='retired');
    const counts=verificationSummary(active);
    const verified=active.filter(v=>v.status==='verified').length;
    const created=new Set(r.codeConvergence?.created);
    const isNew=v=>created.has(v.id) && v.status==='pending';
    const progress=r.quality?'关键行为 '+counts.critical+' · 回归 '+counts.regression+' · ':'';
    lines.push(active.length?'- '+progress+'全部 '+verified+'/'+active.length:'- 无适用项');
    const added=active.filter(isNew);
    if(added.length){
      const c=r.codeConvergence;
      const prior=c.existing?'既有验证 '+c.verified+'/'+c.existing+' · ':'';
      lines.push('- '+prior+'新增回归 · '+added.map(v=>v.id+'（'+v.source+
        (v.before?'':'，待补修复前证据')+'）').join('、')+'，待修复后复验。');
    }
    for(const v of active)if(v.status!=='verified' && !isNew(v))lines.push(pending(v,r));
  }else lines.push('- 旧版未记录移交验证结果');
  const adjacent=(r.adjacent??[]).filter(a=>a.status!=='retired');
  if(adjacent.length){
    lines.push('- 相邻修复已验证 '+adjacent.filter(a=>a.status==='verified').length+'/'+adjacent.length);
    for(const a of adjacent)if(a.status!=='verified')lines.push(pending(a,r));
  }
  return lines.join('\n');
}

const entries={cli:'CLI',api:'API',library:'类库',playwright:'Playwright',other:'其他入口'};
function actual(r){
  const runs=Map.groupBy(r.runs??[],run=>run.kind);
  const targets=new Set([...(r.targets??[]),...runs.keys()]);
  const counts=[...targets].map(kind=>(entries[kind]??text(kind))+' '+(runs.get(kind)?.length??0)+' 条');
  const lines=['- 实测记录 · '+(counts.join('、')||'未登记')];
  const b=r.browserImpact;
  if(b){
    const reasons=[...new Set([b.explicit?'已指定入口':null,b.finding?'涉及网页':null,b.old?.length?'有网页旧项':null,
      b.main?.reason,b.CR5?.reason,b.followup?.reason].filter(Boolean))];
    lines.push('- '+(b.required?'需要':'无需')+' Playwright'+(b.ran?'，已有实测记录':b.required?'，缺少实测':'')+
      (reasons.length?' · '+reasons.map(value=>brief(value)).join('、'):''));
  }else lines.push('- Playwright 要求未记录');
  if(r.testComparison)lines.push('- '+testSummary(r.testComparison));
  lines.push(...testLines(r));
  return lines.join('\n');
}

function scope(r,out){
  const lines=[scopeCounts(r)];
  for(const f of r.outside??[])lines.push('- 范围外提醒 · '+text(f.location)+' · '+text(f.impact||f.title));
  for(const [key,v] of Object.entries(r.verdicts??{}))
    lines.push('- 仲裁 '+text(key)+' · '+text(v.choice==='unknown'?'未决':v.choice==='dismiss'?'驳回':v.choice));
  const carried=Object.keys(r.planning?.carry??{}).length;
  if(carried)lines.push('- 沿用上次覆盖依据 '+carried+' 项');
  for(const gap of out.lastReview.gaps)lines.push('- 缺口 · '+text(gap));
  return lines.join('\n');
}

const reasons={ready:'评审通过',limit:'已达评审上限，仍有阻塞',incomplete:'评审有缺口，停止自动推进',
  stalled:'连续修复无效，未找到新方案','plan-changed':'规划已变化'};

function automatic(run,plan){
  const reason=run.existing?'复用历史结论':run.reason==='ready'?
    (plan?'已就绪，等待手动实现':'评审通过，等待手动归档'):reasons[run.reason]??'停止原因未记录';
  const lines=[(plan?'自动规划':'自动实现')+' · 完整评审 '+run.reviews+'/3 · '+reason];
  if(!plan && !run.steps.length)lines.push('沿用历史评审及其角色配置，本次未新增评审。当前诊断配置另列。');
  const a=run.advisor;
  if(a){
    const status=a.status==='complete'?'独立分析及复核完成':'有缺口 · '+text(a.gap);
    lines.push('规划 v'+a.plan+' · PA '+status+(a.response?' · '+(a.response.adopted?'采纳':'未采纳')+' · '+text(a.response.reason):''));
  }
  return lines.join('\n');
}

// 只排版已经裁定的记录。通过门槛和推荐项可能不同，两者均来自本次实时摘要。
export function renderReviewReceipt(r,out,app=false,task){
  const {lastReview:last,decisionSummary}=out;
  const plan=last.phase==='plan';
  const run=plan?out.autoPlan:out.autoCode;
  const rows=sortedFindings(r.findings);
  const done=r.completedRoles?.length??last.fixedRoles?.done??'未知';
  const metrics=[plan?'规划 v'+last.plan:'实现 v'+last.code];
  if(!out.state?.endsWith('-advice') || !last.fixedRoles)metrics.push('固定评审者完成 '+done+'/'+r.roles.length);
  if(last.gaps.length)metrics.push('仅列已确认发现');
  for(const level of ['P0','P1','P2','P3']){
    const count=rows.filter(f=>f.level===level).length;
    if(count)metrics.push(level+' '+count+' 项');
  }
  const summary=[decisionSummary.markdown,metrics.join(' · ')];
  if(run)summary.push(automatic(run,plan));
  const progress=[history(r,out,task)];
  if(run?.stopped){
    const {diagnosis,repair,advisor}=run.stopped;
    for(const {id,attempts} of diagnosis.failed)progress.push('- '+id+' · '+attempts.map(a=>
      'v'+a.code+' '+text(a.response)+'（'+text(a.failure)+'）').join(' → '));
    progress.push('- '+text(repair.analysis)+' · '+text(repair.stop));
    if(advisor?.gap)progress.push('- 顾问缺口 · '+text(advisor.gap));
  }
  return [
    block('一、评审结果总览','\n'+summary.join('\n\n')),
    findings('二、阻塞问题',rows.filter(f=>f.level!=='P3'),app),
    findings('三、非阻塞建议',rows.filter(f=>f.level==='P3'),app,true),
    block(plan?'四、历史问题复核':'四、历史问题复核与收敛分析',progress.join('\n')),
    plan?block('五、移交实现验证项',handoff(out.verificationItems)):block('五、移交验证结果',verification(r)),
    plan?block('六、规划可实施性与收敛分析',planning(r,last)):block('六、实际效果验证',actual(r)),
    block('七、评审范围与缺口',scope(r,out)),
    renderFooter(out,{app,review:r})
  ].join('\n');
}
