import test from 'node:test';
import assert from 'node:assert/strict';
import {task,artifact,main} from './fixture.mjs';
import {recordCodeReview,prepareRepair,validateCause,recordRepair,refreshRepair,requireRepair} from '../../.agents/kn/scripts/code-convergence.mjs';
import {advisorInput,advisorStep,archiveRepair} from '../../.agents/kn/scripts/advisor.mjs';
import {renderReview} from '../../.agents/kn/scripts/review-output.mjs';

function append(t,code,changes={},review={}){
  t.code=code;
  const last={round:t.round,plan:t.plan,code,phase:'code',fixedRoles:{done:5,total:5},
    outcome:'blocked',gaps:[],newIssues:[],...changes};
  t.reviews.push(last);
  recordCodeReview(t,{findings:[],resolved:{},verificationItems:[],...review});
  return last.codeConvergence;
}

test('[代码收敛] 五版脱敏回放 · 首版缺证，第四版才触发，区分关闭旧项、发现新项和新增回归',()=>{
  const t=task();
  let previous=[],seq=2; // F1、F2 为更早的规划问题
  const results=[];
  for(const [v,n,high,advice,total] of [[1,6,3,1,14],[2,4,2,3,16],[3,8,6,1,22],[4,7,6,2,28],[5,5,3,1,31]]){
    const findings=Array.from({length:n+advice},(_,i)=>({id:'F'+(++seq),level:i>=n?'P3':v===1&&!i?'P1':'P2',
      highImpact:i<high,trigger:'入口'+i,basis:v===5&&i<3?'辅助故障不影响业务':'契约'+seq,
      ...(i<high?{item:'V'+(total-high+i+1)}:{})}));
    const resolved=Object.fromEntries(previous.map(f=>[f.id,'已复验']));
    const verificationItems=Array.from({length:total},(_,i)=>({id:'V'+(i+1),regression:i>=total-high,
      review:i>=total-high?v:0,status:i>=total-high||v===1&&i===2?'pending':'verified'}));
    results.push(append(t,v,{newIssues:findings.map(f=>f.id),gaps:v===1?['V3 缺 CR4']:[]},{findings,resolved,verificationItems}));
    previous=findings;
  }
  assert.deepEqual(results.map(c=>[c.streak,c.trigger,c.closed,c.added,c.high]),[
    [0,null,0,6,3],[1,null,7,4,2],[2,null,7,8,6],[3,'streak',9,7,6],[4,'streak',9,5,3]]);
  const c=results[4];
  assert.deepEqual(c.trend.map(x=>[x.code,x.blockers,x.high]),[[2,4,2],[3,8,6],[4,7,6],[5,5,3]]);
  assert.deepEqual(c.created,['V29','V30','V31']);
  assert.equal(c.verified,28);
  assert.equal(c.existing,28);
  assert.deepEqual(c.groups,[{basis:'辅助故障不影响业务',ids:['F35','F36','F37']}]);
  assert.equal(c.repeated.length,0);
  assert.match(c.strategy,/共同约定/);
  const md=renderReview({members:{},roles:[],old:[],findings:[],codeConvergence:c,
    adjacent:[{id:'A1',source:'F1',status:'verified',item:'V1'},{id:'A2',source:'F2',status:'pending'}]},
    t.reviews.at(-1),[]);
  assert.match(md,/既有验证通过 28\/28，本次新增回归待验 V29、V30、V31/);
  assert.match(md,/共同约定 · F35、F36、F37/);
  assert.match(md,/A1.*共用 V1/);
});

test('按实现版计数，缺口和同版复评不累加，建议、通过、换轮、范围改变均截断',()=>{
  const t=task();
  assert.equal(append(t,1).streak,1);
  assert.equal(append(t,1).streak,1);
  assert.equal(append(t,2,{fixedRoles:{done:4,total:5}}).streak,1);
  assert.equal(append(t,2).streak,2);
  assert.equal(append(t,3,{outcome:'advice'}).streak,0);
  append(t,4);
  assert.equal(append(t,4,{outcome:'pass'}).streak,0);
  append(t,5);
  t.round++;
  assert.equal(append(t,6).streak,1);
  t.artifacts.push({action:'plan',plan:++t.plan,scopeChanged:true});
  assert.equal(append(t,7).streak,1);
  assert.equal(append(t,8,{gaps:['冲突']}).trigger,null);
  assert.equal(append(t,9).streak,2);
  // 升级后可用旧回执已持久化的完整性统计，不臆造历史阻塞数。
  for(const r of t.reviews)delete r.codeConvergence;
  const c=append(t,10);
  assert.equal(c.trigger,'streak');
  assert.equal(c.trend[0].blockers,undefined);
  assert.equal(append(t,11,{outcome:'incomplete',gaps:['缺验证']}).trigger,null);
});

