import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const source=fileURLToPath(new URL('../.agents',import.meta.url));
const issue=(level='P3')=>({level,location:'a.js:1',evidence:'actual',impact:'effect',fix:'suggested change'});
const main={model:'test',effort:'high',source:'fixture'};
function report(findings=[],other={}) {
  return {agent:randomUUID(),independent:true,coverage:'task',complete:true,findings,...other};
}
function sandbox(ctx){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kn 工作 目录-'));
  ctx.after(()=>fs.rmSync(cwd,{recursive:true,force:true,maxRetries:4}));
  const at=(...p)=>path.join(cwd,...p);
  // Node 22.22.0 cpSync can silently skip Windows destinations containing CJK.
  const install=()=>{
    for(const name of fs.readdirSync(source,{recursive:true})) {
      const from=path.join(source,name), to=at('.agents',name);
      if(!fs.statSync(from).isFile())continue;
      fs.mkdirSync(path.dirname(to),{recursive:true});
      fs.copyFileSync(from,to);
    }
  };
  install();
  let session='one', op, dir, accept='';
  const cli='.agents/kn/scripts/kn.mjs';
  function options(id) {
    const env={...process.env,KN_ACCEPT_CHANGES:accept};
    // 清除宿主会话和搜索路径，Windows 环境变量名不区分大小写。
    for(const key of Object.keys(env)) {
      if(['PATH','KN_SESSION_ID','CODEX_THREAD_ID','CODEX_SESSION_ID'].includes(key.toUpperCase())) delete env[key];
    }
    Object.assign(env,typeof id==='string'?{KN_SESSION_ID:id}:id);
    env.PATH=at('missing-git');
    return {cwd,windowsHide:true,encoding:'utf8',env};
  }
  function concurrent(id,...args) {
    return new Promise((resolve,reject)=>{
      execFile(process.execPath,[cli,...args],options(id),(error,stdout)=>{
        if(error && error.code!==1) return reject(error);
        try {resolve({id,status:error?.code ?? 0,reply:JSON.parse(stdout)});}
        catch(e){reject(e);}
      });
    });
  }
  function call(...args) {
    const child=spawnSync(process.execPath,[cli,...args],options(session));
    if(child.error)throw child.error;
    assert.ok(child.stdout,child.stderr);
    const res=JSON.parse(child.stdout);
    assert.equal(child.status,res.error ? 1 : 0,child.stdout);
    if(res.next)assert.equal(res.next.filter(x=>x.recommended).length,1);
    return res;
  }
  function ok(...a){
    const r=call(...a);
    assert.equal(r.error,undefined,JSON.stringify(r));
    if(r.operation){op=r.operation;dir=at('.kn','tasks',r.task);}
    return r;
  }
  function fail(...a){
    const r=call(...a);
    assert.ok(r.error,JSON.stringify(r));return r;
  }
  function finish(review,extra={},bad=false){
    const data={runtime:{main,reviewer:main},tests:'test',review,...extra};
    fs.writeFileSync(path.join(dir,op.draft),'# complete');
    fs.writeFileSync(path.join(dir,op.payload),JSON.stringify(data));
    return (bad?fail:ok)('finish',op.id);
  }
  function doPlan(){ok('plan','首次需求');return finish();}
  function doCode(){ok('code');return finish();}
  return {at,ok,fail,install,finish,doPlan,doCode,concurrent,write:(p,s)=>fs.writeFileSync(at(p),s),
    bind:s=>session=s,accept:s=>accept=s,dir:()=>dir};
}
export {issue,main,report,sandbox};
