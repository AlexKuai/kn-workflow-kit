// Read only recognized display fields. No transcript, authentication or provider lookup.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './workspace.mjs';

const keys = new Map([
  ['model','model'], ['model_reasoning_effort','effort'],
  ['agents.default_subagent_model','subagentModel'],
  ['agents.default_subagent_reasoning_effort','subagentEffort'],
  ['agents.default.model','subagentModel'], ['agents.default.model_reasoning_effort','subagentEffort']
]);
function reference(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return {};
    const out = {};
    let table = '';
    for (const line of fs.readFileSync(file,'utf8').split(/\r?\n/)) {
      if (line.trimStart().startsWith('[')) {
        table = line.match(/^\s*\[([\w.]+)\]\s*(?:#.*)?$/)?.[1] ?? '?';
        continue;
      }
      const pair = line.match(/^\s*([\w.]+)\s*=\s*(['"])([a-zA-Z0-9._:/-]+)\2\s*(?:#.*)?$/);
      if (!pair) continue;
      const key = keys.get(table ? table + '.' + pair[1] : pair[1]);
      if (key) out[key]=pair[3];
    }
    return out;
  } catch { return {}; }
}
export function hints() {
  return {source:'仅配置参考，可能被配置层、启动参数或会话选择覆盖',
    user:reference(path.join(process.env.CODEX_HOME || path.join(os.homedir(),'.codex'),'config.toml')),
    project:reference(path.join(root,'.codex','config.toml'))};
}
