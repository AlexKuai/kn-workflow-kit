import test from 'node:test';
import assert from 'node:assert/strict';
import {planChecks,validateBlocker,trackRegression,proofIntact,verificationSummary,activeItems,addVerification,implementation,validateChecks,verifyItems,checkArchive} from '../../.agents/kn/scripts/verification.mjs';
import {task,finding} from './fixture.mjs';

const issue={...finding('精度','P3'),id:'F2',verification:{target:'playwright',expected:'显示正确金额'}};
const pass={result:'pass',evidence:'已验证',run:'screen.png'};
function pair(){
  const t=task('coded');
  t.code=1;
  const item=addVerification(t,issue);
  const p={verificationItems:[structuredClone(item)],browserImpact:{},scope:{R1:'金额',R2:'移除金额',D1:'改为整数'}};
  const reports=['CR4','CR5'].map(role=>({role,checks:{V1:{...pass}},complete:true,findings:[],runs:[{kind:'playwright',evidence:'screen.png'}]}));
  return {t,p,item,reports};
}

test('验证移交按根因、目标、条件和预期去重，保留历史来源及编号',()=>{
  const t=task();
  assert.deepEqual(activeItems(t),[]);
  const item=addVerification(t,issue);
  assert.deepEqual([item.id,item.source,item.roles],['V1','F2',['CR4','CR5']]);
  assert.equal(addVerification(t,{...issue,id:'F9'}),item);
  for(const f of [{key:'符号'},{trigger:'零金额'},{verification:{...issue.verification,target:'api'}},
    {verification:{...issue.verification,expected:'返回整数'}}]){
    assert.notEqual(addVerification(t,{...issue,...f}),item);
  }
  item.status='retired';
  assert.equal(addVerification(t,issue).id,'V6');
  assert.equal(activeItems(t).length,5);
});

test('[证据] 失败关联本人阻塞，CR5 只能引用本轮对应实测，取消必须晚于移交',()=>{
  const {p,reports:[four,five]}=pair();
  const check=(row,change={})=>validateChecks(p,{...row,checks:{V1:{...pass,...change}}});
  check(five);
  assert.throws(()=>check({...five,runs:undefined}),/对应入口/);
  check({...four,findings:[finding()]},{result:'fail',key:'精度'});
  assert.throws(()=>check({...four,findings:[{...finding(),outside:{ref:'C1',reason:'无关'}}]},
    {result:'fail',key:'精度'}),/阻塞根因/);
  check(four,{result:'retired',ref:'R2'});
  check(four,{result:'retired',ref:'D1'});
  for(const [row,change] of [
    [{...four,role:'CR1'},{}],[five,{run:'other.png'}],[{...five,runs:[{kind:'api',evidence:'screen.png'}]},{}],
    [four,{evidence:''}],[four,{result:'unknown'}],[four,{result:'retired',ref:'R1'}],[five,{result:'retired',ref:'D9'}],
    [four,{result:'fail',key:'精度'}],[{...four,findings:[finding('精度','P3')]},{result:'fail',key:'精度'}]
  ])assert.throws(()=>check(row,change),/核实|依据|移交|阻塞|证据/);
  assert.throws(()=>validateChecks(p,{...four,checks:{V2:pass}}),/未知/);
});

test('[归档] CR4 和 CR5 均通过才可归档，新实现清空旧证明并强制重新验证',()=>{
  const {t,p,item,reports}=pair();
  const gaps=[];
  verifyItems(t,p,reports,gaps);
  assert.deepEqual(gaps,[]);
  assert.equal(item.status,'verified');
  assert.doesNotThrow(()=>checkArchive(t));
  assert.throws(()=>checkArchive({...t,code:2}),/不能归档/);
  for(const verification of [{},[],{V1:' '},{V2:'未知'}]){
    assert.throws(()=>implementation(t,{verification}),/验证/);
  }
  implementation(t,{verification:{V1:'重跑金额测试'}});
  assert.equal(item.implementation.code,2);
  assert.equal(item.status,'pending');
  assert.equal(item.proof,undefined);
  assert.throws(()=>checkArchive(t),/不能归档/);
});

