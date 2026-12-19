import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {expected,root} from './skills.mjs';
import {report,issue,sandbox} from './fixture.mjs';
import {build,packageFiles} from '../plugin/build.mjs';
import {manage} from '../plugin/install.mjs';

const names=expected.map(s=>s.slice(3));
function temp(ctx){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'KN 离线-'));
  ctx.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
}

test('插件带有本地清单、九条命令、协议、许可和插件版手册',()=>{
  const files=packageFiles();
  const meta=JSON.parse(files['.codex-plugin/plugin.json']);
  assert.equal(meta.name,'kn');
  const {version}=JSON.parse(fs.readFileSync(path.join(root,'.agents/kn/version.json')));
  assert.equal(meta.version,version);
  assert.equal(JSON.parse(files['kn/version.json']).version,version);
  assert.ok(files['kn/用户手册.md'].includes('kn-workflow-kit.tgz'));
  assert.ok(files['kn/用户手册.md'].includes('kn-workflow-kit.mjs'));
  assert.deepEqual(Object.keys(files).filter(p=>p.endsWith('SKILL.md')).sort(),names.map(n=>'skills/'+n+'/SKILL.md'));
  for(const name of names){
    const base='skills/'+name+'/';
    assert.ok(files[base+'SKILL.md'].includes('\nname: '+name+'\n'));
    assert.ok(files[base+'agents/openai.yaml'].includes('"$kn:'+name));
    assert.ok(files['kn/用户手册.md'].includes('$kn:'+name));
  }
  for(const [file,content] of Object.entries(files)){
    assert.doesNotMatch(file,/^\.kn\/|^\.git\/|^validation\//);
    if(file!=='kn/用户手册.md' && /\.(md|yaml)$/.test(file))assert.doesNotMatch(content,/\$kn-|\.agents\/kn\/scripts|向上定位本技能/,file);
    if(file.endsWith('.md'))for(const [,target] of content.matchAll(/\]\(([^)\s#]+)/g)){
      if(!target.includes('://'))assert.ok(files[path.posix.join(path.posix.dirname(file),target)],file+' '+target);
    }
  }
  assert.ok(files['kn/LICENSE']);
  assert.equal(Object.keys(files).filter(f=>f.endsWith('.txt')).length,4);
});

test('离线单文件可复现，损坏的资源在写入前拒绝',ctx=>{
  const tmp=temp(ctx);
  const file=build(tmp);
  const source=fs.readFileSync(file,'utf8');
  assert.equal(fs.readFileSync(build(tmp),'utf8'),source);
  const home=path.join(tmp,'home');
  const cli=arg=>spawnSync(process.execPath,[file,arg],{cwd:tmp,encoding:'utf8',env:{...process.env,CODEX_HOME:home,PATH:''}});
  assert.match(cli('--help').stdout,/install.*upgrade.*status.*uninstall/);
  assert.equal(cli('wrong').status,1);
  fs.writeFileSync(file,source.replace("main('","main('X"));
  assert.match(cli('install').stderr,/完整性/);
  assert.equal(fs.existsSync(home),false);
});

test('工作区隔离，旧任务能由插件接续，缓存不写入工作资料',ctx=>{
  const one=sandbox(ctx),two=temp(ctx),plugin=temp(ctx);
  const task=one.doPlan().task;
  one.ok('pause');
  for(const [file,body] of Object.entries(packageFiles())){
    const target=path.join(plugin,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,body);
  }
  function call(cwd,...args){
    const r=spawnSync(process.execPath,[path.join(plugin,'kn/scripts/kn.mjs'),...args],{
      cwd,encoding:'utf8',env:{KN_SESSION_ID:'two',PATH:'',SystemRoot:process.env.SystemRoot}});
    assert.equal(r.status,0,r.stdout+r.stderr);
    return JSON.parse(r.stdout);
  }
  const resumed=call(one.at(),'resume',task);
  assert.equal(resumed.plan,1);
  assert.equal(resumed.next[0].command,'$kn:review-plan');
  assert.ok(resumed.next.every(n=>n.command.startsWith('$kn:')));
  assert.equal(call(two,'status').task,null);
  const auto=call(two,'auto-plan','第二个需求');
  assert.equal(auto.operation.action,'plan');
  assert.ok(fs.existsSync(path.join(two,'.kn/tasks',auto.task,'task.json')));
  assert.equal(call(one.at(),'status').task,task);
  assert.equal(fs.existsSync(path.join(plugin,'.kn')),false);
  const s=sandbox(ctx,plugin);
  s.ok('auto-plan','精确加倍');
  s.finish();
  s.finish(report([issue('P1')]));
  s.finish(undefined,{handled:{F1:'使用 BigInt'},revisions:{F1:{kind:'technical'}}});
  const ready=s.finish(report([],{resolved:{F1:'满足精度'}}));
  assert.equal(ready.next[0].command,'$kn:code');
  assert.equal(ready.autoPlan.reviews,2);
  assert.equal(ready.code,0);
  assert.equal(s.doCode().next[0].command,'$kn:review-code');
  s.ok('review-code');
  assert.equal(s.finish(report()).next[0].command,'$kn:done');
  s.ok('done');
  assert.equal(fs.existsSync(s.at('.agents')),false);
});

function simulated(home){
  let market,installed;
  return (...args)=>{
    if(args[0]==='marketplace'){
      if(args[1]==='list')return {marketplaces:market?[{name:'kn-local',root:market}]:[]};
      if(args[1]==='remove'){market=undefined;return {};}
      market=args[2];
      return {marketplaceName:'kn-local',installedRoot:market};
    }
    if(args[0]==='list')return {installed:installed?[installed]:[]};
    if(args[0]==='remove'){installed=undefined;return {};}
    assert.deepEqual(args,['add','kn@kn-local']);
    const source=path.join(market,'plugins/kn');
    const {version}=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json')));
    const installedPath=path.join(home,'cache',version);
    fs.mkdirSync(installedPath,{recursive:true});
    for(const file of fs.readdirSync(source,{recursive:true})){
      if(fs.statSync(path.join(source,file)).isDirectory())continue;
      fs.mkdirSync(path.dirname(path.join(installedPath,file)),{recursive:true});
      fs.copyFileSync(path.join(source,file),path.join(installedPath,file));
    }
    installed={pluginId:'kn@kn-local',installedPath,version,enabled:true,installed:true,source:{source:'local',path:source}};
    return installed;
  };
}

test('升级后安装缓存损坏时回退并重新验证上一版，随后可重试',ctx=>{
  const home=temp(ctx),cli=simulated(home);
  const v1=packageFiles('1.0.0'),v2=packageFiles('1.0.1');
  assert.throws(()=>manage(home,cli,'upgrade',v2),/先运行 kn install/);
  manage(home,cli,'install',v1);
  assert.throws(()=>manage(home,cli,'install',v2),/upgrade/);
  const damaged=(...args)=>{
    const result=cli(...args);
    if(result.version==='1.0.1')fs.appendFileSync(path.join(result.installedPath,'skills/plan/SKILL.md'),'损坏');
    return result;
  };
  assert.throws(()=>manage(home,damaged,'upgrade',v2),/缓存校验失败.*已恢复 1\.0\.0/);
  assert.match(manage(home,cli,'status',v2),/1\.0\.0.*kn upgrade/);
  assert.match(manage(home,cli,'upgrade',v2),/1\.0\.1/);
  assert.throws(()=>manage(home,cli,'install',v1),/拒绝降级/);
});

test('保留同名外部市场、非受管目录和用户额外文件，拒绝路径越界',ctx=>{
  const home=temp(ctx),cli=simulated(home),files=packageFiles();
  assert.throws(()=>manage(home,()=>({marketplaces:[{name:'kn-local',root:home}]}),'install',files),/其他 kn-local/);
  assert.throws(()=>manage(home,cli,'install',{...files,'../outside':'x'}),/非法资源路径/);
  const dir=path.join(home,'kn-workflow-kit');
  const extra=path.join(dir,'other.txt');
  manage(home,cli,'install',files);
  fs.writeFileSync(extra,'保留');
  assert.throws(()=>manage(home,cli,'uninstall'),/额外文件/);
  fs.unlinkSync(path.join(dir,'.kn-install.json'));
  assert.throws(()=>manage(home,cli,'install',files),/不属于 KN/);
  assert.equal(fs.readFileSync(extra,'utf8'),'保留');
});

test('安装允许同一目录的路径别名，拒绝实际不同的市场目录',ctx=>{
  const home=temp(ctx),cli=simulated(home),files=packageFiles();
  const alias=path.join(home,'alias');
  fs.symlinkSync(home,alias,'junction');
  const alternate=(...args)=>{
    const result=cli(...args);
    if(result.installedRoot)result.installedRoot=path.toNamespacedPath(path.join(alias,'kn-workflow-kit'));
    return result;
  };
  assert.match(manage(home,alternate,'install',files),/9\/9/);
  assert.throws(()=>manage(home,()=>({marketplaces:[{name:'kn-local',root:home}]}),'uninstall',files),/其他 kn-local/);
  assert.match(manage(home,cli,'status',files),/9\/9/);
});

test('首次激活失败会清理本次创建的市场，允许重新安装',ctx=>{
  const home=temp(ctx),cli=simulated(home),files=packageFiles();
  const fail=(...args)=>{
    if(args[0]==='add')throw Error('无法启用');
    return cli(...args);
  };
  assert.throws(()=>manage(home,fail,'install',files),/无法启用/);
  assert.match(manage(home,cli,'status',files),/未安装/);
  assert.match(manage(home,cli,'install',files),/9\/9/);
});
