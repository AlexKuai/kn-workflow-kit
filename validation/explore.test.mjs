import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,main,report,issue} from './fixture.mjs';

const explore=(s,extra={},bad=false)=>s.finish(undefined,{exploration:{
  topic:'同步方式',summary:'先了解离线同步，再确定支持范围。',coverage:[],...extra}},bad);
const add=text=>({change:{basis:'input',add:[text]}});
const commands=r=>r.next.map(x=>x.command);
const state=s=>JSON.parse(fs.readFileSync(path.join(s.dir(),'task.json')));
const versions=r=>[r.round,r.plan,r.code,r.exploration.version];

test('四次探索保留图文和主题入口，目录只列已提交的本版主题，规划只接收确认项',ctx=>{
  const s=sandbox(ctx);
  const topics=['执行引擎','工具输入','调用链','首期范围'];
  const doc=['# 执行引擎','建议先验证单进程。','```mermaid','flowchart TD','  A[请求] --> B[执行]','```',
    '独立部署仍待讨论。','```ts','await run(input)','```'].join('\n');
  const read=name=>fs.readFileSync(path.join(s.dir(),name),'utf8');
  const summary='explorations/e1/summary.md';
  for(const [i,topic] of topics.entries()){
    const {operation:op,task}=s.ok('explore',i===3?'确认首期只读':topic);
    if(!i)assert.equal(s.ok('status').explorationLinksMarkdown,undefined);
    const data={runtime:{main},exploration:{topic,summary:'逐步确认边界',coverage:[],...(i===3?add('首期只读'):{})}};
    fs.writeFileSync(path.join(s.dir(),op.draft),i?'# '+topic:doc);
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify(data));
    const out=s.ok('finish',op.id);
    const file='explorations/e1/topics/00'+(i+1)+'.md';
    assert.equal(out.completed,file);
    assert.equal(read('explorations/e1/topics/001.md'),doc);
    for(const response of [out,s.ok('status')]){
      const links=response.explorationLinksMarkdown;
      assert.ok(links.includes('](./.kn/tasks/'+task+'/'+file+')'));
      assert.ok(links.includes('](./.kn/tasks/'+task+'/'+summary+')'));
    }
    const index=read(summary);
    assert.deepEqual([...index.matchAll(/\]\(topics\/(\d+)\.md\)/g)].map(m=>m[1]),['001','002','003','004'].slice(0,i+1));
    for(const title of topics.slice(0,i+1))assert.ok(index.includes(title));
    if(i===0){
      // 模拟升级前的归档及未成功提交的孤立文件。
      const old=state(s);
      delete old.artifacts.at(-1).topic;
      fs.writeFileSync(path.join(s.dir(),'task.json'),JSON.stringify(old));
      fs.writeFileSync(path.join(s.dir(),summary),'旧版摘要');
      fs.writeFileSync(path.join(s.dir(),'explorations/e1/topics/005.md'),'孤立文件');
    }
  }
  const snapshot=read(summary);
  const input=s.ok('plan').operation.input;
  assert.match(input,/首期只读/);
  assert.doesNotMatch(input,/引擎|单进程|独立部署|工具输入|mermaid/);
  s.finish();
  s.ok('explore','新的主题');
  assert.match(s.ok('status').explorationLinksMarkdown,/e1\/topics\/004\.md/);
  const fresh=explore(s,{topic:'新的主题'});
  assert.match(fresh.explorationLinksMarkdown,/e2\/topics\/001\.md/);
  assert.doesNotMatch(read(fresh.exploration.summary),/引擎|002\.md/);
  assert.equal(read(summary),snapshot);
});

test('写入主题失败时保留旧目录与最近入口，修复后重试只收录一次',ctx=>{
  const s=sandbox(ctx);
  s.ok('explore','首次');
  const first=explore(s);
  const folder=path.join(s.dir(),'explorations/e1');
  const summary=()=>fs.readFileSync(path.join(folder,'summary.md'),'utf8');
  const before=summary();
  s.ok('explore','后续');
  const conflict=path.join(folder,'topics/002.md.json');
  fs.mkdirSync(conflict);
  const error=explore(s,{topic:'后续',summary:'尚未完成的变更'},true);
  assert.equal(error.explorationLinksMarkdown,undefined);
  assert.equal(summary(),before);
  assert.match(s.ok('status').explorationLinksMarkdown,/001\.md/);
  fs.rmdirSync(conflict);
  explore(s,{topic:'后续'});
  assert.equal(summary().match(/topics\/002\.md/g).length,1);
  assert.equal(first.exploration.topics,1);
});

