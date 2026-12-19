import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {manage} from '../../plugin/install.mjs';
import {root} from '../../.agents/kn/scripts/workspace.mjs';
import {simulated} from './simulated.mjs';
import './fixture.mjs';

// 最小插件输入与构建器解耦，避免用生成结果断言自身。
const names=['plan','review-plan','auto-plan','code','review-code','pause','resume','done','status'];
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
