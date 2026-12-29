import {autoCodeEntry,runningCode} from './auto-code.mjs';
import {autoEntry} from './auto-plan.mjs';
import {commandPrefix} from './layout.mjs';
import {inCode,menu,planTarget,required,pending} from './rules.mjs';
import {activeItems} from './verification.mjs';
import {describeTarget,previewChanges} from './external.mjs';
import {testSummary} from './project.mjs';

const actions={explore:'探索',plan:'规划',code:'实现','review-plan':'规划评审','review-code':'代码评审'};
export const operationName=t=>runningCode(t)?'自动实现':t.autoPlan && !t.autoPlan.reason?'自动规划':
  Object.hasOwn(actions,t.op.action)?actions[t.op.action]:'操作';
const carry={
  coded:'上轮代码尚未通过评审，保留未决问题。',
  'code-incomplete':'上轮代码评审未完成，保留未决问题。',
  'code-blocked':'保留上轮代码的阻塞问题，后续仍须复核。',
  'code-advice':'保留上轮代码评审建议。'
};

function reviewVerb(t,phase){
  const reviewed=t.reviews.some(r=>r.phase===phase && r[phase]===t[phase]);
  return reviewed?'重新评审':'评审';
}

function automatic(t,inspection){
  const entry=autoEntry(t,'',inspection);
  if(entry==='reuse')return '复用规划 v'+t.plan+(t.state==='plan-advice'?' 的评审结论，保留建议。':' 的通过结论，不再评审。');
  if(entry==='revise')return '先根据阻塞问题修订，再自动复评。';
  return '先'+reviewVerb(t,'plan')+'规划 v'+t.plan+'。';
}

function planning(task,t,inspection,auto){
  const {round,plan}=planTarget(task);
  const version='规划 v'+plan;
  const end=auto?'，并自动评审。':'。';
  if(!t)return '创建并绑定新任务，制定第 '+round+' 轮'+version+end;
  const changed=t.state==='plan-changed';
  if(pending(t)){
    const warning=carry[task.state];
    return '按探索 e'+t.exploration.version+' 已确认的需求'+(changed?'及明确重建依据':'')+
      '，在第 '+round+' 轮生成'+version+end+(warning?'\n'+warning:'');
  }
  if(inCode(task)){
    const warning=carry[changed?task.state:t.state];
    return '在当前任务开启第 '+round+' 轮需求，'+(changed?'按明确依据重建':'生成')+version+end+
      (warning?'\n'+warning:'');
  }
  const same='在第 '+round+' 轮';
  if(changed)return same+'按明确依据重建'+version+end;
  if(auto)return '有补充时'+same+'修订为'+version+end+'\n无补充时'+automatic(t,inspection);
  if(required(t))return same+'补充需求，生成'+version+'。';
  const basis=t.state==='plan-blocked'?'阻塞问题':t.state==='plan-advice'?'评审建议':'评审意见';
  return same+'根据'+basis+'修订为'+version+'，可补充需求。';
}

function implementation(t){
  const edit={
    coded:'继续修改',
    'code-advice':'按评审建议修改',
    'code-blocked':'修复评审指出的问题，更新',
    'code-incomplete':'针对验证缺口补充'
  };
  let text;
  if(inCode(t))text=edit[t.state]+'实现 v'+t.code+'，生成实现 v'+(t.code+1)+'。';
  else{
    const prefix=t.state==='planned'?'跳过本次规划评审，按':t.state==='plan-advice'?'保留评审建议，按':'按已通过的';
    text=prefix+'规划 v'+t.plan+(t.code?' 继续实现。':' 开始实现。');
  }
  const notes=[];
  if(t.state==='planned' && t.issues.some(i=>i.phase==='plan' && i.level!=='P3' && i.status!=='closed'))
    notes.push('遗留规划阻塞须由代码评审核实。');
  if(activeItems(t).length)notes.push('须逐项记录移交验证结果或缺口。');
  return notes.length?text+'\n'+notes.join(''):text;
}

function describe(action,task,{active:t,inspection,hasTasks}){
  switch(action){
    case 'explore':
      if(!t)return '创建并绑定新任务，探索一个主题。';
      if(t.exploration?.active){
        const direction=t.exploration.followUp;
        const hint=direction && !/[\r\n\u2028\u2029⭐]|\$kn[:-]/i.test(direction)?' 可先讨论「'+direction+'」。':'';
        return '继续探索 e'+t.exploration.version+'，可补充、确认或撤回待移交的需求。'+hint;
      }
      return '在当前任务探索一个主题，保留原阶段进度。';
    case 'plan':
    case 'auto-plan':return planning(task,t,inspection,action==='auto-plan');
    case 'review-plan':return '由四位新的独立评审者'+reviewVerb(t,'plan')+'规划 v'+t.plan+'。';
    case 'code':return implementation(t);
    case 'auto-code':{
      const first=autoCodeEntry(t,inspection)==='review-code'?'先评审现有实现 v'+t.code+'。':
        t.state==='code-blocked'?'先修复当前阻塞，再复评。':implementation(t);
      return first+'自动实现与修复，最多完成三次代码评审，不自动归档。';
    }
    case 'review-code':return '由五位新的独立评审者'+reviewVerb(t,'code')+'实现 v'+t.code+' 的累计变更并验证实际入口。';
    case 'status':return t?'查看任务状态、进度和未决问题。':'查看未结束的任务及绑定情况。';
    case 'pause':return '暂停当前任务，保留进度并解绑。';
    case 'resume':
      if(!t)return hasTasks?'选择并恢复未结束的任务，绑定到当前会话。':'当前没有可恢复的任务。';
      if(inspection.planChanged)return '恢复检查点并核对规划外改，失效的操作将停止。';
      return '从检查点继续中断的'+operationName(t)+'。';
    case 'done':return t.state==='code-advice' || t.issues.some(i=>i.level==='P3' && i.status!=='closed')?
      '归档当前任务并解绑，保留未采纳的建议。':'归档当前任务并解绑。';
  }
}

