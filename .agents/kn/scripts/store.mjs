import fs from 'node:fs';
import path from 'node:path';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { read, safePath, dirOf, write, hash, snapshot, changes } from './workspace.mjs';
import { check, workflowState } from './rules.mjs';
import {proofIntact,verificationSummary} from './verification.mjs';
import { nextCommands } from './guidance.mjs';
import {renderTaskStatus} from './task-status.mjs';
import { hints, receipt } from './runtime.mjs';
import {advisorInput} from './advisor.mjs';
import {gitHint,gitPosition} from './external.mjs';
import {projectView,currentTests} from './project.mjs';
import { pendingQuestion } from './questions.mjs';
import { isTaskId, nextId, taskLabel } from './naming.mjs';
import { config } from './config.mjs';

const tasks = () => safePath('tasks');
export const now = () => new Date().toISOString();
export const session = hash(process.env.KN_SESSION_ID || process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID || '');
export const hasSession = session !== hash('');
export const schema = config.schema;
export function all() {
  if (!fs.existsSync(tasks())) return [];
  const list = [];
  for (const id of fs.readdirSync(tasks())) {
    if (!isTaskId(id)) continue;
    const file = safePath('tasks',id,'task.json');
    if (!fs.existsSync(file)) continue;
    const t = read(file);
    check(t.id === id && t.schema === schema, '任务格式不兼容，保留原始资料并检查版本 ' + id);
    list.push(t);
  }
  return list;
}

// Serialize short state transitions only. No lock is held while a model is working.
export function locked(fn, waitMs = 0) {
  fs.mkdirSync(safePath(),{recursive:true,mode:0o700});
  const file = safePath('transaction.lock');
  const token = randomUUID();
  const candidate = safePath('lock-' + token);
  write(candidate,{token,pid:process.pid,host:hostname(),at:now()});
  try {
    const deadline = Date.now()+waitMs;
    let reclaimed = false;
    for (;;) {
      try { fs.linkSync(candidate,file); break; }
      catch (err) {
        if (err.code !== 'EEXIST') throw err;
        let old;
        try { old = read(file); }
        catch (e) {
          if (e.code === 'ENOENT') continue; // 读取期间持有者已释放。
          throw e;
        }
        let dead = false;
        if (old.host === hostname()) {
          try { process.kill(old.pid,0); } catch (e) { dead = e.code === 'ESRCH'; }
        }
        if (!dead && old.host === hostname() && Date.now()<deadline) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
          continue;
        }
        check(dead && !reclaimed, '有其他状态事务正在运行，请稍后重试。跨主机遗留锁须先确认原进程已停止');
        reclaimed = true;
        // Only one contender can claim a given abandoned lock.
        const claim = safePath('stale-' + old.token);
        fs.linkSync(file,claim);
        if (read(file).token === old.token) fs.unlinkSync(file);
      }
    }
    try { return fn(); }
    finally { if (read(file).token === token) fs.unlinkSync(file); }
  } finally { fs.unlinkSync(candidate); }
}

export function create(requirement, suggestion, exploring=false) {
  const {name,title} = taskLabel(requirement,suggestion);
  // 在同一事务中分配编号并独占创建目录，已归档或未写完的目录也保留。
  fs.mkdirSync(tasks(),{recursive:true,mode:0o700});
  const id = nextId(name,fs.readdirSync(tasks()));
  fs.mkdirSync(safePath('tasks',id),{mode:0o700});
  const t = {id,title,schema,owner:session,state:'idle',round:0,plan:0,code:0,revision:0,
    issues:[],reviews:[],history:[],artifacts:[],requirements:[],decisions:[],web:false};
  if(!exploring)initBaseline(t);
  return t;
}

