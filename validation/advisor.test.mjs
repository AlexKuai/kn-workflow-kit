import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,main,issue,report} from './fixture.mjs';
import {detectStall,rootOf} from '../.agents/kn/scripts/convergence.mjs';

const f={...issue('P1'),fix:'旧路线仅复核可见'};
const revision={handled:{F1:'采用其他等价机制'},revisions:{F1:{kind:'equivalent'}}};
const register={agent:'pa-1',independent:true,runtime:main,main};
const first={agent:'pa-1',analysis:'不应使用浮点数'};
const final={agent:'pa-1',rootCause:'类型精度有限',alternatives:[{solution:'使用整数',tradeoffs:'支持大数，需验证转换'}],
  decisions:[],recommendation:'整数',verification:'用边界值测试'};
function setup(ctx){
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  const a=s.finish(report([f]));
  assert.equal(a.autoPlan.advisor,undefined);
  assert.equal(a.issues[0].requiredProperty,f.requiredProperty);
  s.finish(undefined,revision);
  const b=s.finish(report([{...f,id:'F1'}]));
  assert.equal(b.autoPlan.advisor.status,'pending');
  function send(stage,data,bad=false){
    const {operation}=s.ok('status');
    fs.writeFileSync(path.join(s.dir(),operation.payload),JSON.stringify(data));
    return (bad?s.fail:s.ok)('advisor',operation.id,stage);
  }
  return {s,a,b,send};
}

test('按根因判断停滞，减少、独立替换、缺口、同版本与范围变化均不误报',()=>{
  const issues=[{id:'F1'},{id:'F2',related:'F1',relation:'derived'},{id:'F3',related:'F2',relation:'derived'}];
  assert.equal(rootOf(issues,issues[2]),'F1');
  const before={phase:'plan',round:1,plan:1,outcome:'blocked',gaps:[],convergence:{roots:['F1','F2']}};
  const current={...before,plan:2};
  const detect=(roots,prev=before,now=current,artifacts=[])=>detectStall({round:1,reviews:[prev,now],artifacts},roots,[]);
  assert.equal(detect(['F1','F2']).kind,'repeat');
  assert.equal(detect(['F1','F2','F3']).kind,'expanded');
  for(const roots of [['F1'],['F1','F3'],['F3','F4']])assert.equal(detect(roots),undefined);
  const both=['F1','F2'];
  for(const change of [{round:0},{outcome:'pass'},{plan:2},{gaps:['缺口']}])
    assert.equal(detect(both,{...before,...change}),undefined);
  assert.equal(detect(both,before,{...current,gaps:['缺口']}),undefined);
  assert.equal(detect(both,before,current,[{action:'plan',plan:2,scopeChanged:true}]),undefined);
});

test('PA 先独立分析，跨会话保留同一身份，复核后须说明采纳依据，不能参与下次评审',ctx=>{
  const {s,a,b,send}=setup(ctx);
  s.finish(undefined,revision,true);
  send('register',{...register,agent:a.lastReview.agents[0]},true);
  send('register',{...register,runtime:{...main,effort:'low'}},true);
  const r=send('register',register);
  assert.doesNotMatch(JSON.stringify(r.advisorInput),/旧路线|其他等价|reviews|limit|roles|agent/);
  assert.match(JSON.stringify(r.advisorInput),/完整精度/);
  send('final',final,true);
  send('first',{...first,agent:'other'},true);
  const p=send('first',first);
  assert.match(JSON.stringify(p.advisorInput),/旧路线/);
  assert.match(JSON.stringify(p.advisorInput),/其他等价/);
  s.ok('pause');s.bind('two');
  const resumed=s.ok('resume',b.task);
  assert.equal(resumed.autoPlan.reviews,2);
  assert.deepEqual(resumed.advisorInput,p.advisorInput);
  send('register',register,true);
  send('final',{...final,alternatives:[]},true);
  const q=send('final',final);
  assert.equal(q.autoPlan.advisor.status,'complete');
  s.fail('advisor',resumed.operation.id,'unavailable','不得删去报告');
  s.finish(undefined,revision,true);
  const c=s.finish(undefined,{...revision,advisorResponse:{adopted:false,reason:'已有精确的字符串算法'}});
  assert.equal(c.runtime.advisor.agent,'pa-1');
  s.finish(report([],{agent:'pa-1'}),{},true);
  const end=s.finish(report([],{resolved:{F1:'满足条件'}}));
  assert.equal(end.state,'plan-pass');
  assert.equal(end.autoPlan.reviews,3);
  assert.equal(end.autoPlan.advisor.response.adopted,false);
});

