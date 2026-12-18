// 用隔离用户目录和本地 Codex 原生二进制运行插件生命周期。无推理、无下载。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {build} from '../plugin/build.mjs';
import {expected} from './skills.mjs';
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
  const file=build(tmp),upgrade=build(tmp,'2.0.0');
  assert.match(run([file,'status']),/未安装/);
  assert.match(run([file,'install']),/已启用.*9\/9/);
  assert.match(run([file,'install']),/已启用/);
  const installed=()=>JSON.parse(fs.readFileSync(path.join(home,'kn-workflow-kit/.kn-install.json')));
  const old=installed();
  assert.match(run([upgrade,'upgrade']),/2\.0\.0.*9\/9/);
  assert.match(run([file,'upgrade'],false),/拒绝降级/);
  const current=installed();
  assert.notEqual(current.installedPath,old.installedPath);
  assert.match(run([file,'status']),/2\.0\.0/);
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
}finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4});}