export function initBaseline(t){
  const snap = snapshot(dirOf(t));
  write(safePath(dirOf(t),'baseline','index.json'),snap);
  t.baseline = snap.digest;
  t.head = snap.digest;
  t.gitPosition=gitPosition()??null;
  t.headFile = 'baseline/index.json';
}
export function save(t,event,details={}) {
  const dir = dirOf(t);
  t.revision++;
  t.updated = now();
  t.history.push({at:t.updated,rev:t.revision,event,state:t.state,round:t.round,
    ...(t.autoCode?{autoCodeId:t.autoCode.id,autoCodeReason:t.autoCode.reason}:{}),
    ...(t.autoPlan?{autoId:t.autoPlan.id,autoReason:t.autoPlan.reason}:{}),...details});
  // task.json is authoritative. All other indexes and summaries are rebuildable.
  write(safePath(dir,'task.json'),t);
  write(safePath(dir,'events.jsonl'),t.history.map(h=>JSON.stringify(h)).join('\n')+'\n');
  for (const k of ['requirements','decisions']) {
    write(safePath(dir,k+'.md'),t[k].join('\n\n')+'\n');
  }
  const binding = safePath('sessions',session+'.json');
  write(binding,{task:t.owner === session ? t.id : null, revision:t.revision});
}
export function inspect(t) {
  const dir = dirOf(t);
  const current = snapshot();
  if(!t.baseline && t.state==='exploring'){
    const drift=!!t.op && current.digest!==t.op.base;
    const external=drift?changes(read(safePath(dir,t.headFile)),current)
      .map(item=>({...item,original:null})):[];
    return {current,drift,planChanged:false,external,changes:[],gitHint:drift?gitHint(t.gitPosition,external):undefined};
  }
  const baseline = read(safePath(dir,'baseline/index.json'));
  const head = read(safePath(dir,t.headFile));
  const plan = t.artifacts.findLast(a => a.action === 'plan');
  const parts=[plan,plan?.matrix].filter(Boolean);
  const hashes=parts.map(a=>{
    const file=safePath(dir,a.path);
    return fs.existsSync(file)?hash(fs.readFileSync(file)):null;
  });
  const planChanged=parts.some((a,i)=>a.hash!==hashes[i]);
  const changedPlanHash=planChanged?hash(JSON.stringify(hashes)):undefined;
  const evidenceChanged=['code-pass','code-advice'].includes(t.state) && !proofIntact(t);
  const drift=current.digest!==t.head,external=changes(head,current);
  return {current,planChanged,changedPlanHash,evidenceChanged,drift,external,
    gitHint:drift?gitHint(t.gitPosition,external):undefined,changes:changes(baseline,current)};
}
export function setHead(t,snap) {
  t.head = snap.digest;
  t.gitPosition=gitPosition()??null;
  t.headFile = 'checkpoints/tree-' + snap.digest + '.json';
  write(safePath(dirOf(t),t.headFile),snap);
}
export function view(t,inspection) {
  if (!t || t.op) return t;
  if (inspection?.planChanged) return {...t,state:'plan-changed',
    autoPlan:t.autoPlan?.reason==='ready'?undefined:t.autoPlan};
  if (inspection?.drift && (t.state==='plan-pass' ||
      (t.state==='plan-advice' && t.autoPlan?.reason==='ready')))return {...t,state:'planned',autoPlan:undefined};
  if ((inspection?.drift || inspection?.evidenceChanged) && ['code-pass','code-advice'].includes(t.state)) {
    // 保留历史评审，当前视图不得把已失效证据计为通过。
    const verificationItems=t.verificationItems?.map(v=>v.status==='verified'?{...v,status:'pending',proof:undefined}:v);
    return {...t,state:'coded',verificationItems};
  }
  return t;
}
export function result(t,extra={},{showCheckpoint=false}={}) {
  const items = t ? [] : all().sort((a,b)=>b.updated.localeCompare(a.updated));
  const last = items.find(x=>x.lastSession === session);
  const unfinished = items.filter(x=>x.state!=='done');
  const inspection = t ? inspect(t) : null;
  const active = view(t,inspection);
  const state=active?workflowState(active):'idle';
  const next = nextCommands(t,{active,inspection,paused:!t && last?.paused,hasTasks:unfinished.length>0});
  return {
    task:t?.id ?? null, title:t?.title, state, round:t?.round, plan:t?.plan, code:t?.code,
    // 内部步骤不生成回执。查询或拦截时展示检查点，保留原始业务状态。
    taskStatusMarkdown:t?.op && !showCheckpoint?undefined:renderTaskStatus(active,t?.op?'interrupted':state),
    ...(t?.exploration && {exploration:t.exploration,phase:t.state}),
    revision:t?.revision, autoCode:active?.autoCode, autoPlan:active?.autoPlan, advisorInput:t?advisorInput(t):undefined, operation:t?.op, pendingQuestion:pendingQuestion(t?.op),
    issues:t?.issues.filter(i=>i.status !== 'closed'),
    adjacent:t?.adjacent?.filter(v=>v.status==='pending'),
    verificationSummary:t && verificationSummary(active.verificationItems),
    verificationItems:active?.verificationItems,testMatrix:t?.artifacts.findLast(a=>a.action==='plan')?.matrix?.path,
    lastReview:t?.reviews.at(-1), latestPlan:t?.artifacts.findLast(a=>a.action === 'plan')?.path,
    web:t ? t.web || inspection.current.web : undefined,
    ...(inspection && {changes:inspection.changes,planChanged:inspection.planChanged,
      ...(inspection.evidenceChanged && {evidenceChanged:true}),
      ...(inspection.drift && {external:inspection.external, fingerprint:inspection.current.digest,gitHint:inspection.gitHint})}),
    ...(t?.externalChanges?.length && {lastExternal:t.externalChanges.at(-1)}),
    ...(t?.project && {project:projectView(t,inspection.current.files)}),
    ...(t?.testComparison && {testComparison:currentTests(t,inspection.current.digest)}),
    ...(!t && {tasks:unfinished.map(x=>({id:x.id,title:x.title,revision:x.revision,
      state:workflowState(x),paused:!!x.paused,bound:!!x.owner,interrupted:!!x.op,updated:x.updated}))}),
    ...(process.env.KN_CONFIG_DIAGNOSTICS==='1' && {configReference:hints()}),
    next,...extra,runtime:extra.runtime??receipt()
  };
}
