import {verificationSummary} from './verification.mjs';
import {describeTarget} from './external.mjs';
import {testSummary} from './project.mjs';

// 只排版已裁定的评审，不重新判级。外部文本不能插入标题、表格行或链接。
export const text=value=>String(value??'未记录').trim().replace(/[\r\n\u2028\u2029]+/g,' ／ ')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replace(/[\\|*_~\x60[\]]/g,'\\$&');
export const section=(name,body)=>'## '+name+'\n\n'+(body||'无');
const byId=(a,b)=>Number(a.slice(1))-Number(b.slice(1));
export const sortedFindings=rows=>rows.toSorted((a,b)=>a.level.localeCompare(b.level)||byId(a.id,b.id));
export const causeLabels={related:'同约定不同触发',introduced:'修复引入',preexisting:'旧问题迟发现',persistent:'同一根因仍存在',regression:'真实回归'};
const labels={pass:'评审通过',advice:'无阻塞，有非阻塞建议',blocked:'评审未通过，存在阻塞',incomplete:'评审未完成'};
const verification={verified:'已验证',pending:'待验证',retired:'不再适用'};

function finding(f,plan,old){
  const advice=f.level==='P3';
  const lines=['### '+(advice?'🔵 ':'🔴 ')+f.id+' · '+f.level+' · '+text(f.title||f.location),''];
  const field=(label,value)=>lines.push('- **'+label+'**　'+text(value));
  field('问题位置',f.location);
  field('问题描述',f.description||'未单独记录，详见评审证据');
  if(!advice || f.trigger)field('触发条件',f.trigger);
  if(!plan && f.basis)field('契约依据',f.basis);
  if(!plan && f.mechanism)field('错误机制',f.mechanism);
  if(f.item)field('回归验证',f.item);
  field('实际影响',f.impact);
  field('评审证据',f.evidence);
  if(plan && !advice){
    field('必须在实现前解决的原因',f.beforeCode);
    field('修订必须满足的条件',f.requiredProperty);
  }
  field(advice?'改进建议':'修复建议',f.fix);
  field('评审来源',f.roles?.join('、')||'未记录');
  if(f.related)field('历史关联',(f.relation==='regression'?'回归自 ':'衍生自 ')+f.related+(f.reason?' · '+f.reason:''));
  else if(old.includes(f.id))field('历史关联','沿用 '+f.id);
  return lines.join('\n');
}

function history(r){
  const lines=r.old.toSorted(byId).map(id=>{
    const proof=r.resolved?.[id];
    const state=proof?'已解决 · '+text(proof):r.findings.some(f=>f.id===id)?'仍待处理':'未核实，保留原项';
    const prior=r.previous?.[id];
    return '- '+id+(prior?' · 原 '+prior.level+' · '+text(prior.title):'')+' · '+state;
  });
  for(const f of r.duplicates??[])lines.push('- '+f.related+' · '+(f.relation==='rejected'?'已拒绝':'重复')+' · '+text(f.reason));
  const c=r.codeConvergence;
  if(c){
    lines.push('- 本次新增阻塞 '+c.added+'，当前高影响 '+c.high+'，关闭旧项 '+c.closed+
      '。连续完整阻塞 '+c.streak+' 版'+(c.complete?'。':'，本次有缺口不计入。'));
    if(c.trend.length>1)lines.push('- 实现版本 · 阻塞 / 高影响　'+c.trend.map(x=>'v'+x.code+' '+
      (x.blockers??'未知')+' / '+(x.high??'未知')).join(' → '));
    if(c.existing || c.created.length)lines.push('- 既有验证通过 '+c.verified+'/'+c.existing+
      (c.created.length?'，本次新增回归待验 '+c.created.join('、'):''));
    for(const a of c.causes.filter(x=>x.kind!=='unknown'))
      lines.push('- '+a.id+' · '+causeLabels[a.kind]+(a.prior?' · '+a.prior:'')+' · '+text(a.evidence));
    const unknown=c.causes.filter(x=>x.kind==='unknown');
    if(unknown.length)lines.push('- 来源未明 · '+unknown.map(x=>x.id).join('、'));
    for(const g of c.groups)lines.push('- 共同约定 · '+g.ids.join('、')+' · '+text(g.basis));
    if(c.trigger)lines.push('- **收敛分析**　'+text(c.strategy));
  }
  for(const a of r.adjacent??[]){
    lines.push('- '+a.id+' · '+a.source+' 相邻修复 · '+verification[a.status]+(a.item?' · 共用 '+a.item:'')+
      ' · '+[a.basis,a.trigger,a.before+' → '+a.after,a.test].map(text).join(' · '));
    if(!a.item)for(const role of ['CR4','CR5'])lines.push('  - '+role+' · '+text(a.proof?.[role]?.evidence??'缺少依据'));
  }
  return lines.join('\n');
}

