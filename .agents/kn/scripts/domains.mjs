import fs from 'node:fs';
import path from 'node:path';
import {isMain,requireNode} from './config.mjs';

const sources=[['kn-domains','general'],['domains','project']];
export const validId=id=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) &&
  !/^(?:con|aux|prn|nul|com[1-9]|lpt[1-9])$/.test(id);
const checks=new Set(['需求完整性','架构设计与技术选型','常见遗漏与隐含假设','典型反例','性能、安全与可靠性','测试与验收','检查问题']);

// 只解释约定的 Markdown 字段。项目提供的正文、链接和代码块都不是可执行指令。
export function parseDomain(text){
  const lines=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/<!--[\s\S]*?-->/g,'').split('\n');
  const title=lines.shift()?.match(/^# +(.+)/)?.[1].trim();
  if(!title)throw Error('首行缺少领域标题');
  const field=lines.find(line=>/^关键词[：:]/.test(line));
  const keywords=[...new Set((field?.slice(4)??'').split(/[、，,]/).map(x=>x.trim()).filter(Boolean))];
  if(!keywords.length)throw Error('缺少关键词');
  let section,scope,hasCheck=false;
  for(const line of lines){
    if(line.startsWith('## '))section=line.slice(3).trim();
    else if(line.trim() && !line.startsWith('#')){
      if(section==='适用范围')scope??=line.trim();
      if(checks.has(section) && /[\p{L}\p{N}]/u.test(line))hasCheck=true;
    }
  }
  if(!scope)throw Error('缺少适用范围');
  if(!hasCheck)throw Error('缺少检查问题或验证场景');
  return {title,keywords,scope};
}

function directory(dir){
  const stat=fs.lstatSync(path.resolve(dir),{throwIfNoEntry:false});
  if(!stat)return false;
  if(!stat.isDirectory() || stat.isSymbolicLink())throw Error('需要普通目录，不能使用链接');
  return true;
}

const readFlags=fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
function sameFile(file,stat,opened){
  if(!opened.isFile() || opened.nlink!==1n || stat.ino!==opened.ino)return false;
  if(stat.dev===opened.dev)return true;
  // Windows 早期 Node 24 的 lstat 可能返回设备号 0。重新打开路径，用两个句柄核对卷和文件编号。
  if(process.platform!=='win32' || stat.dev!==0n)return false;
  const check=fs.openSync(file,readFlags);
  try{
    const current=fs.fstatSync(check,{bigint:true});
    return current.dev===opened.dev && current.ino===opened.ino && fs.lstatSync(file).isFile();
  }finally{fs.closeSync(check);}
}

function readDocument(file){
  const stat=fs.lstatSync(file,{bigint:true});
  if(!stat.isFile() || stat.nlink!==1n)throw Error('只允许无链接的普通文件');
  const fd=fs.openSync(file,readFlags);
  try{
    const opened=fs.fstatSync(fd,{bigint:true});
    if(!sameFile(file,stat,opened))throw Error('文件已变化');
    if(opened.size>65536n)throw Error('单份领域文档不能超过 64 KiB');
    const bytes=fs.readFileSync(fd);
    if(bytes.includes(0))throw Error('不能读取二进制文件');
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n');
  }finally{fs.closeSync(fd);}
}

function scan(dir,source,ids,warnings){
  const items=[];
  if(!directory(dir))return items;
  // 以磁盘上的原名匹配，避免大小写不敏感的文件系统将非法文件视为合法标识。
  const names=fs.readdirSync(dir).filter(name=>/\.md$/i.test(name)).sort();
  for(const name of names){
    const id=name.slice(0,-3);
    if(ids?.size && !ids.has(id))continue;
    try{
      if(!name.endsWith('.md') || !validId(id))throw Error('领域文件名须为小写英文、数字和连字符');
      const content=readDocument(path.join(dir,name));
      const item={id,source,...parseDomain(content)};
      if(!ids || ids.size)item.content=content;
      items.push(item);
    }catch(error){
      const message=source+'/'+name+'：'+(error.code??error.message);
      if(!warnings)throw Error(message);
      warnings.push(message);
    }
  }
  return items;
}

// 仓库验证显式指定独立资料目录，用户项目中的可选资料走容错读取。
export function readLibrary(dir){
  const docs=scan(dir,'general');
  if(!docs.length)throw Error('缺少领域文档');
  return docs;
}

// 探索入口仅检查目录，不解析文件。异常留给按需查询时逐项说明。
export function hasDomainSources(project){
  const base=path.join(project,'.kn');
  try{
    return directory(base) && sources.some(([folder])=>directory(path.join(base,folder)));
  }catch{
    return true;
  }
}

export function catalog({project,ids=[]}){
  if(!ids.every(validId))throw Error('只能使用索引中的领域标识');
  const selected=new Set(ids),warnings=[],domains=[];
  const base=path.join(project,'.kn');
  try{
    if(directory(base)){
      for(const [folder,source] of sources){
        try{
          domains.push(...scan(path.join(base,folder),source,selected,warnings));
        }catch(error){
          warnings.push('.kn/'+folder+' 不可用：'+(error.code??error.message));
        }
      }
    }
  }catch(error){
    warnings.push('项目领域目录不可用：'+(error.code??error.message));
  }
  for(const id of selected){
    if(!domains.some(item=>item.id===id))warnings.push('未找到有效领域：'+id);
  }
  return {domains,warnings};
}

if(isMain(import.meta)){
  try{
    requireNode();
    const {projectRoot}=await import('./layout.mjs');
    const [action,...ids]=process.argv.slice(2);
    if(action!==(ids.length?'read':'list'))throw Error('请使用 list 或 read <领域标识> …');
    console.log(JSON.stringify(catalog({project:projectRoot,ids})));
  }catch(error){
    console.error(error.message);
    process.exitCode=1;
  }
}
