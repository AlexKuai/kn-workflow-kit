import {trackRegression} from './verification.mjs';
import {commandPrefix} from './layout.mjs';

// The first action is the sole recommendation. All interfaces consume this table.
const routes = {
  idle: ['plan', 'resume'],
  exploring: [],
  'explore-ready': ['plan'],
  paused: ['resume', 'plan'],
  interrupted: ['resume', 'pause'],
  'plan-changed': ['plan'],
  planned: ['review-plan', 'plan', 'code'],
  'plan-pass': ['code', 'plan', 'review-plan'],
  'plan-advice': ['plan', 'code', 'review-plan'],
  'plan-blocked': ['plan', 'review-plan'],
  'plan-incomplete': ['review-plan', 'plan'],
  coded: ['review-code', 'code', 'plan'],
  'code-pass': ['done', 'plan', 'review-code'],
  'code-advice': ['code', 'plan', 'review-code', 'done'],
  'code-blocked': ['code', 'plan', 'review-code'],
  'code-incomplete': ['review-code', 'code', 'plan']
};

export const hasText = value => typeof value === 'string' && value.trim().length > 0;
export const check = (ok, message) => { if (!ok) throw new Error(message); };
export const inCode = t => t.state === 'coded' || t.state.startsWith('code-');
export const pending = t => !!t?.exploration?.pending.length;
export const required = t => autoRequired(t) || (!pending(t) && !t.issues.some(i => i.phase === 'plan' && i.status === 'open'));

const autoRequired=t=>!t || t.state==='plan-changed' || (inCode(t) && !pending(t));

// 探索只影响可执行动作。保留原阶段供换轮、撤回和外改检查使用。
export function workflowState(t){
  if(t.state==='plan-changed' || !t.exploration?.active)return t.state;
  if(!pending(t))return t.plan?t.state:'exploring';
  return t.exploration.gaps.length?'exploring':'explore-ready';
}

// 从持久化阶段计算下一份规划。临时显示的 plan-changed 可能覆盖实现阶段。
export function planTarget(t){
  if(!t)return {round:1,plan:1};
  const startRound=!t.round || inCode(t);
  return {round:startRound?t.round+1:t.round,plan:t.plan+1};
}

export function menu(t, paused = false) {
  const state = !t ? paused ? 'paused' : 'idle' : t.op ? 'interrupted' : workflowState(t);
  const actions = [...routes[state]];
  if(state==='plan-advice' && t.autoPlan?.reason==='ready'){
    actions.splice(actions.indexOf('code'),1);
    actions.unshift('code');
  }
  if(state==='code-advice' && t.autoCode?.reason==='ready'){
    actions.splice(actions.indexOf('done'),1);
    actions.unshift('done');
  }
  if(actions.includes('plan'))actions.push('auto-plan');
  if(['planned','plan-pass','plan-advice','coded','code-incomplete','code-blocked'].includes(state))actions.push('auto-code');
  if(!['interrupted','plan-changed'].includes(state))actions.push('explore');
  actions.push('status');
  if (t && !actions.includes('pause')) actions.push('pause');
  const args = {
    explore: t?.exploration?.active ? '[补充内容或新主题]' : '<想法或探索主题>',
    'auto-plan': autoRequired(t) ? '<需求或修订内容>' : '[补充内容]',
    plan: required(t) ? '<需求或修订内容>' : '[补充内容]',
    'auto-code':'[实现约束或修复说明]',
    code: '[实现约束或修复说明]', 'review-plan': '[补充信息]', 'review-code': '[补充信息]',
    pause: '[暂停说明]', resume: '[任务 ID]'
  };
  return actions.map((action, i) => ({
    command: commandPrefix + action, argument: args[action] || '', recommended: i === 0
  }));
}

export function authorize(t, action, input) {
  check(menu(t).some(x => x.command === commandPrefix + action), '当前状态不允许执行该命令');
  if(action==='explore' && !t?.exploration?.active)check(hasText(input),'请提供想法或探索主题');
  if ((action === 'plan' && required(t)) || (action==='auto-plan' && autoRequired(t))) check(hasText(input), '请提供需求或修订内容');
  if (['done', 'status'].includes(action)) check(!input, '该命令不接受参数');
}