test('只有实证同根因修复失败或真实回归提前触发，相关约定、迟发现、修复引入各自保留',()=>{
  const t=task();
  t.issues=[{phase:'code',id:'F1',key:'a',status:'pending-verification',repairs:[{code:2,key:'a',response:'收窄输入'}]}];
  t.code=2;
  const proof={prior:'F1',evidence:'原输入仍舍入，调用路径相同'};
  const f={id:'F1',level:'P2',key:'a',rootKey:'a',cause:{...proof,kind:'persistent'}};
  for(const cause of [{...proof,kind:'bad'},{kind:'preexisting'}, {...proof,prior:'F9',kind:'related'}])
    assert.throws(()=>validateCause(t,{...f,cause}));
  assert.throws(()=>validateCause(t,{...f,id:'F3'}));
  validateCause(t,f);
  for(const kind of ['related','introduced','preexisting']){
    const other={id:'F2',level:'P2',key:'b',cause:{...proof,kind}};
    validateCause(t,other);
    const c=append(t,2,{newIssues:['F2']},{findings:[other]});
    assert.equal(c.trigger,null);
    assert.equal(c.causes[0].kind,kind);
  }
  const repeat=()=>append(t,2,{}, {findings:[f]});
  assert.equal(repeat().trigger,'persistent');
  assert.equal(repeat().repeated[0],'F1');
  assert.equal(t.issues[0].repairs.length,1);
  assert.equal(append(t,3,{}, {findings:[{...f,cause:undefined,relation:'regression'}]}).trigger,'regression');
  t.issues[0].repairs=[];
  assert.throws(()=>validateCause(t,f));
  assert.throws(()=>validateCause(t,{...f,cause:{kind:'introduced',...proof}}));
  validateCause(t,{cause:{kind:'preexisting',evidence:'基线可复现'}});
  validateCause(t,{});
});

test('旧版升级首次实现从同轮完整记录生成策略，跨版本或缺失的结论不套用',()=>{
  const t=task('code-blocked');
  for(let i=1;i<=3;i++){
    append(t,i);
    delete t.reviews.at(-1).codeConvergence;
  }
  t.op={action:'code',base:'a'};
  t.artifacts.push({...artifact(t,'plan.md','约定'),action:'plan',plan:1});
  prepareRepair(t);
  assert.equal(t.op.diagnosis.trigger,'streak');
  t.op={action:'code',base:'a'};
  t.code++;
  prepareRepair(t);
  assert.equal(t.op.diagnosis,undefined);
});

test('修复策略先核对归档和决定，顾问先看事实、再看失败记录，不采纳过期建议',()=>{
  const t=task('code-blocked');
  t.op.action='code';
  t.op.base='abc';
  const a={code:2,key:'amount',response:'已改展示'};
  const i={id:'F1',phase:'code',status:'open',key:'amount',level:'P2',repairs:[{...a,code:1,failed:true},a]};
  t.issues=[i,{phase:'plan'}];
  const f={id:'F1',level:'P2',cause:{kind:'persistent',prior:'F1',evidence:'原入口仍舍入'}};
  append(t,2,{target:{fingerprint:'abc'}},{findings:[f]});
  prepareRepair(t);
  assert.equal(t.op.consultant.status,'pending');
  assert.equal(advisorInput(t),undefined);
  assert.throws(()=>requireRepair(t));
  const strategy={analysis:'上游转换',change:'保持原值',verification:'读回输入'};
  assert.throws(()=>recordRepair(t,strategy),/CA/);
  const agent='ca-one';
  advisorStep(t,'register',{main,runtime:main,agent,independent:true});
  assert.equal(advisorInput(t).conditions.length,1);
  assert.doesNotMatch(JSON.stringify(advisorInput(t)),/已改展示/);
  advisorStep(t,'first',{agent,analysis:'展示前已丢失小数'});
  assert.equal(advisorInput(t).attempts[0].repairs[1].response,'已改展示');
  advisorStep(t,'final',{agent,rootCause:'存储舍入',recommendation:'保留原值',verification:'重读',
    alternatives:[{solution:'十进制',tradeoffs:'转换开销'}],decisions:[]});
  assert.throws(()=>recordRepair(t,strategy),/采纳/);
  const advisorResponse={adopted:true,reason:'可保留原值'};
  recordRepair(t,{...strategy,advisorResponse});
  refreshRepair(t);
  requireRepair(t);
  const data={runtime:{main}};
  archiveRepair(t,data);
  assert.equal(data.runtime.advisor.role,'CA');
  assert.throws(()=>archiveRepair(t,data),/独立步骤/);
  assert.throws(()=>archiveRepair(t,{runtime:{main},decisions:['改变接口']}),/问答/);
  assert.throws(()=>recordRepair(t,strategy),/已提交/);
  t.decisions.push('改用字符串');
  assert.throws(()=>requireRepair(t),/依据变化/);
  refreshRepair(t);
  assert.equal(t.op.consultant.status,'unavailable');
  assert.throws(()=>recordRepair(t,strategy),/重新核实/);
  const fresh={...strategy,rechecked:'重新核实需求与边界'};
  assert.throws(()=>recordRepair(t,{...fresh,advisorResponse}),/不可采纳/);
  recordRepair(t,fresh);
  archiveRepair(t,{runtime:{main}});
  refreshRepair(t,true);
  assert.throws(()=>requireRepair(t));
  delete t.op.consultant;
  recordRepair(t,fresh);
  archiveRepair(t,{runtime:{main}});
  delete t.op.repair;
  advisorStep(t,'unavailable','宿主无独立顾问');
  recordRepair(t,fresh);
  archiveRepair(t,{runtime:{main}});
  delete t.op.diagnosis;
  refreshRepair(t);
  archiveRepair(t,{runtime:{main}});
});