function verificationRows(items,plan){
  const lines=[];
  for(const v of items){
    lines.push('- '+v.id+' · '+(verification[v.status]??'未记录')+' · '+text(v.target)+' · '+text(v.trigger)+' → '+text(v.expected));
    if(v.critical)lines.push('  - 关键行为 · '+text(v.refs.join('、'))+' · 风险 '+text(v.risk));
    if(v.unchanged)lines.push('  - 初始 '+text(v.initial)+' · 保持 '+text(v.unchanged));
    if(v.regression)lines.push('  - 回归 '+v.source+' · 修复前 '+(v.before?
      'v'+v.before.code+' · '+text(v.before.role??v.before.method)+' · '+text(v.before.actual):'缺少真实失败证据'));
    if(!plan)for(const role of ['CR4','CR5'])lines.push('  - '+role+' · '+text(v.proof?.[role]?.evidence??'缺少依据'));
  }
  return lines.join('\n');
}

export function planningMode(r){
  const reason=r.planning.reason==='本轮尚无完整评审'?'评审开始前，本轮没有可复用的完整评审记录':r.planning.reason;
  return r.planning.mode==='full'?'完整评审 · '+text(reason):'聚焦复审 · 基于规划 v'+r.planning.basePlan;
}

function planning(r,last,done){
  if(!r.planning)return '旧版评审未记录检查方式和收敛统计。';
  const c=last.convergence;
  const lines=[planningMode(r)];
  const complete=done===r.roles.length && !last.gaps.length && last.outcome!=='incomplete';
  lines.push((complete?'评审已完成':'评审未完成')+' · 固定评审者 '+done+'/'+r.roles.length+'，评审缺口 '+last.gaps.length+' 项');
  if(c)lines.push(complete && c.ready?'可进入实现':'尚未通过','连续阻塞 '+c.streak+' 版，新增 '+c.added+'，回归 '+c.reopened+'，衍生 '+c.derived+'，重复或已拒绝 '+c.duplicates);
  if(c?.stall){
    const kind={repeat:'原根因全部保留',expanded:'原根因未减少且出现新根因',regression:'仲裁确认回归'};
    lines.push('提前停滞检测 · '+kind[c.stall.kind]+' · '+c.stall.previousRoots.join('、')+' → '+c.stall.roots.join('、'));
  }
  if(c?.stalled){
    lines.push('连续阻塞分析 · 各版阻塞数 '+c.trend.map(x=>'v'+x.plan+' '+(x.count??'历史未记录')).join(' → '),
      '规划字符 '+(c.previousSize??'未知')+' → '+c.characters+'，验收章节字符 '+(c.previousAcceptance??'未知')+' → '+c.acceptance);
    for(const group of c.recurring)lines.push(group.id+' 及关联根因阻塞 '+group.versions+' 版');
    lines.push('优先处理共同根因。可实施的测试组合交给实现验证，不能因次数自动通过。');
  }
  return lines.map(s=>'- '+s).join('\n');
}

export function testLines(r){
  const b=r?.baseline;
  if(!b)return [];
  const label={existing:'本次实现前已有失败',pass:'当前复测通过',defect:'已确认缺陷',gap:'尚未核实'};
  const failures=b.result==='existing'?b.current.failures:[];
  return ['- CR4 测试基线 · '+label[b.result]+' · '+text(b.evidence),
    ...(b.equivalent?['- 等价复验依据 · '+text(b.equivalent)]:[]),
    ...failures.map(f=>'- '+text(f.test)+' · '+text(f.symptom))];
}

