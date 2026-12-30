import fs from 'node:fs';
import {requireNode} from './config.mjs';
import {advisorStep,invalidateAdvisor,revisionQuestion,validateRevision,archiveRepair} from './advisor.mjs';
import {prepareRepair,refreshRepair,recordRepair,requireRepair,recordCodeReview} from './code-convergence.mjs';
import {beginAuto,advanceAuto} from './auto-plan.mjs';
import {advanceCode,beginCode,bindReview,checkHandled,runningCode,autoCodeEntry} from './auto-code.mjs';
import {prepareExplore,archiveTopic,planningInput,leaveExplore,consult} from './explore.mjs';
import {recordConvergence} from './convergence.mjs';
import {decisionSummary} from './guidance.mjs';
import {renderTaskStatus} from './task-status.mjs';
import {renderReview,renderArchive,outsideLines,testLines} from './review-output.mjs';
import {renderCodeReceipt} from './code-receipt.mjs';
import {renderFooter} from './receipt.mjs';
import {projectHints,planProject,recordBaseline,finishTests} from './project.mjs';
import {confirmChanges,describeTarget} from './external.mjs';
import {renderCoverage,explorationLinks,writeExploreSummary} from './explore-output.mjs';
import {implementation,checkArchive,planChecks,verificationSummary} from './verification.mjs';
import { startPanel, panelStep, aggregate } from './panel.mjs';
import {receipt} from './runtime.mjs';
import { randomUUID } from 'node:crypto';
import { authorize, check, hasText, planTarget, review, revise } from './rules.mjs';
import { hash, safePath, dirOf, read, snapshot, write } from './workspace.mjs';
import { ask, answer, requireAnswered, pendingQuestion } from './questions.mjs';
import { session, hasSession, now, all, create, initBaseline, save, inspect, locked, result, view, setHead } from './store.mjs';

const [cmd = 'status', ...args] = process.argv.slice(2);
const planning = cmd==='plan' || cmd==='auto-plan';
const entry = planning || cmd==='explore';
const named = entry && args.length>1 && args[0] === '--title';
const input = named ? args[3] : args.join(' ').trim();
const mine = () => all().find(t => t.owner === session);
const app=process.env.KN_VIEW==='app';
function output(data){
  if(!data.error && !data.decisionSummary && (cmd==='status' || (data.reviewMarkdown && !data.operation)))
    data={decisionSummary:decisionSummary(data),...data};
  if(!data.reviewMarkdown && (!data.operation || cmd==='status' || data.error)){
    const full=!data.error && (cmd==='status' || data.restored || data.released);
    data={receiptMarkdown:renderFooter(data,{app,full}),...data};
  }
  console.log(JSON.stringify(data,null,2));
}
const phases = ['plan','code','review-plan','review-code','explore'];

function openOperation(t, action, text, snap, previous) {
  const id = randomUUID();
  const prefix = 'checkpoints/' + id + '/';
  t.op = {id,action,quality:previous?previous.quality:true,input:text,started:now(),base:snap.digest,
    draft:prefix+'draft.md', payload:prefix+'result.json', notes:[], web:t.web || snap.web};
  if(action==='plan' && text)t.op.requirementRef='R'+(t.requirements.length+1);
  if(['plan','explore'].includes(action))
    t.op.projectHints=snap.files?projectHints(snap.files):previous?.projectHints;
  if(action==='code'){
    t.op.testStart=previous?previous.testStart:snap.digest;
    if(previous?.recheckAfterAnswer)t.op.recheckAfterAnswer=true;
    if(previous?.baseline)t.op.baseline=previous.baseline;
    if(previous?.diagnosis){
      const {diagnosis,repair,consultant}=previous;
      Object.assign(t.op,{diagnosis,repair,consultant});
      refreshRepair(t,snap.digest!==previous.base);
    }else if(!previous)prepareRepair(t);
  }
  if(action==='explore')t.op.coverageRequired=!previous || previous.coverageRequired===true;
  fs.mkdirSync(safePath(dirOf(t),prefix),{recursive:true,mode:0o700});
  fs.mkdirSync(safePath(dirOf(t),'evidence',id),{recursive:true,mode:0o700});
  // 首份规划前只留操作起点的文件摘要。恢复只传入原摘要值，不能覆盖现场。
  if(action==='explore' && !t.baseline && snap.files)setHead(t,snap);
}

