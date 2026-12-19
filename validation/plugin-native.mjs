// 用隔离用户目录和本地 Codex 原生二进制运行插件生命周期。无推理、无下载。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {isolatedNpm} from './npm-fixture.mjs';
import {build,buildBundles} from '../plugin/build.mjs';
import {expected,root} from './skills.mjs';
import {codex} from './codex.mjs';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kn-plugin-'));
const home=path.join(tmp,'离线 安装'),cwd=path.join(tmp,'sample');
fs.mkdirSync(cwd);
const env={...process.env,HOME:tmp,USERPROFILE:tmp,CODEX_HOME:home,KN_CODEX_BIN:codex,
  HTTPS_PROXY:'http://127.0.0.1:1',HTTP_PROXY:'http://127.0.0.1:1',NO_PROXY:''};
if(codex==='codex')delete env.KN_CODEX_BIN;
for(const key of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_THREAD_ID','CODEX_SESSION_ID'])delete env[key];
function run(args,ok=true){
  const r=spawnSync(process.execPath,args,{env,cwd,encoding:'utf8',windowsHide:true,timeout:90000});
  assert.equal(r.status,ok?0:1,[r.error,r.stdout,r.stderr].join('\n'));
  return ok?r.stdout:r.stderr;
}
try{
  const {version}=JSON.parse(fs.readFileSync(path.join(root,'.agents/kn/version.json')));
  const [major,minor,patch]=version.split('.');
  const nextVersion=[major,minor,Number(patch)+1].join('.');
  const {file,tarball}=buildBundles(path.join(tmp,'current'));
  const {file:upgrade,tarball:nextTarball}=buildBundles(path.join(tmp,'next'),nextVersion);
  assert.equal(run([file,'--version']).trim(),version);
  assert.match(run([file,'status']),/未安装/);
  const first=run([file,'setup']);
  assert.match(first,/KN 单文件安装器[\s\S]*Codex 技能发现 9\/9[\s\S]*安装成功/);
  assert.match(run([file,'setup']),/无需更新[\s\S]*验证通过/);
  assert.match(run([file,'install']),/已启用/);
  const installed=()=>JSON.parse(fs.readFileSync(path.join(home,'kn-workflow-kit/.kn-install.json')));
  const old=installed();
  assert.match(run([upgrade,'setup']),/Codex 技能发现 9\/9[\s\S]*升级成功/);
  assert.match(run([file,'setup'],false),/拒绝降级/);
  assert.match(run([file,'upgrade'],false),/拒绝降级/);
  const current=installed();
  assert.notEqual(current.installedPath,old.installedPath);
  assert.equal(current.version,nextVersion);
  assert.ok(run([file,'status']).includes('插件版本 '+nextVersion));
  const discovery=run([path.resolve('validation/discovery.mjs'),'--plugin',current.installedPath]);
  console.log(discovery);
  for(const n of expected)assert.ok(discovery.includes('kn:'+n.slice(3)));
  env.KN_SESSION_ID='native-check';
  const script=path.join(current.installedPath,'kn/scripts/kn.mjs');
  const plan=JSON.parse(run([script,'auto-plan','演示需求']));
  assert.equal(plan.operation.action,'plan');
  assert.equal(plan.next[0].command,'$kn:resume');
  const task=path.join(cwd,'.kn/tasks',plan.task,'task.json');
  const before=fs.readFileSync(task);
  assert.match(run([file,'uninstall']),/已卸载/);
  assert.equal(fs.existsSync(current.installedPath),false);
  assert.deepEqual(fs.readFileSync(task),before);
  assert.match(run([file,'status']),/未安装/);
  console.log('本地插件安装、重复安装、升级、降级拦截、技能发现、任务隔离和卸载验证通过');
  // 本地可传入原版安装包，CI 用隔离目录构建相同任务格式的历史版本。
  const legacy=process.argv[2]?path.resolve(process.argv[2]):build(path.join(tmp,'single'),'1.0.0');
  const previous=process.argv[3]?path.resolve(process.argv[3]):buildBundles(path.join(tmp,'npm'),'1.0.1').tarball;
  const stable=process.argv[4]?path.resolve(process.argv[4]):buildBundles(path.join(tmp,'stable'),'1.0.2').tarball;
  const {install,uninstall,kn,bin}=isolatedNpm(tmp,env);
  for(const from of ['1.0.0','1.0.1','1.0.2']){
    if(from==='1.0.0')run([legacy,'install']);
    else{
      install(from==='1.0.1'?previous:stable);
      kn('install');
    }
    assert.equal(installed().version,from);
    const legacyScript=path.join(installed().installedPath,'kn/scripts/kn.mjs');
    env.KN_SESSION_ID='legacy-'+from;
    const original=JSON.parse(run([legacyScript,'auto-plan','升级前需求']));
    const legacyTask=path.join(cwd,'.kn/tasks',original.task,'task.json');
    const paused=JSON.parse(run([legacyScript,'pause']));
    assert.equal(paused.released,original.task);
    const checkpoint=fs.readFileSync(legacyTask);
    install(tarball);
    assert.equal(kn('--version').trim(),version);
    const status=kn('status');
    assert.ok(status.includes('KN CLI '+version) && status.includes('插件版本 '+from));
    assert.match(status,/Codex CLI .+\d[\s\S]+kn upgrade/);
    assert.match(kn('install',false),/kn upgrade/);
    const summary=kn('setup');
    assert.ok(summary.includes(from+' → '+version));
    assert.match(summary,/技能文件 9\/9[\s\S]*Codex 技能发现 9\/9[\s\S]*升级成功/);
    assert.equal(installed().version,version);
    assert.deepEqual(fs.readFileSync(legacyTask),checkpoint);
    const upgradedScript=path.join(installed().installedPath,'kn/scripts/kn.mjs');
    const resumed=JSON.parse(run([upgradedScript,'resume',original.task]));
    assert.equal(resumed.task,original.task);
    assert.equal(resumed.autoPlan.id,original.autoPlan.id);
    const saved=fs.readFileSync(legacyTask);
    assert.match(kn('uninstall'),/已卸载/);
    uninstall();
    assert.deepEqual(fs.readFileSync(legacyTask),saved);
    console.log(from+' → '+version+' 升级、任务恢复和卸载通过');
  }
  install(tarball);
  assert.match(kn('setup'),/Codex 技能发现 9\/9[\s\S]*安装成功/);
  assert.match(kn('setup'),/无需更新[\s\S]*验证通过/);
  uninstall();
  assert.ok(!fs.existsSync(bin));
  assert.equal(installed().version,version);
  install(tarball);
  assert.match(kn('status'),/版本一致/);
  assert.match(kn('install'),/已启用.*9\/9/);
  fs.copyFileSync(nextTarball,tarball);
  install(tarball);
  assert.equal(kn('--version').trim(),nextVersion);
  assert.match(kn('status'),/kn upgrade/);
  assert.match(kn('upgrade'),/已启用.*9\/9/);
  assert.equal(installed().version,nextVersion);
  assert.match(kn('uninstall'),/已卸载/);
  assert.match(kn('status'),/未安装.*kn install/);
  assert.match(kn('install'),/已启用.*9\/9/);
  assert.equal(installed().version,nextVersion);
  assert.match(kn('install'),/已启用/);
  run([path.resolve('validation/discovery.mjs'),'--plugin',installed().installedPath]);
  assert.match(kn('uninstall'),/已卸载/);
  uninstall();
  assert.ok(!fs.existsSync(bin));
  assert.ok(!fs.existsSync(path.join(home,'kn-workflow-kit')));
  assert.deepEqual(fs.readFileSync(task),before);
  console.log('离线 npm 安装、单文件迁移、任务恢复、重装 CLI、升级和完整卸载通过');
}finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4});}