test('单方缺失、未完成、冲突或不可用保留缺口，撤销须双方引用相同依据',()=>{
  for(const mode of ['missing4','missing5','incomplete','gap','fail','unavailable','conflict','retire']){
    const {t,p,item,reports}=pair();
    const gaps=[];
    if(mode==='missing4')reports.shift();
    if(mode==='missing5')reports.pop();
    if(mode==='incomplete')reports[1].complete=false;
    if(['gap','fail'].includes(mode))reports[0].checks.V1.result=mode;
    if(['retire','conflict'].includes(mode)){
      reports[0].checks.V1={result:'retired',ref:'R2'};
      reports[1].checks.V1={result:'retired',ref:mode==='retire'?'R2':'D1'};
    }
    verifyItems(t,p,reports,gaps,mode==='unavailable');
    if(mode==='retire'){
      assert.equal(item.status,'retired');
      assert.deepEqual(gaps,[]);
      assert.doesNotThrow(()=>checkArchive(t));
    }else{
      assert.equal(item.status,'pending',mode);
      assert.match(gaps[0],/V1/);
      assert.deepEqual(p.targets,['playwright']);
      assert.equal(p.browserImpact.required,true);
      assert.throws(()=>checkArchive(t),/不能归档/);
    }
  }
});

test('同类入口的其他运行不能充当指定场景的证据，CR4 必须报告断言',()=>{
  const {p,reports:[four,five]}=pair();
  p.quality=true;
  const run=five.runs[0];
  Object.assign(run,{item:'V2',trigger:issue.trigger,expected:'显示正确金额',exitCode:null,actual:'精确到分'});
  assert.throws(()=>validateChecks(p,five),/场景/);
  run.item='V1';
  validateChecks(p,five);
  for(const f of [{expected:'成功'},{trigger:'另一条路径'},{exitCode:'0'}]){
    assert.throws(()=>validateChecks(p,{...five,runs:[{...run,...f}]}));
  }
  assert.throws(()=>validateChecks(p,four),/断言/);
  Object.assign(four.checks.V1,{test:'node --test',assertion:'金额不变',actual:'通过',exitCode:0});
  validateChecks(p,four);
});
test('归档只能复用与最新代码和核实轮次一致的实测证据',()=>{
  const {t,p,reports}=pair();
  verifyItems(t,p,reports,[],false);
  t.reviews.push({phase:'code',code:1,outcome:'pass',proofs:[{path:'已删除.txt',hash:'未找到'}]});
  assert.throws(()=>checkArchive(t),/证据/);
});

const caseA={key:'重试',target:'api',initial:'余额 10',trigger:'一笔重试两次',expected:'余额 15',
  unchanged:'B 不变',risk:'重复入账',refs:['R1']};
const before={method:'review',entry:'POST 两次',actual:'余额 20',exitCode:null};

