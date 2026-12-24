import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {npm} from '../plugin/npm.mjs';

export const nextPatch=version=>version.replace(/\d+$/,patch=>String(Number(patch)+1));

export function isolatedNpm(dir,source){
  const win=process.platform==='win32';
  const prefix=path.join(dir,'npm prefix');
  const binDir=win?prefix:path.join(prefix,'bin');
  const bin=path.join(binDir,win?'kn.cmd':'kn');
  const packageDir=path.join(prefix,win?'':'lib','node_modules','kn-workflow-kit');
  const env={...source};
  for(const k of Object.keys(env))if(/^npm_config_/i.test(k) || /^path$/i.test(k))delete env[k];
  Object.assign(env,{PATH:[binDir,path.dirname(process.execPath),source.PATH??source.Path].join(path.delimiter),
    npm_config_userconfig:path.join(dir,'empty.npmrc'),npm_config_registry:'http://127.0.0.1:1/',
    npm_config_cache:path.join(dir,'empty-cache'),npm_config_force:'false',npm_config_ignore_scripts:'true'});
  const global=(action,target,{strict=false}={})=>npm(dir,[action,'-g','--prefix',prefix,...(strict?['--engine-strict']:[]),target],env);
  const kn=(action,ok=true)=>{
    assert.ok(fs.existsSync(bin),bin);
    assert.match(action,/^[a-z-]+$/);
    const r=win?spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c','kn.cmd',action],{cwd:dir,env,encoding:'utf8',windowsHide:true}):
      spawnSync(bin,[action],{cwd:dir,env,encoding:'utf8'});
    assert.equal(r.status,ok?0:1,[r.error,r.stdout,r.stderr].join('\n'));
    return ok?r.stdout:r.stderr;
  };
  return {bin,packageDir,kn,install:(file,options)=>global('install',file,options),uninstall:()=>global('uninstall','kn-workflow-kit')};
}
