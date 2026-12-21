import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sandbox} from './fixture.mjs';

const unknown={model:null,effort:null,source:'本轮未披露'};
const stored={model:'gpt-6.3-astra',effort:'xhigh'};
const Database=process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
const withIndex=Database?test:test.skip;
function setup(ctx){
  const s=sandbox(ctx),parent=randomUUID();
  const home=s.at('.codex','home');
  fs.mkdirSync(home,{recursive:true});
  fs.writeFileSync(path.join(home,'config.toml'),'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "high"\n');
  const file=path.join(home,'state_5.sqlite');
  function edit(fn){
    const db=new Database(file);
    try{fn(db);}finally{db.close();}
  }
  edit(db=>{
    db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, agent_path TEXT, created_at_ms INTEGER,
        model TEXT, reasoning_effort TEXT, preview TEXT DEFAULT '禁止披露');
      CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT);`);
    db.prepare("INSERT INTO threads(id,model,reasoning_effort) VALUES (?,?,?)").run(parent,'gpt-6.3-astra','xhigh');
  });
  function child(agent,{owner=parent,at=Date.now(),effort='xhigh',id=randomUUID()}={}){
    edit(db=>{
      db.prepare('INSERT INTO threads(id,agent_path,created_at_ms,model,reasoning_effort) VALUES (?,?,?,?,?)')
        .run(id,agent,at,'gpt-6.3-astra',effort);
      db.prepare('INSERT INTO thread_spawn_edges VALUES (?,?)').run(owner,id);
    });
    return id;
  }
  s.bind({CODEX_THREAD_ID:parent});
  function panel(stage,input){
    const {operation}=s.ok('status');
    fs.writeFileSync(path.join(s.dir(),operation.payload),JSON.stringify(input));
    return s.ok('panel',operation.id,stage);
  }
  return {...s,child,panel,parent,edit,file};
}

withIndex('自动规划区分文件默认 high 与本次主线程、四个评审线程保存的 xhigh，逐步归档',ctx=>{
  const s=setup(ctx);
  const status=s.ok('status');
  assert.equal(status.configReference,undefined);
  assert.deepEqual(status.runtime.main.threadConfig,stored);
  assert.equal(status.runtime.main.effort,null);
  s.ok('auto-plan','校验金额');
  const first=s.finish(null,{runtime:{main:unknown}});
  const members=['PR1','PR2','PR3','PR4'].map(role=>{
    const agent='/root/'+role.toLowerCase()+'_test';
    s.child(agent);
    return {role,agent,independent:true,runtime:{...unknown,source:'继承，未核实'}};
  });
  s.panel('register',{main:unknown,members});
  const rows=members.map(({role,agent})=>({role,agent,summary:'模拟评审',findings:[]}));
  s.panel('first',{members:rows});
  s.panel('final',{members:rows.map(row=>({...row,coverage:{R1:'已核对',P1:'已核对'},complete:true}))});
  s.panel('reconcile',{});
  const before=fs.readFileSync(s.file);
  const last=s.finish(null,{runtime:{main:unknown}});
  assert.equal(last.state,'plan-pass');
  assert.equal(last.runtime.threadComparison.status,'consistent');
  assert.equal(last.runtime.reviewers.length,4);
  for(const row of [first.runtime.main,last.runtime.main,...last.runtime.reviewers]){
    assert.equal(row.effort,null);
    assert.deepEqual(row.threadConfig,stored);
    assert.equal(row.display.effort,'xhigh');
    assert.equal(row.display.effortSource,'线程配置');
  }
  for(const res of [first,last]){
    const data=JSON.parse(fs.readFileSync(path.join(s.dir(),res.completed+'.json')));
    assert.deepEqual(data.runtime,res.runtime);
    assert.doesNotMatch(JSON.stringify(data),/禁止披露|"high"/);
    assert.ok(!JSON.stringify(data).includes(s.parent));
  }
  assert.deepEqual(fs.readFileSync(s.file),before);
  s.edit(db=>db.exec("UPDATE threads SET reasoning_effort='low'"));
  assert.equal(s.ok('status').runtime.main.display.effort,'low');
  assert.equal(s.ok('auto-plan').runtime.reviewers,undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir(),last.completed+'.json'))).runtime.main.display.effort,'xhigh');
});

withIndex('代码评审按原生 ID 匹配，失联角色、替补和未完成角色分别保留，已确认的冲突照常拒收',ctx=>{
  const s=setup(ctx);
  s.doPlan();
  s.doCode();
  const {operation}=s.ok('review-code');
  const original=s.child('/root/cr5',{effort:'high'});
  const member=agent=>({role:'CR5',agent,independent:true,runtime:unknown});
  const input={main:unknown,targets:['cli'],browserImpact:{decision:'not_applicable',reason:'CLI',evidence:'命令入口'},
    members:[member(original)]};
  fs.writeFileSync(path.join(s.dir(),operation.payload),JSON.stringify({...input,main:{...unknown,effort:'high'},
    members:[{...member(original),runtime:{...unknown,effort:'xhigh'}}]}));
  assert.match(s.fail('panel',operation.id,'register').error,/不一致/);
  s.panel('register',input);
  const fresh=s.child('/root/new');
  s.panel('replace',{members:[member(fresh)]});
  const end=s.ok('unavailable',operation.id,'其他评审者无法启动');
  assert.equal(end.state,'code-incomplete');
  assert.deepEqual(end.runtime.reviewers.map(r=>[r.agent,r.replaced,r.display.effort]),
    [[fresh,false,'xhigh'],[original,true,'high']]);
  assert.equal(end.runtime.threadComparison.status,'different');
  const archived=JSON.parse(fs.readFileSync(path.join(s.dir(),end.completed+'.json')));
  assert.deepEqual(archived.runtime,end.runtime);
});

withIndex('跨线程接管只展示新主会话，不将同名新子线程关联到已登记的旧角色',ctx=>{
  const s=setup(ctx);
  const {task}=s.doPlan();
  const {operation}=s.ok('review-plan');
  const agent='/root/pr1';
  s.child(agent);
  s.panel('register',{main:unknown,members:[{role:'PR1',agent,independent:true,runtime:unknown}]});
  const next=randomUUID();
  s.edit(db=>db.prepare("INSERT INTO threads(id,model,reasoning_effort) VALUES (?,'new','medium')").run(next));
  s.child(agent,{owner:next,at:Date.parse(operation.started),effort:'low'});
  assert.equal(s.ok('pause').runtime.main.display.effort,'xhigh');
  s.bind({CODEX_THREAD_ID:next});
  const resumed=s.ok('resume',task);
  assert.equal(resumed.runtime.main.display.effort,'medium');
  const end=s.ok('unavailable',resumed.operation.id,'旧线程无法恢复');
  assert.equal(end.runtime.reviewers[0].threadConfig,undefined);
  assert.equal(end.runtime.threadComparison.status,'incomplete');
});

withIndex('本次已保存的配置有差异时明确提示，未确认的冲突不改变评审结论',ctx=>{
  const s=setup(ctx);
  s.doPlan();
  s.ok('review-plan');
  const agent=s.child('/root/pr1',{effort:'high'});
  const end=s.finish({agent,independent:true,complete:true,findings:[]},{runtime:{main:unknown}});
  assert.equal(end.state,'plan-pass');
  assert.equal(end.runtime.threadComparison.status,'different');
  assert.deepEqual(end.runtime.threadComparison.differences,
    [{role:'PR1',replaced:false,field:'effort',main:'xhigh',value:'high'}]);
});

withIndex('诊断才提供文件默认值，KN 自定义绑定和会话别名不充当线程 ID，拒绝手填证据',ctx=>{
  const s=setup(ctx);
  for(const key of ['KN_SESSION_ID','CODEX_SESSION_ID']){
    s.bind({[key]:s.parent});
    const status=s.ok('status');
    assert.equal(status.runtime.main.display.effort,null);
    assert.equal(status.configReference,undefined);
  }
  s.bind({CODEX_THREAD_ID:s.parent,KN_CONFIG_DIAGNOSTICS:'1'});
  const status=s.ok('status');
  assert.equal(status.configReference.user.effort,'high');
  assert.equal(status.runtime.main.display.effort,'xhigh');
  assert.equal(s.fail('code').runtime.main.display.effort,'xhigh');
  s.bind({CODEX_THREAD_ID:randomUUID()});
  s.ok('plan','验证来源');
  const fake={...unknown,threadConfig:stored,display:stored};
  const result=s.finish(null,{runtime:{main:fake,reviewers:[fake],threadComparison:{status:'consistent'}}});
  assert.equal(result.runtime.reviewers,undefined);
  assert.equal(result.runtime.main.threadConfig,undefined);
  assert.equal(result.runtime.main.display.effort,null);
  assert.equal(result.runtime.threadComparison,undefined);
});