// 只为回执补充说明。权限校验仍直接使用 menu，不触发评审证据读取。
export function nextCommands(task,{active=task,inspection={},paused=false,hasTasks=true}={}){
  return menu(active,paused).map(item=>({
    ...item,description:describe(item.command.slice(commandPrefix.length),task,{active,inspection,hasTasks})
  }));
}

// 摘要最多列三个编号。只摘录首要问题的单行短标题，不展开日志、命令或 Markdown。
function shortIssue(item,first){
  const title=item.title;
  const showTitle=typeof title==='string' && /^[\p{L}\p{N} ，。·-]{1,28}$/u.test(title) && !/[FV]\d+/.test(title);
  return item===first && showTitle?item.id+'「'+title+'」':item.id;
}
const topIssues=items=>items.filter(i=>/^F\d+$/.test(i.id))
  .toSorted((a,b)=>a.level.localeCompare(b.level)||Number(a.id.slice(1))-Number(b.id.slice(1))).slice(0,3);
function blockerSummary(blockers,added){
  const top=topIssues(blockers);
  if(!top.length)return blockers.length+' 项阻塞';
  const ids=items=>items.map(i=>shortIssue(i,top[0])).join('、');
  const groups=added?[
    ['本轮新增',top.filter(i=>added.includes(i.id))],
    ['历史未决',top.filter(i=>!added.includes(i.id))]
  ].filter(([,items])=>items.length).map(([label,items])=>label+' '+ids(items)).join('，'):ids(top);
  return blockers.length+' 项阻塞（'+groups+(blockers.length>3?' 等':'')+'）';
}

function gapSummary(gaps,includeId){
  const prefix=gap=>includeId?gap.split(' ')[0]+' ':'';
  const before=gaps.find(g=>/^V\d+ 缺少修复前/.test(g));
  const browser=gaps.some(g=>g==='缺少实际入口验证 playwright'||g==='缺少 Playwright 实测');
  const details=[];
  if(before)details.push(prefix(before)+'缺少修复前证据');
  if(browser)details.push('缺少 Playwright 实测');
  if(!details.length){
    const v=gaps.find(g=>/^V\d+ 未完成独立核实/.test(g));
    if(v)details.push(prefix(v)+'待独立核实');
  }
  return gaps.length+' 项缺口'+(details.length?'（'+details.join('，')+'）':'');
}

