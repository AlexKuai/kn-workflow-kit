import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const source=fileURLToPath(new URL('../.agents',import.meta.url));
const issue=(level='P3')=>({level,basis:'原始输入精度',mechanism:'提前舍入',highImpact:false,requiredProperty:'必须保留完整精度',refs:['R1'],trigger:'可达输入',beforeCode:'存在互斥要求，需先确定语义',location:'a.js:1',evidence:'actual',impact:'effect',fix:'suggested change'});
const main={model:'test',effort:'high',source:'fixture'};
function report(findings=[],other={}) {
  return {agent:randomUUID(),independent:true,coverage:'task',complete:true,findings,...other};
}
function sandbox(ctx,plugin,prefix='kn 工作 目录-'){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),prefix));
  ctx.after(()=>fs.promises.rm(cwd,{recursive:true,force:true,maxRetries:4}));
  const at=(...p)=>path.join(cwd,...p);
  // Windows 上逐个复制文件，并用异步 rm 清理，避免早期 Node 跳过中文路径。
  const install=()=>{
    for(const name of fs.readdirSync(source,{recursive:true})) {
      const from=path.join(source,name), to=at('.agents',name);
      if(!fs.statSync(from).isFile())continue;
      fs.mkdirSync(path.dirname(to),{recursive:true});
      fs.copyFileSync(from,to);
    }
  };
  if(!plugin)install();
  let session='one', op, dir, accept='', changeInfo='',git=false;
  const cli=plugin?path.join(plugin,'kn/scripts/kn.mjs'):'.agents/kn/scripts/kn.mjs';
  function options(id) {
    const env={...process.env,KN_ACCEPT_CHANGES:accept,KN_CHANGE_INFO:changeInfo};
    // 清除宿主会话和搜索路径，Windows 环境变量名不区分大小写。
    for(const key of Object.keys(env)) {
      if(['PATH','KN_SESSION_ID','CODEX_THREAD_ID','CODEX_SESSION_ID','CODEX_HOME','CODEX_SQLITE_HOME',
        'KN_VIEW','KN_CONFIG_DIAGNOSTICS'].includes(key.toUpperCase())) delete env[key];
    }
    env.CODEX_HOME=at('.codex','home');
    Object.assign(env,typeof id==='string'?{KN_SESSION_ID:id}:id);
    env.PATH=git?process.env.PATH:at('missing-git');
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
  function preparePanel(review,extra){
    const roles=op.action==='review-plan'?['PR1','PR2','PR3','PR4']:['CR1','CR2','CR3','CR4','CR5'];
    const ids=roles.map((role,i)=>({role,agent:i===0?review.agent:randomUUID()}));
    const entry=review.entry??'cli';
    const browserImpact=entry==='playwright'
      ?{decision:'required',reason:'变更网页',evidence:'index.html'}
      :{decision:'not_applicable',reason:'独立入口',evidence:'仅命令行调用'};
    function send(stage,input){
      fs.writeFileSync(path.join(dir,op.payload),JSON.stringify(input));
      const r=call('panel',op.id,stage);
      if(!r.error)op=r.operation;
      return r.error?r:null;
    }
    let error=send('register',{main,targets:[entry],browserImpact,members:ids.map(id=>({...id,
      independent:review.independent,runtime:extra.runtime?.reviewer??main}))});
    if(error)return error;
    const findings=review.findings.map((f,i)=>({...f,key:f.key??'root'+i,
      ...(op.action==='review-code' && ['P0','P1'].includes(f.level) && !f.regression?
        {regression:{target:entry,initial:'余额为零',expected:'保留精度',unchanged:'其余记录不变',
          failure:{method:'review',entry:'输入 0.05',actual:'输出 0',exitCode:0}}}:{})}));
    const author=review.baseline?.result==='defect'?'CR4':ids[0].role;
    const first=ids.map(id=>({...id,summary:'独立检查',browserImpact:id.role==='CR5'?browserImpact:undefined,
      findings:id.role===author?findings.map(({id,outside,cause,...f})=>f):[]}));
    error=send('first',{members:first});
    if(error)return error;
    const runs=[];
    if(entry==='cli'||(review.browser?.tool==='playwright' && review.browser.ran===true && review.browser.evidence?.trim())){
      fs.writeFileSync(path.join(dir,op.panel.folder,'run.txt'),review.browser?.evidence||'test');
      const item=[...op.panel.verificationItems??[],...op.panel.adjacent??[]].find(v=>v.target===entry);
      runs.push({kind:entry,entry:'fixture',expected:item?.expected??'result',actual:'result',evidence:'run.txt',
        item:item?.id,trigger:item?.trigger,exitCode:0});
    }
    const coverage=Object.fromEntries(Object.keys(op.panel.scope).map(k=>[k,'checked']));
    error=send('final',{members:first.map((row,i)=>({...row,complete:review.complete,gap:review.gap,coverage,
      findings:row.role===author||review.confirmFailure&&['CR4','CR5'].includes(row.role)?findings:[],
      resolved:i?{}:review.resolved,runs:row.role==='CR5'?runs:undefined,
      baseline:row.role==='CR4'?review.baseline:undefined,
      checks:['CR4','CR5'].includes(row.role)?review.checks:undefined}))});
    return error||send('reconcile',{});
  }
  function finish(review,extra={},bad=false){
    if(review && op.action.startsWith('review-')){
      const error=preparePanel(review,extra);
      if(error){
        assert.ok(bad,JSON.stringify(error));
        return error;
      }
    }
    const data={runtime:{main},tests:'test',...(op.action==='plan'?{critical:[]}:{}),...extra};
    fs.writeFileSync(path.join(dir,op.draft),'# complete');
    fs.writeFileSync(path.join(dir,op.payload),JSON.stringify(data));
    return (bad?fail:ok)('finish',op.id);
  }
  function doPlan(){ok('plan','首次需求');return finish();}
  function doCode(){ok('code');return finish();}
  return {at,ok,fail,install,finish,doPlan,doCode,concurrent,write:(p,s)=>fs.writeFileSync(at(p),s),
    bind:s=>session=s,withGit:()=>git=true,dir:()=>dir,
    accept:(fingerprint,info={source:'task',method:'answer',note:'用户确认整批纳入任务'})=>{
      accept=fingerprint;changeInfo=JSON.stringify(info);
    }};
}
export {issue,main,report,sandbox};
