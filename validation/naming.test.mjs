import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {sandbox,report} from './fixture.mjs';

const named=(title,text)=>['plan','--title',title,'--',text];
const read=file=>fs.readFileSync(file,'utf8');
const taskName=id=>id.replace(/^KN-\d{8}-/,'');
const demand='给订单列表增加按状态筛选，刷新后保留选择。\n兼容旧链接。';

test('首次摘要与原始需求分开保存，修订、跨轮和归档保持同一编号',ctx=>{
  const {ok,fail,dir,at,finish,doCode}=sandbox(ctx);
  fail(...named('缺少需求',''));
  fail('plan','--title','缺少需求');
  assert.ok(!fs.existsSync(at('.kn')));
  const {task,operation}=ok(...named('订单列表状态筛选',demand));
  assert.match(task,/^KN-\d{8}-订单列表状态筛选$/);
  assert.equal(operation.input,demand);
  assert.equal(path.basename(dir()),task);
  finish();
  assert.ok(read(path.join(dir(),'requirements.md')).includes(demand));
  ok('plan','增加日期范围');
  assert.equal(finish().task,task);
  assert.equal(doCode().task,task);
  ok('plan','增加导出');
  const next=finish();
  assert.equal(next.round,2);
  assert.equal(next.task,task);
  doCode();
  ok('review-code');
  finish(report());
  assert.equal(ok('done').released,task);
  assert.ok(read(path.join(dir(),'summary.md')).includes(task));
  assert.deepEqual(ok('status').tasks,[]);
  const again=ok(...named('订单列表状态筛选',demand));
  assert.equal(again.task,task+'-2');
});

test('可移植名称清理、长度限制、旧调用降级和敏感内容保护',ctx=>{
  const {ok,at}=sandbox(ctx);
  const cases=[
    [named('  CAD 三维 / 楼层 : 展示?*  ','显示楼层'),'CAD三维楼层展示'],
    [named('..\\Node.js<接口>|"回归"\u0007','检查接口'),'Node.js接口回归'],
    [named('甲'.repeat(23)+'𠀀乙','长标题'),'甲'.repeat(23)+'𠀀'],
    [named('  ','修复登录白屏'),'修复登录白屏'],
    [named('🌟///','优化Playwright验证'),'优化Playwright验证'],
    [named('task-management接口','优化后台'),'task-management接口'],
    [named('C:\\Users\\example\\demo','修复本地路径解析'),'修复本地路径解析'],
    [named('/Users/example/demo','修复资源加载'),'修复资源加载'],
    [['plan','增加API查询'],'增加API查询'],
    [named('更新凭据','调整接口 token=demo_secret_12345'),'更新凭据'],
    [named('api_key=demo_secret_12345','修复接口认证'),'修复接口认证'],
    [['plan','密码：demo_secret_12345'],'未命名任务'],
    [['plan','客户 user@example.com'],'未命名任务-2'],
    [['plan','***'],'未命名任务-3']
  ];
  for(const [args,expected] of cases){
    const {task}=ok(...args);
    assert.equal(taskName(task),expected);
    assert.ok(fs.existsSync(at('.kn','tasks',task,'task.json')));
    ok('pause');
  }
  assert.doesNotMatch(JSON.stringify(ok('status').tasks),/demo_secret|user@example/);
});

test('按创建时本地日历跨天，保留时间戳的 UTC 语义',()=>{
  const script="import {localDay} from './.agents/kn/scripts/naming.mjs';"+
    "console.log(localDay(new Date('2026-12-14T16:00:00Z')))";
  for(const [TZ,expected] of [['Asia/Singapore','20261215'],['UTC','20261214']]){
    const result=execFileSync(process.execPath,['--input-type=module','-e',script],
      {encoding:'utf8',env:{...process.env,TZ},cwd:new URL('../',import.meta.url)});
    assert.equal(result.trim(),expected);
  }
});

test('旧编码和新名称共存，按最近更新时间列出并可精确恢复',ctx=>{
  const {ok,at,finish,dir,bind,install}=sandbox(ctx);
  const old='KN-20200101-a1b2c3d4';
  ok('plan','历史项目');
  finish();
  ok('pause');
  const legacy=at('.kn','tasks',old);
  fs.renameSync(dir(),legacy);
  const file=path.join(legacy,'task.json');
  const record=JSON.parse(read(file));
  Object.assign(record,{id:old,title:'原有标题',updated:'2020-01-01T00:00:00.000Z'});
  fs.writeFileSync(file,JSON.stringify(record));
  const bytes=read(file);
  bind('second');
  install();
  const recent=ok(...named('CAD三维楼层展示','根据 CAD 图纸展示楼层'));
  ok('pause');
  const list=ok('status').tasks;
  assert.deepEqual(list.map(t=>t.id),[recent.task,old]);
  assert.equal(list[1].title,'原有标题');
  assert.equal(list[1].state,'planned');
  assert.equal(list[0].interrupted,true);
  assert.equal(read(file),bytes);
  assert.equal(ok('resume',old).plan,1);
  ok('pause');
  const restored=ok('resume',recent.task);
  assert.equal(restored.operation.input,recent.operation.input);
  assert.equal(finish().task,recent.task);
});

test('并行同名创建不覆盖，大小写差异和残留目录不重用',async ctx=>{
  const {concurrent,ok,bind,at}=sandbox(ctx);
  const results=await Promise.all(['A','B','C'].map(id=>concurrent(id,...named('API导出','生成报表'+id))));
  assert.deepEqual(results.map(r=>r.status),[0,0,0]);
  const ids=results.map(r=>r.reply.task).sort();
  assert.deepEqual(ids.map(taskName),['API导出','API导出-2','API导出-3']);
  for(const {id,reply} of results){
    bind(id);
    assert.equal(ok('status').task,reply.task);
    assert.equal(reply.operation.input,'生成报表'+id);
  }
  fs.mkdirSync(at('.kn','tasks',ids[0]+'-4'));
  bind('D');
  const last=ok(...named('api导出','再次导出'));
  assert.equal(taskName(last.task),'api导出-5');
});