test('多领域回执区分本次和累计，暂停与失败重试不提前改写，规划仅接收明确变更',ctx=>{
  const s=sandbox(ctx);
  const first=s.ok('explore','确认楼层只读');
  assert.equal(first.operation.coverageRequired,true);
  const scene={domain:'3d-graphics',title:'三维场景',role:'core',level:'deep',item:'拾取',
    finding:'隐藏楼层不应响应点击',basis:'按区域 A|B 验证命中 ID'};
  const alert={domain:'realtime',title:'实时通信',role:'related',level:'identified',item:'断线补发',
    finding:'可能错过告警',followUp:'如何补齐遗漏告警？'};
  const out=explore(s,{...add('楼层只读'),coverage:[scene,alert]});
  assert.match(out.coverageMarkdown,/三维场景.*核心.*已深入分析/);
  assert.match(out.coverageMarkdown,/实时通信.*关联.*已识别/);
  assert.equal(out.next[0].command,'$kn-plan');
  assert.match(out.next.find(x=>x.command==='$kn-explore').description,/如何补齐遗漏告警/);
  const summary=path.join(s.dir(),out.exploration.summary);
  const previous=fs.readFileSync(summary,'utf8');
  assert.match(previous,/A\\\|B/);
  const oldTopic=path.join(s.dir(),out.exploration.latest+'.json');
  const opened=s.ok('explore');
  const question=s.ok('ask',opened.operation.id,'text','选择方向','补发','其他').pendingQuestion;
  s.ok('pause');
  s.bind('two');
  const resumed=s.ok('resume',first.task);
  assert.equal(resumed.operation.coverageRequired,true);
  assert.deepEqual(resumed.exploration.coverage,out.exploration.coverage);
  s.ok('answer',resumed.operation.id,question.id,'1');
  explore(s,{coverage:undefined},true);
  assert.equal(fs.readFileSync(summary,'utf8'),previous);
  const update={...alert,level:'deep',finding:'从最后确认位置补齐',basis:'重连时重放样例',followUp:undefined};
  const done=explore(s,{coverage:[update]});
  assert.equal(done.exploration.topics,2);
  assert.doesNotMatch(done.coverageMarkdown,/三维场景|\|/);
  assert.match(done.coverageMarkdown,/实时通信.*已深入分析/);
  const status=s.ok('status');
  assert.match(status.coverageMarkdown,/三维场景/);
  assert.match(status.coverageMarkdown,/从最后确认位置补齐/);
  assert.equal(status.exploration.followUp,undefined);
  assert.equal(JSON.parse(fs.readFileSync(oldTopic)).exploration.coverage[1].level,'identified');
  const plan=s.ok('plan');
  assert.doesNotMatch(plan.operation.input,/补发|告警|三维场景/);
  s.finish();
  const fresh=s.ok('explore','新问题');
  assert.deepEqual(fresh.exploration.coverage,[]);
  assert.equal(fresh.exploration.version,2);
  assert.ok(fs.readFileSync(summary,'utf8').includes('三维场景'));
});

test('旧版探索待答问题在升级、恢复和重启后仍能完成，新操作开始独立记录覆盖',ctx=>{
  const s=sandbox(ctx);
  const initial=s.ok('explore','了解分词');
  const {pendingQuestion:q}=s.ok('ask',initial.operation.id,'text','先看哪个方向？','古诗分词','文章分词');
  s.ok('pause');
  const legacy=state(s);
  delete legacy.op.coverageRequired;
  delete legacy.exploration.coverage;
  fs.writeFileSync(path.join(s.dir(),'task.json'),JSON.stringify(legacy));
  s.bind('upgrade');
  const resumed=s.ok('resume',initial.task);
  assert.deepEqual(resumed.pendingQuestion,q);
  s.ok('answer',resumed.operation.id,q.id,'1');
  const restarted=s.ok('restart',resumed.operation.id,'继续使用旧草稿');
  assert.equal(restarted.operation.coverageRequired,false);
  const saved=s.finish(undefined,{exploration:{topic:'分词',summary:'古诗分类讨论'}});
  assert.equal(saved.coverageMarkdown,undefined);
  assert.deepEqual(saved.exploration.coverage,[]);
  const current=s.ok('explore','只讲节奏');
  assert.equal(current.operation.coverageRequired,true);
  const latest=explore(s,{coverage:[{domain:'other:prosody',title:'诗歌节奏',role:'core',item:'断句',
    level:'deep',finding:'同一诗句可能有多种节奏',basis:'对比两种朗读方式'}]});
  assert.equal(latest.exploration.topics,2);
  assert.match(latest.coverageMarkdown,/诗歌节奏.*断句/);
  assert.deepEqual(latest.exploration.pending,[]);
  assert.equal(fs.existsSync(s.at('.kn/domains')),false);
});

