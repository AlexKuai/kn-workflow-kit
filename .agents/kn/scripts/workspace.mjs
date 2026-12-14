import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { check } from './rules.mjs';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const base = path.join(root,'.kn');
export const hash = x => createHash('sha256').update(x).digest('hex');
export const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const skipped = new Set(['.agents','.kn','.git','.hg','.svn','.codex','.aws','node_modules',
  '.next','.nuxt','.venv','venv','__pycache__','.cache','coverage','dist','build','target',
  'playwright-report','test-results','.playwright-mcp','.DS_Store','Thumbs.db']);
const privateFile = /(^|\/)(\.env(\..*)?|\.npmrc|\.pypirc|\.netrc|\.ssh|\.gnupg|id_(rsa|ed25519)|.*(secret|credential|password|token|private[-_]?key).*|.*\.(p12|pem|key|pfx|jks|kdbx))($|\/)/i;
const privateContent = /-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\s*["']?\s*[:=]\s*["']?[^\s"']{6,}/i;

export function safePath(...parts) {
  const p = path.resolve(base,...parts);
  check(p === base || p.startsWith(base + path.sep), '任务路径越界');
  let dir = p;
  while (dir !== path.dirname(base)) {
    check(!fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink(), '任务目录不可使用符号链接');
    dir = path.dirname(dir);
  }
  return p;
}
export const dirOf = t => safePath('tasks',t.id);
export function write(file, data) {
  safePath(file);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp,typeof data === 'string' || Buffer.isBuffer(data) ? data :
    JSON.stringify(data,null,2) + '\n',{mode:0o600,flag:'wx',flush:true});
  fs.renameSync(temp,file);
}

// Hash even excluded-from-copy source files, including binary and large files.
export function snapshot(saveTo) {
  const files = Object.create(null);
  let web = false;
  const walk = rel => {
    const names = fs.readdirSync(path.join(root,rel),{withFileTypes:true});
    for (const entry of names) {
      if (skipped.has(entry.name)) continue;
      const key = rel ? rel + '/' + entry.name : entry.name;
      const file = path.join(root,key);
      if (entry.isSymbolicLink()) {
        files[key] = {hash:hash('link:' + fs.readlinkSync(file)), link:true};
      } else if (entry.isDirectory()) walk(key);
      else if (entry.isFile()) {
        const stat = fs.statSync(file);
        const small = stat.size <= 1024 * 1024;
        const buf = small ? fs.readFileSync(file) : null;
        let digest;
        if (buf) digest = hash(buf);
        else {
          const h = createHash('sha256'), chunk = Buffer.alloc(65536);
          const fd = fs.openSync(file,'r');
          try {
            let n;
            while ((n = fs.readSync(fd,chunk,0,chunk.length,null))) h.update(chunk.subarray(0,n));
          } finally { fs.closeSync(fd); }
          digest = h.digest('hex');
        }
        const text = buf && !buf.includes(0) && !privateFile.test(key) ? buf.toString('utf8') : '';
        if (/\.(html?|vue|svelte|astro|razor|cshtml)$/i.test(key) ||
          (entry.name === 'package.json' && /"(react-dom|vue|next|nuxt|@angular\/core|svelte|astro|solid-js)"/.test(text))) web = true;
        const copy = Boolean(text && !privateContent.test(text) && Buffer.from(text).equals(buf));
        files[key] = {hash:digest,copy,mode:stat.mode & 0o111};
        if (saveTo && copy) {
          const dest = safePath(saveTo, 'baseline','objects',digest);
          if (!fs.existsSync(dest)) write(dest,buf);
        }
      }
    }
  };
  walk('');
  return { files, web, digest:hash(JSON.stringify(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0))) };
}
export function changes(before, after) {
  const diff = [];
  for (const name of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    const a = Object.hasOwn(before.files,name) && before.files[name];
    const b = Object.hasOwn(after.files,name) && after.files[name];
    if (a && b && a.hash === b.hash && a.mode === b.mode) continue;
    diff.push({path:name,kind:!a?'added':!b?'deleted':'modified',
      original:a?.copy ? 'baseline/objects/' + a.hash : null});
  }
  return diff;
}
