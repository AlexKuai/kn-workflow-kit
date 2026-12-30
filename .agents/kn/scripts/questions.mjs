import { randomUUID } from 'node:crypto';
import { check, hasText } from './rules.mjs';

// 普通检查点不影响问答。恢复和重启沿用 notes，操作编号独立轮换。
export function pendingQuestion(op) {
  const last = op?.notes.findLast(n=>n.question || n.answer);
  if (last?.question) return {...last.question,text:last.note};
}

export function requireAnswered(op) {
  check(!pendingQuestion(op),'仍有待答问题，请先取得用户实际回答');
}

const direct='可直接回复编号或文字。';

// 只在发卡时给出客户端提示。恢复、卡片失效或未答时沿用原题，不发新卡。
export function textDelivery(text) {
  return {tool:null,notice:text+'\n'+direct};
}

function delivery(text,capabilities) {
  const primary={tool:'request_user_input',notice:''};
  const sync=capabilities.has('sync');
  if(!capabilities.has('async'))return sync?primary:textDelivery(text);
  const hint=capabilities.has('cli')
    ? '若终端显示 shift+left to answer，可按 Shift + ← 展开。'
    : '可打开待答卡片。';
  const alternate={tool:'request_user_input_async',notice:text+'\n'+direct+hint};
  return sync?{...primary,alternate}:alternate;
}

export function ask(op, args, at, issues) {
  requireAnswered(op);
  let roles;
  if(args[0]?.startsWith('--roles=')){
    roles=[...new Set(args.shift().slice(8).split(','))];
    check(roles.every(r=>Object.hasOwn(op.panel?.members??{},r)),'提问角色尚未登记');
  }
  const [available,title,...labels]=args;
  const capabilities = new Set(available?.split(','));
  check(capabilities.size && [...capabilities].every(x=>['sync','async','cli','text'].includes(x)),
    '请按当前工具可用性标注 sync、async、cli 或 text');
  // 终端卡片自行编号。仅清除显示用的序号，不截断 1.5 等数值。
  const options = labels.map(s=>s.trim().replace(/^[1-3]([.]\s+|、\s*)/,'')
    .replace(/（推荐）|\(Recommended\)|⭐\s*推荐/g,'').trim());
  check(hasText(title) && options.length>=2 && options.length<=3 &&
    options.every(hasText) && new Set(options).size===options.length,
    '请提供问题及 2–3 个不同的选项，推荐项放在第一位');
  const question = {id:randomUUID(),title,options,...(issues?{issues}:{}),recommended:1,...(roles?{roles}:{})};
  const lines = options.map((s,i)=> (i+1)+'. '+s+(i===0?' ⭐ 推荐':''));
  const note = [title,...lines].join('\n');
  op.notes.push({at,note,question});

  return delivery(note,capabilities);
}

// 工具回执可能还有请求编号等元数据。只检查顶层标记，普通自由答复仍按原文保留。
function acknowledgement(raw) {
  if(/^\{?\s*"?accepted"?\s*:\s*(true|false)\s*\}?$/i.test(raw))return true;
  if(!raw.startsWith('{'))return false;
  try {return typeof JSON.parse(raw).accepted==='boolean';}
  catch {return false;}
}

export function answer(t, args, at) {
  const q = pendingQuestion(t.op);
  const [id,raw] = args;
  check(q && q.id===id,'问题已回答、已失效或编号不匹配');
  check(args.length===2 && hasText(raw),'请提供用户对当前问题的完整答复');
  const trimmed = raw.trim();
  check(!acknowledgement(trimmed),'工具受理回执不能作为用户回答');
  let value = raw;
  if (/^\d+$/.test(trimmed)) {
    const selected = q.options[Number(trimmed)-1];
    check(selected,'选项编号超出范围，请明确选择或用文字说明');
    value = selected;
  }
  const reply = {id,raw,value,...(q.issues?{issues:q.issues,decision:'D'+(t.decisions.length+1)}:{}),...(q.roles?{roles:q.roles}:{})};
  const exploring = t.op.action==='explore';
  const note = q.title+(exploring?'\n用户答复：':'\n用户确认：')+value;
  t.op.notes.push({at,note,answer:reply});
  if(!exploring)t.decisions.push(note);
  return reply;
}