// 只有显式重建时才接受启动时已确认的外改版本。自动修订不继承这项例外。
function invalidPlan(t,env){
  if(t.op.action!=='plan')return env.planChanged;
  return !!t.autoPlan && t.autoPlan.rebuildFrom!==env.changedPlanHash;
}

// 自动修复尚未写入时，原结论失效必须先重新评审。不消耗次数，不把旧草稿复制给评审者。
function recheckBeforeRepair(t,env){
  const op=t.op;
  if(!runningCode(t) || t.state!=='code-blocked' || op.action!=='code')return false;
  if(!op.recheckAfterAnswer && (op.testStart!==op.base || autoCodeEntry(t,env,t.autoCode.targets)==='code'))return false;
  if(pendingQuestion(op)){
    op.recheckAfterAnswer=true;
    return false;
  }
  openOperation(t,'review-code','',env.current);
  startPanel(t,env.changes,false,env.current.files);
  t.op.previous=op.id;
  t.op.notes=op.notes;
  return true;
}

function recentDocuments(t){
  return {
    explorationLinksMarkdown:explorationLinks(t,false,app),
    latestCode:t?.artifacts.findLast(a=>a.action==='code')?.path,
    latestReview:t?.artifacts.findLast(a=>a.action==='review-code'||a.action==='review-plan')?.path
  };
}

function resume(t) {
  let target = t;
  if (!target) {
    const list = all().filter(x=>x.state !== 'done');
    target = args[0] ? list.find(x=>x.id === args[0]) : null;
    check(target, list.length ? '请选择未结束的任务 ID' : '没有可恢复任务');
    if (target.owner) check(args[1] === '--takeover' && args[2] === String(target.revision),
      '任务仍有绑定，需确认旧会话停止后按最新 revision 接管');
    else check(args.length === 1,'请仅提供任务 ID');
  } else check(!input || input === t.id,'当前会话已绑定其他任务，先暂停');
  const was = target.op;
  const previousOwner = target.owner;
  target.owner = session;
  target.paused = false;
  if (previousOwner && previousOwner !== session) {
    write(safePath('sessions',previousOwner+'.json'),{task:null,revision:target.revision+1});
  }
  if (was && invalidPlan(target,inspect(target))) {
    delete target.op;
    if(target.autoPlan)target.autoPlan.reason='plan-changed';
    if(runningCode(target))target.autoCode.reason='plan-changed';
    save(target,'invalidated',{old:was,reason:'plan-changed'});
    return result(target,{restored:true,invalidated:was.action,...recentDocuments(target)});
  }
  if(was && runningCode(target)){
    const env=inspect(target);
    if(!env.drift && recheckBeforeRepair(target,env)){
      save(target,'resume',{interrupted:was.action,recheck:true});
      return result(target,{restored:true,continueAction:target.op.action},{showCheckpoint:true});
    }
  }
  if (was) {
    // Rotate both the operation ID and writable paths on takeover.
    openOperation(target,was.action,was.input,{digest:was.base,web:was.web},was);
    Object.assign(target.op,{previous:was.id,notes:was.notes,resumed:now()});
    if(was.action==='code' && inspect(target).drift)target.op.needsConfirmation=true;
    if(was.action==='explore' && was.consultant)target.op.consultant=was.consultant;
    if(was.action.startsWith('review-')){
      if(was.panel)target.op.panel=was.panel;
      else startPanel(target,inspect(target).changes,true);
    }
    for (const field of ['draft','payload']) {
      const old = safePath(dirOf(target),was[field]);
      if (fs.existsSync(old)) write(safePath(dirOf(target),target.op[field]), fs.readFileSync(old));
    }
    target.op.previousDraft = was.draft;
  }
  save(target,'resume',{interrupted:was?.action});
  return result(target,{restored:true,continueAction:was?.action,...(!was && recentDocuments(target))},{showCheckpoint:true});
}

