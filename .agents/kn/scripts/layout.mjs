import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const plugin = JSON.parse(fs.readFileSync(new URL('../version.json',import.meta.url))).plugin === true;
const resources = fileURLToPath(new URL('../../',import.meta.url));
export const commandPrefix = plugin ? '$kn:' : '$kn-';
export const projectRoot = plugin ? process.cwd() : path.dirname(resources);

// 插件可在不同项目调用。错误地在安装目录执行时不能扫描缓存或写入任务。
if (plugin) {
  const relative=path.relative(resources,projectRoot);
  if (!relative || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep)))
    throw new Error('请从 Codex 项目根目录运行，不能在插件目录运行');
}
