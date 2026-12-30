import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {check,hasText} from './rules.mjs';
import {commandPrefix} from './layout.mjs';
import {hash,safePath,dirOf} from './workspace.mjs';
import {targets as kinds} from './verification.mjs';

export const runningCode=t=>t?.autoCode && !t.autoCode.reason;

// 只复用有校验依据的完整阻塞。旧记录仍可阅读，不能补造当时的指纹。
function signature(t){
  return hash(JSON.stringify([t.round,t.plan,t.code,t.requirements,t.decisions,t.issues,
    t.verificationItems,t.adjacent,t.reviews.length,t.reviews.at(-1).target,t.reviews.at(-1).targets]));
}

export function bindReview(t){
  const last=t.reviews.at(-1);
  const refs=['plan','code'].map(action=>t.artifacts.findLast(a=>a.action===action));
  if(refs.some(a=>!a))return;
  last.repairBasis={signature:signature(t),files:refs.flatMap(a=>[
    {path:a.path,hash:a.hash},a.matrix,a.payload
  ].filter(Boolean))};
}

function intact(t,ref){
  try{return hash(fs.readFileSync(safePath(dirOf(t),ref.path)))===ref.hash;}
  catch{return false;}
}

export function autoCodeEntry(t,env,targets=[]){
  if(['planned','plan-pass','plan-advice'].includes(t.state))return 'code';
  const r=t.reviews.at(-1);
  if(t.state!=='code-blocked' || env.drift || env.forceReview || r?.phase!=='code' || r.outcome!=='blocked' ||
    !r.codeConvergence?.complete || r.gaps?.length!==0 || r.fixedRoles?.done!==5 || r.fixedRoles.total!==5 ||
    r.code!==t.code || r.round!==t.round || r.plan!==t.plan || r.target?.fingerprint!==t.head ||
    !r.proofs?.length || !r.repairBasis || r.repairBasis.signature!==signature(t) ||
    targets.some(kind=>!r.targets.includes(kind)) ||
    ![...r.repairBasis.files,...r.proofs].every(ref=>intact(t,ref)))return 'review-code';
  return 'code';
}

// 语义范围由技能结合原需求核对。允许显式增加必测入口，不允许用补充说明减少检查。
export function beginCode(t,input,env,required=[]){
  check(Array.isArray(required) && required.every(k=>kinds.includes(k)),'自动实现的必测入口无效');
  const targets=[...new Set([...required,...(/playwright/i.test(input)?['playwright']:[])])];
  const next=autoCodeEntry(t,env,targets);
  check(!/^(?:请)?(?:新增|增加|添加).{1,32}功能[。！!]?$/u.test(input),
    '新增业务需求请先用 '+commandPrefix+'plan 补充规划');
  check(next==='code' || !/^(?:请)?先(?:修改|改|修复|写|实现|调整)/u.test(input),
    '当前必须先评审，要求先修改请用 '+commandPrefix+'code');
  t.autoCode={id:randomUUID(),input,targets,limit:3,reviews:0,steps:[]};
  return next;
}

export function advanceCode(t,action,path,runtime,review){
  if(!runningCode(t))return;
  const run=t.autoCode;
  const step={action,path,code:t.code,runtime};
  run.steps.push(step);
  if(action==='code')return 'review-code';
  check(action==='review-code','自动实现不能执行其他动作');
  if(review)step.completedRoles=[...review.completedRoles,...(Object.keys(review.verdicts).length?['AR']:[])];
  const r=t.reviews.at(-1);
  step.outcome=r.outcome;
  step.gaps=r.gaps;
  if(r.gaps.length || !r.codeConvergence?.complete || r.outcome==='incomplete'){
    run.reason='incomplete';
    return;
  }
  run.reviews++;
  if(['pass','advice'].includes(r.outcome))run.reason='ready';
  else if(run.reviews>=run.limit)run.reason='limit';
  else return 'code';
}

export function checkHandled(t,data){
  for(const item of t.issues){
    if(item.phase==='code' && item.level!=='P3' && item.status!=='closed')
      check(hasText(data.handled?.[item.id]),'自动修复须逐项说明处置或反证 '+item.id);
  }
}

// 只比较独立复评确认的两次实际修复。无可靠归因时不从趋势或相似标题推断。
export function failedRepairs(t){
  const repeated=t.reviews.at(-1).codeConvergence.repeated;
  const failed=[];
  for(const id of repeated){
    const item=t.issues.find(i=>i.id===id);
    const attempts=item.repairs.slice(-2);
    const [a,b]=attempts;
    if(!b || a.code>=b.code || b.code!==t.code)continue;
    if(attempts.every(x=>x.failed && x.changed && x.blocker && hasText(x.failure) &&
      ['key','trigger','mechanism','impact'].every(k=>hasText(x[k]) && x[k]===item[k])))
      failed.push({id,attempts});
  }
  return failed;
}

export function checkStrategy(failed,data){
  const normalize=s=>s.trim().replace(/\s+/g,' ');
  for(const {id,attempts} of failed){
    check(hasText(data.change) && !attempts.some(a=>[a.change,a.response].some(s=>s &&
      normalize(s)===normalize(data.change))),'同一缺陷连续修复无效，须提供可验证的新方案或记录停止原因 '+id);
  }
}