function start(t,action,text) {
  if (!t) t = create(text,named ? args[1] : undefined, action==='explore');
  if(action==='explore')prepareExplore(t);
  if(planning && t.state==='exploring' && !t.baseline)initBaseline(t);
  const env = inspect(t);
  if (env.planChanged) check(planning && hasText(text),'规划文件发生外部变化，请明确依据并重新规划');
  const snap = env.current;
  if((env.evidenceChanged || env.drift) && !env.planChanged && !t.op){
    const active=view(t,env);
    t.state=active.state;
    t.verificationItems=active.verificationItems;
  }
  if (env.drift) {
    confirmChanges(t,env,action);
    setHead(t,snap);
  }
  if(planning)text=planningInput(t,text);
  if(action!=='explore')delete t.autoCode;
  if(action==='auto-plan'){
    action=beginAuto(t,text,env);
    if(!action){
      const {review}=read(safePath(dirOf(t),t.autoPlan.existing+'.json'));
      const reviewMarkdown=renderReview(review,t.reviews.at(-1),t.verificationItems??[]);
      save(t,'auto-ready',{report:t.autoPlan.existing});
      const out=result(t,{reviewMarkdown});
      return {receiptMarkdown:renderFooter(out,{app,review}),...out};
    }
  }else if(action!=='explore')delete t.autoPlan;
  if(action==='auto-code'){
    const targets=process.env.KN_AUTO_CODE_TARGETS?.split(',')??[];
    action=beginCode(t,text,{...env,forceReview:process.env.KN_AUTO_CODE_REVIEW==='1'},targets);
    text='';
  }
  openOperation(t,action,text,snap);
  if(action.startsWith('review-'))startPanel(t,env.changes,false,snap.files);
  save(t,'begin',{action,input:text,id:t.op.id});
  return result(t,{started:true});
}

function currentOp(t) {
  check(t?.op && args[0] === t.op.id,'任务未绑定、操作已失效或检查点编号错误');
  return t.op;
}

function checkpoint(t) {
  const op = currentOp(t);
  const note = args.slice(1).join(' ').trim();
  check(hasText(note),'检查点需要进度说明');
  op.notes.push({at:now(),note});
  if (op.action === 'code') {
    const current = snapshot();
    if(current.digest!==op.base)requireRepair(t);
    setHead(t,current);
    op.base = current.digest;
  }
  save(t,'checkpoint',{id:op.id,note});
  return result(t,{checkpointed:true});
}

function unavailable(t) {
  const op = currentOp(t);
  requireAnswered(op);
  const reason = args.slice(1).join(' ').trim();
  check(op.action.startsWith('review-') && reason, '仅用于记录独立评审无法进行的原因');
  const phase = op.action.slice(7);
  const env=inspect(t);
  check(!env.planChanged && env.current.digest===op.base,'评审对象已变化，请先恢复或重启评审');
  if(!op.panel)startPanel(t,env.changes,true);
  const data={runtime:{main:op.panel.main??{model:null,effort:null,source:'不可用'}}};
  const agents=aggregate(t,data,reason);
  data.runtime=receipt(data.runtime,op.panel.roles);
  review(t,phase,data,agents);
  t.reviews.at(-1).unavailable=true;
  const file='reviews/'+t.reviews.length+'-'+phase+'.md';
  leaveExplore(t,op.action);
  const {body,reviewMarkdown}=reviewReport(t,data);
  write(safePath(dirOf(t),file),body);
  write(safePath(dirOf(t),file+'.json'),data);
  t.artifacts.push({action:op.action,path:file,hash:hash(body),round:t.round,plan:t.plan,code:t.code});
  delete t.op;
  advanceAuto(t,op.action,file);
  advanceCode(t,op.action,file,data.runtime,data.review);
  save(t,'review-unavailable',{reason,old:op});
  return completedResult(t,op.action,data,{incomplete:reason,completed:file,reviewMarkdown});
}