test('[证据] 已定位根因和本次通过都不能替代修复前的真实观察',()=>{
  const t=task('coded');
  t.code=1;
  const v=trackRegression(t,{id:'F1',rootKey:'重试',trigger:caseA.trigger,regression:caseA});
  implementation(t,{verification:{V1:'未复现，依据重复写路径和接口约定最小修复。重试通过'}});
  assert.equal(v.before,undefined);
  const p={verificationItems:[structuredClone(v)],quality:true};
  const reports=[
    {role:'CR4',complete:true,checks:{V1:{result:'pass',test:'node --test',evidence:'独立执行',
      assertion:'重复写入将使余额变为 20，断言 15 会失败',actual:'余额 15',exitCode:0}}},
    {role:'CR5',complete:true,checks:{V1:{result:'pass',run:'api.txt',evidence:'两次重试后查余额'}},
      runs:[{kind:'api',item:'V1',trigger:caseA.trigger,expected:caseA.expected,actual:'余额 15',exitCode:null,evidence:'api.txt'}]}
  ];
  for(const row of reports)validateChecks(p,row);
  const gaps=[];
  verifyItems(t,p,reports,gaps);
  assert.ok(gaps.includes('V1 缺少修复前真实失败证据'));
  assert.equal(v.status,'pending');
  assert.throws(()=>checkArchive(t),/不能归档/);
});
test('[关键行为] 规划只更新同一行为，引用必须存在，修订不静默删除历史',()=>{
  const t=task();
  t.decisions.push('只允许一次');
  assert.equal(planChecks(t,[]),'');
  for(const patch of [{refs:[]},{refs:[3]},{refs:['D2']},{refs:['R0']},{risk:''},{key:'a b'},{target:'git'},{unchanged:''}])
    assert.throws(()=>planChecks(t,[{...caseA,...patch}]),/关键行为/);
  const text=planChecks(t,[{...caseA,refs:['D1'],risk:'重试\n## <重复>'}]);
  assert.match(text,/V1.*D1.*10.*两次.*15.*B/);
  assert.doesNotMatch(text,/\n## <重复>/);
  assert.equal(planChecks(t,[]),text);
  const v=t.verificationItems[0];
  v.status='verified';
  planChecks(t,[{...caseA,key:'别名'}]);
  assert.equal(v.status,'verified');
  assert.equal(v.key,'重试');
  planChecks(t,[{...caseA,expected:'净加 5'}]);
  assert.equal(v.status,'pending');
  planChecks(t,[{...caseA,key:'另一个'}]);
  assert.throws(()=>planChecks(t,[caseA]),/合并/);
  assert.throws(()=>planChecks(t,[caseA,caseA].map(x=>({...x,key:'另一个'}))),/重复/);
  assert.deepEqual(verificationSummary(t.verificationItems),{critical:'0/2',regression:'0/0',pending:['V1','V2']});
  v.status='retired';
  assert.equal(verificationSummary(t.verificationItems).critical,'0/1');
  assert.equal(verificationSummary().regression,'0/0');
});

test('[回归] 阻塞依据和高影响分级，原始失败不能被补录覆盖，回归时重新取证',()=>{
  const f={id:'F1',basis:'同一单号',mechanism:'重试再写入',trigger:caseA.trigger,rootKey:'retry',level:'P2'};
  validateBlocker({level:'P3'});
  assert.throws(()=>validateBlocker({...f,basis:''}),/契约/);
  assert.throws(()=>validateBlocker(f),/highImpact/);
  validateBlocker({...f,highImpact:false});
  assert.throws(()=>validateBlocker({...f,highImpact:false,regression:caseA}),/普通/);
  for(const level of ['P0','P1','P2']){
    const high={...f,level,highImpact:true};
    assert.throws(()=>validateBlocker(high),/regression/);
    assert.throws(()=>validateBlocker({...high,browser:true,regression:caseA}),/regression/);
    validateBlocker({...high,regression:caseA});
    validateBlocker({...high,regression:{...caseA,failure:before}});
    assert.throws(()=>validateBlocker({...high,regression:{...caseA,failure:{...before,method:'minimal'}}}),/修复前/);
  }
  const t=task('coded');
  t.code=2;
  const high={...f,level:'P0',regression:{...caseA,failure:before}};
  const v=trackRegression(t,high);
  assert.equal(high.item,'V1');
  assert.equal(v.before.code,2);
  assert.equal(v.before.issue,'F1');
  const old=v.before.file;
  t.reviews.push({phase:'code',code:2,proofs:[old]});
  assert.equal(proofIntact(t),false);
  v.proof={review:1,code:2};
  assert.equal(proofIntact(t),true);
  t.head='workspace';
  t.reviews[0].target={fingerprint:'other'};
  assert.equal(proofIntact(t),false);
  t.reviews[0].target.fingerprint='workspace';
  assert.equal(proofIntact(t),true);
  v.proof.review=2;
  assert.equal(proofIntact(t),false);
  v.proof.review=1;
  t.reviews.at(-1).code=1;
  assert.equal(proofIntact(t),false);
  t.reviews.at(-1).code=2;
  assert.throws(()=>implementation(t,{failures:{V1:before}}),/只能补充/);
  assert.throws(()=>implementation(t,{failures:[]}),/failures/);
  t.code++;
  assert.equal(trackRegression(t,high),v);
  assert.deepEqual(v.before.file,old);
  trackRegression(t,{...high,relation:'regression',regression:caseA});
  assert.equal(v.before,undefined);
  for(const bad of [before,{...before,method:'unknown'},{...before,method:'minimal',actual:''}])
    assert.throws(()=>implementation(t,{failures:{V1:bad}}),/修复前/);
  implementation(t,{failures:{V1:{...before,method:'isolated'}},verification:{V1:'隔离重放'}});
  assert.equal(v.before.code,3);
  assert.equal(v.before.method,'isolated');
  assert.notDeepEqual(v.before.file,old);
  const p={verificationItems:[{...v}]};
  const reports=pair().reports,gaps=[];
  verifyItems(t,p,reports,gaps,false);
  assert.equal(v.status,'verified');
  assert.deepEqual(gaps,[]);
  assert.equal(verificationSummary(t.verificationItems).regression,'1/1');
  v.before.file.hash='invalid';
  verifyItems(t,p,reports,gaps,false);
  assert.equal(v.status,'pending');
  assert.match(gaps[0],/修复前/);
});

test('同一相邻场景只登记一次，完全匹配时共用 V，缺证不可归档，独立核实后不再移交',()=>{
  const {t,p,item,reports}=pair();
  t.issues=[{id:'F1',phase:'code',status:'open'}];
  const raw={target:item.target,trigger:item.trigger,expected:item.expected,initial:'初始',unchanged:'其他记录不动',
    source:'F1',basis:'R1',before:'0',after:'0.05',test:'test.js'};
  const data={adjacent:[raw],handled:{F1:'调整计算'},verification:{V1:'已调整'}};
  implementation(t,data);
  assert.equal(t.adjacent[0].item,undefined);
  Object.assign(item,{initial:raw.initial,unchanged:raw.unchanged});
  implementation(t,data);
  assert.equal(t.adjacent.length,1);
  assert.equal(t.adjacent[0].item,'V1');
  assert.throws(()=>checkArchive(t),/相邻/);
  p.adjacent=structuredClone(t.adjacent);
  assert.throws(()=>validateChecks(p,{...reports[0],checks:{A1:pass}}),/未知/);
  verifyItems(t,p,reports,[]);
  assert.equal(t.adjacent[0].status,'verified');
  checkArchive(t);
  assert.throws(()=>implementation(t,{...data,adjacent:{}}),/相邻/);
  assert.throws(()=>implementation(t,{...data,adjacent:[{...raw,source:'F2'}]}),/相邻/);
  implementation(t,{...data,adjacent:[{...raw,initial:'新场景'}]});
  assert.equal(t.adjacent[1].item,undefined);
  p.adjacent=[t.adjacent[1]];
  const absent=[];
  verifyItems(t,p,reports,absent);
  assert.match(absent[0],/A2/);
  for(const report of reports)report.checks.A2=pass;
  verifyItems(t,p,reports,[]);
  assert.equal(t.adjacent[1].status,'verified');
});

test('仅凭两份 fail 不代表仲裁已确认，原场景再次失败保留当次失败核实记录',()=>{
  const {t,p,reports}=pair();
  for(const report of reports)report.checks.V1={result:'fail',key:'a',evidence:'失败'};
  const gaps=[];
  verifyItems(t,p,reports,gaps);
  assert.equal(gaps.length,1);
  const high={id:'F1',trigger:caseA.trigger,rootKey:'retry',regression:{...caseA,failure:before}};
  const v=trackRegression(t,high);
  const proof={review:t.reviews.length+1,code:t.code,failed:true};
  v.proof=proof;
  assert.equal(trackRegression(t,high).proof,proof);
  assert.equal(trackRegression(t,{...high,trigger:'另一场景'}).proof,undefined);
});
