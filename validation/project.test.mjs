import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,report,issue} from './fixture.mjs';

const project={files:['order.js','order.test.js'],entry:'cli 调用 order.sum',preserve:'保持小数精度',check:'node --test order.test.js'};
const green={command:project.check,conditions:'Node 24，项目根目录',exitCode:0,failures:[]};
const red={...green,exitCode:1,failures:[{test:'旧报表',symptom:'缺少旧数据'}]};
const read=(s,file)=>fs.readFileSync(path.join(s.dir(),file),'utf8');
function existing(ctx){
  const s=sandbox(ctx);
  s.write('order.js','original');
  s.write('order.test.js','existing test');
  s.write('.env','sensitive');
  const state=s.ok('plan','改进订单');
  assert.ok(state.operation.projectHints.includes('order.test.js'));
  assert.ok(!state.operation.projectHints.includes('.env'));
  const plan=s.finish(null,{project});
  assert.match(read(s,plan.completed),/cli 调用 order.sum.*\n.*保持小数精度/);
  return s;
}
function before(s,op,baseline=red,fail=false){
  fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify({baseline}));
  return (fail?s.fail:s.ok)('baseline',op.id);
}

test('现有项目跳过规划评审，保留测试基线并在恢复后独立确认原有失败',ctx=>{
  const s=existing(ctx);
  s.ok('plan','补充验收');
  const second=s.finish();
  assert.equal(second.project.plan,2);
  const op=s.ok('code').operation;
  before(s,op);
  before(s,op,green,true);
  s.write('order.js','implement');
  s.ok('checkpoint',op.id,'实现完成');
  const resumed=s.ok('resume').operation;
  assert.equal(resumed.baseline.run.failures[0].test,'旧报表');
  assert.equal(s.finish(null,{after:red}).testComparison.same.length,1);
  s.ok('review-code');
  const incomplete=s.finish(report());
  assert.equal(incomplete.state,'code-incomplete');
  assert.match(incomplete.reviewMarkdown,/测试基线/);
  s.fail('done');
  s.ok('review-code');
  const baseline={result:'existing',current:red,evidence:'重跑原命令，仅旧报表失败，独立于订单路径'};
  const reviewed=s.finish(report([],{baseline}));
  assert.equal(reviewed.state,'code-pass');
  assert.match(reviewed.reviewMarkdown,/本次实现前已有[\s\S]*旧报表/);
  assert.match(s.ok('status').decisionSummary.markdown,/已有失败/);
  s.ok('done');
  assert.match(read(s,'summary.md'),/旧报表/);
});

test('已有失败不能遮蔽同名不同症状，复评后继续保留累计风险',ctx=>{
  const s=existing(ctx);
  before(s,s.ok('code').operation);
  s.write('order.js','bad');
  const after={...red,failures:[{test:'旧报表',symptom:'金额被舍入'}]};
  const impl=s.finish(null,{after});
  assert.equal(impl.testComparison.added.length,1);
  s.ok('review-code');
  const baseline={result:'existing',current:after,evidence:'名称相同'};
  assert.match(s.finish(report([],{baseline}),{},true).error,/已有失败/);
  s.ok('restart',s.ok('status').operation.id,'重新独立检查');
  const defect={...baseline,result:'defect',key:'money',evidence:'订单精度下降'};
  const block=s.finish(report([{...issue('P2'),key:'money'}],{baseline:defect}));
  assert.equal(block.state,'code-blocked');
  assert.equal(block.issues[0].id,'F1');
  s.fail('done');
});

test('实现前未记录就修改、保存检查点或重启都不能补造基线，缺失时可以独立补验',ctx=>{
  const s=existing(ctx);
  let op=s.ok('code').operation;
  s.write('order.js','new');
  s.ok('checkpoint',op.id,'已动手');
  op=s.ok('restart',op.id,'切换策略').operation;
  assert.match(before(s,op,green,true).error,/实现前/);
  assert.match(s.finish(null,{after:green},true).error,/测试基线/);
  before(s,op,{reason:'未能在编辑前执行'});
  s.finish(null,{after:green});
  s.ok('review-code');
  assert.equal(s.finish(report([],{baseline:{result:'gap',evidence:'无法核实旧契约'}})).state,'code-incomplete');
  s.ok('review-code');
  const pass={result:'pass',current:green,evidence:'已核实现有调用，重跑原测试并覆盖订单精度'};
  assert.equal(s.finish(report([],{baseline:pass})).state,'code-pass');
  s.write('order.js','external');
  const drift=s.ok('status');
  s.accept(drift.fingerprint);
  const fresh=s.ok('review-code');
  assert.equal(fresh.operation.panel.testComparison.stale,true);
  assert.equal(s.finish(report()).state,'code-incomplete');
});

test('规划依据变更后重新核对，空项目与旧流程无额外操作',ctx=>{
  const s=existing(ctx);
  s.write('order.js','changed');
  const state=s.ok('status');
  assert.deepEqual(state.project.changed,['order.js']);
  s.accept(state.fingerprint);
  s.ok('plan','按最新入口调整');
  assert.match(s.finish(null,{},true).error,/项目依据/);
  assert.deepEqual(s.finish(null,{project}).project.changed,[]);
  const empty=sandbox(ctx);
  assert.equal(empty.ok('plan','全新项目').operation.projectHints,undefined);
  empty.finish();empty.doCode();empty.ok('review-code');
  const result=empty.finish(report());
  assert.doesNotMatch(result.reviewMarkdown,/测试基线/);
  empty.ok('done');
});

test('自动规划交接给新会话，已有项目的正常检查不增加评审问答',ctx=>{
  const s=sandbox(ctx);
  s.write('order.js','old');s.write('order.test.js','test');
  const initial=s.ok('auto-plan','改进订单').task;
  const plan=s.finish(null,{project});
  assert.ok(Object.values(plan.operation.panel.scope).some(row=>row.includes('保持小数精度')));
  s.finish(report());
  s.ok('pause');s.bind('second');
  assert.equal(s.ok('resume',initial).project.entry,project.entry);
  const op=s.ok('code').operation;
  before(s,op,green);
  s.write('order.js','new');
  const data=s.finish(null,{after:green});
  assert.equal(data.testComparison.comparable,true);
  assert.match(s.ok('status').decisionSummary.markdown,/新增失败 0/);
  s.ok('review-code');
  assert.equal(s.finish(report()).state,'code-pass');
  s.ok('done');
});
