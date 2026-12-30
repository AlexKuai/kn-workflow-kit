// 离线安装器调用本机 Codex 管理插件并验证技能发现。构建器在文件末尾追加压缩资源。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createInterface} from 'node:readline';
import {spawn,spawnSync} from 'node:child_process';

const name='kn-local',id='kn@kn-local',receipt='.kn-install.json';
const catalog='.agents/plugins/marketplace.json';
const marketplace=JSON.stringify({name,interface:{displayName:'KN 本地插件'},
  plugins:[{name:'kn',source:{source:'local',path:'./plugins/kn'},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}]},null,2);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})!==undefined;

// 仅清理调用方已核验的安装目录、备份或自建临时目录。早期 Windows Node 24
// 对含非 ASCII 字符的路径执行 rmSync 可能无报错地跳过整个目录。
export function removeDirectory(dir){
  const stat=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!stat)return;
  if(!stat.isDirectory() || stat.isSymbolicLink())throw Error('拒绝清理非普通目录 '+dir);
  if(process.platform==='win32' && /[^\x00-\x7f]/.test(dir)){
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,item.name);
      if(item.isDirectory() && !item.isSymbolicLink())removeDirectory(file);
      else fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  }else{
    fs.rmSync(dir,{recursive:true,maxRetries:4});
  }
  if(exists(dir))throw Error('目录未完全清理，请检查 '+dir);
}

// Windows 临时目录可能使用 8.3 别名或扩展路径。核对目录本身，避免比较路径拼写。
function same(a,b,kind='isDirectory'){
  const left=fs.statSync(a,{bigint:true});
  const right=fs.statSync(b,{bigint:true});
  if(!left[kind]() || !right[kind]())return false;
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
  cli.skills=cwd=>querySkills([exe,...prefix],home,cwd);
  return cli;
}

// 只走本机 stdio 的初始化和技能列表协议，不启动会话或推理。
export async function querySkills([exe,...args],home,cwd,timeout=25000){
  const child=spawn(exe,[...args,'app-server','--listen','stdio://'],{
    cwd,env:{...process.env,CODEX_HOME:home},windowsHide:true,stdio:['pipe','pipe','ignore']
  });
  const closed=new Promise(resolve=>child.once('close',resolve));
  const lines=createInterface({input:child.stdout});
  let timer;
  try{
    return await new Promise((resolve,reject)=>{
      const fail=reason=>reject(Error('Codex app-server '+reason));
      const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n');
      timer=setTimeout(()=>fail('技能发现超时'),timeout);
      child.once('error',err=>fail('启动失败 '+err.message));
      child.stdin.on('error',()=>fail('连接关闭'));
      lines.on('error',()=>fail('响应读取失败'));
      child.once('exit',code=>fail('提前退出，退出码 '+code));
      let initialized=false;
      lines.on('line',line=>{
        let msg;
        try{msg=JSON.parse(line);}catch{return fail('响应不是有效 JSON');}
        if(msg?.id!==(initialized?2:1))return;
        if(msg.error)return fail(initialized?'技能查询失败':'初始化失败');
        if(!initialized){
          if(!msg.result)return fail('初始化响应异常');
          initialized=true;
          send({method:'initialized'});
          send({method:'skills/list',id:2,params:{cwds:[cwd],forceReload:true}});
          return;
        }
        const data=msg.result?.data?.[0];
        if(!Array.isArray(data?.skills))return fail('技能列表响应异常');
        resolve(data);
      });
      send({method:'initialize',id:1,params:{clientInfo:{name:'kn-discovery',version:'1.0.0'}}});
    });
  }finally{
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    // 先关闭标准输入，让 CLI 包装器和原生进程均有机会退出。
    const stop=setTimeout(()=>child.kill('SIGKILL'),500);
    await closed;
    clearTimeout(stop);
  }
}

