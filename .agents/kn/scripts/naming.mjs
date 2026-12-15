// 日期只用于新任务目录。事件时间戳仍用 UTC。
export function localDay(date = new Date()) {
  return [date.getFullYear(),date.getMonth()+1,date.getDate()]
    .map(n=>String(n).padStart(2,'0')).join('');
}

// 只允许跨平台可移植的名称。旧版八位十六进制编号也在此范围内。
const idFormat = /^KN-\d{8}-[A-Za-z0-9\p{Script=Han}][A-Za-z0-9\p{Script=Han}._+-]{0,23}(?:-\d+)?$/u;
export const isTaskId = id => idFormat.test(id) && !id.endsWith('.') && !id.includes('..');

// 主会话先提炼无敏感内容的名称。对疑似凭据、联系方式和链接，避免把截断后的原文用作文件名。
const privateText = /https?:\/\/|[a-z]:[\\/]|(?:~|\/Users|\/home)\/|@[\w.-]+|-----BEGIN .*PRIVATE KEY|(?:password|passwd|token|secret|api[_ -]?key|密钥|密码|令牌)["']?\s*[:=：]|bearer\s+\S|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{8,}|\d{11,}|[a-z0-9_-]{32,}/i;

function clean(text) {
  const normalized = text.normalize('NFKC');
  if (privateText.test(normalized)) return '';
  const safe = normalized.replace(/[^A-Za-z0-9\p{Script=Han}._+-]/gu,'')
    .replace(/^[._+-]+/,'').replace(/\.{2,}/g,'.');
  return Array.from(safe).slice(0,24).join('').replace(/[._-]+$/,'');
}

export function taskLabel(requirement, suggestion = '') {
  const name = clean(suggestion) || clean(requirement) || '未命名任务';
  const title = privateText.test(requirement.normalize('NFKC')) ? name :
    Array.from(requirement.trim().split(/\r?\n/,1)[0]).slice(0,100).join('');
  return {name,title};
}

export function nextId(name, entries) {
  const used = new Set(entries.map(entry=>entry.toLowerCase()));
  const base = 'KN-'+localDay()+'-'+name;
  let id = base;
  for (let n=2;used.has(id.toLowerCase());n++) id = base+'-'+n;
  return id;
}
