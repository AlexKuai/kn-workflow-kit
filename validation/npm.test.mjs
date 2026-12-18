import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {buildBundles} from '../plugin/build.mjs';
import {root} from './skills.mjs';
import {isolatedNpm} from './npm-fixture.mjs';

function fixture(ctx){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kn npm 离线-'));
  ctx.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return {dir,...isolatedNpm(dir,{...process.env,CODEX_HOME:path.join(dir,'home')})};
}

test('离线 npm 包和单文件同版，不依赖安装脚本、网络或项目配置',ctx=>{
  const {dir,install,uninstall,kn,packageDir,bin}=fixture(ctx);
  const {file,tarball}=buildBundles(dir);
  assert.equal(path.basename(file),'kn-workflow-kit-1.0.1.mjs');
  assert.equal(path.basename(tarball),'kn-workflow-kit-1.0.1.tgz');
  install(tarball);
  const meta=JSON.parse(fs.readFileSync(path.join(packageDir,'package.json')));
  assert.equal(meta.private,true);
  assert.equal(meta.name,'kn-workflow-kit');
  assert.equal(meta.version,'1.0.1');
  assert.equal(meta.engines.node,'>=22');
  assert.equal(meta.bin.kn,'bin/kn.mjs');
  for(const key of ['scripts','dependencies','optionalDependencies','peerDependencies'])assert.equal(meta[key],undefined);
  assert.deepEqual(fs.readdirSync(packageDir).sort(),['LICENSE','README.md','bin','package.json']);
  assert.deepEqual(fs.readdirSync(path.join(packageDir,'bin')),['kn.mjs']);
  const guide=fs.readFileSync(path.join(packageDir,'README.md'),'utf8');
  assert.match(guide,/kn upgrade/);
  assert.doesNotMatch(guide,/https?:|\]\(\.agents/);
  const cli=fs.readFileSync(path.join(packageDir,'bin/kn.mjs'),'utf8');
  assert.ok(cli.startsWith('#!/usr/bin/env node\n'));
  assert.equal(cli.match(/main\('([^']+)'/)[1],fs.readFileSync(file,'utf8').match(/main\('([^']+)'/)[1]);
  assert.equal(kn('--version').trim(),'1.0.1');
  assert.match(kn('--help'),/kn install.*upgrade.*status.*uninstall/);
  assert.match(kn('invalid',false),/用法/);
  assert.ok(!fs.existsSync(path.join(dir,'home')));
  uninstall();
  assert.ok(!fs.existsSync(bin));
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
  assert.match(readme,/npm install -g --offline .\/kn-workflow-kit-1\.0\.1\.tgz\nkn install/);
  assert.match(readme,/npm install -g --offline .\/kn-workflow-kit-1\.0\.2\.tgz\nkn upgrade/);
  assert.match(readme,/kn uninstall\nnpm uninstall -g --offline kn-workflow-kit/);
  const primary=readme.split('## 备选安装方式')[0];
  assert.doesNotMatch(primary,/\$kn-/);
  for(const cmd of ['plan','auto-plan','review-plan','code','review-code','status','resume','pause','done'])
    assert.ok(primary.includes('| `$kn:'+cmd+'` |'),cmd);
  assert.ok(readme.includes('## 备选安装方式'));
});