function reviewReport(t,data,notes){
  const last=t.reviews.at(-1);
  last.fixedRoles={done:data.review.completedRoles.length,total:data.review.roles.length};
  if(data.review.target)last.target=data.review.target;
  if(data.review.baseline)last.baseline=data.review.baseline;
  if(data.review.outside?.length)last.outside=data.review.outside;
  if(data.review.planning)recordConvergence(t,data);
  if(last.phase==='code')recordCodeReview(t,data.review);
  const items=data.review.verificationItems??t.verificationItems??[];
  const full=renderReview(data.review,last,items);
  return {reviewMarkdown:last.phase==='plan'?full:undefined,
    body:renderArchive(full,data,last,notes,renderTaskStatus(t,t.state))};
}

// 先保存完整报告，再用本次响应生成会话正文。将正文前置，避免证据数组较长时遮住回执。
function completedResult(t,action,data,{reviewMarkdown,...extra}){
  const out=result(t,{...extra,runtime:data.runtime});
  if(runningCode(t))return out;
  if(action==='review-plan' && !out.operation)
    return {receiptMarkdown:renderFooter(out,{app,review:data.review}),...out,reviewMarkdown};
  if(action!=='review-code')return {...out,reviewMarkdown};
  out.decisionSummary=decisionSummary(out);
  return {reviewMarkdown:renderCodeReceipt(data.review,out,app),...out};
}

// 无新修法时保留最后已评版本。诊断独立落盘，不能重写原评审或冒充又一次实现。
function stopRepair(t,main){
  const {op,autoCode:run}=t;
  check(op.testStart===op.base && autoCodeEntry(t,{},run.targets)==='code','评审依据已变化，先核实后重新评审');
  const path='checkpoints/'+op.id+'/diagnosis.json';
  const data={runtime:{main}};
  archiveRepair(t,data);
  data.runtime=receipt(data.runtime);
  const last=t.reviews.at(-1);
  const completed=last.proofs[0].path;
  const review=read(safePath(dirOf(t),completed+'.json'));
  write(safePath(dirOf(t),path),data);
  run.reason='stalled';
  run.stopped={path,...data};
  delete t.op;
  save(t,'stop-repair',{id:op.id,path,runtime:data.runtime});
  return completedResult(t,'review-code',review,{completed});
}

