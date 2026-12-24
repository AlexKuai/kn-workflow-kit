import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {removeDirectory} from './install.mjs';

// Windows 的 npm.cmd 需要 shell。直接执行 npm 自带的 JS 入口，路径按参数传递。
function npmCommand(){
  if(process.platform!=='win32')return ['npm'];
  for(const folder of [path.dirname(process.execPath),...(process.env.PATH||'').split(';').filter(path.isAbsolute)]){
    const file=path.join(folder,'node_modules/npm/bin/npm-cli.js');
    if(fs.existsSync(file))return [process.execPath,file];
  }
  throw Error('找不到 npm，请检查 Node.js 安装和 PATH');
}

export function npm(cwd,args,env=process.env){
  const [exe,...prefix]=npmCommand();
  return execFileSync(exe,[...prefix,...args,'--offline','--ignore-scripts','--no-audit','--no-fund','--no-update-notifier'],
    {cwd,env,encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:90000});
}

export function pack(dir,version,engines,installer,license,readme){
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'kn-pack-'));
  try{
    const metadata={name:'kn-workflow-kit',version,private:true,license:'MIT',
      description:'KN Workflow Kit 离线 Codex 插件管理工具',engines:{node:engines},
      bin:{kn:'bin/kn.mjs'},files:['bin/kn.mjs','README.md','LICENSE']};
    fs.mkdirSync(path.join(stage,'bin'));
    fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify(metadata,null,2)+'\n');
    fs.writeFileSync(path.join(stage,'bin/kn.mjs'),'#!/usr/bin/env node\n'+installer,{mode:0o755});
    fs.writeFileSync(path.join(stage,'LICENSE'),license);
    fs.writeFileSync(path.join(stage,'README.md'),readme);
    const [result]=JSON.parse(npm(stage,['pack','--json']));
    const filename=metadata.name+'-'+version+'.tgz';
    if(result.filename!==filename)throw Error('npm 返回了意外的文件名');
    const output=path.join(dir,metadata.name+'.tgz');
    fs.copyFileSync(path.join(stage,filename),output);
    return output;
  }finally{removeDirectory(stage);}
}
