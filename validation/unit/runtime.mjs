import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {root} from '../../.agents/kn/scripts/workspace.mjs';
import {receipt,reported,hints} from '../../.agents/kn/scripts/runtime.mjs';
import {readThreads,threadWindow} from '../../.agents/kn/scripts/threads.mjs';
import {compatible} from '../../.agents/kn/scripts/panel.mjs';
import './fixture.mjs';

const main={model:null,effort:null,source:'未知'};
const member={...main,role:'PR1',agent:'/root/pr1',source:'继承'};
const saved={model:'sample',effort:'xhigh'};
const other={model:'sample',effort:'high'};

test('主会话和各角色按字段采信本轮报告，配置参考和手填证据不参与门禁',()=>{
  const fake={...main,threadConfig:other,display:other};
  assert.deepEqual(reported(fake),main);
  const raw={main:{...fake,model:'current',source:'宿主'},reviewers:[{...member,effort:'high'}]};
  const r=receipt(raw,['PR1'],()=>[saved,{model:'current',effort:null}]);
  assert.deepEqual(r.main.display,{model:'current',modelSource:'本轮报告',effort:'xhigh',effortSource:'线程配置'});
  assert.deepEqual(r.reviewers[0].display,{model:'current',modelSource:'线程配置',effort:'high',effortSource:'本轮报告'});
  assert.equal(r.threadComparison.status,'different');
  assert.doesNotThrow(()=>compatible([r.main,...r.reviewers]));
  assert.throws(()=>compatible([{...r.main,effort:'xhigh'},...r.reviewers]),/不一致/);
  assert.equal(raw.main.threadConfig,other);
  const missing=receipt({main:fake,reviewers:[member]},['PR1'],()=>[]);
  assert.equal(missing.main.threadConfig,undefined);
  assert.equal(missing.main.display.effortSource,'未知');
  assert.equal(missing.reviewers[0].display.effortSource,'继承，未核实');
  assert.equal(missing.reviewers[0].display.effort,null);
  assert.equal(missing.threadComparison.status,'incomplete');
});

test('线程差异只复查一次，保留持续差异，部分缺失与未启动不报一致',()=>{
  for(const [second,status] of [[saved,'consistent'],[other,'different'],[undefined,'incomplete']]){
    let reads=0;
    const r=receipt({main,reviewers:[member]},['PR1'],()=>[saved,++reads===1?other:second]);
    assert.equal(reads,2);
    assert.equal(r.threadComparison.status,status);
    assert.equal(r.reviewers[0].display.effort,second?.effort??null);
    assert.deepEqual(r.threadComparison.differences,status==='different'?
      [{field:'effort',role:'PR1',main:'xhigh',value:'high',replaced:false}]:[]);
  }
  const gap=receipt({main,reviewers:[member]},['PR1','PR2'],()=>[saved,saved]);
  assert.equal(gap.threadComparison.status,'incomplete');
  const empty=receipt({main,reviewers:[]},['PR1'],()=>[saved]);
  assert.equal(empty.threadComparison.status,'incomplete');
  assert.equal(receipt({main},[],()=>[saved]).threadComparison,undefined);
});

test('代码五人组、仲裁、被替换者及规划顾问均有各自证据',()=>{
  const roles=['CR1','CR2','CR3','CR4','CR5'];
  const reviewers=[...roles,'AR','CR5'].map((role,i)=>({...member,role,agent:'agent-'+i,replaced:i===6}));
  const r=receipt({main,reviewers},roles,rows=>{
    assert.deepEqual(rows,reviewers);
    return [saved,saved,saved,saved,saved,saved,{model:'other',effort:'xhigh'},other];
  });
  assert.deepEqual(r.threadComparison.differences,[
    {field:'model',role:'AR',main:'sample',value:'other',replaced:false},
    {field:'effort',role:'CR5',main:'xhigh',value:'high',replaced:true}]);
  assert.equal(r.reviewers[4].display.effort,'xhigh');
  assert.equal(r.reviewers[6].display.effort,'high');
  const a=receipt({main,advisor:{...member,role:'PA',status:'complete'}},[],()=>[saved,saved]);
  assert.equal(a.advisor.display.model,'sample');
  assert.equal(a.advisor.status,'complete');
  assert.equal(a.threadComparison.status,'consistent');
});

test('本地索引缺失、标识无效或格式不兼容时不创建文件、不读取其他版本',ctx=>{
  const home=fs.mkdtempSync(path.join(root,'no-index-'));
  ctx.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const parent=randomUUID();
  assert.equal(threadWindow({started:'invalid'},parent),undefined);
  assert.equal(threadWindow({started:new Date().toISOString()},'session'),undefined);
  assert.deepEqual(readThreads(home,parent,[]),[]);
  assert.deepEqual(fs.readdirSync(home),[]);
  for(const name of ['state_6.sqlite','state_5.sqlite']){
    fs.writeFileSync(path.join(home,name),'unavailable');
    assert.deepEqual(readThreads(home,parent,[]),[]);
  }
  assert.deepEqual(readThreads(home,'session',[]),[]);
  assert.deepEqual(readThreads('relative',parent,[]),[]);
});

