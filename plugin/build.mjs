import fs from 'node:fs';
import {pack} from './npm.mjs';
import {removeDirectory} from './install.mjs';
import {builtinDomains} from '../.agents/kn/scripts/domains.mjs';
import {config,isMain,minimum,requireNode} from '../.agents/kn/scripts/config.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const json=value=>JSON.stringify(value,null,2)+'\n';
const skills=['explore','plan','auto-plan','review-plan','code','auto-code','review-code','status','pause','resume','done'];

// 只收录明确分发的文件，避免把本地任务、开发配置或临时脚本放入离线包。
const resources={
  scripts:'advisor auto-code auto-plan code-convergence config convergence domains explore explore-output external guidance kn layout naming panel project questions receipt review-output review-receipt rules runtime store task-status threads verification workspace'.split(' ').map(s=>s+'.mjs'),
  workflows:'advisor auto-code auto-plan code explore explore-orientation explore-checks explore-domains plan project protocol recovery review'.split(' ').map(s=>s+'.md'),
  reviewers:'browser code convergence independent plan'.split(' ').map(s=>s+'.md'),
  templates:['domain.md','panel.md','result.md'],
  licenses:['compound-engineering-plugin.txt','gsd-core.txt','gstack.txt','mattpocock-skills.txt','superpowers.txt','复用对照.md','sources.json']
};

export function packageFiles(version=config.version){
  if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))throw Error('无效版本');
  const files={
    '.codex-plugin/plugin.json':json({name:'kn',version,description:'KN 需求探索、代码规划、独立评审、实现与任务恢复',
      skills:'./skills/',interface:{displayName:'KN Workflow Kit',shortDescription:'探索、规划、独立评审和代码实现'}}),
    'kn/version.json':json({...config,version,plugin:true}),
    'kn/LICENSE':read('.agents/kn/LICENSE')
  };
  const pluginText=text=>text.replaceAll('$kn-','$kn:').replace(/node \.agents\/kn\/scripts\/(kn|domains)\.mjs/g,'node "<插件根>/kn/scripts/$1.mjs"');
  for(const {id,content} of builtinDomains())files['kn/domains/'+id+'.md']=pluginText(content);
  for(const [dir,list] of Object.entries(resources)){
    for(const name of list){
      const file='kn/'+dir+'/'+name;
      const body=read('.agents/'+file);
      files[file]=file.endsWith('.md')?pluginText(body):body;
    }
  }
  const intro='以 Codex 会话的项目工作目录为项目根。插件根为本 SKILL.md 所在目录向上两层。相对文档链接以本文件为准。把 <插件根> 替换为解析出的绝对路径，从项目根启动 Node，不要切换到插件目录。';
  for(const name of skills){
    const from='.agents/skills/kn-'+name+'/',to='skills/'+name+'/';
    const skill=pluginText(read(from+'SKILL.md')).replace('name: kn-'+name,'name: '+name)
      .replace(/在工作目录向上定位本技能所属的 [^。]+。/,intro);
    if(!skill.includes(intro))throw Error('技能入口需要适配 '+name);
    files[to+'SKILL.md']=skill;
    files[to+'agents/openai.yaml']=pluginText(read(from+'agents/openai.yaml'));
  }
  const manual=read('.agents/kn/用户手册.md');
  // 安装章节同时列出两种原生命令，正文案例统一使用当前安装方式。
  const start=manual.indexOf('## 3 安装与更新'),end=manual.indexOf('## 4 五分钟上手');
  if(start<0 || end<start)throw Error('未找到安装章节');
  files['kn/用户手册.md']=pluginText(manual.slice(0,start))+manual.slice(start,end)+pluginText(manual.slice(end));
  return files;
}

function bundle(version){
  const files=packageFiles(version);
  const payload=gzipSync(JSON.stringify(files),{level:9}).toString('base64');
  const digest=createHash('sha256').update(payload).digest('hex');
  const installer=read('plugin/install.mjs');
  return isCli=>installer+"\nmain('"+payload+"','"+digest+"','"+version+"',"+isCli+","+minimum+");\n";
}

function singleFile(dir,source){
  const output=path.join(dir,'kn-workflow-kit.mjs');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(output,source);
  return output;
}

export function build(dir=path.join(root,'dist'),version=config.version){
  requireNode();
  return singleFile(dir,bundle(version)(false));
}

function prepare(dir,version){
  const source=bundle(version);
  const file=singleFile(dir,source(false));
  // 离线包只带用户说明，避免仓库徽章和源码相对链接。
  const readme=read('README.md').split('## 备选安装方式')[0];
  const guide='# KN Workflow Kit\n\n'+readme.slice(readme.indexOf('## 快速安装'))
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')+'完整手册路径见 `kn status`。\n';
  const tarball=pack(dir,version,config.node,source(true),read('LICENSE'),guide);
  return {file,tarball};
}

// 两个文件都准备好后再替换。同一输出目录只允许一个构建写入。
export function buildBundles(dir=path.join(root,'dist'),version=config.version){
  requireNode();
  fs.mkdirSync(dir,{recursive:true});
  const stage=path.join(dir,'.kn-build');
  try{
    fs.mkdirSync(stage);
  }catch(error){
    if(error.code==='EEXIST')throw Error('构建正在进行或上次构建中断，请先检查 '+stage);
    throw error;
  }
  const backups=[],published=[];
  let keep=false;
  try{
    const {file,tarball}=prepare(stage,version);
    for(const source of [file,tarball]){
      const dest=path.join(dir,path.basename(source));
      const prior=fs.lstatSync(dest,{throwIfNoEntry:false});
      if(prior){
        if(!prior.isFile())throw Error('拒绝覆盖非普通文件 '+dest);
        const backup=source+'.previous';
        fs.renameSync(dest,backup);
        backups.push({backup,dest});
      }
      fs.renameSync(source,dest);
      published.push(dest);
    }
    return {file:published[0],tarball:published[1]};
  }catch(error){
    try{
      for(const dest of published)fs.unlinkSync(dest);
      for(const {backup,dest} of backups)fs.renameSync(backup,dest);
    }catch(recovery){
      keep=true;
      throw Error(error.message+'。旧产物未完全恢复，请检查 '+stage+'。'+recovery.message);
    }
    throw error;
  }finally{
    if(!keep)removeDirectory(stage);
  }
}

if(isMain(import.meta)){
  const args=process.argv.slice(2);
  if(!args.length){
    try{
      const outputs=buildBundles();
      console.log('KN Workflow Kit 构建成功，版本 '+config.version);
      for(const file of Object.values(outputs))
        console.log(file,'SHA-256',createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    }catch(error){
      console.error(error.message);
      process.exitCode=1;
    }
  }else if(args.length===1 && args[0]==='--version'){
    console.log(config.version);
  }else{
    console.error('用法 node plugin/build.mjs [--version]');
    process.exitCode=1;
  }
}
