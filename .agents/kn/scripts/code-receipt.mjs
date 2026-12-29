import {causeLabels,runtimeTable,scopeCounts,section,sortedFindings,testLines,text} from './review-output.mjs';
import {verificationSummary} from './verification.mjs';
import {testSummary} from './project.mjs';

// 仅折叠描述和已完成的明细，不截断编号、菜单、失败原因或缺口。
function brief(value,max=48){
  const chars=Array.from(String(value??'未记录').trim().replace(/\s+/gu,' '));
  return text(chars.length>max?chars.slice(0,max).join('')+'…':chars.join(''));
}

function findings(title,rows,advice=false){
  const lines=[];
  if(rows.length)lines.push('| 编号 | 级别 | '+(advice?'建议':'问题')+' |','| --- | --- | --- |');
  for(const f of rows){
    const subject=advice?f.fix||f.title:f.title||f.description||f.trigger;
    const message=[...new Set([subject,f.impact].filter(Boolean))].map(value=>brief(value));
    lines.push('| '+f.id+' | '+f.level+' | '+(message.join(' · ')||brief(f.location))+' |');
  }
  return section(title+'（'+rows.length+'）',lines.join('\n'));
}

function history(r){
  const old=r.old??[],c=r.codeConvergence;
  const kept=old.filter(id=>!r.resolved?.[id]);
  const lines=['- '+(old.length?'旧项关闭 '+(old.length-kept.length)+'/'+old.length:'无旧项')+
    (c?' · 新增阻塞 '+c.added+' · 高影响 '+c.high+' · 连续完整阻塞 '+c.streak+' 版':' · 收敛统计未记录')];
  const current=new Set(r.findings.map(f=>f.id));
  const open=kept.filter(id=>current.has(id));
  if(open.length)lines.push('- 仍待处理 · '+open.join('、'));
  for(const id of kept.filter(id=>!current.has(id))){
    const prev=r.previous?.[id];
    lines.push('- 未核实，保留原项 · '+id+(prev?' · '+prev.level+' · '+brief(prev.title):''));
  }
  if(c){
    if(!c.complete)lines.push('- 本次评审有缺口，不计入连续阻塞版本数。');
    if(c.trend.length>1)lines.push('- 阻塞变化 · '+c.trend.slice(-2).map(x=>'v'+x.code+' '+(x.blockers??'未知')+' 项').join(' → '));
    for(const [kind,rows] of Map.groupBy(c.causes,a=>a.kind)){
      if(causeLabels[kind])lines.push('- '+causeLabels[kind]+' · '+rows.map(a=>a.id+
        (a.prior && a.prior!==a.id?'（关联 '+a.prior+'）':'')).join('、'));
    }
    for(const g of c.groups)lines.push('- 共同约定 · '+g.ids.join('、')+' · '+brief(g.basis));
    if(c.trigger)lines.push('- **收敛分析**　'+text(c.strategy));
  }
  return lines.join('\n');
}