function reviewDecision(r,command){
  const plan=r.state.startsWith('plan-');
  const phase=plan?'plan':'code';
  const name=plan?'规划':'代码';
  const last=r.lastReview??{};
  const issues=r.issues??[];
  const blockers=issues.filter(i=>i.level!=='P3' && (!plan || i.phase==='plan'));
  const suggestions=issues.filter(i=>i.level==='P3' && i.phase===phase);
  const advice=r.state.endsWith('-advice');
  const gaps=last.gaps??[];
  const reasons=[];
  if(r.autoPlan?.existing)reasons.push('复用上次结论，本次没有重新评审');
  if(advice && last.fixedRoles)reasons.push('固定评审者完成 '+last.fixedRoles.done+'/'+last.fixedRoles.total);
  if(r.autoPlan?.reason==='limit')reasons.push('已达 '+r.autoPlan.reviews+' 次自动评审上限');
  if(blockers.length)reasons.push(blockerSummary(blockers,last.newIssues));
  else if(advice)reasons.push('0 项阻塞');
  if(last.unavailable)reasons.push('独立评审不可用');
  if(!plan && last.baseline?.result==='existing')reasons.push('保留已核实的已有失败');
  if(!plan && last.codeConvergence?.trigger)reasons.push('已触发收敛分析，下一次实现将先调整修复策略');
  if(gaps.length)reasons.push(gapSummary(gaps,blockers.length<3));
  if(suggestions.length)reasons.push(suggestions.length+' 项非阻塞建议');
  if(plan){
    const pending=activeItems(r).filter(v=>v.status==='pending').length;
    if(pending)reasons.push(pending+' 项交给实现验证');
    if(issues.some(i=>i.phase==='code' && i.level!=='P3'))reasons.push('历史代码阻塞仍须复核');
  }else if(issues.some(i=>i.phase==='plan' && i.level==='P3'))reasons.push('保留历史规划建议');
  const reason=reasons.length?reasons.join('，')+'。':
    r.state.endsWith('-pass')?'本次评审无阻塞或验证缺口。':'旧记录缺少评审明细，请核对原报告。';
  const stop=plan?'不能进入实现':'不能归档';
  if(r.state.endsWith('-blocked')){
    const fix=plan?'先修订阻塞项':'先修复阻塞问题';
    return ['🔴 '+name+'评审未通过，暂时'+stop,reason,fix+(gaps.length?'，复评时一并补齐缺口。':'，再复核。')];
  }
  if(r.state.endsWith('-incomplete')){
    const action=last.unavailable?'恢复独立评审条件后重新评审。':
      gaps.some(g=>g.includes('playwright')||g.includes('Playwright'))?'确认浏览器可用后重新评审。':'补齐缺口后重新评审。';
    return ['🟠 '+name+'评审未完成，暂时'+stop,reason,action];
  }
  const title=(advice?'🟡 ':'🟢 ')+name+'评审通过，'+(plan?'可以进入实现':'可以归档');
  if(advice){
    if(!plan && command==='done')return [title,reason,'保留建议，可手动归档。'];
    if(plan && command==='code')return [title,reason,'自动规划已就绪，保留非阻塞建议，按当前规划开始实现。'];
    const top=topIssues(suggestions);
    const ids=top.map(i=>shortIssue(i,top[0])).join('、');
    const action=ids?'建议先处理 '+ids+(suggestions.length>top.length?' 等':''):'建议先处理非阻塞建议';
    return [title,reason,action+(plan?'，也可以保留建议直接实现。':'，也可以保留建议直接归档。')];
  }
  return [title,reason,plan?'按当前规划开始实现。':'归档交付记录并解除绑定。'];
}

function currentDecision(r,command){
  if(!r.operation && r.state==='idle')return ['当前会话未绑定任务',r.tasks?.length?'有 '+r.tasks.length+' 个未结束的任务。':'没有未结束的任务。',
    command==='resume'?'选择原任务恢复。':'提供需求，创建独立任务。'];
  if(r.operation){
    if(r.operation.needsConfirmation && r.external)
      return ['实现检查点后有变化',previewChanges(r),'先核对尚未保存进度的工作和外部修改，再继续实现。'];
    if(r.pendingQuestion)return ['有待答问题','当前操作正在等待你的选择。','直接回复编号或文字即可，无需重发命令。'];
    return ['有待恢复的操作',r.planChanged?'规划已在外部变更。':'上一步尚未完成。','先恢复检查点，核对进度。'];
  }
  if(r.planChanged || r.state==='plan-changed')return ['规划发生外部变更','原有规划依据已变化。','提供明确依据，重新规划。'];
  if(r.evidenceChanged || r.external){
    const reason=[r.evidenceChanged && '评审证据已失效',r.external && '工作区有外部变化'].filter(Boolean).join('，');
    const invalid=r.lastReview && ['pass','advice'].includes(r.lastReview.outcome)?'上次评审结论已失效。':'';
    return ['需要重新核实',reason+'。'+(r.external?previewChanges(r)+invalid:''),
      r.external?'下一步按本批变化核实归属，已明确授权的无需重复确认。':'重新评审当前实现。'];
  }
  if(r.state==='exploring')return ['探索尚未完成','当前没有可直接移交的完整需求。','继续澄清当前主题。'];
  if(r.state==='explore-ready')return ['探索结果可以移交','已有确认的需求等待规划。','按已确认的内容制定规划。'];
  if(r.state==='planned')return ['规划已完成，待评审','当前版本尚未通过规划评审。','建议先独立评审，也可以直接实现。'];
  if(r.state==='coded')return ['实现已完成，待评审','当前版本尚未通过代码评审。'+
    (r.testComparison?testSummary(r.testComparison)+'。':''),'复核累计变更和实际效果。'];
  const [title,reason,action]=reviewDecision(r,command);
  const note=r.exploration?.active?'探索尚无新增确认项，沿用原评审结论。':'';
  const target=describeTarget(r.lastReview?.target);
  return [title,note+(target?target+'。':'')+reason,action];
}

// 实时摘要只读最终菜单，不写入历史报告，也不为建议另建一套状态路由。
export function decisionSummary(r){
  const {command,argument}=r.next.find(item=>item.recommended);
  const [conclusion,reason,action]=currentDecision(r,command.slice(commandPrefix.length));
  const input=command+(argument?.startsWith('<')?' '+argument:'');
  const label=r.pendingQuestion?'如需恢复':'推荐执行';
  const markdown='**'+conclusion+'**\n\n'+reason+action+'\n\n⭐ '+label+' `'+input+'`';
  return {conclusion,reason,action,command,markdown};
}
