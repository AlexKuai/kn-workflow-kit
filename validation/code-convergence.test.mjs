import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {sandbox,issue,report,main} from './fixture.mjs';

const failure={...issue('P2'),key:'precision'};
const handled={F1:'改为十进制文本'};
const adjacent={source:'F1',basis:'所有入口保留原始精度',target:'cli',trigger:'批量输入 0.05',initial:'空记录',
  expected:'0.05',unchanged:'条数不变',before:'0.1',after:'0.05',test:'node amounts.mjs batch'};
const check=result=>({result,evidence:'精度断言与实际输出',run:'run.txt',key:'precision',
  test:'node amounts.mjs',assertion:'完整金额',actual:result==='pass'?'0.05':'0.1',exitCode:0});
function setup(ctx){
  const s=sandbox(ctx);
  s.doPlan();
  s.doCode();
  s.ok('review-code');
  s.finish(report([failure]));
  s.ok('code');
  return s;
}

test('新样例 · 单笔舍入牵连批量和重试，跨实现保留相邻修复，复核仍能发现漏修',ctx=>{
  const s=sandbox(ctx);
  const run=entry=>execFileSync(process.execPath,[s.at('amounts.mjs'),entry],{encoding:'utf8'}).trim();
  const program=bad=>s.write('amounts.mjs',"const x='0.05'; console.log("+JSON.stringify(bad)+".includes(process.argv[2])?Number(x).toFixed(1):x);");
  s.ok('plan','所有金额入口保持原精度');
  s.finish();
  s.ok('code');
  program(['single','batch','retry']);
  s.finish();
  s.ok('review-code');
  assert.equal(run('single'),'0.1');
  s.finish(report([failure]));
  s.ok('code');
  const before=run('batch');
  program(['retry']);
  const after=run('batch');
  assert.deepEqual([before,after],['0.1','0.05']);
  for(const change of [{source:'F8'},{test:''},{after:''}])
    assert.match(s.finish(null,{handled,adjacent:[{...adjacent,...change}]},true).error,/相邻/);
  s.finish(null,{handled,adjacent:[{...adjacent,before,after}]});
  s.doCode();
  s.ok('review-code');
  s.ok('pause');
  const p=s.ok('resume',s.ok('status').tasks[0].id).operation.panel;
  assert.equal(p.adjacent[0].source,'F1');
  assert.equal(p.adjacent[0].id,'A1');
  const missing=s.finish(report([],{resolved:{F1:'单笔已核实'}}));
  assert.equal(missing.state,'code-incomplete');
  assert.match(missing.lastReview.gaps.join(),/A1/);
  s.fail('done');
  s.ok('review-code');
  assert.equal(run('retry'),'0.1');
  const result=s.finish(report([{...failure,key:'retry',trigger:'失败重试',
    cause:{kind:'related',prior:'F1',evidence:'同一约定，重试入口不同'}}],{checks:{A1:check('pass')}}));
  assert.equal(result.state,'code-blocked');
  assert.deepEqual(result.lastReview.gaps,[]);
  assert.match(result.reviewMarkdown,/相邻修复.*1\/1/);
  assert.match(fs.readFileSync(path.join(s.dir(),result.completed),'utf8'),/A1.*已验证/);
  assert.equal(result.lastReview.codeConvergence.trigger,null);
  s.ok('code');
  program([]);
  s.finish(null,{handled:{F2:'修正重试'}});
  assert.deepEqual(s.ok('review-code').operation.panel.adjacent,[]);
  assert.equal(run('retry'),'0.05');
  assert.equal(s.finish(report([],{resolved:{F2:'重试通过'}})).state,'code-pass');
  s.ok('done');
});