function finish(t) {
  const op = currentOp(t);
  requireAnswered(op);
  check(args.length === 1,'finish 只接受操作编号');
  const file = p=>safePath(dirOf(t),p);
  const data = read(file(op.payload));
  check(hasText(data.runtime?.main?.source),'缺少主会话推理配置信息来源，无法确定时请写未知');
  let body = fs.readFileSync(file(op.draft),'utf8');
  check(hasText(body),'缺少正文');
  const env = inspect(t);
  const action = op.action;
  check(!invalidPlan(t,env),'规划发生变化，请先恢复并明确重建依据');
  check(action === 'code' || env.current.digest === op.base,'探索、评审或规划期间工作区发生变化，请检查归属并重新开始');
  if(action==='plan')validateRevision(t,data);
  if (action!=='explore' && data.decisions !== undefined) {
    check(Array.isArray(data.decisions) && data.decisions.every(hasText),'decisions 必须是字符串数组');
    t.decisions.push(...data.decisions);
  }
  const web = t.web || env.current.web || op.web || data.web === true;
  let name,matrix,reviewMarkdown,coverageMarkdown;
  if(action==='explore'){
    name=archiveTopic(t,data);
    coverageMarkdown=renderCoverage(data.exploration.coverage,{current:true});
  } else if (action === 'plan') {
    const target=planTarget(t);
    check(data.scopeChanged===undefined || typeof data.scopeChanged==='boolean','scopeChanged 必须是布尔值');
    if(data.testMatrix!==undefined){
      check(hasText(data.testMatrix),'testMatrix 必须是非空 Markdown');
      matrix={path:'plans/v'+target.plan+'.tests.md',hash:hash(data.testMatrix)};
    }
    if (op.input) t.requirements.push('## R' + (t.requirements.length+1) + ' / v' + target.plan + '\n\n' + op.input);
    if (['coded','code-incomplete'].includes(t.state)) t.history.push({at:now(),event:'code-review-not-passed',round:t.round});
    revise(t,'plan',data);
    Object.assign(t,target);
    body+=planProject(t,data,env.current.files);
    if(op.quality)body+=planChecks(t,data.critical);
    name = 'plans/v'+t.plan+'.md';
    // A new plan may legitimately supersede an earlier one. Code issues remain open.
  } else if (action === 'code') {
    if(runningCode(t))checkHandled(t,data);
    requireRepair(t);
    archiveRepair(t,data);
    check(hasText(data.tests),'缺少测试结果或未能运行的具体原因');
    finishTests(t,data,env.current);
    if (t.state === 'planned') t.history.push({at:now(),event:'skip-plan-review',plan:t.plan});
    implementation(t,data);
    revise(t,'code',data,op.testStart!==env.current.digest);
    name = 'implementations/v'+ (++t.code) + '.md';
  } else {
    const phase = action.slice('review-'.length);
    const agents=aggregate(t,data);
    review(t,phase,data,agents);
    name = 'reviews/' + t.reviews.length + '-' + phase + '.md';
  }
  data.runtime=receipt({main:data.runtime.main,reviewers:op.panel && data.runtime.reviewers,
    advisor:['plan','explore','code'].includes(action) && data.runtime.advisor},op.panel?.roles);
  if(action!=='explore')leaveExplore(t,action);
  if(action.startsWith('review-'))({body,reviewMarkdown}=reviewReport(t,data,body));
  if(action!=='explore')t.web = web;
  if(matrix)write(file(matrix.path),data.testMatrix);
  write(file(name),body);
  write(file(name+'.json'),data);
  if(action==='review-code' && op.quality && ['code-pass','code-advice','code-blocked'].includes(t.state)){
    const {members}=data.review;
    t.reviews.at(-1).proofs=[
      {path:name,hash:hash(body)},{path:name+'.json',hash:hash(fs.readFileSync(file(name+'.json')))},
      ...Object.values(members).flatMap(m=>[m.first,m.final,...(m.proofs??[])]),
      ...(t.verificationItems??[]).filter(v=>v.regression && v.status!=='retired' && v.before).map(v=>v.before.file)
    ];
    if(t.state==='code-blocked' && !t.reviews.at(-1).gaps.length)bindReview(t);
  }
  if(data.review?.planning && action==='review-plan'){
    Object.assign(t.reviews.at(-1),{report:name,coverageHash:hash(fs.readFileSync(file(name+'.json')))});
  }
  t.artifacts.push({action,path:name,hash:hash(body),round:t.round,plan:t.plan,code:t.code,matrix,
    ...(['plan','code'].includes(action)?{payload:{path:name+'.json',hash:hash(fs.readFileSync(file(name+'.json')))}}:{}),
    ...(action==='explore'?{topic:t.exploration.topic}:{}),
    ...(action==='plan' && data.scopeChanged===true?{scopeChanged:true}:{})});
  if(action==='explore'){
    // 正文和结构化记录均已写入后，才发布带链接的目录。
    writeExploreSummary(t,data.exploration.summary);
  }else{
    setHead(t,env.current);
  }
  delete t.op;
  // 同一事务同时提交本步和下一步检查点，恢复时无需猜测是否要重跑。
  const next=runningCode(t)?advanceCode(t,action,name,data.runtime,data.review):action!=='explore' && advanceAuto(t,action,name);
  if(next){
    openOperation(t,next,'',env.current);
    if(next.startsWith('review-'))startPanel(t,env.changes,false,env.current.files);
  }
  save(t,'finish',{action,id:op.id,path:name,runtime:data.runtime});
  return completedResult(t,action,data,{completed:name,reviewMarkdown,coverageMarkdown,
    explorationLinksMarkdown:action==='explore'?explorationLinks(t,true,app):undefined});
}

