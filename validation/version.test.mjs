import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {root} from './skills.mjs';
import {isolatedNpm} from './npm-fixture.mjs';

function source(ctx){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kn-zip-'));
  ctx.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  for(const item of ['README.md','LICENSE','plugin','.agents']){
    fs.cpSync(path.join(root,item),path.join(dir,item),{recursive:true});
  }
  return dir;
}

test('领域资料与核心构建解耦，新增、损坏和旧版残留均不进入产物',async ctx=>{
  const dir=source(ctx);
  const {packageFiles,buildBundles}=await import(pathToFileURL(path.join(dir,'plugin/build.mjs')).href);
  const bundles=()=>{
    const {file,tarball}=buildBundles(path.join(dir,'out'));
    return [file,tarball].map(f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
  };
  const before=bundles();
  const sample='# 新领域\n\n关键词：设备、离线\n\n## 适用范围\n设备同步\n\n## 需求完整性\n断网时如何保存记录？\n';
  for(const folder of ['kn-domains','.agents/kn/domains','.kn/domains','.kn/kn-domains']){
    fs.mkdirSync(path.join(dir,folder),{recursive:true});
    fs.writeFileSync(path.join(dir,folder,'future-domain.md'),sample+'本地私有资料');
  }
  const files=packageFiles();
  assert.ok(!Object.hasOwn(files,'kn/domains/future-domain.md'));
  assert.ok(!JSON.stringify(files).includes('本地私有资料'));
  assert.deepEqual(bundles(),before);
  fs.writeFileSync(path.join(dir,'kn-domains/future-domain.md'),'# 没有实际检查内容');
  assert.deepEqual(bundles(),before);
});

test('任务入口和领域查询可用，中文目录连续打包后只保留两份离线产物',async ctx=>{
  const cwd=source(ctx);
  const run=(...args)=>execFileSync(process.execPath,args,{cwd,encoding:'utf8',windowsHide:true,
    env:{...process.env,KN_SESSION_ID:'entry',CODEX_HOME:path.join(cwd,'home')}}).trim();
  const scripts='.agents/kn/scripts/';
  assert.equal(JSON.parse(run(scripts+'kn.mjs','status')).state,'idle');
  assert.deepEqual(JSON.parse(run(scripts+'domains.mjs','list')),{domains:[],warnings:[]});
  fs.mkdirSync(path.join(cwd,'.kn/kn-domains'),{recursive:true});
  fs.copyFileSync(path.join(root,'kn-domains/api.md'),path.join(cwd,'.kn/kn-domains/api.md'));
  assert.equal(JSON.parse(run(scripts+'domains.mjs','read','api')).domains[0].title,'API');
  const version=run('plugin/build.mjs','--version');
  const {buildBundles}=await import(pathToFileURL(path.join(cwd,'plugin/build.mjs')).href);
  const output=path.join(cwd,'中文 构建');
  buildBundles(output);
  const {file,tarball}=buildBundles(output);
  assert.equal(run(file,'--version'),version);
  assert.ok(fs.statSync(tarball).size>0);
  assert.deepEqual(fs.readdirSync(output).sort(),['kn-workflow-kit.mjs','kn-workflow-kit.tgz']);
});

test('低版本 Node 在写入前拦截构建、任务、领域查询及两种安装器，保留诊断命令',async ctx=>{
  const cwd=source(ctx);
  const home=path.join(cwd,'home');
  const {buildBundles,packageFiles}=await import(pathToFileURL(path.join(cwd,'plugin/build.mjs')).href);
  const {file,tarball}=buildBundles(path.join(cwd,'out'));
  const {install,packageDir}=isolatedNpm(cwd,process.env);
  install(tarball);
  const plugin=path.join(cwd,'plugin-copy');
  for(const [name,content] of Object.entries(packageFiles())){
    const dest=path.join(plugin,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,content);
  }
  for(const version of ['22.22.0','23.11.1']){
    // 只替换隔离子进程所见的版本，CI 无需安装已不支持的运行时。
    const preload='data:text/javascript,'+encodeURIComponent("Object.defineProperty(process.versions,'node',{value:'"+version+"'})");
    const run=(...args)=>spawnSync(process.execPath,['--import',preload,...args],{cwd,encoding:'utf8',windowsHide:true,
      env:{...process.env,KN_SESSION_ID:'old',CODEX_HOME:home,KN_CODEX_BIN:path.join(cwd,'no-codex')}});
    const reject=(...args)=>{
      const child=run(...args);
      assert.equal(child.status,1,args.join(' '));
      const message=child.stderr+child.stdout;
      assert.ok(message.includes(version),message);
      assert.match(message,/需要 Node\.js 24\.0\.0.*升级/);
      return child;
    };
    reject('plugin/build.mjs');
    assert.equal(run('plugin/build.mjs','--version').status,0);
    for(const base of ['.agents',plugin]){
      const scripts=path.join(base,'kn/scripts');
      assert.match(JSON.parse(reject(path.join(scripts,'kn.mjs'),'plan','新需求').stdout).error,/Node\.js/);
      reject(path.join(scripts,'domains.mjs'),'list');
    }
    for(const entry of [file,path.join(packageDir,'bin/kn.mjs')]){
      for(const action of ['--help','--version'])assert.equal(run(entry,action).status,0);
      reject(entry,'setup');
    }
    for(const name of ['dist','.kn','home'])assert.ok(!fs.existsSync(path.join(cwd,name)),name);
  }
});

test('提高临时副本的版本要求会同步改变构建门禁',ctx=>{
  const cwd=source(ctx);
  const config=path.join(cwd,'.agents/kn/version.json');
  const data=JSON.parse(fs.readFileSync(config));
  fs.writeFileSync(config,JSON.stringify({...data,node:'>=999'}));
  const result=spawnSync(process.execPath,['plugin/build.mjs'],{cwd,encoding:'utf8',windowsHide:true});
  assert.equal(result.status,1);
  assert.match(result.stderr,/999\.0\.0/);
  assert.ok(!fs.existsSync(path.join(cwd,'dist')));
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
