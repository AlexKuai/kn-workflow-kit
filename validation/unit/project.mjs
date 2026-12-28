import test from 'node:test';
import assert from 'node:assert/strict';
import {projectHints,planProject,projectView,normalizeRun,compareRuns,validateBaselineReview,baselineGaps,
  recordBaseline,finishTests,currentTests,testSummary} from '../../.agents/kn/scripts/project.mjs';

const file={hash:'abc',copy:true,mode:0};
const files={'src/order.js':file,'docs/README.md':file,'package.json':file,'tests/sample.js':file,
  '.env':{copy:false},'big':{copy:false},alias:{link:true}};
const project={files:['src/order.js'],entry:'order.sum',preserve:'状态不变',check:'node --test'};
const green={command:'node --test',conditions:'根目录，Node 24',exitCode:0,failures:[]};
const bad={test:'订单',symptom:'缺少字段'};
const red={...green,exitCode:1,failures:[bad]};
const skipped={reason:'无安全环境'};

test('[项目依据] 只提示有限的可读路径，已有项目引用相对路径，变化后不得默默沿用',()=>{
  const hints=projectHints(files);
  assert.ok(hints.includes('package.json') && hints.includes('tests/sample.js'));
  assert.ok(!hints.includes('.env') && !hints.includes('alias') && !hints.includes('big'));
  assert.equal(projectHints({}),undefined);
  assert.ok(projectHints(Object.fromEntries(Array.from({length:50},(_,i)=>['a'+i+'.test.js',file]))).length<=12);
  const t={plan:1};
  for(const item of [null,{}, {...project,entry:''},...['../src/order.js','alias','.env','/src/order.js','constructor'].map(p=>({...project,files:[p]})),
    {...project,files:[]},{...project,files:['src/order.js','src/order.js']}]){
    assert.throws(()=>planProject(t,{project:item},files),/项目依据/);
  }
  const text=planProject(t,{project},files);
  assert.match(text,/order.sum/);
  assert.equal(projectView(t,files).plan,1);
  assert.deepEqual(projectView(t,{}).changed,['src/order.js']);
  assert.deepEqual(projectView(t,{...files,'src/order.js':{...file,mode:73}}).changed,['src/order.js']);
  assert.throws(()=>planProject(t,{},{}),/项目依据/);
  assert.throws(()=>planProject(t,{scopeChanged:true},files),/项目依据/);
  assert.equal(planProject(t,{scopeChanged:true,project:null},files),'');
  assert.equal(projectView(t,files),undefined);
});

test('[测试基线] 执行条件、名称、症状和退出码共同决定是否可比，缺失或不完整不算通过',()=>{
  assert.deepEqual(normalizeRun(skipped),skipped);
  for(const row of [null,{}, {...red,reason:'未测'},{...green,command:''},{...green,conditions:''},
    {...red,exitCode:null},{...green,exitCode:1},{...red,exitCode:0},{...red,failures:[bad,bad]},
    {...red,failures:[{}]},{...red,failures:'失败'}])assert.throws(()=>normalizeRun(row),/测试/);
  assert.deepEqual(compareRuns(red,red).same,[bad]);
  assert.deepEqual(compareRuns(green,red).added,[bad]);
  assert.deepEqual(compareRuns(red,green).absent,[bad]);
  assert.deepEqual(compareRuns(red,{...red,failures:[{...bad,test:'新订单'}]}).added,[{...bad,test:'新订单'}]);
  for(const after of [skipped,{...red,command:'子集'},{...red,conditions:'切换环境'},{...red,exitCode:2}])
    assert.equal(compareRuns(red,after).comparable,false);
  assert.equal(compareRuns(skipped,red).comparable,false);
});

test('[测试基线] CR4 在独立复核时核实历史失败，不可代替缺陷或沿用过期验证',()=>{
  const comparison={before:red,after:red,...compareRuns(red,red)};
  const ok={result:'existing',current:red,evidence:'不同模块，不影响订单'};
  const row={role:'CR4',complete:true,baseline:ok,findings:[]};
  const validate=(baseline,extra={})=>validateBaselineReview(comparison,{...row,baseline,...extra});
  validate(ok);
  assert.throws(()=>validate(ok,{role:'CR1'}),/CR4/);
  for(const b of [{...ok,result:'pass'},{...ok,result:'defect',key:'missing'},
    {...ok,current:skipped},{...ok,result:'other'},{...ok,evidence:''}])assert.throws(()=>validate(b),/测试|已有失败/);
  const defect={...ok,result:'defect',key:'K'};
  for(const f of [{key:'K',level:'P3'},{key:'K',level:'P1',outside:{}}])
    assert.throws(()=>validate(defect,{findings:[f]}),/阻塞/);
  assert.deepEqual(baselineGaps(comparison,row),[]);
  assert.ok(baselineGaps(comparison,undefined).length);
  assert.ok(baselineGaps({...comparison,stale:true},{...row,baseline:null}).length);
  assert.deepEqual(baselineGaps({...comparison,before:green,after:green,...compareRuns(green,green)},undefined),[]);
  assert.deepEqual(baselineGaps(undefined,undefined),[]);
  assert.throws(()=>validate({...ok,result:'pass',current:{...green,command:'仅运行无关用例'}}),/命令/);
  assert.throws(()=>validate({...ok,result:'pass',current:{...green,conditions:'不同工作目录'}}),/条件/);
  validate({...ok,result:'pass',current:{...green,conditions:'独立临时目录'},equivalent:'相同入口和用例，隔离数据逐项对照'});
  validate({...ok,result:'pass',current:green});
  validate({result:'gap',evidence:'缺少测试环境'});
  assert.match(baselineGaps(comparison,{...row,baseline:{result:'gap',evidence:'环境受限'}})[0],/环境受限/);
  validate(defect,{findings:[{key:'K',level:'P2'}]});
});

test('[测试基线] 绑定每次实现的开始快照，不能覆盖、事后补造或在后续规划沿用结果',()=>{
  const t={op:{action:'code',testStart:'pre'},plan:1,code:0};
  const snap={digest:'post'};
  assert.throws(()=>recordBaseline(t.op,green,snap),/实现前/);
  assert.throws(()=>recordBaseline({...t.op,needsConfirmation:true},skipped,snap),/测试基线/);
  recordBaseline(t.op,red,{digest:'pre'});
  assert.throws(()=>recordBaseline(t.op,green,{digest:'pre'}),/一次/);
  const data={after:green};
  finishTests(t,data,snap);
  assert.equal(data.baseline.fingerprint,'pre');
  assert.equal(currentTests(t,'post'),undefined);
  t.code++;
  assert.match(testSummary(currentTests(t,'post')),/不再出现 1/);
  assert.match(testSummary(currentTests(t,'x')),/原结果仅供对照/);
  assert.match(testSummary({comparable:false}),/不可直接比较/);
  t.plan++;
  assert.equal(currentTests(t,'post'),undefined);
  t.op={action:'code'};
  finishTests(t,{},snap);
  assert.equal(t.testComparison,undefined);
  assert.equal(testSummary(), '');
});