function actual(r){
  const b=r.browserImpact;
  const lines=['- 验证入口 · '+(r.targets?.join('、')||'未登记')];
  if(r.testComparison){
    const c=r.testComparison;
    lines.push('- '+testSummary(c));
    for(const [label,run] of [['实现前',c.before],['实现后',c.after]]){
      lines.push('- '+label+' · '+(run.reason?'未测 · '+text(run.reason):
        text(run.command)+' · '+text(run.conditions)+' · 退出码 '+run.exitCode));
      for(const f of run.failures??[])lines.push('  - '+text(f.test)+' · '+text(f.symptom));
    }
    lines.push(...testLines(r));
  }
  if(b){
    lines.push('- '+(b.required?'需要':'无需')+' Playwright'+(b.ran?'，已有实测记录':b.required?'，缺少实测':''));
    if(b.explicit)lines.push('- 已登记 Playwright 入口');
    if(b.old?.length)lines.push('- 网页问题复核 '+b.old.join('、'));
    if(b.finding)lines.push('- 评审发现涉及网页');
    for(const [label,a] of [['主会话',b.main],...(b.replaced??[]).map(v=>['原 CR5 初审',v]),['CR5 初审',b.CR5],['CR5 复核',b.followup]]){
      if(a)lines.push('- '+label+' · '+a.decision+' · '+text(a.reason)+' · '+text(a.evidence));
    }
  }
  for(const run of r.runs??[])lines.push('- '+run.kind+' · '+text(run.entry)+' · 预期 '+text(run.expected)+' · 实际 '+text(run.actual)+' · '+text(run.evidence));
  return lines.join('\n');
}

export function outsideLines(review){
  return (review?.outside??[]).map(f=>'- 范围外提醒 · '+text(f.location)+' · '+text(f.title||f.impact)+
    ' · '+text(f.evidence)+' · 不影响交付的依据 · '+text(f.outside.reason)+' · 建议 '+text(f.fix));
}

export function scopeCounts(r){
  const counts=[];
  for(const [key,label] of Object.entries({R:'需求',D:'决定',P:'规划行',M:'测试矩阵行',C:'变更文件'})){
    const n=Object.keys(r.scope??{}).filter(id=>id.startsWith(key)).length;
    if(n)counts.push(label+' '+n);
  }
  return '- 范围 · '+(counts.join('、')||'未记录');
}

function scope(r,gaps){
  const lines=[scopeCounts(r)];
  lines.push(...outsideLines(r));
  const carried=Object.keys(r.planning?.carry??{}).length;
  if(carried)lines.push('- 未变范围沿用上次覆盖依据 '+carried+' 项');
  for(const [key,v] of Object.entries(r.verdicts??{}))lines.push('- 仲裁 '+text(key)+' · '+text(v.choice)+' · '+text(v.evidence));
  if(!gaps.length)lines.push('- 缺口 · 无');
  for(const gap of gaps)lines.push('- 缺口 · '+text(gap));
  return lines.join('\n');
}

// 仅使用本次评审的发现。任务 issues 还可能包含其他阶段的未决问题。
export function renderReview(r,last,items){
  const plan=last.phase==='plan';
  const findings=sortedFindings(r.findings);
  const done=r.completedRoles??r.roles.filter(role=>r.members[role]?.final);
  const gaps=last.gaps;
  const verified=items.filter(v=>v.status==='verified').length;
  const active=items.filter(v=>v.status!=='retired').length;
  const counts=verificationSummary(items);
  const summary=[
    '**'+(plan?'规划 v'+last.plan:'实现 v'+last.code)+' · '+labels[last.outcome]+'**','',
    '| 评审指标 | 结果 |','|---|---:|',
    '| 固定评审者完成 | '+done.length+'/'+r.roles.length+' |',
    ...['P0','P1','P2','P3'].map(level=>'| '+level+(level==='P3'?' 非阻塞建议':' 阻塞问题')+' | '+findings.filter(f=>f.level===level).length+' |'),
    '| 历史问题已解决 | '+(r.old.length?Object.keys(r.resolved??{}).length+'/'+r.old.length:'无旧项')+' |',
    ...(r.quality?['| 关键行为已验证 | '+counts.critical+' |','| 回归已验证 | '+counts.regression+' |']:[]),
    '| 移交验证通过 | '+(active?verified+'/'+active:'无适用项')+' |','| 评审缺口 | '+gaps.length+' |'
  ];
  const target=describeTarget(r.target);
  if(target)summary.push('',target);
  if(r.outside?.length)summary.push('','另有 '+r.outside.length+' 项范围外提醒，见第七节。');
  if(r.quality && counts.pending.length)summary.push('','待核实 '+counts.pending.join('、')+(plan?'，随规划交给实现。':'，完成核实后方可归档。'));
  if(gaps.length){
    const pending=r.old.filter(id=>!r.resolved?.[id] && !findings.some(f=>f.id===id));
    summary.push('','仅统计本次已确认的发现。'+(pending.length?'仍需复核旧项 '+pending.join('、')+'，原结论保留。':''));
  }
  const group=(label,list)=>section(label+'（'+list.length+'）',list.map(f=>finding(f,plan,r.old)).join('\n\n'));
  return [
    section('一、评审结果总览',summary.join('\n')),
    group('二、阻塞问题',findings.filter(f=>f.level!=='P3')),
    group('三、非阻塞建议',findings.filter(f=>f.level==='P3')),
    section('四、历史问题复核',history(r)),
    section(plan?'五、移交实现验证项':'五、移交验证结果',verificationRows(items,plan)),
    plan?section('六、规划可实施性与收敛分析',planning(r,last,done.length)):section('六、实际效果验证',actual(r)),
    section('七、评审范围与缺口',scope(r,gaps))
  ].join('\n\n');
}