function pending(v){
  const label=v.proof?.failed?'实测失败，待修复后复验':'待核实';
  const parts=[v.id+(/^F\d+$/.test(v.source)?'（'+v.source+'）':''),label];
  if(v.trigger)parts.push(brief(v.trigger));
  if(v.item)parts.push('共用 '+v.item);
  else for(const role of ['CR4','CR5']){
    const check=v.proof?.[role];
    if(check?.result==='gap'||check?.result==='fail')parts.push(role+' '+text(check.evidence));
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
    for(const v of active)if(v.status!=='verified' && !isNew(v))lines.push(pending(v));
  }else lines.push('- 旧版未记录移交验证结果');
  const adjacent=(r.adjacent??[]).filter(a=>a.status!=='retired');
  if(adjacent.length){
    lines.push('- 相邻修复已验证 '+adjacent.filter(a=>a.status==='verified').length+'/'+adjacent.length);
    for(const a of adjacent)if(a.status!=='verified')lines.push(pending(a));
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
  for(const f of r.outside??[])lines.push('- 范围外提醒 · '+text(f.location)+' · '+brief(f.title||f.impact));
  for(const [key,v] of Object.entries(r.verdicts??{}))
    lines.push('- 仲裁 '+text(key)+' · '+text(v.choice==='unknown'?'未决':v.choice==='dismiss'?'驳回':v.choice));
  if(!out.lastReview.gaps.length)lines.push('- 缺口 · 无');
  for(const gap of out.lastReview.gaps)lines.push('- 缺口 · '+text(gap));
  lines.push('- [完整评审报告](./.kn/tasks/'+out.task+'/'+out.completed+')');
  const run=out.autoCode;
  if(run){
    const link=(label,path)=>'['+label+'](./.kn/tasks/'+out.task+'/'+path+')';
    const paths=run.steps.map(s=>link((s.action==='code'?'实现':'评审')+' v'+s.code,s.path));
    if(run.stopped)paths.push(link('停止诊断',run.stopped.path));
    lines.push('- 自动步骤 · '+paths.join(' → '));
  }
  return lines.join('\n');
}

function runtime(r,data,run){
  const lines=[runtimeTable(r,data,run?.steps.length===0?'历史记录':'已完成')];
  if(run){
    for(const s of run.steps.slice(0,-1)){
      const reviewers=s.runtime.reviewers??[];
      const roles=s.action==='code'?[]:r.roles;
      const members=Object.fromEntries(reviewers.map(m=>[m.role,m]));
      lines.push(runtimeTable({roles,members,completedRoles:s.completedRoles},s.runtime,'已完成',
        (s.action==='code'?'实现':'评审')+' v'+s.code+' · '));
    }
    if(run.stopped)lines.push(runtimeTable({roles:[]},run.stopped.runtime,'已停止','诊断 · '));
  }
  const comparison=data.threadComparison;
  if(comparison?.status==='different'){
    lines.push('','线程配置可能尚未同步。');
    for(const d of comparison.differences)lines.push('- '+d.role+(d.replaced?'（已替换）':'')+
      ' · '+(d.field==='effort'?'思考强度':'模型')+' · 主会话 '+text(d.main)+'，子 Agent '+text(d.value));
  }
  return lines.join('\n');
}

// 使用最终状态和合法菜单，绝不从快照推测推荐命令或重新判级。
export function renderCodeReceipt(r,out){
  const {lastReview:last,decisionSummary,taskStatusMarkdown,next}=out;
  const rows=sortedFindings(r.findings);
  const done=r.completedRoles?.length??last.fixedRoles?.done??'未知';
  const levels=['P0','P1','P2','P3'].map(level=>level+' '+rows.filter(f=>f.level===level).length+' 项');
  const summary=[decisionSummary.markdown,
    '实现 v'+last.code+' · 固定评审者完成 '+done+'/'+r.roles.length+' · 缺口 '+last.gaps.length+' 项',
    (last.gaps.length?'本次已确认 · ':'')+levels.join(' · ')];
  const run=out.autoCode;
  if(run){
    const reason={ready:'评审通过，等待手动归档',limit:'已达评审上限，仍有阻塞',incomplete:'评审有缺口，停止自动推进',
      stalled:'连续修复无效，未找到新方案'};
    summary.push('自动实现 · 完整评审 '+run.reviews+'/3 · '+reason[run.reason]);
    if(!run.steps.length)summary.push('沿用历史评审及其角色配置，本次未新增评审。当前诊断配置另列。');
  }
  const progress=[history(r)];
  if(run?.stopped){
    const {diagnosis,repair,advisor}=run.stopped;
    for(const {id,attempts} of diagnosis.failed)progress.push('- '+id+' · '+attempts.map(a=>
      'v'+a.code+' '+text(a.response)+'（'+text(a.failure)+'）').join(' → '));
    progress.push('- '+text(repair.analysis)+' · '+text(repair.stop));
    if(advisor?.gap)progress.push('- 顾问缺口 · '+text(advisor.gap));
  }
  const menu=next.map(item=>'- '+(item.recommended?'⭐ 推荐 ':'')+'`'+
    [item.command,item.argument].filter(Boolean).join(' ')+'`  \n  '+item.description.replaceAll('\n','  \n  '));
  return [
    section('一、评审结果总览',summary.join('\n\n')),
    findings('二、阻塞问题',rows.filter(f=>f.level!=='P3')),
    findings('三、非阻塞建议',rows.filter(f=>f.level==='P3'),true),
    section('四、历史问题复核与收敛分析',progress.join('\n')),
    section('五、移交验证结果',verification(r)),
    section('六、实际效果验证',actual(r)),
    section('七、评审范围与缺口',scope(r,out)),
    section('八、任务状态',taskStatusMarkdown),
    section('九、本次推理配置',runtime(r,out.runtime,run)),
    section('十、接下来可以执行',menu.join('\n'))
  ].join('\n\n');
}
