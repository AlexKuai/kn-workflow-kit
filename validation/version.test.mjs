import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {root} from './skills.mjs';

function source(ctx){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kn-zip-'));
  ctx.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  for(const item of ['README.md','LICENSE','plugin','.agents']){
    fs.cpSync(path.join(root,item),path.join(dir,item),{recursive:true});
  }
  return dir;
}

test('新增领域只加一份文档即可打包，非法内置文档中止构建，项目资料永远不打包',async ctx=>{
  const dir=source(ctx);
  const {packageFiles}=await import(pathToFileURL(path.join(dir,'plugin/build.mjs')).href);
  const filename=path.join(dir,'.agents/kn/domains/future-domain.md');
  const sample='# 新领域\n\n关键词：设备、离线\n\n## 适用范围\n设备同步\n\n## 需求完整性\n断网时如何保存记录？\n';
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  fs.writeFileSync(filename,sample);
  fs.mkdirSync(path.join(dir,'.kn/domains'),{recursive:true});
  fs.writeFileSync(path.join(dir,'.kn/domains/hidden.md'),sample+'本地私有资料');
  const files=packageFiles();
  assert.equal(files['kn/domains/future-domain.md'],sample);
  assert.doesNotMatch(JSON.stringify(files),/本地私有资料/);
  fs.writeFileSync(filename,'# 没有实际检查内容');
  assert.throws(()=>packageFiles(),/future-domain\.md/);
});

test('解压源码后无需 Git 或依赖，查询版本不构建，重复离线构建输出正确摘要',ctx=>{
  const cwd=source(ctx);
  const {version}=JSON.parse(fs.readFileSync(path.join(cwd,'.agents/kn/version.json')));
  const dir=path.join(cwd,'dist');
  const run=(...args)=>execFileSync(process.execPath,['plugin/build.mjs',...args],{
    cwd,encoding:'utf8',windowsHide:true,env:{...process.env,npm_config_cache:path.join(cwd,'cache'),
      npm_config_registry:'http://127.0.0.1:1/',npm_config_git:'no-such-git'}
  }).trim();
  assert.equal(run('--version'),version);
  assert.ok(!fs.existsSync(dir));
  const report=run();
  assert.ok(report.includes(version));
  assert.deepEqual(fs.readdirSync(dir).sort(),['kn-workflow-kit.mjs','kn-workflow-kit.tgz']);
  for(const file of fs.readdirSync(dir)){
    const hash=createHash('sha256').update(fs.readFileSync(path.join(dir,file))).digest('hex');
    assert.ok(report.includes(file) && report.includes(hash));
  }
  assert.equal(run(),report);
  assert.equal(run('--version'),version);
});

test('以 PR 基准为准只递增一档，检测漏升、降级、跳号和非法版本',async()=>{
  const {checkVersion}=await import('./version.mjs');
  const check=(next,changed=true)=>checkVersion('1.9.9',next,changed);
  for(const v of ['1.9.10','1.10.0','2.0.0'])assert.doesNotThrow(()=>check(v));
  assert.doesNotThrow(()=>check('1.9.9',false));
  assert.throws(()=>check('1.9.9'),/分发内容/);
  for(const v of ['1.9.8','1.9.11','1.10.1','2.0.1','3.0.0','1.09.10','1.10','2.0.0-rc1',null]){
    assert.throws(()=>check(v,false),/版本/);
  }
});

test('分发比较忽略版本本身和仓库专用说明，识别 npm 指南和随包手册变化',async ctx=>{
  const {compareDistributions}=await import('./version.mjs');
  const dir=source(ctx);
  const json=path.join(dir,'.agents/kn/version.json');
  const config=JSON.parse(fs.readFileSync(json));
  fs.writeFileSync(json,JSON.stringify({...config,version:'9.8.7'}));
  const readme=path.join(dir,'README.md');
  const original=fs.readFileSync(readme,'utf8');
  fs.appendFileSync(readme,'\n仅仓库使用的备注\n');
  assert.deepEqual(await compareDistributions(root,dir),[]);
  fs.writeFileSync(readme,original.replace('## 快速安装','## 快速安装补充'));
  assert.deepEqual(await compareDistributions(root,dir),['tarball']);
  fs.writeFileSync(readme,original);
  fs.appendFileSync(path.join(dir,'.agents/kn/用户手册.md'),'\n随包说明\n');
  assert.deepEqual(await compareDistributions(root,dir),['file','tarball']);
});