test('独立复核确认的失败属于完整阻塞，非同场景、缺测试证据或单方失败仍有缺口',ctx=>{
  const s=sandbox(ctx);
  s.ok('plan','所有金额入口保持原精度');
  s.finish(null,{critical:[{...adjacent,refs:['R1'],risk:'错写',key:'precision'}]});
  s.ok('code');
  s.finish(null,{verification:{V1:'待核实'}});
  for(const [i,change] of [{run:'another.txt'},{assertion:''},{}].entries()){
    s.ok('review-code');
    const r=s.finish(report([{...failure,...(i?{id:'F1'}:{})}],
      {confirmFailure:true,checks:{V1:{...check('fail'),...change}}}));
    assert.equal(r.state,'code-blocked');
    assert.equal(r.lastReview.gaps.length,i===2?0:1);
    assert.equal(r.lastReview.codeConvergence.streak,i===2?1:0);
    assert.deepEqual(r.verificationSummary.pending,['V1']);
    s.fail('done');
  }
  s.ok('code');
  s.finish(null,{handled,adjacent:[adjacent],verification:{V1:'批量恢复精度'}});
  const p=s.ok('review-code').operation.panel;
  assert.equal(p.adjacent[0].item,'V1');
  const passed=s.finish(report([],{resolved:{F1:'已查证'},checks:{V1:check('pass')}}));
  assert.equal(passed.state,'code-pass');
  assert.match(passed.reviewMarkdown,/相邻修复.*1\/1/);
  assert.match(fs.readFileSync(path.join(s.dir(),passed.completed),'utf8'),/A1.*V1/);
  s.ok('done');
});

function diagnosis(ctx){
  const s=setup(ctx);
  function repeat(){
    s.finish(null,{handled});
    s.ok('review-code');
    const r=s.finish(report([{...failure,id:'F1',cause:{kind:'persistent',prior:'F1',evidence:'同一输入仍失败'}}]));
    assert.match(r.reviewMarkdown,/同一根因/);
    assert.match(s.ok('status').decisionSummary.markdown,/收敛分析/);
    return s.ok('code').operation;
  }
  let op=repeat();
  const strategy={analysis:'仅修改展示，错误发生在入库',change:'入库保留原文',verification:'读回并比较输入'};
  function send(cmd,data,stage,bad=false){
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify(data));
    return (bad?s.fail:s.ok)(cmd,op.id,...stage?[stage]:[]);
  }
  assert.equal(op.diagnosis.trigger,'persistent');
  assert.match(s.finish(null,{handled},true).error,/修复策略/);
  send('repair',strategy);
  op=repeat();
  assert.equal(op.consultant.status,'pending');
  const agent='new-ca';
  const ca={agent,independent:true,main,runtime:main};
  assert.match(send('advisor',{...ca,runtime:{...main,effort:'low'}},'register',true).error,/配置/);
  const blind=send('advisor',ca,'register');
  assert.doesNotMatch(JSON.stringify(blind.advisorInput),/十进制文本|入库保留原文/);
  const first=send('advisor',{agent,analysis:'转换过早'},'first');
  assert.match(JSON.stringify(first.advisorInput),/十进制文本/);
  op=s.ok('resume').operation;
  assert.equal(op.consultant.agent,agent);
  send('advisor',{agent,rootCause:'小数舍入',alternatives:[{solution:'延迟转换',tradeoffs:'保留文本'}],
    decisions:[],recommendation:'全程文本',verification:'重试'},'final');
  return {s,op,send,strategy:{...strategy,advisorResponse:{adopted:true,reason:'不改变金额表示'}}};
}

test('修复反复失败自动交给原独立顾问，接续首次分析、保存策略后验证实际实现',ctx=>{
  const {s,send,strategy}=diagnosis(ctx);
  assert.match(send('repair',{},null,true).error,/策略/);
  send('repair',strategy);
  s.write('amounts.mjs','// 保留精度');
  const r=s.finish(null,{handled});
  assert.equal(r.runtime.advisor.role,'CA');
  const result=JSON.parse(fs.readFileSync(path.join(s.dir(),r.completed+'.json')));
  assert.equal(result.repair.change,strategy.change);
  assert.equal(result.advisor.agent,'new-ca');
  assert.equal(s.ok('review-code').operation.panel.consultant,undefined);
});

test('顾问后工作区发生变化须确认归属，过期建议不能复用或在恢复后直接交付',ctx=>{
  const {s,send,strategy}=diagnosis(ctx);
  s.write('outside.txt','new');
  assert.match(send('repair',strategy,null,true).error,/变化/);
  const r=s.ok('resume');
  s.accept(r.fingerprint);
  const current=s.ok('confirm',r.operation.id).operation;
  assert.equal(current.consultant.status,'unavailable');
  assert.match(s.finish(null,{handled},true).error,/修复策略/);
  fs.writeFileSync(path.join(s.dir(),current.payload),JSON.stringify(strategy));
  s.fail('repair',current.id);
  const {advisorResponse,...fresh}=strategy;
  fs.writeFileSync(path.join(s.dir(),current.payload),JSON.stringify({...fresh,rechecked:'重查外部变更及调用链'}));
  s.ok('repair',current.id);
  s.finish(null,{handled});
});
