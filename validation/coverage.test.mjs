import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createSuite} from './unit.mjs';
import {evaluate,formatReport} from './coverage-report.mjs';

const core=['rules','auto-plan','auto-code','convergence','code-convergence','panel','verification','explore'];
function sample(){
  const files=core.map(name=>({
    path:'.agents/kn/scripts/'+name+'.mjs',lines:[{line:1,count:1},{line:2,count:0}],
    totalLineCount:100,coveredLineCount:90,totalFunctionCount:100,coveredFunctionCount:95,
    totalBranchCount:100,coveredBranchCount:85
  }));
  return {files,passed:12,failed:0,skipped:0,missing:[]};
}

test('八个核心模块按实际数量加权，门槛允许相等，辅助模块不参与合计',()=>{
  const input=sample();
  input.files.push({...input.files[0],path:'plugin/install.mjs',coveredLineCount:20});
  const report=evaluate(input);
  assert.deepEqual(report.errors,[]);
  assert.match(formatReport(report),/install\.mjs.*20\.00%/);
  assert.match(formatReport(report),/rules\.mjs.*90\.00%.*95\.00%.*85\.00%.*2/);
  for(const key of ['Line','Function','Branch']){
    const changed=sample();
    changed.files[0]['total'+key+'Count']=10000;
    changed.files[0]['covered'+key+'Count']=changed.files[0]['covered'+key+'Count']*100-1;
    changed.files[1]['covered'+key+'Count']++;
    assert.deepEqual(evaluate(changed).errors,[]);
    changed.files[0]['covered'+key+'Count']--;
    assert.ok(evaluate(changed).errors.length,key);
  }
});

test('空采样、缺失或重复模块、错误路径、异常计数和未执行的关键用例不能通过',()=>{
  for(const mutate of [
    s=>s.files=[],s=>s.files.pop(),s=>s.files.push(s.files[0]),
    s=>s.files[0].path='other/rules.mjs',s=>s.files[0].totalLineCount=0,
    s=>s.files[0].coveredBranchCount=101,s=>s.files[0].coveredFunctionCount=NaN,
    s=>s.passed=0,s=>s.failed++,s=>s.skipped++,s=>s.missing=['状态矩阵']
  ]){
    const input=sample();
    mutate(input);
    assert.ok(evaluate(input).errors.length,String(mutate));
  }
});

test('隔离副本移除关键测试、漏采模块、空套件或仅载入脚本时，命令和摘要都明确失败',ctx=>{
  const {dir,entry,cleanup}=createSuite();
  ctx.after(cleanup);
  for(const file of ['coverage.mjs','coverage-report.mjs','unit.mjs']){
    fs.copyFileSync(new URL(file,import.meta.url),path.join(dir,'validation',file));
  }
  const summary=path.join(dir,'summary.md');
  const source=fs.readFileSync(entry,'utf8');
  const imports=core.map(name=>"import '../../.agents/kn/scripts/"+name+".mjs';");
  for(const [content,reason] of [
    [source.replace("import './rules.mjs';",''),'缺少关键用例 权限'],
    ["import './rules.mjs';",'auto-plan.mjs 缺少或重复采样'],
    ['', '单元测试未全部执行并通过'],
    [imports.join('\n'),'P0 行覆盖率低于 90%']
  ]){
    fs.writeFileSync(entry,content);
    fs.writeFileSync(summary,'');
    const run=spawnSync(process.execPath,['validation/coverage.mjs'],{cwd:dir,encoding:'utf8',
      env:{...process.env,GITHUB_STEP_SUMMARY:summary},windowsHide:true});
    assert.equal(run.status,1,run.error?.message||run.stderr||run.stdout);
    assert.ok(run.stdout.includes(reason),run.stdout);
    assert.ok(fs.readFileSync(summary,'utf8').includes(reason),reason);
  }
});
