import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {menu} from '../.agents/kn/scripts/rules.mjs';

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
    const env={...process.env,KN_SESSION_ID:id,KN_ACCEPT_CHANGES:accept};
    // Windows can supply both Path and PATH. Leave only the deliberately empty search path.
    for(const key of Object.keys(env)) if(key.toUpperCase()==='PATH') delete env[key];
    env.PATH=at('missing-git');
    return {cwd,windowsHide:true,encoding:'utf8',env};
  }
  function raceResume(id,task) {
    return new Promise((resolve,reject)=>{
      execFile(process.execPath,[cli,'resume',task],options(id),(error,stdout)=>{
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
  return {at,ok,fail,install,finish,doPlan,doCode,raceResume,write:(p,s)=>fs.writeFileSync(at(p),s),
    bind:s=>session=s,accept:s=>accept=s,dir:()=>dir};
}
test('无 Git、参数和白名单、规划与代码建议、归档及新建',ctx=>{
  const {at,ok,fail,doPlan,doCode,finish,dir}=sandbox(ctx);
  fail('plan');fail('code');fail('unknown');fail('status','x');
  assert.equal(fs.existsSync(at('.kn')),false);
  const r=doPlan();
  assert.equal(r.next[0].command,'$kn-review-plan');
  const before=JSON.stringify(ok('status'));
  fail('done');fail('review-code');fail('plan');
  assert.equal(JSON.stringify(ok('status')),before);
  ok('review-plan','关注兼容性');
  assert.equal(finish(report([issue()])).next[0].command,'$kn-plan');
  assert.equal(doCode().next[0].command,'$kn-review-code');
  ok('review-code');
  const pass=finish(report([issue()]));
  assert.equal(pass.next[0].command,'$kn-code');
  assert.ok(pass.next.some(x=>x.command==='$kn-plan'));
  assert.equal(ok('done').released,r.task);
  assert.match(fs.readFileSync(path.join(dir(),'summary.md'),'utf8'),/F2/);
  fail('resume',r.task);
  assert.notEqual(doPlan().task,r.task);
});
test('阻塞规划必须修订，重复评审独立，跨轮次保留阻塞项',ctx=>{
  const {ok,fail,doPlan,doCode,finish}=sandbox(ctx);
  const first=doPlan();
  ok('review-plan');
  const previous=report([issue('P1')]);
  assert.equal(finish(previous).state,'plan-blocked');
  fail('code');
  ok('plan');
  finish(undefined,{},true);
  assert.equal(finish(undefined,{handled:{F1:'fixed'}}).plan,2);
  ok('review-plan');
  finish(previous,{},true);
  assert.equal(finish(report([],{resolved:{F1:'checked'}})).state,'plan-pass');
  doCode();ok('review-code');
  assert.equal(finish(report([issue('P2')])).state,'code-blocked');
  fail('done');fail('plan');
  ok('plan','需求变化');
  const round=finish();
  assert.equal(round.round,2);assert.equal(round.task,first.task);
  assert.equal(round.issues[0].id,'F2');
  doCode();ok('review-code');
  assert.equal(finish(report()).state,'code-blocked');
  ok('code');finish(undefined,{handled:{F2:'修复'}});
  ok('review-code');
  assert.equal(finish(report([],{resolved:{F2:'已复现并重新验证'}})).state,'code-pass');
  ok('done');
});
test('两种跳过、任务初始副本、删除及累计改动、外部改动使旧结论失效',ctx=>{
  const {at,ok,fail,write,dir,doPlan,finish,doCode,accept}=sandbox(ctx);
  write('old.js','old');write('a.js','original');write('.env','TOP_SECRET');
  fs.mkdirSync(at('.git'));write('.git/HEAD','outside');
  doPlan();ok('code');
  write('a.js','new');fs.unlinkSync(at('old.js'));write('added.js','more');
  const s=finish();
  assert.equal(s.changes.length,3);
  assert.equal(fs.readFileSync(path.join(dir(),s.changes.find(x=>x.path==='a.js').original),'utf8'),'original');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir(),'baseline/index.json'))).files['.env'].copy,false);
  ok('plan','再来一轮');assert.equal(finish().round,2);
  assert.equal(doCode().changes.length,3);
  ok('review-code');finish(report());
  write('a.js','external');
  assert.equal(ok('status').next[0].command,'$kn-review-code');
  fail('done');
  const failStart=fail('review-code');
  accept(failStart.fingerprint);
  ok('review-code');finish(report());ok('done');
});
test('暂停、恢复、意外中止、覆盖升级和并发接管',ctx=>{
  const {ok,fail,bind,install,doPlan,finish}=sandbox(ctx);
  const task=doPlan().task;
  const start=ok('code');
  ok('checkpoint',start.operation.id,'测试待运行');
  ok('pause','临时任务');
  assert.equal(ok('status').next[0].command,'$kn-resume');
  const another=doPlan().task;
  assert.notEqual(another,task);ok('pause');install();
  bind('two');fail('resume');
  const resume=ok('resume',task);
  assert.equal(resume.operation.notes[0].note,'测试待运行');
  fail('finish',start.operation.id);
  const resumed=ok('resume');
  bind('three');
  fail('resume',task);fail('resume',task,'--takeover','0');
  fail('resume',task,'--takeover',String(resume.revision));
  const next=ok('resume',task,'--takeover',String(resumed.revision));
  bind('two');fail('checkpoint',resumed.operation.id,'stale');
  bind('three');assert.equal(next.continueAction,'code');finish();
  ok('pause');ok('resume',another);
});
test('网页验证缺口、模型冲突、复审及新需求',ctx=>{
  const {ok,fail,doPlan,doCode,finish,write}=sandbox(ctx);
  write('index.html','<h1>网页</h1>');
  doPlan();doCode();ok('review-code');
  finish(report(),{runtime:{main,reviewer:{...main,effort:'low'}}},true);
  assert.equal(finish(report()).state,'code-incomplete');
  fail('done');
  ok('review-code','补充关注移动端');
  assert.equal(finish(report([issue()],{browser:{tool:'playwright',ran:true,evidence:'test fixture'}})).state,'code-advice');
  ok('plan','新功能');assert.equal(finish().round,2);
});
test('规划或评审期间发生写入时隔离旧结论，恢复后可重新检查',ctx=>{
  const {ok,fail,doPlan,finish,write,accept}=sandbox(ctx);
  doPlan();ok('review-plan');
  write('unrelated.js','1');
  finish(report(),{},true);
  const resumed=ok('resume');
  fail('restart',resumed.operation.id,'changed');
  accept(resumed.fingerprint);
  ok('restart',resumed.operation.id,'用户确认');
  assert.equal(finish(report()).state,'plan-pass');
});
test('跳过规划复审后，代码评审仍须核实规划阻塞项',ctx=>{
  const {ok,fail,doPlan,doCode,finish}=sandbox(ctx);
  doPlan();ok('review-plan');finish(report([issue('P1')]));
  ok('plan');finish(undefined,{handled:{F1:'已修订'}});
  doCode();ok('review-code');
  assert.equal(finish(report()).state,'code-blocked');
  fail('done');
  ok('review-code');
  assert.equal(finish(report([],{resolved:{F1:'逐项核对实现和测试'}})).state,'code-pass');
  ok('done');
});
test('评审中规划被外改时，恢复可重新规划且旧操作失效',ctx=>{
  const {ok,fail,doPlan,doCode,dir,finish}=sandbox(ctx);
  doPlan();doCode();const start=ok('review-code');
  fs.writeFileSync(path.join(dir(),start.latestPlan),'changed');
  finish(report(),{},true);
  const recovered=ok('resume');
  assert.equal(recovered.invalidated,'review-code');
  assert.deepEqual(recovered.next.map(x=>x.command),['$kn-plan','$kn-status','$kn-pause']);
  fail('finish',start.operation.id);
  ok('plan','确认新依据');const revised=finish();
  assert.equal(revised.state,'planned');assert.equal(revised.round,2);
});
test('代码通过后文件变化，菜单和执行入口都允许确认后直接修改',ctx=>{
  const {ok,doPlan,doCode,write,accept,finish}=sandbox(ctx);
  doPlan();doCode();ok('review-code');finish(report());
  write('new.js','new');
  const state=ok('status');
  assert.ok(state.next.some(x=>x.command==='$kn-code'));
  accept(state.fingerprint);
  ok('code');assert.equal(finish().code,2);
});
test('无法委派时不伪造评审，记录原因且允许重新发起或补充需求',ctx=>{
  const {ok,fail,doPlan,doCode,finish}=sandbox(ctx);
  doPlan();
  const first=ok('review-plan');
  assert.equal(ok('unavailable',first.operation.id,'subagent missing').state,'plan-incomplete');
  fail('code');ok('review-plan');finish(report());
  doCode();const second=ok('review-code');
  assert.equal(ok('unavailable',second.operation.id,'config mismatch').state,'code-incomplete');
  fail('done');ok('plan','继续补充');assert.equal(finish().round,2);
});
test('所有状态唯一推荐，菜单包含状态和暂停',()=>{
  for(const state of ['planned','plan-pass','plan-advice','plan-blocked','plan-incomplete','plan-changed',
    'coded','code-pass','code-advice','code-blocked','code-incomplete']){
    const list=menu({state,issues:[]});
    assert.equal(list.filter(x=>x.recommended).length,1);
    for(const key of ['$kn-status','$kn-pause']) assert.ok(list.some(x=>x.command===key));
  }
});

