// 仅用于仓库维护。用户构建不依赖 Git。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const versionAt=dir=>JSON.parse(fs.readFileSync(path.join(dir,'.agents/kn/version.json'),'utf8')).version;
function parts(version){
  if(typeof version!=='string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
    || !version.split('.').every(n=>Number.isSafeInteger(Number(n))))
    throw Error('版本号须为三个不带前导零的非负整数，收到 '+version);
  return version.split('.').map(BigInt);
}

export function checkVersion(base,next,changed){
  const [x,y,z]=parts(base);
  parts(next);
  if(base===next && !changed)return;
  const choices=[[x,y,z+1n],[x,y+1n,0],[x+1n,0,0]].map(v=>v.join('.'));
  if(!choices.includes(next)){
    const reason=base===next?'分发内容已经变化，请递增版本':'版本不可倒退、跳号或重复递增';
    throw Error(reason+'。基准 '+base+'，当前 '+next+'。请在 .agents/kn/version.json 选择 '+choices.join('、'));
  }
}

// 在同一环境用相同版本分别打包，避免版本字段、源码路径或未分发文件导致误报。
export async function compareDistributions(base,candidate){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kn-compare-'));
  async function build(source,label){
    const {buildBundles}=await import(pathToFileURL(path.join(source,'plugin/build.mjs')).href);
    return buildBundles(path.join(dir,label),'0.0.0');
  }
  try{
    const a=await build(base,'base'),b=await build(candidate,'candidate');
    return ['file','tarball'].filter(key=>path.basename(a[key])!==path.basename(b[key])
      || !fs.readFileSync(a[key]).equals(fs.readFileSync(b[key])));
  }finally{
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  }
}

async function check(reference){
  if(!reference)throw Error('请提供基准提交，例如 node validation/version.mjs origin/main');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kn-base-'));
  try{
    // 单独的索引和工作树，不改仓库暂存区，也不依赖系统解压工具的文件名编码。
    const base=path.join(tmp,'source');
    fs.mkdirSync(base);
    const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,
      env:{...process.env,GIT_INDEX_FILE:path.join(tmp,'index'),GIT_WORK_TREE:base}});
    const sha=git(['rev-parse','--verify','--end-of-options',reference+'^{commit}']).trim();
    git(['read-tree',sha]);
    git(['checkout-index','--all','--prefix='+base.replaceAll('\\','/')+'/']);
    const from=versionAt(base),to=versionAt(root);
    const changes=await compareDistributions(base,root);
    checkVersion(from,to,changes.length>0);
    console.log('分发版本检查通过，'+from+' → '+to+'，变化产物 '+(changes.join('、')||'无'));
  }finally{
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4});
  }
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await check(process.argv[2]);
}