test('用户冲突确认绑定原问题，待答、虚构或漏查决定均无法提交',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','登录');
  s.finish(undefined,{decisions:['不得写入本地存储']});
  const {operation}=s.finish(report([f]));
  const data={...revision,checkedDecisions:['D1'],revisions:{F1:{kind:'conflict',conflicts:['D1'],decision:'D2'}}};
  s.finish(undefined,revision,true);
  s.finish(undefined,{...data,decisions:['伪造同意']},true);
  s.fail('ask',operation.id,'--issues=F77','text','保存位置','远端','本地');
  s.finish(undefined,{...revision,checkedDecisions:['D1'],decisions:['绕开问答']},true);
  s.finish(undefined,{...revision,checkedDecisions:['D1'],advisor:{status:'complete'}},true);
  s.finish(undefined,{...revision,checkedDecisions:['D1'],revisions:{F1:{kind:'technical',conflicts:['D1']}}},true);
  const q=s.ok('ask',operation.id,'--issues=F1','text','保存位置','远端','本地').pendingQuestion;
  s.finish(undefined,data,true);
  s.ok('answer',operation.id,q.id,'1');
  s.finish(undefined,{...revision,checkedDecisions:['D1','D2']},true);
  const result=s.finish(undefined,{...data,checkedDecisions:['D1','D2']});
  assert.equal(result.operation.panel.scope.D1,'不得写入本地存储');
  assert.match(result.operation.panel.scope.D2,/远端/);
});

test('旧检查点可原样接续，新命令按证据补齐旧阻塞条件',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('auto-plan');
  s.finish(report([f]));
  const file=path.join(s.dir(),'task.json');
  const old=JSON.parse(fs.readFileSync(file));
  delete old.autoPlan.contract;
  delete old.issues[0].requiredProperty;
  fs.writeFileSync(file,JSON.stringify(old));
  s.ok('resume');
  s.finish(undefined,{handled:revision.handled});
  s.finish(report([],{resolved:{F1:'覆盖原条件'}}));
  const other=sandbox(ctx);
  other.doPlan();
  other.ok('review-plan');
  other.finish(report([f]));
  const before=path.join(other.dir(),'task.json');
  const task=JSON.parse(fs.readFileSync(before));
  delete task.issues[0].requiredProperty;
  fs.writeFileSync(before,JSON.stringify(task));
  other.ok('auto-plan');
  other.finish(undefined,revision,true);
  const result=other.finish(undefined,{...revision,revisions:{F1:{kind:'technical',requiredProperty:'保留完整精度'}}});
  assert.equal(result.issues[0].requiredProperty,'保留完整精度');
});

test('顾问失联后可继续，缺口保留且不补派或替代四位评审者',ctx=>{
  const {s,b,send}=setup(ctx);
  send('register',register);
  send('first',first);
  const u=s.ok('advisor',b.operation.id,'unavailable','独立线程已关闭');
  assert.equal(u.autoPlan.advisor.status,'unavailable');
  assert.ok(u.autoPlan.advisor.first);
  send('register',register,true);
  const r=s.finish(undefined,revision);
  assert.equal(r.operation.panel.roles.length,4);
  assert.equal(r.autoPlan.advisor.gap,'独立线程已关闭');
});

test('PA 报告遭修改后拒绝采纳，登记缺口后才可继续',ctx=>{
  const {s,send}=setup(ctx);
  send('register',register);
  send('first',first);
  const p=send('final',final);
  fs.appendFileSync(path.join(s.dir(),p.autoPlan.advisor.final.path),'篡改');
  const data={...revision,advisorResponse:{adopted:true,reason:'整数满足精度'}};
  s.finish(undefined,data,true);
  s.ok('advisor',p.operation.id,'unavailable','无法恢复原始报告');
  s.finish(undefined,data,true);
  assert.equal(s.finish(undefined,revision).autoPlan.advisor.status,'unavailable');
});

test('外部变更必须先核实，不能沿用原顾问结论',ctx=>{
  const {s,send}=setup(ctx);
  send('register',register);
  const p=send('first',first);
  s.write('external.txt','变更');
  send('final',final,true);
  s.accept(s.ok('status').fingerprint);
  const r=s.ok('restart',p.operation.id,'确认新依据');
  assert.equal(r.autoPlan.advisor.status,'unavailable');
  send('register',register,true);
});