test('两个会话同时恢复同一任务，只有一个会话能继续，失效操作不可写入',async ctx=>{
  const {ok,fail,doPlan,bind,dir,raceResume}=sandbox(ctx);
  const {task}=doPlan();
  const {operation}=ok('code');
  fs.writeFileSync(path.join(dir(),operation.draft),'原有进度');
  ok('pause');
  const replies=await Promise.all(['two','three'].map(id=>raceResume(id,task)));
  assert.deepEqual(replies.map(r=>r.status).sort(),[0,1]);
  const winner=replies.find(r=>r.status===0);
  const loser=replies.find(r=>r.status===1);
  assert.equal(winner.reply.restored,true);
  assert.ok(loser.reply.error);
  bind(loser.id);
  assert.equal(ok('status').task,null);
  fail('checkpoint',winner.reply.operation.id,'不能写入');
  bind(winner.id);
  const resumed=ok('status');
  assert.equal(resumed.task,task);
  assert.notEqual(resumed.operation.draft,operation.draft);
  assert.equal(fs.readFileSync(path.join(dir(),resumed.operation.draft),'utf8'),'原有进度');
  const state=()=>fs.readFileSync(path.join(dir(),'task.json'),'utf8');
  const before=state();
  fail('checkpoint',operation.id,'旧会话');
  fail('finish',operation.id);
  fail('done');
  assert.equal(state(),before);
  assert.ok(ok('checkpoint',resumed.operation.id,'继续实现').checkpointed);
});

test('评审身份、模型、思考强度和浏览器证据均需满足约束',ctx=>{
  const {ok,fail,write,doPlan,doCode,finish}=sandbox(ctx);
  write('index.html','<h1>网页</h1>');
  doPlan();
  const first=report();
  ok('review-plan');finish(first);
  doCode();const {operation}=ok('review-code');
  finish(first,{},true);
  finish(report([],{independent:false}),{},true);
  for(const override of [{model:'different'},{effort:'low'},{source:''}]) {
    finish(report(),{runtime:{main,reviewer:{...main,...override}}},true);
  }
  assert.equal(ok('status').operation.id,operation.id);
  const browser={tool:'playwright',ran:true,evidence:'fixture'};
  for(const missing of [{evidence:'  '},{ran:false},{tool:'other'}]) {
    assert.equal(finish(report([],{browser:{...browser,...missing}})).state,'code-incomplete');
    fail('done');
    ok('review-code');
  }
  assert.equal(finish(report([],{browser})).state,'code-pass');
  ok('done');
});