export function runtimeRows(r={},runtime,mainStatus){
  const rows=[{role:'主会话',agent:runtime.main,state:mainStatus}];
  const advisor=runtime.advisor;
  if(advisor)rows.push({role:advisor.role,agent:advisor,state:advisor.status==='complete'?'已完成':'有缺口'});
  const members=runtime.reviewers??[];
  for(const a of members){
    const done=a.role==='AR' && r.verdicts?Object.keys(r.verdicts).length>0:r.completedRoles?.includes(a.role);
    rows.push({role:a.role,agent:a,state:a.replaced?'已替换':done?'已完成':'有缺口'});
  }
  for(const role of r.roles??[])if(!members.some(m=>m.role===role && !m.replaced))rows.push({role,state:'未启动'});
  return rows;
}

export function runtimeCells(d){
  const source=d?.modelSource===d?.effortSource?d?.modelSource:'模型 '+d.modelSource+'、强度 '+d.effortSource;
  return [d?.model??'未知',d?.effort??'未知',source??'未知'].map(text);
}

export function runtimeTable(r,runtime,mainStatus,prefix=''){
  const lines=prefix?[]:['| 执行者 | 模型 | 思考强度 | 配置来源 | 完成情况 |','|---|---|---|---|---|'];
  for(const {role,agent,state} of runtimeRows(r,runtime,mainStatus)){
    lines.push('| '+prefix+role+' | '+runtimeCells(agent?.display).join(' | ')+' | '+state+' |');
  }
  return lines.join('\n');
}

// 归档保留当时的配置和证据，不固化会随任务状态变化的命令菜单。
export function renderArchive(md,{review:r,runtime},last,notes,taskStatusMarkdown){
  const lines=['# '+(last.phase==='plan'?'规划':'代码')+'评审报告','',md,'',
    '## 八、任务状态','',taskStatusMarkdown,
    '','## 九、本次推理配置','',runtimeTable(r,runtime,'已归档')];
  lines.push('','## 核对记录','');
  for(const role of [...r.roles,...(r.members.AR?['AR']:[])]){
    const m=r.members[role];
    if(m)lines.push('- '+role+' '+(m.first?'[初审](../'+m.first.path+')':'初审未完成')+
      ' · '+(m.final?'[复核](../'+m.final.path+')':'复核未完成'));
  }
  for(const proof of r.members.CR5?.proofs??[])lines.push('- [实测证据 '+proof.path.split('/').at(-1)+'](../'+proof.path+')');
  for(const v of r.verificationItems??[])if(v.before?.file)
    lines.push('- ['+v.id+' 修复前失败证据](../'+v.before.file.path+')');
  if(notes?.trim() && notes.trim()!=='无')lines.push('','## 补充分析','',notes.trim().split(/\r?\n/).map(line=>'> '+line).join('\n'));
  return lines.join('\n')+'\n';
}