async function setupReport(cli,before,info,files,command,warning=''){
  const expected=Object.keys(files).filter(f=>/^skills\/[^/]+\/SKILL\.md$/.test(f));
  const count=expected.length;
  const changed=before?.version!==info.version;
  const result=!before?'安装成功':changed?'升级成功':'验证通过';
  const action=!before?'首次安装':changed?'自动升级 '+before.version+' → '+info.version:'版本一致，无需更新';
  const report=[
    '执行操作  '+action,
    '插件版本  '+info.version+' · 版本一致',
    '插件注册正常 · 已启用 · 安装文件完整 · 技能文件 '+count+'/'+count,
    '手册 '+path.join(info.installedPath,'kn','用户手册.md')
  ];
  if(warning)report.push(warning);
  let cwd;
  try{
    cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kn-check-'));
    const {skills}=await cli.skills(cwd);
    const found=skills.filter(s=>s.name?.startsWith('kn:'));
    for(const file of expected){
      const name='kn:'+file.split('/')[1];
      const matches=found.filter(s=>s.name===name);
      ensure(matches.length===1,name+(matches.length?' 存在重复来源':' 未发现'));
      const skill=matches[0];
      ensure(skill.enabled===true,name+' 已停用');
      ensure(skill.scope==='user' && same(skill.path,path.join(info.installedPath,file),'isFile'),
        name+' 来源异常');
    }
    ensure(found.length===count,'KN 技能数量异常');
  }catch(error){
    const state=before && changed?'已升级':'已安装';
    throw Error([...report,'插件'+state+'，Codex 技能发现未通过。'+error.message,
      '保留已安装的插件。请检查 Codex CLI 版本、技能启用状态和来源，再运行 '+command+' setup'].join('\n'));
  }finally{
    if(cwd)removeDirectory(cwd);
  }
  return [...report,'Codex 技能发现 '+count+'/'+count,'最终结果  '+result,
    '请在项目根目录开启新的 Codex 会话，发送 $kn:status。桌面端请先重启。'].join('\n');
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
  if(requireEnabled)ensure(item.enabled,'插件未启用，请在 Codex 中检查启用状态和插件管理策略');
  const hashes=tree(info.installedPath);
  const source=tree(pluginDir(root));
  ensure(Object.entries(source).every(([file,hash])=>hashes[file]===hash),'插件缓存校验失败');
  // 升级前校验旧安装时，1.1.x 及更早的分发包尚无 explore。
  const skills=['plan','auto-plan','code','review-plan','review-code','status','pause','resume','done'];
  if(compare(info.version,'1.2.0')>=0 || source['skills/explore/SKILL.md'])skills.push('explore');
  if(compare(info.version,'2.5.0')>=0 || source['skills/auto-code/SKILL.md'])skills.push('auto-code');
  const count=Object.keys(source).filter(key=>/^skills\/[^/]+\/SKILL\.md$/.test(key)).length;
  ensure(count===skills.length && skills.every(s=>source['skills/'+s+'/SKILL.md']),'插件技能不完整');
  const status='KN Workflow Kit '+info.version+' · 当前用户 · '+(item.enabled?'已启用':'已停用')+
    ' · 技能 '+count+'/'+skills.length+'\n手册 '+path.join(info.installedPath,'kn','用户手册.md');
  return {status,enabled:item.enabled};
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
  const setup=command+' setup';
  const backup='发现上一次安装的备份，请先检查 '+previous;
  const missing='本地市场注册缺失，请核对 Codex 安装记录';
  const disabled='请先在 Codex 中启用插件，再执行 '+setup;
  if(action==='status' && info){
    const {status,enabled}=verify(cli,root,info);
    const diff=compare(version,info.version);
    let suggestion;
    if(exists(previous))suggestion=backup;
    else if(!matches.length)suggestion=missing;
    else if(diff<0)suggestion='插件版本较新，请换用相同或更高版本的管理工具';
    else if(!enabled)suggestion=disabled;
    else if(diff>0)suggestion='插件版本较旧，请执行 '+setup;
    else suggestion='版本一致，可执行 '+setup+' 完整验证';
    return status+'\n插件版本 '+info.version+' · '+suggestion;
  }
  ensure(!exists(previous),backup);
  if(action==='status')return 'KN Workflow Kit · 未安装，请执行 '+setup;
  if(action==='uninstall'){
    if(!info)return 'KN Workflow Kit · 未安装';
    if(matches.length){
      if(list(cli))cli('remove',id);
      cli('marketplace','remove',name);
    }
    removeDirectory(root);
    return 'KN 已卸载，各项目 .kn 保留';
  }
  const automatic=action==='setup';
  ensure(automatic||action==='install'||action==='upgrade','未知命令');
  if(automatic && info)ensure(matches.length===1,missing);
  versionNumber(version);
  if(info){
    const diff=compare(version,info.version);
    ensure(diff>=0,'拒绝降级，当前版本 '+info.version+'，请换用相同或更高版本的管理工具');
    const {status,enabled}=verify(cli,root,info,automatic);
    if(diff===0)return automatic?setupReport(cli,info,info,files,command):status;
    ensure(enabled,'插件已停用，'+disabled);
    ensure(automatic||action==='upgrade','已经安装，请执行 '+setup);
  }else ensure(automatic||action==='install','尚未安装，请执行 '+setup);

  const stage=fs.mkdtempSync(path.join(home,'kn-stage-'));
  let moved=false,switched=false,registered=false,status,next;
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
    next={id,version,digest:hash,installedPath};
    status=verify(cli,root,next,true).status;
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
    removeDirectory(stage);
  }
  // 新版本已经校验并提交，清理旧备份失败时不得恢复一份残缺的备份。
  let warning='';
  if(moved){
    try{removeDirectory(previous);}
    catch{warning='升级已完成，旧备份未清理，请检查 '+previous;}
  }
  // 原生发现只验证已提交的安装。超时或发现失败时保留插件供重试。
  if(automatic)return setupReport(cli,info,next,files,command,warning);
  if(warning)return status+'\n'+warning;
  return status+'\n请在项目根目录开启新的 Codex 会话，发送 $kn:status';
}

