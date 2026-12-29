import fs from 'node:fs';
import {dirOf,safePath,hash,write} from './workspace.mjs';
import {check,hasText} from './rules.mjs';

export const targets=['cli','api','library','playwright','other'];
export const activeItems=t=>(t.verificationItems??[]).filter(v=>v.status!=='retired');
const pending=v=>v.status==='pending';

const object=x=>x && typeof x==='object' && !Array.isArray(x);
const fields=(v,keys)=>object(v) && keys.every(k=>hasText(v[k]));
const exitStatus=v=>v===null || Number.isInteger(v);
const validScenario=v=>fields(v,['initial','expected','unchanged']) && targets.includes(v.target);
const usableRef=(t,ref)=>{
  const m=typeof ref==='string' && /^([RD])([1-9]\d*)$/.exec(ref);
  return m && Number(m[2])<=(m[1]==='R'?t.requirements:t.decisions).length;
};
const condition=v=>JSON.stringify([v.target,v.initial,v.trigger,v.expected,v.unchanged]);

// 新规划提交的是需要新增或更新的场景。省略已有项不等于取消需求。
export function planChecks(t,list){
  check(Array.isArray(list),'规划须提交 critical 数组，无关键行为填 []');
  const items=t.verificationItems??=[];
  const seen=new Set();
  for(const raw of list){
    check(validScenario(raw) && fields(raw,['key','trigger','risk']) &&
      /^[\p{L}\p{N}_.-]{1,100}$/u.test(raw.key) && Array.isArray(raw.refs) &&
      raw.refs.length && raw.refs.every(ref=>usableRef(t,ref)),'关键行为缺少有效场景、风险或需求与决定依据');
    const {key,refs,target,initial,trigger,expected,unchanged,risk}=raw;
    const data={key,refs,target,initial,trigger,expected,unchanged,risk};
    let v=items.find(i=>i.critical && i.key===key && i.status!=='retired');
    const same=items.find(i=>i.critical && i.status!=='retired' && condition(i)===condition(data));
    if(!v && same) v=same;
    check(!same || same===v,'关键行为重复，请合并相同场景');
    if(!v){
      v={id:'V'+(items.length+1),key,source:'plan',critical:true,roles:['CR4','CR5']};
      items.push(v);
    }
    check(!seen.has(v.id),'同一规划的关键行为不可重复');
    seen.add(v.id);
    if(condition(v)!==condition(data)){
      v.status='pending';
      v.plan=t.plan;
      v.requirements=t.requirements.length;
      v.decisions=t.decisions.length;
      delete v.proof;
      delete v.implementation;
    }
    Object.assign(v,data,{key:v.key});
  }
  const rows=activeItems(t).filter(v=>v.critical);
  if(!rows.length)return '';
  const line=s=>String(s).replace(/[\r\n\u2028\u2029]+/g,' ').replace(/[\\`*_\[\]<>|]/g,'\\$&');
  return '\n\n## 关键行为验收\n\n'+rows.map(v=>
    '- '+v.id+' · '+v.refs.join('、')+' · '+v.target+' · '+[v.initial,v.trigger,v.expected,'保持 '+v.unchanged,'风险 '+v.risk].map(line).join(' → ')
  ).join('\n')+'\n';
}

export function validateBlocker(f){
  if(f.level==='P3')return;
  check(fields(f,['trigger','basis','mechanism']),'代码阻塞须提供真实触发条件、契约依据和错误机制');
  if(f.level==='P2')check(typeof f.highImpact==='boolean','P2 需明确 highImpact');
  if(f.level!=='P2'||f.highImpact){
    check(validScenario(f.regression) && (!f.browser || f.regression.target==='playwright'),
      '高影响缺陷须提供 regression 场景和实际入口');
    if(f.regression.failure!==undefined)validateFailure(f.regression.failure,true);
  }else check(f.regression==null,'普通 P2 无需登记高影响回归');
}

function validateFailure(f,review=false){
  check(fields(f,['entry','actual']) && exitStatus(f.exitCode) &&
    (review?f.method==='review':['minimal','isolated'].includes(f.method)),
    '修复前证据须含来源、执行入口、实际失败和退出状态');
}

function intact(t,ref){
  if(!ref)return false;
  try{return hash(fs.readFileSync(safePath(dirOf(t),ref.path)))===ref.hash;}
  catch{return false;}
}

// 保存脱敏的原始失败观察。版本指发现缺陷时的实现，不能用任务起点冒充。
function saveFailure(t,v,failure,review=false,role){
  validateFailure(failure,review);
  const {method,entry,actual,exitCode}=failure;
  const value={method,role,entry,actual,exitCode,code:v.failedCode,issue:v.source,item:v.id,trigger:v.trigger};
  const body=JSON.stringify(value,null,2)+'\n';
  const digest=hash(body);
  const path='evidence/failures/'+digest+'.json';
  write(safePath(dirOf(t),path),body);
  v.before={...value,file:{path,hash:digest}};
}

export function trackRegression(t,f){
  const {target,initial,expected,unchanged,failure}=f.regression;
  const items=t.verificationItems??=[];
  let v=items.find(i=>i.regression && i.source===f.id && i.status!=='retired');
  const data={target,initial,expected,unchanged,trigger:f.trigger};
  if(!v){
    v={id:'V'+(items.length+1),key:f.rootKey,source:f.id,regression:true,roles:['CR4','CR5']};
    items.push(v);
  }
  const same=condition(v)===condition(data);
  if(!same || f.relation==='regression'){
    Object.assign(v,data,{requirements:t.requirements.length,decisions:t.decisions.length,
      failedCode:t.code,review:t.reviews.length+1,plan:t.plan});
    delete v.before;
    delete v.implementation;
  }
  v.status='pending';
  // 本轮双方已证实的同一失败仍需重验，但不能在登记该阻塞时抹掉刚核实的证据。
  if(!same || !v.proof?.failed || v.proof.review!==t.reviews.length+1 || v.proof.code!==t.code)delete v.proof;
  if(failure && !intact(t,v.before?.file)){
    v.failedCode=t.code;
    saveFailure(t,v,failure,true,f.failureRole);
  }
  f.item=v.id;
  return v;
}

export function proofIntact(t){
  const last=t.reviews?.at(-1);
  if(!last?.proofs)return true;
  return last.phase==='code' && last.code===t.code && last.proofs.length>0 &&
    (!last.target || last.target.fingerprint===t.head) &&
    last.proofs.every(ref=>intact(t,ref)) &&
    activeItems(t).every(v=>v.proof?.review===t.reviews.length && v.proof.code===t.code);
}

export function verificationSummary(items=[]){
  const active=items.filter(v=>v.status!=='retired');
  const count=key=>{
    const list=active.filter(v=>v[key]);
    return list.filter(v=>v.status==='verified').length+'/'+list.length;
  };
  return {critical:count('critical'),regression:count('regression'),
    pending:active.filter(pending).map(v=>v.id)};
}


export function addVerification(t,f){
  const items=t.verificationItems??=[];
  const {target,expected}=f.verification;
  let v=items.find(x=>!x.regression && x.key===f.key && x.target===target && x.trigger===f.trigger && x.expected===expected && x.status!=='retired');
  if(!v){
    v={id:'V'+(items.length+1),key:f.key,source:f.id??f.related??f.key,refs:f.refs,plan:t.plan,review:t.reviews.length+1,
      requirements:t.requirements.length,decisions:t.decisions.length,trigger:f.trigger,target,expected,
      roles:['CR4','CR5'],status:'pending'};
    items.push(v);
  }
  return v;
}

export function implementation(t,data){
  const items=activeItems(t);
  const failures=data.failures??{};
  check(object(failures),'failures 须按回归项编号提供');
  for(const [id,failure] of Object.entries(failures)){
    const v=items.find(v=>v.id===id && v.regression);
    check(v && !intact(t,v.before?.file),'只能补充缺失的回归失败证据 '+id);
    saveFailure(t,v,failure);
  }
  const notes=data.verification??{};
  check(notes && typeof notes==='object' && !Array.isArray(notes) &&
    Object.keys(notes).every(id=>items.some(v=>v.id===id)),'实现验证编号无效');
  for(const v of items){
    check(hasText(notes[v.id]),'请记录验证结果或缺口 verification.'+v.id);
    v.implementation={code:t.code+1,note:notes[v.id]};
    v.status='pending';
    delete v.proof;
  }
  const adjacent=data.adjacent??[];
  check(Array.isArray(adjacent),'相邻修复须按场景列出');
  for(const raw of adjacent){
    check(validScenario(raw) && fields(raw,['basis','trigger','before','after','test']) &&
      t.issues.some(i=>i.id===raw.source && i.phase==='code' && i.status!=='closed') &&
      hasText(data.handled?.[raw.source]),'相邻修复须关联本次处理的 F，提供共同约定、触发、修复前后结果和测试位置');
    const {source,basis,trigger,target,initial,expected,unchanged,before,after,test}=raw;
    const list=t.adjacent??=[];
    let row=list.find(a=>a.status==='pending' && condition(a)===condition(raw));
    if(!row){
      row={id:'A'+(list.length+1),status:'pending'};
      list.push(row);
    }
    Object.assign(row,{source,basis,trigger,target,initial,expected,unchanged,before,after,test,
      code:t.code+1,requirements:t.requirements.length,decisions:t.decisions.length});
    delete row.proof;
  }
  for(const a of t.adjacent??[])if(a.status==='pending'){
    a.item=items.find(v=>condition(a)===condition(v))?.id;
  }
}

export function validateChecks(p,row){
  if(row.checks==null)return;
  check(['CR4','CR5'].includes(row.role) && typeof row.checks==='object' && !Array.isArray(row.checks),
    '验证项由 CR4 和 CR5 分别核实');
  for(const [id,c] of Object.entries(row.checks)){
    const item=p.verificationItems?.find(v=>v.id===id)??p.adjacent?.find(v=>v.id===id && !v.item);
    check(item && hasText(c?.evidence) && ['pass','fail','gap','retired'].includes(c.result),'未知验证项或缺少核实依据 '+id);
    if(c.result==='retired'){
      const match=/^([RD])(\d+)$/.exec(c.ref);
      check(match && Object.hasOwn(p.scope,c.ref) &&
        Number(match[2])>(match[1]==='R'?item.requirements:item.decisions),'不适用须引用移交之后的需求或决定 '+id);
    }
    if(c.result==='fail')check(row.findings.some(f=>f.key===c.key && f.level!=='P3' && !f.outside),'实测失败必须引用本人报告的阻塞根因 '+id);
    if(c.result!=='pass')continue;
    if(row.role==='CR4' && p.quality)
      check(fields(c,['test','assertion','actual']) && exitStatus(c.exitCode),'须提供测试入口、断言、实际结果和退出状态 '+id);
    if(row.role==='CR5'){
      const matches=row.runs?.filter(run=>run.evidence===c.run)??[];
      check(matches.some(run=>run.kind===item.target),'实测通过须引用本轮对应入口的证据文件 '+id);
      const [run]=matches;
      if(p.quality)check(matches.length===1 && run.item===id && run.trigger===item.trigger &&
        run.expected===item.expected && hasText(run.actual) && exitStatus(run.exitCode),'实测记录须唯一匹配验证场景 '+id);
    }
  }
}

// 失败也必须有同一场景的测试和入口实测，且两人所指的阻塞经过合并、仲裁后确实保留。
function measuredFailure(v,a,b,runs,retained){
  if(a?.result!=='fail'||b?.result!=='fail'||!retained(a.key,b.key) ||
    !fields(a,['test','assertion','actual']) || !exitStatus(a.exitCode))return false;
  const matches=(runs??[]).filter(run=>run.evidence===b.run);
  const [run]=matches;
  return matches.length===1 && run.kind===v.target && run.item===v.id && run.trigger===v.trigger &&
    run.expected===v.expected && hasText(run.actual) && exitStatus(run.exitCode);
}

// 两位分别提交，主会话的实现记录、其他入口的实测均不能替代。
export function verifyItems(t,p,reports,gaps,unavailable,retained=()=>false){
  const cr4=reports.find(r=>r.role==='CR4'),cr5=reports.find(r=>r.role==='CR5');
  for(const item of [...p.verificationItems??[],...p.adjacent??[]]){
    const v=(item.id.startsWith('A')?t.adjacent:t.verificationItems).find(x=>x.id===item.id);
    if(v.item){
      const shared=p.verificationItems.find(x=>x.id===v.item);
      Object.assign(v,{status:shared.status,proof:shared.proof});
      Object.assign(item,v);
      continue;
    }
    const a=cr4?.checks?.[v.id],b=cr5?.checks?.[v.id];
    const complete=!unavailable && cr4?.complete && cr5?.complete;
    const retired=complete && a?.result==='retired' && b?.result==='retired' && a.ref===b.ref;
    if(!retired){
      if(!p.targets?.includes(v.target))(p.targets??=[]).push(v.target);
      if(v.target==='playwright' && p.browserImpact)p.browserImpact.required=true;
    }
    const missingBefore=v.regression && !retired && !intact(t,v.before?.file);
    if(missingBefore)gaps.push(v.id+' 缺少修复前真实失败证据');
    v.status=retired?'retired':!missingBefore && complete && a?.result==='pass' && b?.result==='pass'?'verified':'pending';
    v.proof={code:t.code,review:t.reviews.length+1,CR4:a,CR5:b};
    Object.assign(item,v);
    if(pending(v)){
      if(complete && !missingBefore && measuredFailure(v,a,b,cr5.runs,retained))v.proof.failed=true;
      else gaps.push(v.id+' 未完成独立核实，CR4 '+(a?.result??'缺失')+'，CR5 '+(b?.result??'缺失'));
    }
  }
}

export function checkArchive(t){
  check(!t.adjacent?.some(pending),'尚有未独立核实的相邻修复，不能归档');
  check(proofIntact(t),'评审证据已变化，请重新评审');
  check(activeItems(t).every(v=>v.status==='verified' && v.proof?.code===t.code),'尚有必须验证的移交项，不能归档');
}
