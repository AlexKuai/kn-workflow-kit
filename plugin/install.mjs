// 离线安装器只调用本机 Codex 的本地市场命令。构建器在文件末尾追加压缩资源。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';

const name='kn-local',id='kn@kn-local',receipt='.kn-install.json';
const catalog='.agents/plugins/marketplace.json';
const marketplace=JSON.stringify({name,interface:{displayName:'KN 本地插件'},
  plugins:[{name:'kn',source:{source:'local',path:'./plugins/kn'},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}]},null,2);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})!==undefined;
// Windows 临时目录可能使用 8.3 别名或扩展路径。核对目录本身，避免比较路径拼写。
function same(a,b){
  const left=fs.statSync(a,{bigint:true});
  const right=fs.statSync(b,{bigint:true});
  if(!left.isDirectory() || !right.isDirectory())return false;
  if(left.ino && right.ino)return left.dev===right.dev && left.ino===right.ino;
  return path.relative(fs.realpathSync.native(a),fs.realpathSync.native(b))==='';
}
const ensure=(condition,message)=>{if(!condition)throw Error(message);};
const pluginDir=root=>path.join(root,'plugins','kn');
function versionNumber(version){
  ensure(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version),'无法识别版本 '+version);
  return version.split('.').map(BigInt);
}

function executable(){
  if(process.env.KN_CODEX_BIN)return [process.env.KN_CODEX_BIN];
  if(process.platform==='win32'){
    // Windows 的 npm 全局安装可能只有 .cmd。直接调用 JS 入口，避免经 shell 拼接用户路径。
    for(const dir of (process.env.PATH||'').split(';').filter(path.isAbsolute)){
      const exe=path.join(dir,'codex.exe');
      if(fs.existsSync(exe))return [exe];
      const js=path.join(dir,'node_modules','@openai','codex','bin','codex.js');
      if(fs.existsSync(js) && fs.existsSync(path.join(dir,'codex.cmd')))return [process.execPath,js];
    }
  }
  return ['codex'];
}

function client(home){
  const [exe,...prefix]=executable();
  function invoke(args){
    const result=spawnSync(exe,[...prefix,...args],{
      env:{...process.env,CODEX_HOME:home},cwd:home,windowsHide:true,encoding:'utf8',timeout:60000
    });
    ensure(result.status===0,'Codex 命令失败，请检查 CLI 的 plugin 支持与权限。'+
      (result.error?.message||result.stderr||result.stdout).trim().slice(-800));
    return result.stdout.trim();
  }
  const cli=(...args)=>JSON.parse(invoke(['plugin',...args,'--json']));
  cli.version=()=>invoke(['--version']);
  return cli;
}

function write(file,body){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  fs.writeFileSync(file,body,{flag:'wx',mode:0o600});
}
function tree(root){
  ensure(fs.lstatSync(root).isDirectory(),'拒绝操作链接或非目录 '+root);
  const entries={};
  function scan(dir,base){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name),key=base+entry.name;
      if(entry.isDirectory())scan(file,key+'/');
      else {
        ensure(entry.isFile(),'目录含链接或特殊文件 '+file);
        entries[key]=sha(fs.readFileSync(file));
      }
    }
  }
  scan(root,'');
  return entries;
}
function digest(entries){
  return sha(JSON.stringify(Object.entries(entries).sort(([a],[b])=>a<b?-1:a>b?1:0)));
}
function owner(root){
  if(!exists(root))return null;
  ensure(fs.lstatSync(root).isDirectory() && fs.lstatSync(path.join(root,receipt),{throwIfNoEntry:false})?.isFile(),
    '同名目录不属于 KN 安装器，拒绝覆盖 '+root);
  const hashes=tree(root);
  delete hashes[receipt];
  const info=read(path.join(root,receipt));
  ensure(info.id===id && info.digest===digest(hashes) && hashes[catalog]===sha(marketplace),
    '本地插件源含额外文件或已变更，保留原目录 '+root);
  versionNumber(info.version);
  return info;
}
const list=cli=>cli('list','--marketplace',name).installed.find(item=>item.pluginId===id);
function verify(cli,root,info,requireEnabled=false){
  const item=list(cli);
  ensure(item?.installed && item.version===info.version && item.source?.source==='local' &&
    same(item.source.path,pluginDir(root)),
    'Codex 安装记录与本地版本不一致');
  if(requireEnabled)ensure(item.enabled,'插件未启用，请检查 Codex 插件管理策略');
  const hashes=tree(info.installedPath);
  const source=tree(pluginDir(root));
  ensure(Object.entries(source).every(([file,hash])=>hashes[file]===hash),'插件缓存校验失败');
  const count=Object.keys(source).filter(key=>/^skills\/[^/]+\/SKILL\.md$/.test(key)).length;
  ensure(count===9,'插件技能不完整');
  return 'KN Workflow Kit '+info.version+' · 当前用户 · '+(item.enabled?'已启用':'已停用')+
    ' · 技能 '+count+'/9\n手册 '+path.join(info.installedPath,'kn','用户手册.md');
}
function activate(cli,root,version){
  const result=cli('add',id);
  ensure(result.pluginId===id && result.version===version,'Codex 返回了错误的插件或版本');
  return result.installedPath;
}

function compare(a,b){
  const x=versionNumber(a),y=versionNumber(b);
  const index=x.findIndex((part,i)=>part!==y[i]);
  return index<0 ? 0 : x[index]>y[index] ? 1 : -1;
}

