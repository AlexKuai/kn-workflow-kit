import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {all,create,save,locked,inspect,setHead,view,session,result} from '../../.agents/kn/scripts/store.mjs';
import {base,root,changes,snapshot,read,write,safePath} from '../../.agents/kn/scripts/workspace.mjs';
import {location,plan,artifact} from './fixture.mjs';

function file(ctx,name,text){
  const dest=path.join(root,name);
  fs.writeFileSync(dest,text);
  ctx.after(()=>fs.unlinkSync(dest));
  return dest;
}

test('任务落盘、索引、解绑与损坏保护，任务文件不被读取操作改写',()=>{
  const t=create('核对金额');
  assert.deepEqual(all(),[]);
  t.requirements.push('精确到分');
  save(t,'创建');
  const binding=path.join(base,'sessions',session+'.json');
  assert.deepEqual(read(binding),{task:t.id,revision:1});
  assert.deepEqual(all(),[t]);
  t.owner=null;
  save(t,'暂停');
  assert.deepEqual(read(binding),{task:null,revision:2});
  assert.deepEqual(fs.readFileSync(location(t,'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse),t.history);
  const pathName=location(t,'task.json');
  for(const raw of ['{',JSON.stringify({...t,schema:'future'}),JSON.stringify({...t,id:'错误'})]){
    fs.writeFileSync(pathName,raw);
    assert.throws(()=>all(),/JSON|任务格式/);
    assert.equal(fs.readFileSync(pathName,'utf8'),raw);
  }
});

test('自动实现的运行编号、停止原因和已用次数持久化，状态查询不重复计数',()=>{
  const t=create('精确保存金额');
  Object.assign(t,{state:'coded',plan:1,round:1,code:2,
    autoCode:{id:'run1',reviews:2,limit:3,steps:[]},op:{action:'review-code',notes:[]}});
  save(t,'finish');
  const [current]=all();
  assert.equal(current.history.at(-1).autoCodeId,'run1');
  assert.equal(result(current).autoCode.reviews,2);
  assert.equal(result(current).next[0].command,'$kn-resume');
  assert.equal(all()[0].revision,1);
  delete current.op;
  current.autoCode.reason='incomplete';
  save(current,'review-unavailable');
  assert.equal(all()[0].history.at(-1).autoCodeReason,'incomplete');
});

test('并发占锁被拒、异常后主动释放，外部锁不被抢占',()=>{
  assert.throws(()=>locked(()=>{
    assert.throws(()=>locked(()=>assert.fail('不能进入内层事务')),/状态事务/);
    throw Error('事务中断');
  }),/事务中断/);
  assert.equal(locked(()=>42),42);
  assert.deepEqual(fs.readdirSync(base),[]);
  const lock=path.join(base,'transaction.lock');
  const other={host:'other.invalid',pid:3,token:'foreign'};
  write(lock,other);
  assert.throws(()=>locked(()=>{}),/跨主机/);
  assert.deepEqual(read(lock),other);
  assert.throws(()=>safePath('tasks','..','..','outside'),/越界/);
});

test('回执按工作区变化调整菜单，恢复提示只计算未归档的任务',ctx=>{
  const extra={runtime:{main:{model:null,effort:null,source:'未知'}}};
  const t=create('检查金额');
  Object.assign(t,{state:'code-pass',round:2,plan:4,code:3});
  t.issues.push({phase:'plan',level:'P3',status:'open'});
  t.verificationItems=[{id:'V1',critical:true,status:'verified'},{id:'V2',status:'retired'}];
  plan(t);
  save(t,'完成评审');
  const before=fs.readFileSync(location(t,'task.json'));
  const complete=result(t,extra);
  assert.equal(complete.next[0].command,'$kn-done');
  assert.match(complete.next[0].description,/保留.*建议/);
  file(ctx,'external.js','外部变化');
  const changed=result(t,extra);
  assert.equal(changed.state,'coded');
  assert.deepEqual(changed.verificationSummary,{critical:'0/1',regression:'0/0',pending:['V1']});
  assert.deepEqual(changed.verificationItems.map(v=>v.status),['pending','retired']);
  assert.equal(t.verificationItems[0].status,'verified');
  assert.equal(changed.next[0].command,'$kn-review-code');
  assert.match(changed.next.find(x=>x.command==='$kn-plan').description,/第 3 轮.*v5.*\n.*未通过评审/);
  assert.deepEqual(fs.readFileSync(location(t,'task.json')),before);

  const archived=create('历史任务');
  Object.assign(archived,{state:'done',owner:null});
  save(archived,'归档');
  Object.assign(t,{owner:null,lastSession:session,paused:true});
  save(t,'暂停');
  const paused=result(null,extra);
  assert.deepEqual(paused.tasks.map(x=>x.id),[t.id]);
  assert.equal(paused.next[0].command,'$kn-resume');
  assert.match(paused.next[0].description,/恢复未结束的任务/);
});

test('快照识别网页，敏感内容、大文件和二进制仅记录摘要，外改与累计修改分开',ctx=>{
  file(ctx,'private.txt','password=example123');
  file(ctx,'.env','example');
  file(ctx,'large.txt',Buffer.alloc(1024*1024+1,65));
  file(ctx,'raw.bin',Buffer.from([1,0,3]));
  const page=file(ctx,'index.html','初始');
  const t=create('首页');
  const before=read(location(t,t.headFile));
  assert.equal(before.web,true);
  for(const key of ['private.txt','.env','large.txt','raw.bin']){
    assert.equal(before.files[key].copy,false,key);
    assert.equal(fs.existsSync(location(t,'baseline/objects/'+before.files[key].hash)),false);
  }
  assert.equal(fs.readFileSync(location(t,'baseline/objects/'+before.files['index.html'].hash),'utf8'),'初始');
  fs.writeFileSync(page,'新版');
  assert.equal(inspect(t).drift,true);
  setHead(t,snapshot());
  assert.equal(inspect(t).drift,false);
  assert.equal(inspect(t).changes[0].kind,'modified');
  fs.writeFileSync(page,'初始');
  const now=inspect(t);
  assert.deepEqual(now.changes,[]);
  assert.equal(now.external[0].path,'index.html');
  const f={hash:'a',copy:true,mode:0};
  const diff=changes({files:{a:f,b:f}},{files:{a:{...f,mode:1},c:f}});
  assert.deepEqual(diff.map(x=>x.kind),['modified','deleted','added']);
});

test('基线或矩阵外改使就绪结论失效，中断状态仍可恢复',()=>{
  const t=create('规划回归');
  t.state='plan-advice';
  t.autoPlan={reason:'ready'};
  const item=plan(t);
  item.matrix=artifact(t,'matrix.md','原场景');
  assert.equal(inspect(t).planChanged,false);
  artifact(t,'matrix.md','新场景');
  const current=view(t,inspect(t));
  assert.equal(current.state,'plan-changed');
  assert.equal(current.autoPlan,undefined);
  assert.equal(view(t,{drift:true}).state,'planned');
  assert.equal(view({...t,state:'code-pass'},{drift:true}).state,'coded');
  t.op={action:'plan'};
  assert.equal(view(t,inspect(t)),t);
});