test('复评已建回归项不能当成新增，缺证不提前触发，归因无效不能借编号混入',()=>{
  const t=task();
  const f={id:'F1',level:'P1',relation:'regression',reason:'重复执行'};
  const review={findings:[f],verificationItems:[{regression:true,id:'V1',review:1}],verificationBefore:['V1']};
  assert.equal(append(t,1,{gaps:['待核实']},review).created.length,0);
  prepareRepair(t);
  assert.equal(t.op.diagnosis,undefined);
  append(t,2,{},review);
  prepareRepair(t);
  assert.equal(t.op.diagnosis.trigger,'regression');
  assert.throws(()=>validateCause(t,{...f,cause:{kind:'preexisting',evidence:'历史代码'}}));
  const md=renderReview({roles:[],members:{},old:[],codeConvergence:t.reviews.at(-1).codeConvergence,findings:[]},t.reviews.at(-1),[]);
  assert.match(md,/真实回归/);
});

test('过期诊断与顾问报告须重新核实，不能复用，普通实现和新范围无顾问要求',()=>{
  const t=task('code-blocked');
  t.op.action='code';
  t.op.base='a';
  t.artifacts.push({...artifact(t,'review.md','历史依据'),action:'review-code'});
  for(let i=1;i<4;i++)append(t,i);
  prepareRepair(t);
  const strategy={analysis:'旧入口不一致',change:'在入口转换',verification:'读回核对'};
  artifact(t,'review.md','新依据');
  assert.throws(()=>recordRepair(t,strategy),/依据变化/);
  refreshRepair(t);
  const agent='ca-fresh';
  advisorStep(t,'register',{main,runtime:main,agent,independent:true});
  advisorStep(t,'first',{agent,analysis:'转换过晚'});
  advisorStep(t,'final',{agent,rootCause:'旧入口截断',recommendation:'文本传输',verification:'读回',
    alternatives:[{solution:'无损转换',tradeoffs:'兼容性'}],decisions:[]});
  const fresh={...strategy,rechecked:'重新核实历史依据',advisorResponse:{adopted:true,reason:'保留原始值'}};
  artifact(t,t.op.consultant.final.path,'失效');
  assert.throws(()=>recordRepair(t,fresh),/顾问/);
  refreshRepair(t);
  assert.equal(t.op.consultant.status,'unavailable');
  assert.equal(t.op.repair,undefined);
  requireRepair({op:{}});
  validateCause(t,{cause:{kind:'preexisting',evidence:'旧输入可复现'}});
  const old={phase:'code',id:'F1',repairs:[{code:4,blocker:false,key:'a'}]};
  t.issues.push(old);
  t.code=4;
  const cause={kind:'persistent',prior:'F1',evidence:'对照测试'};
  for(const key of ['a','b'])assert.throws(()=>validateCause(t,{id:'F1',level:'P2',key,cause}));
  const r=append(t,4,{newIssues:['F2']},{findings:[{id:'F2',level:'P2',basis:'同一约定',cause:{kind:'related',prior:'F1',evidence:'不同触发'}}]});
  assert.equal(r.trigger,'streak');
  assert.equal(r.repeated.length,0);
});

test('自动诊断保留两次失败及顾问缺口，未记录诊断不能停止，手动命令禁止提交自动停点',()=>{
  const t=task('code-blocked');
  t.op={action:'code',base:'abc',notes:[]};
  const a={key:'amount',response:'仅展示',changed:true,failed:true,failure:'同一舍入',blocker:true,trigger:'0.05',mechanism:'舍入',impact:'变为 0'};
  t.issues=[{...a,id:'F1',level:'P2',phase:'code',status:'open',repairs:[{...a,code:1},{...a,code:2}]}];
  const f={id:'F1',level:'P2',cause:{kind:'persistent',prior:'F1',evidence:'仍为 0'}};
  append(t,2,{target:{fingerprint:'abc'}},{findings:[f]});
  const stop={runtime:{main},analysis:'舍入发生在更早阶段',stop:'尚无新思路'};
  prepareRepair(t);
  assert.throws(()=>recordRepair(t,stop),/停止原因/);
  t.autoCode={reviews:2};
  prepareRepair(t);
  assert.equal(t.op.diagnosis.failed[0].id,'F1');
  assert.throws(()=>recordRepair(t,stop),/CA/);
  advisorStep(t,'unavailable','无可用角色');
  assert.throws(()=>recordRepair(t,{...stop,analysis:''}),/停止原因/);
  assert.throws(()=>recordRepair(t,{analysis:stop.analysis,change:'仅展示',verification:'读回'}),/新方案/);
  recordRepair(t,stop);
  assert.equal(t.op.repair.stop,stop.stop);
});