test('探索新任务多主题、问答、恢复与延迟基线，确认后无参首次规划',ctx=>{
  const s=sandbox(ctx);
  s.fail('explore');
  const first=s.ok('explore','--title','离线同步','--','我还不了解同步机制');
  assert.match(first.task,/离线同步$/);
  assert.deepEqual(versions(first),[0,0,0,1]);
  const {pendingQuestion:q}=s.ok('ask',first.operation.id,'async','首期支持什么？','离线读取','双向写入');
  s.fail('explore','换个主题');
  s.ok('pause');
  s.bind('another');
  const resumed=s.ok('resume',first.task);
  assert.equal(resumed.pendingQuestion.id,q.id);
  s.ok('answer',resumed.operation.id,q.id,'1');
  const partial=explore(s,{change:{basis:q.id,add:['离线读取']},gaps:['是否支持多端']});
  assert.deepEqual(commands(partial),['$kn-explore','$kn-status','$kn-pause']);
  assert.deepEqual(state(s).decisions,[]);
  assert.deepEqual(state(s).requirements,[]);
  s.fail('plan','直接跳过');
  assert.equal(fs.existsSync(path.join(s.dir(),'baseline')),false);
  s.write('prior.js','existing');
  s.ok('explore','首期仅支持单机');
  const ready=explore(s,{...add('首期仅支持单机'),gaps:[]});
  assert.deepEqual(commands(ready),['$kn-plan','$kn-auto-plan','$kn-explore','$kn-status','$kn-pause']);
  assert.equal(ready.exploration.topics,2);
  s.ok('explore');
  const same=explore(s);
  assert.deepEqual(versions(same),[0,0,0,1]);
  assert.equal(same.exploration.topics,3);
  const folder=path.join(s.dir(),'explorations/e1');
  assert.match(fs.readFileSync(path.join(folder,'summary.md'),'utf8'),/首期仅支持单机/);
  assert.equal(fs.readdirSync(path.join(folder,'topics')).filter(n=>n.endsWith('.md')).length,3);
  const plan=s.ok('plan');
  assert.match(plan.operation.input,/离线读取[\s\S]*首期仅支持单机/);
  const done=s.finish();
  assert.deepEqual(versions(done),[1,1,0,1]);
  assert.deepEqual(done.changes,[]);
  assert.equal(state(s).requirements.length,1);
  assert.deepEqual(done.exploration.pending,[]);
  s.fail('explore');
  s.ok('plan','调整说明');
  assert.deepEqual(versions(s.finish()),[1,2,0,1]);
});

test('未规划前的探索也要定位操作期间的工作区变化，恢复不丢失原始对照',ctx=>{
  const s=sandbox(ctx);
  s.write('source.txt','before');
  s.ok('explore','只了解同步');
  s.write('source.txt','after');
  const resumed=s.ok('resume');
  const drift=explore(s,{},true);
  assert.deepEqual(drift.external,[{path:'source.txt',kind:'modified',original:null}]);
  s.fail('restart',resumed.operation.id,'未确认');
  s.accept(drift.fingerprint);
  s.ok('restart',resumed.operation.id,'已确认');
  assert.equal(explore(s).state,'exploring');
  assert.equal(fs.existsSync(path.join(s.dir(),'baseline')),false);
});

test('已通过规划后的知识探索不改变原结论，确认变更后自动规划必须修订且仅移交一次',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  const pass=s.finish(report());
  s.ok('explore','了解多端同步');
  const learn=explore(s);
  assert.equal(learn.state,'plan-pass');
  assert.deepEqual(learn.autoPlan,pass.autoPlan);
  assert.equal(learn.next[0].command,'$kn-code');
  s.ok('explore','增加多端同步');
  const ready=explore(s,add('增加多端同步'));
  assert.match(ready.next[1].description,/探索.*v2/);
  assert.doesNotMatch(ready.next[1].description,/复用/);
  s.fail('code');
  s.fail('review-plan');
  const p=s.ok('auto-plan');
  assert.equal(p.operation.action,'plan');
  assert.match(p.operation.input,/增加多端同步/);
  s.ok('pause');
  s.ok('resume',pass.task);
  const reviewed=s.finish();
  assert.equal(reviewed.operation.action,'review-plan');
  assert.deepEqual(versions(reviewed),[1,2,0,1]);
  assert.match(reviewed.operation.panel.scope.R2,/增加多端同步/);
  const revision=s.finish(report([issue('P1')]));
  assert.equal(revision.operation.input,'');
  s.finish(undefined,{handled:{F1:'采用整数'},revisions:{F1:{kind:'technical'}}});
  const result=s.finish(report([],{resolved:{F1:'已采用整数'}}));
  assert.deepEqual(versions(result),[1,3,0,1]);
  assert.equal(state(s).requirements.length,2);
  assert.equal(s.ok('auto-plan').autoPlan.existing,result.completed);
  s.ok('explore','新问题');
  assert.deepEqual(versions(explore(s)),[1,3,0,2]);
});