test('原生 ID 和路径均限制父线程、登记时间窗、唯一性及字段范围',ctx=>{
  const home=fs.mkdtempSync(path.join(root,'index-'));
  ctx.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const parent=randomUUID();
  const Database=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if(!Database){
    assert.deepEqual(readThreads(home,parent,[]),[]);
    return;
  }
  const db=new Database(path.join(home,'state_5.sqlite'));
  const w=threadWindow({started:new Date(Date.now()-1000).toISOString()},parent);
  w.end=w.start+100;
  const row=(agent,window=w)=>({agent,threadWindow:window});
  const id=randomUUID();
  try{
    db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,agent_path TEXT,created_at_ms INTEGER,model TEXT,reasoning_effort TEXT)');
    const add=db.prepare('INSERT INTO threads VALUES (?,?,?,?,?)');
    add.run(parent,'/root',w.start-100,'sample','xhigh');
    assert.deepEqual(readThreads(home,parent,[row(id)]),[saved]);
    db.exec('CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT)');
    const link=db.prepare('INSERT INTO thread_spawn_edges VALUES (?,?)');
    for(const [agent,at,owner,child,model,effort] of [
      ['/root/by_id',w.end,parent,id,'sample','high'],
      ['/root/pr1',w.start,parent,randomUUID(),'sample','xhigh'],
      ['/root/pr1',w.start-1,parent,randomUUID(),'old','low'],
      ['/root/pr1',w.end+1,parent,randomUUID(),'future','low'],
      ['/root/pr1',w.start,randomUUID(),randomUUID(),'foreign','low'],
      ['/root/dup',w.start,parent,randomUUID(),'a','high'],
      ['/root/dup',w.end,parent,randomUUID(),'b','high'],
      ['/root/bad',w.end,parent,randomUUID(),'untrusted message','not-effort'],
      ['/root/partial',w.end,parent,randomUUID(),null,'medium']
    ]){
      add.run(child,agent,at,model,effort);
      link.run(owner,child);
    }
    assert.deepEqual(readThreads(home,randomUUID(),[row(id)]),[]);
    assert.deepEqual(readThreads(home,parent,[row(id),row('/root/pr1'),row('/root/partial')]),
      [saved,other,saved,{model:null,effort:'medium'}]);
    for(const m of [row(parent),row('pr1'),row('/root/dup'),row('/root/bad'),row('/root/absent'),
      row('/root/pr1',{...w,parent:'elsewhere'}),row(id,{...w,end:w.start}),{agent:id}]){
      assert.deepEqual(readThreads(home,parent,[m]),[saved,undefined]);
    }
    assert.deepEqual(readThreads(home,parent,[row(id),row('/root/by_id')]),[saved,undefined,undefined]);
    db.exec('BEGIN EXCLUSIVE');
    assert.deepEqual(readThreads(home,parent,[]),[]);
  }finally{db.close();}
});

test('索引目录优先使用用户配置，诊断只摘录白名单，不接受项目重定向',ctx=>{
  const home=fs.mkdtempSync(path.join(root,'codex-home-'));
  const project=path.join(root,'.codex');
  const database=path.join(home,'本机索引');
  fs.mkdirSync(database);
  fs.mkdirSync(project);
  const keys=['CODEX_HOME','CODEX_THREAD_ID','CODEX_SQLITE_HOME'];
  const before=keys.map(key=>process.env[key]);
  ctx.after(()=>{
    keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});
    for(const dir of [home,project])fs.rmSync(dir,{recursive:true,force:true});
  });
  process.env.CODEX_HOME=home;
  delete process.env.CODEX_THREAD_ID;
  assert.equal(receipt().main.display.model,null);
  const parent=process.env.CODEX_THREAD_ID=randomUUID();
  process.env.CODEX_SQLITE_HOME=database;
  fs.writeFileSync(path.join(project,'config.toml'),'sqlite_home = "elsewhere"\nmodel = "local"');
  const user=path.join(home,'config.toml');
  fs.writeFileSync(user,'model_reasoning_effort = "high"\nsecret = "hidden"\n[agents.default]\nmodel = "child"\n');
  assert.deepEqual(hints().user,{effort:'high',subagentModel:'child'});
  assert.deepEqual(hints().project,{model:'local'});
  const Database=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  if(!Database)return;
  const db=new Database(path.join(database,'state_5.sqlite'));
  try{
    db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,model TEXT,reasoning_effort TEXT)');
    db.prepare("INSERT INTO threads VALUES (?,'sample','xhigh')").run(parent);
  }finally{db.close();}
  assert.deepEqual(receipt().main.threadConfig,saved);
  delete process.env.CODEX_SQLITE_HOME;
  for(const literal of [JSON.stringify(database),"'"+database+"'"]){
    fs.writeFileSync(user,'sqlite_home = '+literal+' # location');
    assert.deepEqual(receipt().main.threadConfig,saved);
  }
  fs.writeFileSync(user,'sqlite_home = invalid');
  assert.equal(receipt().main.threadConfig,undefined);
});
