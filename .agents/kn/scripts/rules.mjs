// The first action is the sole recommendation. All interfaces consume this table.
const routes = {
  idle: ['plan', 'resume'],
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
export const required = t => !t || inCode(t) || t.state === 'plan-changed' || !t.issues.some(i => i.phase === 'plan' && i.status === 'open');

export function menu(t, paused = false) {
  const state = !t ? paused ? 'paused' : 'idle' : t.op ? 'interrupted' : t.state;
  const actions = [...routes[state], 'status'];
  if (t && !actions.includes('pause')) actions.push('pause');
  const args = {
    plan: required(t) ? '<需求或修订内容>' : '[补充内容]',
    code: '[实现约束或修复说明]', 'review-plan': '[补充信息]', 'review-code': '[补充信息]',
    pause: '[暂停说明]', resume: '[任务 ID]'
  };
  return actions.map((action, i) => ({
    command: '$kn-' + action, argument: args[action] || '', recommended: i === 0
  }));
}

export function authorize(t, action, input) {
  check(menu(t).some(x => x.command === '$kn-' + action), '当前状态不允许执行该命令');
  if (action === 'plan' && required(t)) check(hasText(input), '请提供需求或修订内容');
  if (['done', 'status'].includes(action)) check(!input, '该命令不接受参数');
}

export function review(t, phase, data, web) {
  const r = data.review;
  check(r && hasText(r.agent) && r.independent === true && hasText(r.coverage), '缺少独立评审标识或覆盖范围');
  check(!t.reviews.some(x => x.agent === r.agent), '每次新评审必须新建独立子 Agent');
  check(typeof r.complete === 'boolean' && Array.isArray(r.findings), '评审缺少 complete 或 findings');
  const a = data.runtime?.main, b = data.runtime?.reviewer;
  check(a && hasText(b?.source), '请分别提供主会话与评审者的运行信息及来源');
  for (const key of ['model', 'effort']) {
    if (a[key] && b[key] && a[key] !== b[key]) throw new Error('主子 Agent 配置不一致，不能采纳本次评审');
  }
  const gaps = [];
  if (!r.complete) {
    check(hasText(r.gap), '请说明未完成原因');
    gaps.push(r.gap);
  }
  if (phase === 'code' && web && !(r.browser?.tool === 'playwright' &&
      r.browser.ran === true && hasText(r.browser.evidence))) {
    gaps.push('缺少 Playwright 实测证据');
  }
  // If plan re-review was skipped, the final reviewer must verify its blockers too.
  const relevant = i => i.status !== 'closed' &&
    (i.phase === phase || (phase === 'code' && i.level !== 'P3'));
  const previous = t.issues.filter(relevant);
  const seen = new Set();
  for (const f of r.findings) {
    check(/^P[0-3]$/.test(f.level) && ['location','evidence','impact','fix'].every(k => hasText(f[k])),
      '每个问题须有级别、位置、证据、影响、建议');
    let item = previous.find(i => i.id === f.id);
    if (f.id) check(item && !seen.has(f.id), '旧问题编号无效或重复');
    if (!item) {
      item = { id: 'F' + (t.issues.length + 1), phase };
      t.issues.push(item);
    }
    seen.add(item.id);
    if (item.phase !== phase) item.origin = item.phase;
    Object.assign(item, { phase, level:f.level, location:f.location, evidence:f.evidence,
      impact:f.impact, fix:f.fix, status:'open' });
    f.id = item.id;
  }
  for (const item of previous) {
    if (seen.has(item.id)) continue;
    const proof = r.resolved?.[item.id];
    if (hasText(proof)) Object.assign(item, {status:'closed', proof});
    else gaps.push('缺少历史问题复核 ' + item.id);
  }
  const open = t.issues.filter(relevant);
  const outcome = open.some(i => i.level !== 'P3') ? 'blocked' :
    gaps.length ? 'incomplete' : open.length ? 'advice' : 'pass';
  t.state = phase + '-' + outcome;
  t.reviews.push({agent:r.agent, outcome, phase, gaps, round:t.round, plan:t.plan, code:t.code});
}

export function revise(t, phase, data) {
  for (const i of t.issues.filter(i => i.phase === phase && i.status !== 'closed')) {
    const proof = data.handled?.[i.id];
    if (hasText(proof)) Object.assign(i, {status:'pending-verification', response:proof});
    if (phase === 'plan' && i.level !== 'P3') {
      check(i.status === 'pending-verification', '需要记录规划阻塞项的修订依据 ' + i.id);
    }
  }
  t.state = phase === 'plan' ? 'planned' : 'coded';
}