function stop(t,action,effective) {
  if (action === 'done') {
    checkArchive(t);
    const info = inspect(t);
    check(!info.drift && !info.planChanged && !t.issues.some(i=>i.level !== 'P3' && i.status !== 'closed'),
      '工作区已变化或仍有阻塞问题，请重新验证');
    const suggestions = t.issues.filter(i=>i.level==='P3' && i.status !== 'closed');
    const counts=verificationSummary(t.verificationItems);
    const last=t.reviews.at(-1);
    const target=describeTarget(last?.target);
    const summary = ['# '+t.title,'任务 '+t.id+'，共 '+t.round+' 轮',
      ...(target?[target]:[]),...outsideLines(last),
      ...testLines(last),
      '关键行为 '+counts.critical+'，回归 '+counts.regression+'，保留建议 '+suggestions.length+' 项。',
      '## 交付记录',...t.artifacts.map(a=>'- ['+a.path+']('+a.path+')'),
      '## 保留建议',...suggestions.map(i=>'- '+i.id+' '+i.location+' '+i.fix),
      ...(t.verificationItems?.length?['## 验证移交',...t.verificationItems.map(v=>'- '+v.id+' '+v.status+' '+v.expected+(v.unchanged?'，保持 '+v.unchanged:'')+' · '+v.source+' · '+(v.proof?.CR5?.run??'无实测文件'))]:[]),
      '## 累计变更',...info.changes.map(c=>'- '+c.kind+' '+c.path)];
    write(safePath(dirOf(t),'summary.md'),summary.join('\n\n')+'\n');
    t.state = 'done';
  } else {
    t.paused = true;
    if (t.op) t.op.id = randomUUID();
  }
  t.lastSession = session;
  t.owner = null;
  save(t,action,{input});
  return result(null,{released:t.id,outcome:action,round:t.round,plan:t.plan,code:t.code,
    taskStatusMarkdown:renderTaskStatus(effective,action==='pause'?'paused':'done'),
    verificationSummary:verificationSummary(effective.verificationItems),
    outstanding:t.issues.filter(i=>i.status!=='closed')});
}