export function manage(home,cli,action,files,command='kn'){
  const root=path.join(home,'kn-workflow-kit');
  const previous=root+'.previous';
  const info=owner(root);
  const matches=cli('marketplace','list').marketplaces.filter(m=>m.name===name);
  ensure(matches.length===0 || (matches.length===1 && info && same(matches[0].root,root)),
    '已有其他 kn-local 市场，拒绝覆盖');
  const {version}=JSON.parse(files['.codex-plugin/plugin.json']);
  if(action==='status' && info){
    const current=verify(cli,root,info);
    const diff=compare(version,info.version);
    const suggestion=diff>0?'插件版本较旧，请执行 '+command+' upgrade':
      diff<0?'插件版本较新，请换用相同或更高版本的管理工具':'版本一致';
    return current+'\n插件版本 '+info.version+' · '+suggestion;
  }
  ensure(!exists(previous),'发现上一次安装的备份，请先检查 '+previous);
  if(action==='status')return 'KN Workflow Kit · 未安装，请执行 '+command+' install';
  if(action==='uninstall'){
    if(!info)return 'KN Workflow Kit · 未安装';
    if(matches.length){
      if(list(cli))cli('remove',id);
      cli('marketplace','remove',name);
    }
    fs.rmSync(root,{recursive:true});
    return 'KN 已卸载，各项目 .kn 保留';
  }
  ensure(action==='install'||action==='upgrade','未知命令');
  versionNumber(version);
  if(info){
    const diff=compare(version,info.version);
    ensure(diff>=0,'拒绝降级，当前版本 '+info.version);
    const status=verify(cli,root,info);
    if(diff===0)return status;
    ensure(action==='upgrade','已经安装，请运行 '+command+' upgrade');
    ensure(list(cli).enabled,'插件已停用，请先在 Codex 中启用后再升级');
  }else ensure(action==='install','尚未安装，请先运行 '+command+' install');

  const stage=fs.mkdtempSync(path.join(home,'kn-stage-'));
  let moved=false,switched=false,registered=false,status;
  try{
    write(path.join(stage,catalog),marketplace);
    for(const [file,body] of Object.entries(files)){
      ensure(!/[\\:]/.test(file) && file.split('/').every(p=>p && p!=='.' && p!=='..'),'非法资源路径');
      write(path.join(pluginDir(stage),file),body);
    }
    const hash=digest(tree(stage));
    if(info){fs.renameSync(root,previous);moved=true;}
    fs.renameSync(stage,root);
    switched=true;
    if(!info){
      const market=cli('marketplace','add',root);
      ensure(market.marketplaceName===name && same(market.installedRoot,root),
        '本地市场注册结果不符 '+market.marketplaceName+' '+market.installedRoot+'，预期 '+root);
      registered=true;
    }
    const installedPath=activate(cli,root,version);
    const next={id,version,digest:hash,installedPath};
    status=verify(cli,root,next,true);
    write(path.join(root,receipt),JSON.stringify(next));
  }catch(error){
    try{
      if(registered){
        if(list(cli))cli('remove',id);
        cli('marketplace','remove',name);
      }
      if(switched)fs.renameSync(root,stage);
      if(moved){
        fs.renameSync(previous,root);
        activate(cli,root,info.version);
        verify(cli,root,info,true);
      }
    }catch(recovery){
      throw Error(error.message+'。自动恢复未完成，请检查 '+root+' 和 '+previous+'。'+recovery.message);
    }
    throw Error(error.message+(moved?'。已恢复 '+info.version:''));
  }finally{
    fs.rmSync(stage,{recursive:true,force:true,maxRetries:3});
  }
  // 新版本已经校验并提交，清理旧备份失败时不得恢复一份残缺的备份。
  if(moved){
    try{fs.rmSync(previous,{recursive:true,maxRetries:3});}
    catch{return status+'\n升级已完成，旧备份未清理，请检查 '+previous;}
  }
  return status+'\n请在项目根目录开启新的 Codex 会话，发送 $kn:status';
}

function main(payload,checksum,version,isCli){
  try{
    const [action,...extra]=process.argv.slice(2);
    const command=isCli?'kn':'node '+path.basename(process.argv[1]);
    const usage='用法 '+command+' install | upgrade | status | uninstall | --version | --help';
    ensure(!extra.length,usage);
    if(!action || action==='--help')return console.log([
      'KN Workflow Kit '+version,usage,
      'install    注册并安装当前用户的 Codex 插件',
      'upgrade    使用此工具内置的版本升级插件',
      'status     核对插件版本、状态、技能文件及手册位置',
      'uninstall  移除插件，保留各项目 .kn',
      '--version  显示管理工具版本',
      '--help     显示帮助',
      ...(isCli?['完整卸载请先执行 kn uninstall，再执行 npm uninstall -g --offline kn-workflow-kit。']:[])
    ].join('\n'));
    if(action==='--version')return console.log(version);
    ensure(['install','upgrade','status','uninstall'].includes(action),usage);
    ensure(Number(process.versions.node.split('.')[0])>=22,'需要 Node.js 22+');
    ensure(sha(payload)===checksum,'安装包完整性校验失败');
    const files=JSON.parse(gunzipSync(Buffer.from(payload,'base64')));
    const home=path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'));
    fs.mkdirSync(home,{recursive:true,mode:0o700});
    const lock=path.join(home,'.kn-install.lock');
    ensure(!exists(lock),'安装器正在运行，请检查 '+lock);
    fs.mkdirSync(lock,{mode:0o700});
    try{
      const cli=client(home);
      if(action==='status'){
        console.log((isCli?'KN CLI ':'KN 单文件安装器 ')+version);
        console.log('Codex CLI '+cli.version());
      }
      console.log(manage(home,cli,action,files,command));
    }
    finally{fs.rmdirSync(lock);}
  }catch(error){
    console.error(error.message);
    process.exitCode=1;
  }
}