export function review(t,phase,data,agents) {
  const r=data.review;
  if(phase==='code')r.verificationBefore=(t.verificationItems??[]).map(v=>v.id);
  const gaps=[...r.gaps];
  // If plan re-review was skipped, the final reviewer must verify its blockers too.
  const relevant = i => i.status !== 'closed' &&
    (i.phase === phase || (phase === 'code' && i.level !== 'P3'));
  const previous = t.issues.filter(relevant);
  const newIssues = [];
  const seen = new Set();
  for (const f of r.findings) {
    check(/^P[0-3]$/.test(f.level) && ['location','evidence','impact','fix'].every(k => hasText(f[k])),
      '每个问题须有级别、位置、证据、影响、建议');
    let item = previous.find(i => i.id === f.id);
    if (f.id) check(item && !seen.has(f.id), '旧问题编号无效或重复');
    if (!item) {
      item = { id: 'F' + (t.issues.length + 1), phase };
      t.issues.push(item);
      newIssues.push(item.id);
    }
    seen.add(item.id);
    if (item.phase !== phase) item.origin = item.phase;
    Object.assign(item, { phase, level:f.level, title:f.title, description:f.description, trigger:f.trigger,
      location:f.location, evidence:f.evidence,
      impact:f.impact, fix:f.fix, roles:f.roles, status:'open' });
    if(r.planning){
      Object.assign(item,{key:f.rootKey,refs:f.refs,beforeCode:f.beforeCode,
        requiredProperty:f.requiredProperty});
      // 沿用旧编号时保留原衍生链。回归重开同一个 F，不能形成指向自己的父链。
      if(f.relation && !(f.relation==='regression' && item.relation==='derived'))
        Object.assign(item,{related:f.related,relation:f.relation,reason:f.reason});
    }
    if(f.browser)item.browser=true;
    f.id = item.id;
    if(phase==='code' && r.quality){
      Object.assign(item,{key:f.rootKey,basis:f.basis,mechanism:f.mechanism,highImpact:f.highImpact});
      if(f.relation==='derived')Object.assign(item,{related:f.related,relation:f.relation,reason:f.reason});
      if(f.regression)item.item=trackRegression(t,f).id;
    }
  }
  for (const item of previous) {
    if (seen.has(item.id)) continue;
    const proof = r.resolved?.[item.id];
    if (hasText(proof)) Object.assign(item, {status:'closed', proof});
    else gaps.push('缺少历史问题复核 ' + item.id);
  }
  if(phase==='code' && r.quality){
    const ids=new Set(r.verificationItems.map(v=>v.id));
    r.verificationItems=(t.verificationItems??[]).filter(v=>v.status!=='retired' || ids.has(v.id));
  }
  const open = t.issues.filter(relevant);
  const outcome = open.some(i => i.level !== 'P3') ? 'blocked' :
    gaps.length ? 'incomplete' : open.length ? 'advice' : 'pass';
  t.state = phase + '-' + outcome;
  t.reviews.push({agents, outcome, phase, gaps, newIssues, round:t.round, plan:t.plan, code:t.code,
    ...(r.browserImpact?{browserImpact:r.browserImpact,targets:r.targets}:{})});
}

export function revise(t, phase, data, changed) {
  for (const i of t.issues.filter(i => i.phase === phase && i.status !== 'closed')) {
    const proof = data.handled?.[i.id];
    if (hasText(proof)) {
      if(phase==='plan' && i.level!=='P3'){
        (i.attempts??=[]).push({requiredProperty:i.requiredProperty,fix:i.fix,response:proof});
      }
      if(phase==='code'){
        (i.repairs??=[]).push({code:t.code+1,key:i.key,blocker:i.level!=='P3',response:proof,
          trigger:i.trigger,mechanism:i.mechanism,impact:i.impact,changed,change:t.op?.repair?.change});
      }
      Object.assign(i, {status:'pending-verification', response:proof});
    }
    if (phase === 'plan' && i.level !== 'P3') {
      check(i.status === 'pending-verification', '需要记录规划阻塞项的修订依据 ' + i.id);
    }
  }
  t.state = phase === 'plan' ? 'planned' : 'coded';
}