function run() {
  const t = mine();
  if(cmd==='baseline'){
    const op=currentOp(t);
    requireAnswered(op);
    const env=inspect(t);
    check(!env.planChanged,'规划发生变化，请先恢复');
    recordBaseline(op,read(safePath(dirOf(t),op.payload)).baseline,env.current);
    save(t,'baseline',{id:op.id});
    return result(t,{recorded:true});
  }
  if(cmd==='confirm'){
    const op=currentOp(t);
    check(op.action==='code' && op.needsConfirmation,'没有待核实的实现检查点变化');
    const env=inspect(t);
    check(!env.planChanged,'规划已变化，先恢复并重新规划');
    if(env.drift){
      confirmChanges(t,env,'resume');
      setHead(t,env.current);
      if(!recheckBeforeRepair(t,env)){
        op.base=env.current.digest;
        refreshRepair(t,true);
      }
    }
    delete op.needsConfirmation;
    save(t,'confirm',{id:op.id});
    return result(t,{confirmed:true});
  }
  if(t?.op?.needsConfirmation)
    check(!['checkpoint','finish','restart','repair'].includes(cmd),'请先核实实现检查点后的变化，再继续工作');
  if(cmd==='repair'){
    const op=currentOp(t),env=inspect(t);
    requireAnswered(op);
    check(op.action==='code' && !env.planChanged && env.current.digest===op.base,'修复依据发生变化，先恢复并核实');
    const data=read(safePath(dirOf(t),op.payload));
    recordRepair(t,data);
    if(op.repair.stop)return stopRepair(t,data.runtime.main);
    save(t,'repair',{id:op.id,repair:op.repair});
    return result(t);
  }
  if(cmd==='advisor'){
    const op=currentOp(t),env=inspect(t);
    check(!invalidPlan(t,env) && env.current.digest===op.base,'顾问分析依据变化，请先恢复或重启');
    const stage=args[1];
    const step=op.action==='explore'?consult:advisorStep;
    step(t,stage,stage==='unavailable'?args.slice(2).join(' ').trim():read(safePath(dirOf(t),op.payload)));
    save(t,'advisor',{id:op.id,stage,advisor:op.consultant??t.autoPlan.advisor});
    return result(t);
  }
  if(cmd==='panel'){
    const op=currentOp(t);
    const env=inspect(t);
    check(!env.planChanged && env.current.digest===op.base,'评审对象已变化，请重新核实后重启');
    panelStep(t,args[1],read(safePath(dirOf(t),op.payload)));
    save(t,'panel',{id:op.id,stage:args[1]});
    return result(t);
  }
  if (cmd === 'ask' || cmd === 'answer') {
    const op = currentOp(t);
    const questionArgs=args.slice(1);
    const issues=cmd==='ask'?revisionQuestion(t,questionArgs):undefined;
    const extra = cmd === 'ask' ? {delivery:ask(op,questionArgs,now(),issues)} :
      {answer:answer(t,args.slice(1),now())};
    if(cmd==='answer' && op.panel){
      op.panel.scope['D'+t.decisions.length]=t.decisions.at(-1);
    }
    if(cmd==='answer')refreshRepair(t);
    if(cmd==='answer' && op.recheckAfterAnswer){
      const env=inspect(t);
      check(!env.planChanged && !env.drift,'工作区再次变化，请先恢复并核实');
      recheckBeforeRepair(t,env);
    }
    save(t,'checkpoint',{id:op.id,...op.notes.at(-1)});
    return result(t,extra);
  }
  if (cmd === 'checkpoint') return checkpoint(t);
  if (cmd === 'finish') return finish(t);
  if (cmd === 'unavailable') return unavailable(t);
  if (cmd === 'restart') {
    const old = currentOp(t);
    const reason = args.slice(1).join(' ').trim();
    check(reason,'重启需说明原因');
    const env=inspect(t);
    check(!invalidPlan(t,env),'规划发生变化，请先恢复并明确重建依据');
    const snap=env.current;
    if(env.drift)confirmChanges(t,env,'restart');
    if(snap.digest!==old.base)invalidateAdvisor(t);
    if(old.action==='explore' && env.drift)t.state=view({...t,op:null},env).state;
    setHead(t,snap);
    if(recheckBeforeRepair(t,env)){
      save(t,'restart',{old,reason,recheck:true});
      return result(t,{started:true});
    }
    openOperation(t,old.action,old.input,snap,old);
    if(old.action==='explore' && old.consultant)t.op.consultant=snap.digest===old.base?old.consultant:
      {...old.consultant,status:'unavailable',gap:'工作区已变化，原 EA 依据失效'};
    if(old.action.startsWith('review-'))startPanel(t,env.changes,false,snap.files);
    t.op.notes = old.notes;
    save(t,'restart',{old,reason});
    return result(t,{started:true});
  }
  if (cmd === 'status') {
    authorize(t,cmd,input);
    return result(t,{coverageMarkdown:renderCoverage(t?.exploration?.coverage),...recentDocuments(t)},
      {showCheckpoint:true});
  }
  const effective = t && !t.op ? view(t,inspect(t)) : t;
  authorize(effective,cmd,input);
  if (cmd === 'resume') return resume(t);
  if (cmd === 'pause' || cmd === 'done') return stop(t,cmd,effective);
  check(cmd==='auto-plan' || cmd==='auto-code' || phases.includes(cmd),'未知命令');
  return start(t,cmd,input);
}

try {
  requireNode();
  check(hasSession,'缺少线程标识，请为当前会话指定独立的 KN_SESSION_ID');
  if (named) check(args.length===4 && args[2]==='--' && hasText(input),
    '命名规划需要独立的名称及完整需求参数');
  if (cmd==='status') output(run());
  else {
    // Only preflight unbound sessions. Bound sessions need a fresh workspace view under lock.
    if (!['checkpoint','finish','restart'].includes(cmd) && !mine()) authorize(null,cmd,input);
    output(locked(run,entry ? 5000 : 0));
  }
} catch (e) {
  let state = {taskStatusMarkdown:'无法读取任务状态。'};
  try { if (hasSession) state = result(mine(),{},{showCheckpoint:true}); } catch { /* retain original diagnostic */ }
  output({...state,runtime:state.runtime??receipt(),error:e.message});
  process.exitCode = 1;
}
