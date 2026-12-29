import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {manage} from '../../plugin/install.mjs';
import {root} from '../../.agents/kn/scripts/workspace.mjs';
import {simulated} from './simulated.mjs';
import './fixture.mjs';

// 最小插件输入与构建器解耦，避免用生成结果断言自身。
const names=['explore','plan','review-plan','auto-plan','code','review-code','pause','resume','done','status'];
function files(version){
  return {'.codex-plugin/plugin.json':JSON.stringify({version}),
    ...Object.fromEntries(names.map(name=>['skills/'+name+'/SKILL.md',name]))};
}
function manager(ctx){
  const home=fs.mkdtempSync(path.join(root,'home-'));
  ctx.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const cli=simulated(home);
  const installed=()=>cli('list').installed[0];
  cli.skills=()=>({skills:names.map(name=>({name:'kn:'+name,scope:'user',enabled:true,
    path:path.join(installed().installedPath,'skills',name,'SKILL.md')}))});
  return {home,cli,installed,run:(action,v)=>manage(home,cli,action,files(v))};
}

test('中文目录连续升级、卸载后不残留备份或插件源，保留同目录其他文件',ctx=>{
  const {home}=manager(ctx);
  const folder=path.join(home,'离线 安装');
  fs.mkdirSync(folder);
  const keep=path.join(folder,'个人设置');
  fs.writeFileSync(keep,'保留');
  const cli=simulated(folder);
  const run=(action,v)=>manage(folder,cli,action,files(v));
  run('install','1.4.1');
  for(const version of ['2.0.0','2.0.1']){
    run('upgrade',version);
    assert.ok(!fs.existsSync(path.join(folder,'kn-workflow-kit.previous')));
  }
  run('uninstall','2.0.1');
  assert.ok(!fs.existsSync(path.join(folder,'kn-workflow-kit')));
  assert.equal(fs.readFileSync(keep,'utf8'),'保留');
});

test('允许从 1.1.4 的九技能安装升级，1.2.0 缺少探索时拒绝激活并回滚',async ctx=>{
  const {home,cli,run,installed}=manager(ctx);
  const legacy=version=>{
    const bundle=files(version);
    delete bundle['skills/explore/SKILL.md'];
    return bundle;
  };
  assert.match(manage(home,cli,'install',legacy('1.1.4')),/9\/9/);
  assert.match(run('status','1.2.0'),/版本较旧/);
  assert.throws(()=>manage(home,cli,'upgrade',legacy('1.2.0')),/插件技能不完整.*已恢复/);
  assert.equal(installed().version,'1.1.4');
  assert.match(await run('setup','1.2.0'),/10\/10[\s\S]*升级成功/);
});

test('status 只查状态，未安装、旧版和同版均引导 setup，拒绝把新插件降级',ctx=>{
  const {home,cli,run,installed}=manager(ctx);
  const query=(...args)=>{
    assert.ok(args[0]==='list' || args.join(' ')==='marketplace list');
    return cli(...args);
  };
  query.skills=()=>assert.fail('状态查询不能启动技能发现');
  const status=(v,command)=>manage(home,query,'status',files(v),command);
  assert.equal(status('1.1.1'),'KN Workflow Kit · 未安装，请执行 kn setup');
  assert.deepEqual(fs.readdirSync(home),[]);
  assert.throws(()=>run('upgrade','1.1.1'),/尚未安装，请执行 kn setup$/);
  run('install','1.1.0');
  const before=structuredClone(installed());
  assert.match(status('1.1.1'),/插件版本较旧，请执行 kn setup$/);
  assert.match(status('1.1.0'),/版本一致，可执行 kn setup 完整验证$/);
  assert.match(status('1.1.0','node local.mjs'),/可执行 node local\.mjs setup 完整验证$/);
  assert.throws(()=>run('install','1.1.1'),/已经安装，请执行 kn setup$/);
  assert.match(status('1.0.2'),/插件版本较新，请换用相同或更高版本的管理工具$/);
  assert.doesNotMatch(status('1.0.2'),/setup/);
  assert.deepEqual(installed(),before);
});

test('停用、备份残留或市场注册缺失时先排查，状态查询不引导无效的直接安装',ctx=>{
  const {home,cli,run,installed}=manager(ctx);
  run('install','1.1.0');
  installed().enabled=false;
  for(const version of ['1.1.0','1.1.1']){
    assert.match(run('status',version),/已停用[\s\S]*请先在 Codex 中启用插件，再执行 kn setup$/);
  }
  assert.doesNotMatch(run('status','1.0.2'),/setup/);
  assert.equal(installed().enabled,false);
  installed().enabled=true;
  const backup=path.join(home,'kn-workflow-kit.previous');
  fs.mkdirSync(backup);
  assert.match(run('status','1.1.1'),/请先检查 .*kn-workflow-kit\.previous$/);
  fs.rmdirSync(backup);
  cli('marketplace','remove');
  assert.match(run('status','1.1.1'),/注册缺失，请核对 Codex 安装记录$/);
});

test('未安装时只允许安装，版本号按整数比较，跨十位与大版本不按字符串排序',async ctx=>{
  const {run,installed}=manager(ctx);
  assert.throws(()=>run('upgrade','1.0.0'),/尚未安装/);
  for(const v of ['1.2','01.0.2','1.2.3-beta','-1.0.0'])assert.throws(()=>run('setup',v),/无法识别版本/);
  assert.equal(installed(),undefined);
  assert.match(await run('setup','1.9.99'),/安装成功/);
  assert.match(run('status','1.10.0'),/版本较旧/);
  assert.match(await run('setup','1.10.0'),/升级成功/);
  assert.match(run('status','1.9.99'),/版本较新/);
  assert.match(await run('setup','1.10.0'),/验证通过/);
  assert.throws(()=>run('setup','1.9.100'),/拒绝降级/);
  assert.match(await run('setup','2.0.0'),/升级成功/);
  assert.equal(installed().version,'2.0.0');
  assert.match(run('uninstall','2.0.0'),/已卸载/);
  assert.match(run('uninstall','2.0.0'),/未安装/);
});

test('激活返回错误版本时恢复旧版并允许再次升级，注册丢失时拒绝自动覆盖',async ctx=>{
  const {home,cli,run,installed}=manager(ctx);
  run('install','1.0.1');
  function wrong(...args){
    const result=cli(...args);
    return result.version==='1.0.2'?{...result,version:'9.9.9'}:result;
  }
  assert.throws(()=>manage(home,wrong,'setup',files('1.0.2')),/错误的插件或版本.*已恢复 1\.0\.1/);
  assert.equal(installed().version,'1.0.1');
  assert.match(await run('setup','1.0.2'),/升级成功/);
  cli('marketplace','remove');
  assert.throws(()=>run('setup','1.0.3'),/注册缺失/);
  assert.equal(installed().version,'1.0.2');
});

test('从 2.4.1 十技能升级到 2.5.0，缺少自动实现时保留旧安装',ctx=>{
  const {home,cli,run,installed}=manager(ctx);
  assert.match(run('install','2.4.1'),/10\/10/);
  assert.throws(()=>run('upgrade','2.5.0'),/插件技能不完整.*已恢复/);
  assert.equal(installed().version,'2.4.1');
  const next={...files('2.5.0'),'skills/auto-code/SKILL.md':'auto-code'};
  assert.match(manage(home,cli,'upgrade',next),/11\/11/);
});
