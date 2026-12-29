import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {buildBundles,packageFiles} from '../plugin/build.mjs';
import {pack} from '../plugin/npm.mjs';
import {root} from './skills.mjs';
import {isolatedNpm,nextPatch} from './npm-fixture.mjs';

const {version}=JSON.parse(fs.readFileSync(path.join(root,'.agents/kn/version.json')));
const nextVersion=nextPatch(version);

function checkGuidance(text,name){
  for(const hint of ['未安装，请执行 kn setup','插件版本较旧，请执行 kn setup','版本一致，可执行 kn setup 完整验证']){
    assert.ok(text.includes(hint),name+' 缺少提示 '+hint);
  }
  assert.doesNotMatch(text,/未安装，请执行 kn install|插件版本较旧，请执行 kn upgrade|若插件较旧，再执行 `kn upgrade`/,name);
}

function fixture(ctx){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kn npm 离线-'));
  ctx.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:4}));
  return {dir,...isolatedNpm(dir,{...process.env,CODEX_HOME:path.join(dir,'home')})};
}

test('离线 npm 包和单文件同版，不依赖安装脚本、网络或项目配置',ctx=>{
  const {dir,install,uninstall,kn,packageDir,bin}=fixture(ctx);
  const {file,tarball}=buildBundles(dir);
  assert.equal(path.basename(file),'kn-workflow-kit.mjs');
  assert.equal(path.basename(tarball),'kn-workflow-kit.tgz');
  install(tarball);
  const meta=JSON.parse(fs.readFileSync(path.join(packageDir,'package.json')));
  assert.equal(meta.private,true);
  assert.equal(meta.name,'kn-workflow-kit');
  assert.equal(meta.version,version);
  assert.equal(meta.engines.node,'>=24');
  assert.equal(meta.bin.kn,'bin/kn.mjs');
  for(const key of ['scripts','dependencies','optionalDependencies','peerDependencies'])assert.equal(meta[key],undefined);
  assert.deepEqual(fs.readdirSync(packageDir).sort(),['LICENSE','README.md','bin','package.json']);
  assert.deepEqual(fs.readdirSync(path.join(packageDir,'bin')),['kn.mjs']);
  const guide=fs.readFileSync(path.join(packageDir,'README.md'),'utf8');
  assert.match(guide,/^npm install -g --offline \.\/kn-workflow-kit\.tgz\nkn setup$/m);
  assert.match(guide,/可选.*--engine-strict/);
  assert.match(guide,/kn upgrade/);
  checkGuidance(guide,'npm 包说明');
  assert.doesNotMatch(guide,/https?:|\]\(\.agents/);
  const cli=fs.readFileSync(path.join(packageDir,'bin/kn.mjs'),'utf8');
  assert.ok(cli.startsWith('#!/usr/bin/env node\n'));
  assert.equal(cli.match(/main\('([^']+)'/)[1],fs.readFileSync(file,'utf8').match(/main\('([^']+)'/)[1]);
  assert.equal(kn('--version').trim(),version);
  const help=kn('--help');
  assert.match(help,/kn setup.*install.*upgrade.*status.*uninstall/);
  assert.match(help,/setup +自动.*推荐[\s\S]*install +手动[\s\S]*upgrade +手动/);
  assert.match(kn('invalid',false),/用法/);
  assert.ok(!fs.existsSync(path.join(dir,'home')));
  uninstall();
  assert.ok(!fs.existsSync(bin));
});

test('npm 可选严格检查在升级前拒绝不兼容包，常规安装沿用 npm 默认行为',ctx=>{
  const {dir,install,kn,packageDir}=fixture(ctx);
  install(buildBundles(dir).tarball);
  const future=pack(dir,nextVersion,'>=999','','MIT','测试');
  assert.throws(()=>install(future,{strict:true}),/EBADENGINE/);
  assert.equal(kn('--version').trim(),version);
  install(future);
  assert.equal(JSON.parse(fs.readFileSync(path.join(packageDir,'package.json'))).version,nextVersion);
});

test('全局已有同名外部命令时 npm 拒绝覆盖',ctx=>{
  const {dir,install,bin}=fixture(ctx);
  const {tarball}=buildBundles(dir);
  fs.mkdirSync(path.dirname(bin),{recursive:true});
  fs.writeFileSync(bin,'external CLI');
  assert.throws(()=>install(tarball),/EEXIST|already exists/);
  assert.equal(fs.readFileSync(bin,'utf8'),'external CLI');
});

test('README 主示例和命令表以插件为主，安装和卸载顺序明确',()=>{
  const readme=fs.readFileSync(path.join(root,'README.md'),'utf8').replaceAll('\r','');
  assert.match(readme,/kn uninstall\nnpm uninstall -g --offline kn-workflow-kit/);
  const primary=readme.split('## 备选安装方式')[0];
  assert.doesNotMatch(primary,/\$kn-/);
  for(const cmd of ['explore','plan','auto-plan','auto-code','review-plan','code','review-code','status','resume','pause','done'])
    assert.ok(primary.includes('| `$kn:'+cmd+'` |'),cmd);
  assert.ok(readme.includes('## 备选安装方式'));
});

test('README 和两版手册优先使用 setup，保留手动管理与客户端验收说明',()=>{
  const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r','');
  const docs=[
    ['README',read('README.md'),'## 构建与打包'],
    ['独立技能手册',read('.agents/kn/用户手册.md'),'### 3.4 从源码自行打包'],
    ['插件手册',packageFiles()['kn/用户手册.md'],'### 3.4 从源码自行打包']
  ];
  for(const [name,doc,heading] of docs){
    checkGuidance(doc,name);
    const [intro,rest]=doc.split(heading+'\n');
    const section=rest?.split(/^##+ /m)[0];
    assert.ok(section,name+' 缺少 '+heading);
    assert.match(section,/^node plugin\/build\.mjs$/m,name);
    for(const item of ['.agents/kn/version.json','dist/','kn-workflow-kit.tgz','kn-workflow-kit.mjs','SHA-256']){
      assert.ok(section.includes(item),name+' 缺少 '+item);
    }
    assert.match(section,/^node plugin\/build\.mjs --version$/m,name);
    assert.ok(doc.includes('node kn-workflow-kit.mjs --version'),name);
    assert.ok(doc.includes('kn --version'),name);
    assert.doesNotMatch(doc,/kn-workflow-kit-\d+\.\d+\.\d+\.(?:tgz|mjs)/,name);
    if(name!=='README'){
      assert.match(section,/```mermaid\nflowchart/,name);
      for(const command of ['Get-FileHash -Algorithm SHA256 -LiteralPath','sha256sum','shasum -a 256']){
        assert.ok(section.includes(command+' ./kn-workflow-kit.tgz'),name+' 缺少 '+command);
      }
    }
    assert.match(intro,/^npm install -g --offline \.\/kn-workflow-kit\.tgz\nkn setup$/m,name);
    assert.match(doc,/^node plugin\/build\.mjs\nnpm install -g --offline \.\/dist\/kn-workflow-kit\.tgz\nkn setup$/m,name);
    assert.match(intro,/可选.*--engine-strict/,name);
    assert.match(doc,/Node\.js 24\.0\.0/);
    assert.match(doc,/EBADENGINE/);
    assert.ok(doc.includes('node kn-workflow-kit.mjs setup'),name);
    for(const term of ['kn install','kn upgrade','kn status','技能文件 11/11','Codex 技能发现 11/11','安装成功','升级成功','验证通过','技能发现未通过']){
      assert.ok(doc.includes(term),name+' 缺少 '+term);
    }
    if(name==='README'){
      assert.match(intro,/```mermaid\nflowchart/);
    }else{
      const chapter=doc.split('### 3.5 ')[1]?.split('## 4 五分钟上手')[0];
      assert.ok(chapter?.includes('### 3.6 ') && chapter.includes('### 3.7 '),name);
      for(const term of ['已停用','缓存校验失败','拒绝降级','退出码','桌面端']){
        assert.ok(chapter.includes(term),name+' 缺少 '+term);
      }
      for(const key of ['explore','plan','auto-plan','auto-code','review-plan','code','review-code','status','pause','resume','done']){
        assert.ok(chapter.split('### 3.7 ')[1].includes('$kn:'+key),key);
      }
    }
  }
});

test('同一路径替换离线包后 npm 读取新版，构建失败保留原产物',ctx=>{
  const {dir,kn,install,uninstall}=fixture(ctx);
  const old=buildBundles(dir);
  install(old.tarball);
  assert.equal(kn('--version').trim(),version);
  const current=buildBundles(dir,nextVersion);
  assert.deepEqual(current,old);
  install(current.tarball);
  assert.equal(kn('--version').trim(),nextVersion);
  uninstall();

  const saved=Object.values(current).map(f=>fs.readFileSync(f));
  const rename=fs.renameSync;
  let rejected=false;
  ctx.mock.method(fs,'renameSync',(from,to)=>{
    if(to===current.tarball && !rejected){
      rejected=true;
      throw Error('模拟目标被占用');
    }
    return rename(from,to);
  });
  assert.throws(()=>buildBundles(dir,'9.8.7'),/模拟目标被占用/);
  assert.deepEqual(Object.values(current).map(f=>fs.readFileSync(f)),saved);
});