test('实现后探索、撤回、再次确认和换轮，保留未决问题与累计变更',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('code');
  s.write('feature.mjs','export const feature=true');
  s.finish();
  s.ok('review-code');
  s.finish(report([issue('P1')]));
  s.ok('explore','需要离线读取');
  explore(s,add('离线读取'));
  s.fail('done');
  s.fail('review-code');
  s.ok('explore','撤回离线读取');
  const withdrawn=explore(s,{change:{basis:'input',remove:['离线读取']}});
  assert.equal(withdrawn.next[0].command,'$kn-code');
  s.fail('plan');
  s.ok('explore','确认保留只读缓存');
  const ready=explore(s,add('保留只读缓存'));
  assert.deepEqual(versions(ready),[1,1,1,1]);
  assert.match(ready.next[0].description,/第 2 轮/);
  assert.match(s.ok('plan','限额 1 GB').operation.input,/保留只读缓存[\s\S]*限额 1 GB/);
  const planned=s.finish();
  assert.deepEqual(versions(planned),[2,2,1,1]);
  assert.equal(planned.issues[0].id,'F1');
  assert.equal(planned.changes[0].path,'feature.mjs');
  assert.doesNotMatch(state(s).requirements.join(''),/离线读取/);
});

test('探索期间工作区变化需确认，外改规划不绕过重建，旧依据不复用',ctx=>{
  const s=sandbox(ctx);
  const plan=s.doPlan();
  const start=s.ok('explore','双端同步');
  s.write('external.js','changed');
  const changed=explore(s,{},true);
  s.accept(changed.fingerprint);
  s.ok('restart',start.operation.id,'重新检查依据');
  explore(s,add('双端同步'));
  fs.appendFileSync(path.join(s.dir(),plan.completed),'changed');
  s.fail('explore','继续');
  s.fail('auto-plan');
  assert.match(s.ok('plan','重建').operation.input,/双端同步/);
  assert.equal(s.finish().plan,2);
});

test('纯探索任务跨会话不误绑，自动规划失败可恢复，变更未移交时不能归档',ctx=>{
  const s=sandbox(ctx);
  const old=s.ok('explore','讨论目标');
  const attempt=explore(s);
  assert.equal(attempt.state,'exploring');
  s.ok('pause');
  const task=s.ok('explore','确认离线查询').task;
  assert.notEqual(task,old.task);
  explore(s,add('离线查询'));
  s.ok('auto-plan');
  const failed=s.finish(undefined,{testMatrix:''},true);
  assert.deepEqual(failed.exploration.pending,['离线查询']);
  assert.equal(failed.round,0);
  const restored=s.ok('resume');
  assert.match(restored.operation.input,/离线查询/);
  assert.equal(s.finish().operation.action,'review-plan');
  s.finish(report());
  s.doCode();
  s.ok('review-code');
  s.finish(report());
  s.ok('explore','确认导出');
  explore(s,add('导出'));
  s.fail('done');
  s.ok('explore','撤回导出');
  explore(s,{change:{basis:'input',remove:['导出']}});
  assert.equal(s.ok('done').released,task);
  assert.equal(s.ok('resume',old.task).exploration.version,1);
});

test('独立探索顾问身份、恢复、证据与配置隔离，离线缺口可保留',ctx=>{
  const s=sandbox(ctx);
  s.ok('explore','比较队列与直接调用');
  const send=(stage,data,bad=false)=>{
    const op=state(s).op;
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify({agent:'ea-1',...data}));
    return (bad?s.fail:s.ok)('advisor',op.id,stage);
  };
  const request={independent:true,main,runtime:main,question:'是否需要消息队列',facts:['请求可重试']};
  send('register',{...request,runtime:{...main,effort:'low'}},true);
  send('register',request);
  send('register',request,true);
  explore(s,{},true);
  send('first',{analysis:'先检查幂等性'});
  s.ok('pause');
  s.ok('resume',state(s).id);
  send('final',{recommendation:'先直接调用',tradeoffs:'需处理超时',verification:'模拟断线'});
  const result=explore(s,{sources:[{source:'项目接口',status:'verified',finding:'可重试'}]});
  assert.equal(result.runtime.advisor.role,'EA');
  assert.equal(result.runtime.advisor.display.effort,'high');
  assert.equal(state(s).reviews.length,0);
  s.ok('explore');
  send('register',request,true);
  s.ok('advisor',state(s).op.id,'unavailable','宿主不支持独立线程');
  const next=explore(s,{sources:[{source:'离线',status:'unknown',finding:'尚未核实'}]});
  const record=JSON.parse(fs.readFileSync(path.join(s.dir(),next.completed+'.json')));
  assert.match(record.advisor.gap,/宿主/);
  assert.equal(next.runtime.advisor,undefined);
});
