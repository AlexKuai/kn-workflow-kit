import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

export const config=JSON.parse(fs.readFileSync(new URL('../version.json',import.meta.url),'utf8'));

// 分发配置只支持主版本下限。拒绝无法准确执行的 npm 范围。
export function minimumMajor(range){
  const match=typeof range==='string' && /^>=([1-9]\d*)$/.exec(range);
  if(!match || !Number.isSafeInteger(Number(match[1])))throw Error('无效的 Node.js 最低版本配置');
  return Number(match[1]);
}

export const minimum=minimumMajor(config.node);

export function requireNode(current=process.versions.node){
  if(Number(current.split('.')[0])>=minimum)return;
  throw Error(`当前 Node.js 版本为 ${current}。KN Workflow Kit ${config.version} 需要 Node.js ${minimum}.0.0 或更高版本。请升级 Node.js 后重试。`);
}

// Node.js 24.0、24.1 没有 import.meta.main。兼容 macOS /var 等入口路径别名。
export function isMain(meta){
  const entry=process.argv[1];
  return meta.main ?? Boolean(entry && fs.existsSync(entry) && fs.realpathSync(entry)===fileURLToPath(meta.url));
}