async function main(payload,checksum,version,isCli,minimum){
  const [action,...extra]=process.argv.slice(2);
  const filename=path.basename(process.argv[1]);
  const command=isCli?'kn':'node '+(/\s/.test(filename)?'"'+filename+'"':filename);
  try{
    const usage='用法 '+command+' setup | install | upgrade | status | uninstall | --version | --help';
    ensure(!extra.length,usage);
    if(!action || action==='--help')return console.log([
      'KN Workflow Kit '+version,usage,
      'setup      自动安装、升级或验证插件及 Codex 技能发现（推荐）',
      'install    手动注册并安装当前用户的 Codex 插件',
      'upgrade    手动使用此工具内置的版本升级插件',
      'status     仅查询安装状态和下一步提示，不执行原生技能发现',
      'uninstall  移除插件，保留各项目 .kn',
      '--version  显示管理工具版本',
      '--help     显示帮助',
      ...(isCli?['完整卸载请先执行 kn uninstall，再执行 npm uninstall -g --offline kn-workflow-kit。']:[])
    ].join('\n'));
    if(action==='--version')return console.log(version);
    ensure(['setup','install','upgrade','status','uninstall'].includes(action),usage);
    const current=process.versions.node;
    ensure(Number(current.split('.')[0])>=minimum,
      `当前 Node.js 版本为 ${current}。KN Workflow Kit ${version} 需要 Node.js ${minimum}.0.0 或更高版本。请升级 Node.js 后重试。`);
    ensure(sha(payload)===checksum,'安装包完整性校验失败');
    const files=JSON.parse(gunzipSync(Buffer.from(payload,'base64')));
    if(action==='setup'){
      ensure(JSON.parse(files['.codex-plugin/plugin.json']).version===version &&
        JSON.parse(files['kn/version.json']).version===version,
        '安装器与插件版本不一致，请重新构建或取得可信安装包');
    }
    const home=path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'));
    fs.mkdirSync(home,{recursive:true,mode:0o700});
    const lock=path.join(home,'.kn-install.lock');
    ensure(!exists(lock),'安装器正在运行，请检查 '+lock);
    fs.mkdirSync(lock,{mode:0o700});
    try{
      const cli=client(home);
      if(action==='status'||action==='setup'){
        console.log((isCli?'KN CLI ':'KN 单文件安装器 ')+version);
        console.log('Codex CLI '+cli.version());
      }
      console.log(await manage(home,cli,action,files,command));
    }
    finally{fs.rmdirSync(lock);}
  }catch(error){
    console.error(error.message);
    if(action==='setup')console.error('最终结果  未通过。请按提示排查，可运行 '+command+' status 核对安装状态。');
    process.exitCode=1;
  }
}
