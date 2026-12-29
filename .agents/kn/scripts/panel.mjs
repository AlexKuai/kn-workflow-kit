import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {check,hasText} from './rules.mjs';
import {dirOf,safePath,hash,write} from './workspace.mjs';
import {requireAnswered} from './questions.mjs';
import {reported} from './runtime.mjs';
import {threadWindow} from './threads.mjs';
import {planningScope,validatePlanFinding} from './convergence.mjs';
import {validateCause} from './code-convergence.mjs';
import {reviewTarget} from './external.mjs';
import {currentTests,validateBaselineReview,baselineGaps} from './project.mjs';
import {targets,activeItems,addVerification,validateBlocker,validateChecks,verifyItems} from './verification.mjs';

const roles={plan:['PR1','PR2','PR3','PR4'],code:['CR1','CR2','CR3','CR4','CR5']};

const object=x=>x && typeof x==='object' && !Array.isArray(x);
const validKey=k=>hasText(k) && /^[\p{L}\p{N}_.-]{1,100}$/u.test(k) && !(k in Object.prototype);
const pathOf=(t,name)=>safePath(dirOf(t),name);

export function startPanel(t,changes,legacy=false,current){
  const phase=t.op.action.slice(7);
  const plan=t.artifacts.findLast(a=>a.action==='plan');
  const body=fs.readFileSync(pathOf(t,plan.path),'utf8');
  const lines=body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const matrix=plan.matrix?fs.readFileSync(pathOf(t,plan.matrix.path),'utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[];
  const scope={};
  for(const [tag,list] of Object.entries({R:t.requirements,D:t.decisions,P:lines,M:matrix,
    C:phase==='code'?changes.map(c=>c.path):[]})){
    list.forEach((text,i)=>scope[tag+(i+1)]=text);
  }
  const pending=t.issues.filter(i=>i.status!=='closed' && (i.phase===phase ||
    (phase==='code' && i.level!=='P3')));
  const old=pending.map(i=>i.id);
  t.op.panel={quality:t.op.quality,roles:roles[phase],members:{},scope,old,folder:'evidence/'+t.op.id};
  if(phase==='plan'){
    t.op.panel.planning=planningScope(t,body);
    t.op.panel.propertyRequired=true;
  }
  if(phase==='code'){
    t.op.panel.target=reviewTarget(t,changes,current);
    t.op.panel.testComparison=currentTests(t,t.op.base);
    if(t.op.quality)t.op.panel.history=t.issues.filter(i=>i.phase==='code' && i.status==='closed')
      .map(({id,key,trigger,mechanism,proof})=>({id,key,trigger,mechanism,proof}));
    t.op.panel.verificationItems=activeItems(t).map(v=>({...v}));
    t.op.panel.adjacent=(t.adjacent??[]).filter(v=>v.status==='pending').map(v=>({...v}));
    const browserIssues=pending.filter(i=>i.browser).map(i=>i.id);
    t.op.panel.browserImpact={old:browserIssues,required:browserIssues.length>0 || (legacy && t.op.web)};
  }
}

// 本轮只能增加实测范围。网页项目标记只在恢复旧版操作时保留旧门禁。
function requireBrowser(p){
  p.browserImpact.required=true;
  if(!p.targets.includes('playwright'))p.targets.push('playwright');
}

function assess(p,source,value){
  const impact=p.browserImpact;
  const assessment=value??{decision:'uncertain',reason:'未提供网页影响判断',evidence:'缺少 '+source+' 判断'};
  check(['required','not_applicable','uncertain'].includes(assessment.decision) &&
    hasText(assessment.reason) && hasText(assessment.evidence),'网页影响判断须给出 decision、理由和证据');
  if(source==='CR5' && impact.CR5)(impact.replaced??=[]).push(impact.CR5);
  impact[source]=assessment;
  if(impact.required || assessment.decision!=='not_applicable')requireBrowser(p);
}

export function compatible(configs){
  for(const c of configs){
    check(hasText(c?.source),'缺少模型和思考强度来源');
    for(const k of ['model','effort'])check(c[k]===null || hasText(c[k]),'未知模型或强度必须显式填 null');
  }
  for(const k of ['model','effort']){
    check(new Set(configs.map(c=>c[k]).filter(Boolean)).size<=1,'主子 Agent 配置不一致，不能采纳本次评审');
  }
}

function register(t,p,input,row,replace){
  const {role,agent,independent,runtime}=row;
  const existing=p.members[role];
  check(replace ? existing && !existing.final : !existing,'角色已登记或不可替换');
  check(hasText(agent) && agent===agent.trim() && independent===true,'缺少独立评审身份');
  check(!(replace && role==='AR'),'仲裁者只能创建一位，无法继续时记录缺口');
  const used=t.reviewAgents??=[];
  check(hash(agent)!==t.owner && !used.includes(agent) && !t.reviews.some(x=>x.agent===agent || x.agents?.includes(agent)),
    '每次新评审必须新建独立子 Agent');
  if(!p.main){
    p.main=input.main && reported(input.main);
    if(p.planning && input.fullReview===true)
      p.planning={mode:'full',reason:'补充要求或影响范围不确定',history:p.planning.history,carry:{}};
    if(t.op.action==='review-code'){
      check(Array.isArray(input.targets) && input.targets.length &&
        input.targets.every(x=>targets.includes(x)),'声明全部实际入口类型 targets');
      p.targets=[...new Set([...input.targets,...(t.autoCode?.targets??[])])];
      const impact=p.browserImpact??={old:[],required:t.op.web};
      impact.explicit=p.targets.includes('playwright');
      if(impact.explicit)impact.required=true;
      assess(p,'main',input.browserImpact);
      for(const v of [...p.verificationItems??[],...p.adjacent??[]]){
        if(v.requirements<t.requirements.length || v.decisions<t.decisions.length)continue;
        if(!p.targets.includes(v.target))p.targets.push(v.target);
        if(v.target==='playwright')requireBrowser(p);
      }
    }
  }
  compatible([p.main,input.main??p.main,...Object.values(p.members).map(x=>x.runtime),runtime]);
  if(existing)(p.replaced??=[]).push(existing);
  used.push(agent);
  p.members[role]={role,agent,independent,runtime:reported(runtime),threadWindow:threadWindow(t.op)};
}

export function record(t,p,row,stage){
  const path=p.folder+'/'+row.role+'-'+stage+'-'+randomUUID()+'.json';
  const body=JSON.stringify(row,null,2);
  write(pathOf(t,path),body);
  return {path,hash:hash(body)};
}
export function load(t,ref){
  const body=fs.readFileSync(pathOf(t,ref.path));
  check(hash(body)===ref.hash,'评审记录或运行证据发生变化');
  return body;
}
const report=(t,member,stage)=>JSON.parse(load(t,member[stage]).toString('utf8'));

function validateFindings(row){
  check(hasText(row.summary) && Array.isArray(row.findings),'缺少评审说明或发现列表');
  const keys=new Set();
  for(const f of row.findings){
    check(validKey(f.key) && !keys.has(f.key) && /^P[0-3]$/.test(f.level) &&
      ['location','evidence','impact','fix'].every(k=>hasText(f[k])),'发现须有唯一根因 key、等级、位置、证据、影响和修复建议');
    check(['title','description','trigger'].every(k=>f[k]==null || hasText(f[k])),'标题、描述和触发条件须为非空文本');
    check(f.browser==null || typeof f.browser==='boolean','browser 必须为布尔值');
    keys.add(f.key);
  }
}

function validateCodeFinding(t,p,f,first,coverage){
  validateCause(t,f);
  if(f.outside!=null){
    const {ref,reason}=f.outside;
    check(p.target?.otherRefs.includes(ref) && hasText(reason) && Object.hasOwn(coverage,ref) &&
      (f.location===p.scope[ref] || f.location.replace(/:\d+$/,'')===p.scope[ref]) &&
      !f.id && !f.related && !f.relation && !f.regression && !f.verification &&
      !t.issues.some(i=>i.key===f.key || i.id===f.key),'范围外提醒须引用已确认的其他工作及无关依据，不能代替旧项或验证');
    return;
  }
  const prior=t.issues.find(i=>i.id===f.id);
  const browser=prior?.browser || first.findings.some(i=>i.key===f.key && i.browser);
  validateBlocker(browser?{...f,browser:true}:f);
  if(f.id){
    check(!f.related && !f.relation,'沿用未决编号时不可重新关联');
    return;
  }
  check(!t.issues.some(i=>i.phase==='code' && i.status!=='closed' && i.key===f.key),'相同未决根因须沿用编号');
  const same=p.history.find(i=>i.key===f.key);
  if(!same && !f.related && !f.relation)return;
  const old=p.history.find(i=>i.id===f.related);
  check(old && (!same || same===old) && hasText(f.reason) &&
    ['regression','derived','duplicate'].includes(f.relation),'须说明与已关闭代码问题的关系及新证据');
  if(f.relation==='duplicate')check(f.level==='P3','重复记录不得再次阻塞');
  if(f.relation==='derived')check(!same,'衍生问题须有独立根因');
  if(f.relation==='regression')check(f.level!=='P3','回归重开须有可达阻塞证据');
}

function validateFinal(t,p,member,row){
  const first=report(t,member,'first');
  check(typeof row.complete==='boolean' && (row.complete||hasText(row.gap)),'未完成须说明缺口');
  check(object(row.coverage) && Object.entries(row.coverage).every(([k,v])=>
    Object.hasOwn(p.scope,k) && hasText(v)),'coverage 必须逐项引用范围编号并提供证据');
  if(row.withdrawn!=null){
    check(object(row.withdrawn) && Object.entries(row.withdrawn).every(([key,proof])=>
      first.findings.some(f=>f.key===key) && hasText(proof)),'撤回须引用本人的初审 key 和反证');
  }
  for(const f of first.findings){
    const current=row.findings.find(x=>x.key===f.key);
    check(current || hasText(row.withdrawn?.[f.key]),'初审发现不能无依据消失');
    if(current && f.level!=='P3' && current.level==='P3')
      check(hasText(row.withdrawn?.[f.key]),'阻塞降级须提供反证');
  }
  for(const f of row.findings){
    if(f.outside!=null)check(!p.planning && p.quality && p.browserImpact,'仅代码复核支持范围外提醒');
    if(f.id!=null)check(p.old.includes(f.id),'无效旧问题编号');
    if(p.planning)validatePlanFinding(t,p,f);
    else if(p.quality && p.browserImpact)validateCodeFinding(t,p,f,first,row.coverage);
    if(f.verification!=null)check(p.planning && f.level==='P3' && targets.includes(f.verification.target) &&
      hasText(f.verification.expected) && f.relation!=='regression','移交须为规划 P3 并注明 target 和 expected');
  }
  check(row.resolved==null || object(row.resolved),'旧项关闭依据须按编号列出');
  for(const [id,proof] of Object.entries(row.resolved??{}))
    check(p.old.includes(id) && hasText(proof) && !row.findings.some(f=>f.id===id),'无效或矛盾的关闭依据');
  if(row.role==='AR'){
    check(!row.findings.length,'仲裁仅裁定争议');
    const {votes}=collect(t,p);
    for(const key of p.conflicts){
      const v=row.verdicts?.[key];
      check(hasText(v?.evidence) && (['unknown','dismiss'].includes(v.choice) ||
        votes.get(key).some(entry=>entry.role===v.choice)),'仲裁须逐项引用争议中的实际角色或给出明确裁定');
    }
  }
  if(row.role==='CR5'){
    check(Array.isArray(row.runs??[]),'runs 必须为数组');
    member.proofs=[];
    for(const run of row.runs??[]){
      check(targets.includes(run.kind) && [run.entry,run.expected,run.actual].every(hasText) &&
        /^[\w-]+\.(txt|log|md|json|png|jpg)$/i.test(run.evidence),'实测须提供入口、预期、结果及证据文件名');
      const path=p.folder+'/'+run.evidence;
      const content=fs.readFileSync(pathOf(t,path));
      check(content.length>0 && content.toString('utf8').trim(),'运行证据为空');
      member.proofs.push({path,hash:hash(content)});
    }
  }
}

export function panelStep(t,stage,input){
  const p=t.op.panel;
  check(p,'本操作没有评审组，旧版评审请先恢复');
  requireAnswered(t.op);
  if(stage==='reconcile'){
    check(object(input) && Object.keys(input).every(k=>['groups','disputes'].includes(k)),'请单独提交汇总参数，无冲突时使用空对象');
    check(!p.conflicts && p.roles.every(r=>p.members[r]?.final),'先完成全部固定角色，仅汇总一次');
    p.groups=input.groups??[];
    p.disputes=input.disputes??{};
    p.conflicts=collect(t,p).conflicts;
    return;
  }
  check(['register','replace','first','final'].includes(stage) &&
    Array.isArray(input.members) && input.members.length,'需要评审动作和成员列表');
  for(const row of input.members){
    const {role,agent}=row;
    check(p.conflicts ? role==='AR' && p.conflicts.length : p.roles.includes(role),'不在本阶段固定角色名单内');
    if(stage==='register'||stage==='replace'){
      register(t,p,input,row,stage==='replace');
      continue;
    }
    const member=p.members[role];
    check(member && agent===member.agent && !member[stage],'角色身份不符或重复提交');
    validateFindings(row);
    if(row.baseline!=null)check(stage==='final','测试基线只在独立复核时提交');
    if(stage==='first')check(row.checks==null && !row.findings.some(f=>f.id!=null || f.related!=null || f.relation!=null || f.outside!=null || f.cause!=null),'初审不交付历史问题或范围外判断');
    else{
      check(member.first,'请先提交独立初审');
      validateFinal(t,p,member,row);
      validateChecks(p,row);
      validateBaselineReview(p.testComparison,row);
    }
    if(p.browserImpact){
      if(role==='CR5' && (stage==='first' || row.browserImpact!=null))
        assess(p,stage==='first'?'CR5':'followup',row.browserImpact);
      if(row.findings.some(f=>f.browser)){
        p.browserImpact.finding=true;
        requireBrowser(p);
      }
    }
    member[stage]=record(t,p,row,stage);
  }
}

// 每个角色独自提交，主会话只能标记同源关系或提出争议，不能提供替代发现列表。
function regressionCase(f){
  const {target,initial,expected,unchanged}=f.regression;
  return JSON.stringify([target,initial,f.trigger,expected,unchanged]);
}

function collect(t,p){
  const reports=p.roles.filter(role=>p.members[role]?.final).map(role=>{
    const m=p.members[role];
    const first=report(t,m,'first');
    for(const ref of m.proofs??[])load(t,ref);
    const final=report(t,m,'final');
    // 只在汇总副本继承初审标记，不改写评审者的原始报告。
    const browserKeys=new Set(first.findings.filter(f=>f.browser).map(f=>f.key));
    for(const f of final.findings)if(browserKeys.has(f.key))f.browser=true;
    return final;
  });
  const keys=new Set(reports.flatMap(r=>[...r.findings.map(f=>f.key),...Object.keys(r.withdrawn??{})]));
  const aliases=new Map();
  check(Array.isArray(p.groups) && object(p.disputes),'汇总参数格式错误');
  for(const group of p.groups){
    check(Array.isArray(group) && group.length>1,'合并需要多个根因');
    for(const key of group){
      check(keys.has(key) && !aliases.has(key),'同源引用重复或未知');
      aliases.set(key,group[0]);
    }
  }
  const oldIds=new Map(),canonical=k=>aliases.get(k)??k;
  for(const r of reports)for(const f of r.findings){
    const id=f.id??((p.planning || p.quality) && f.relation==='regression'?f.related:null);
    if(!id)continue;
    const key=canonical(f.key);
    check(!oldIds.has(key) || oldIds.get(key)===id,'不同旧编号不能合并');
    oldIds.set(key,id);
  }
  const root=k=>oldIds.get(canonical(k))??canonical(k);
  const votes=new Map(),conflicts=new Set(),gaps=[];
  const add=(key,v)=>{
    if(!votes.has(key))votes.set(key,[]);
    votes.get(key).push(v);
  };
  for(const r of reports){
    const role=r.role;
    if(!r.complete)gaps.push(role+' '+r.gap);
    if(!Object.keys(r.coverage).length)gaps.push(role+' 缺少检查范围');
    for(const f of r.findings){
      check(!p.old.includes(root(f.key)) || oldIds.has(canonical(f.key)),'旧项必须携带 id');
      add(root(f.key),{role,f});
    }
    for(const [id,proof] of Object.entries(r.resolved??{}))add(id,{role,proof});
  }
  // 只有明确的反证才构成分歧，未提及不算反对。
  for(const row of reports){
    for(const [key,proof] of Object.entries(row.withdrawn??{})){
      const list=votes.get(root(key));
      if(list?.some(v=>v.f && v.role!==row.role) && !list.some(v=>v.role===row.role))
        add(root(key),{role:row.role,proof});
    }
  }
  for(const [key,reason] of Object.entries(p.disputes)){
    check(votes.has(root(key)) && hasText(reason),'争议缺少关联发现或理由');
    conflicts.add(root(key));
  }
  for(const [key,list] of votes){
    const kinds=new Set(list.map(({f})=>!f?'resolved':
      f.outside?'outside':
      f.verification?'verify':f.level!=='P3'?'block':
      ['duplicate','rejected'].includes(f.relation)?'duplicate':'advice'));
    if(!p.planning && p.quality && new Set(list.filter(v=>v.f?.regression)
      .map(({f})=>regressionCase(f))).size>1)conflicts.add(key);
    if(list.some(v=>v.f?.relation==='regression'))conflicts.add(key);
    if(kinds.has('verify') && new Set(list.filter(v=>v.f?.verification)
      .map(({f})=>JSON.stringify([f.trigger,f.verification.target,f.verification.expected]))).size>1)conflicts.add(key);
    if(kinds.size>1)conflicts.add(key);
    const old=t.issues.find(i=>i.id===key);
    if(old && old.level!=='P3' && (kinds.has('advice') || kinds.has('verify')))conflicts.add(key);
  }
  for(const key of Object.keys(p.scope)){
    if(!p.planning?.carry[key] && !reports.some(r=>Object.hasOwn(r.coverage,key)))gaps.push('未覆盖 '+key);
  }
  const cr5=reports.find(r=>r.role==='CR5');
  const tested=new Set(cr5?.runs?.map(run=>run.kind));
  for(const kind of p.targets??[]){
    if(!tested.has(kind))gaps.push('缺少实际入口验证 '+kind);
  }
  return {votes,gaps,conflicts:[...conflicts],cr5,tested,reports,root};
}

export function aggregate(t,data,unavailable){
  const p=t.op.panel;
  if(!unavailable && p?.planning?.mode==='focused'){
    const plan=t.artifacts.findLast(a=>a.action==='plan');
    const current=planningScope(t,fs.readFileSync(pathOf(t,plan.path),'utf8'));
    check(current.mode==='focused' && current.baseReport===p.planning.baseReport,'复审依据已变化，请重启评审');
  }
  if(unavailable){
    p.groups??=[];
    p.disputes??={};
    p.conflicts??=collect(t,p).conflicts;
  }
  check(p?.conflicts && !data.review && !data.runtime.reviewer && !data.decisions?.length,'须先完成全部角色并汇总，不能用手写结论或追加决定替代');
  const members=Object.values(p.members);
  if(p.main)compatible([p.main,data.runtime.main,...members.map(m=>m.runtime)]);
  data.runtime.reviewers=[...members,...(p.replaced??[])].map(({role,agent,runtime,threadWindow})=>({
    ...reported(runtime),role,agent,threadWindow,replaced:p.members[role].agent!==agent
  }));
  const {votes,gaps,conflicts,cr5,tested,reports,root}=collect(t,p);
  let verdicts={};
  if(unavailable)gaps.push(unavailable);
  if(conflicts.length && !unavailable){
    check(p.members.AR?.final,'存在重大分歧，需要新建独立仲裁者 AR');
    load(t,p.members.AR.first);
    const ar=report(t,p.members.AR,'final');
    if(!ar.complete)gaps.push('AR '+ar.gap);
    else verdicts=Object.fromEntries(conflicts.map(key=>[key,ar.verdicts[key]]));
  }
  const findings=[],resolved={},duplicates=[],transfers=[],outside=[];
  for(const [key,list] of votes){
    let chosen=list.toSorted((a,b)=>(a.f?.level??'Z').localeCompare(b.f?.level??'Z') ||
      Number(!!b.f?.regression)-Number(!!a.f?.regression) ||
      Number(!!b.f?.regression?.failure)-Number(!!a.f?.regression?.failure))[0];
    if(conflicts.includes(key)){
      const v=verdicts[key];
      if(!v || v.choice==='unknown'){
        gaps.push('未决争议 '+key);
        continue;
      }
      if(v.choice==='dismiss')chosen={proof:v.evidence};
      else {
        chosen=list.find(x=>x.role===v.choice);
        check(chosen,'仲裁必须引用该争议中的实际角色');
      }
    }
    if(chosen.f){
      if(chosen.f.outside){
        check(!p.old.includes(key) && !list.some(v=>v.f?.id || v.f?.relation==='regression'),
          '不能合并历史问题为范围外提醒');
        outside.push({...chosen.f,role:chosen.role});
        continue;
      }
      const {level,title,description,location,evidence,impact,fix}=chosen.f;
      const browser=list.some(v=>v.f?.browser);
      const {refs,trigger,beforeCode,requiredProperty,related,relation,reason,decision}=chosen.f;
      // 提交关闭依据或撤回反证的角色不算作该发现的来源。
      const roles=[...new Set(list.filter(v=>v.f).map(v=>v.role))];
      const f={key,level,title,description,trigger,location,evidence,impact,fix,roles,...(browser?{browser}:{}),
        ...(p.planning?{refs,beforeCode,requiredProperty,related,relation,reason,decision,rootKey:chosen.f.key}:{}),
        ...(!p.planning && p.quality?{rootKey:chosen.f.key,related,relation,reason,basis:chosen.f.basis,
          mechanism:chosen.f.mechanism,highImpact:chosen.f.highImpact,cause:chosen.f.cause,
          regression:level==='P3'?undefined:chosen.f.regression}:{}),
        ...(p.old.includes(key)?{id:key}:{})};
      if(f.regression){
        // 定级和实测可以来自不同成员，绝不借用另一场景的失败。
        const observed=f.regression.failure?chosen:list.find(v=>v.f?.regression?.failure &&
          regressionCase(v.f)===regressionCase(f));
        if(observed){
          f.failureRole=observed.role;
          f.regression={...f.regression,failure:observed.f.regression.failure};
        }
      }
      if((p.planning && ['duplicate','rejected'].includes(relation)) || (p.quality && relation==='duplicate')){
        duplicates.push(f);
      }else if(chosen.f.verification){
        if(unavailable)continue;
        const item=addVerification(t,{...f,key:chosen.f.key,verification:chosen.f.verification});
        transfers.push({...item,relation});
        if(f.id)resolved[f.id]='移交 '+item.id+' · '+evidence;
      }else{
        if((p.planning || p.quality) && relation==='regression'){
          if(unavailable)continue;
          f.id=related;
          const prior=t.issues.find(i=>i.id===related);
          prior.previousProof=prior.proof;
          delete prior.proof;
          delete prior.response;
          prior.status='open';
        }
        findings.push(f);
      }
    }else if(!unavailable && p.old.includes(key))resolved[key]=chosen.proof;
  }
  if(p.verificationItems){
    const retained=new Set(findings.filter(f=>f.level!=='P3').map(f=>f.key));
    verifyItems(t,p,reports,gaps,unavailable,(a,b)=>root(a)===root(b) && retained.has(root(a)));
    for(const v of p.verificationItems)
      if(v.regression && v.status==='pending')delete resolved[v.source];
  }
  if(p.browserImpact){
    const impact=p.browserImpact;
    if(!impact.CR5)impact.required=true;
    impact.ran=tested.has('playwright');
    if(impact.required && !impact.ran && !p.targets?.includes('playwright'))gaps.push('缺少 Playwright 实测');
    if(!impact.ran || !cr5?.complete){
      for(const id of impact.old)delete resolved[id];
    }
  }
  const completedRoles=reports.filter(row=>row.complete).map(row=>row.role);
  const cr4=reports.find(row=>row.role==='CR4');
  gaps.push(...baselineGaps(p.testComparison,cr4));
  let baseline=cr4?.complete?cr4.baseline:undefined;
  if(baseline?.result==='defect'){
    const group=[...votes].find(([,list])=>list.some(v=>v.role==='CR4' && v.f?.key===baseline.key));
    if(!findings.some(f=>f.level!=='P3' && f.key===group?.[0])){
      baseline={result:'gap',evidence:'原缺陷未获确认，仍需独立核实失败原因'};
      gaps.push('测试基线待核实 · '+baseline.evidence);
    }
  }
  const previous=Object.fromEntries(t.issues.filter(i=>p.old.includes(i.id))
    .map(i=>[i.id,{level:i.level,title:i.title||i.location}]));
  data.review={...p,findings,resolved,gaps,completedRoles,verdicts,previous,
    ...(p.planning?{duplicates,transfers}:{duplicates,outside,baseline,runs:cr5?.runs??[]})};
  return data.runtime.reviewers.map(m=>m.agent);
}
