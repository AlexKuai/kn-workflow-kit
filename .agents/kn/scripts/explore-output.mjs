import fs from 'node:fs';
import {dirOf,read,safePath,write} from './workspace.mjs';

// 领域名称和结论只用于展示，避免原始内容破坏表格。
const escape=value=>value.replace(/[\\|`*_~[\]<>]/g,'\\$&');
const labels={deep:'✅ 已深入分析',partial:'🟡 部分涉及',identified:'⚪ 已识别'};
const sentence=text=>/[。？！.!?」）]$/.test(text)?text:text+'。';

// 只索引已登记的主题。草稿和上一次写入失败时剩下的文件都不算归档。
const topicPath=/^explorations\/e(\d+)\/topics\/(\d{3,})\.md$/;
const isTopic=a=>a.action==='explore' && topicPath.test(a.path);
const available=file=>fs.statSync(file,{throwIfNoEntry:false})?.isFile();

function topicTitle(entry,file){
  let title=entry.topic;
  if(!title){
    // 旧任务只在主题旁的结构化记录中保存标题。
    try{title=read(safePath(file+'.json')).exploration?.topic;}
    catch{return '未记录主题名';}
  }
  return typeof title==='string'?escape(title.replace(/\s+/g,' ').trim()):'未记录主题名';
}

export function writeExploreSummary(t,summary){
  const e=t.exploration,dir=dirOf(t);
  const entries=new Map();
  for(const a of t.artifacts.filter(isTopic)){
    const [,version,seq]=a.path.match(topicPath);
    if(version===String(e.version))entries.set(seq,a);
  }
  const index=['## 探索主题','','| 编号 | 主题 | 文档 |','| --- | --- | --- |'];
  for(const [seq,a] of [...entries].sort(([a],[b])=>Number(a)-Number(b))){
    const file=safePath(dir,a.path);
    const link=available(file)?'[查看](topics/'+seq+'.md)':'文档缺失';
    index.push('| '+seq+' | '+topicTitle(a,file)+' | '+link+' |');
  }
  const list=items=>items.length?items.map(s=>'- '+s).join('\n'):'无';
  const content=['# 探索 e'+e.version,index.join('\n'),'## 累计探索结论',summary,
    '## 已确认的需求',list(e.pending),'## 规划前待解决',list(e.gaps),renderCoverage(e.coverage)];
  write(safePath(dir,e.summary),content.filter(Boolean).join('\n\n')+'\n');
}

// 新版本的首个主题可能仍在讨论中。状态查询显示上次成功归档的实际版本。
export function explorationLinks(t,current=false){
  const last=t?.artifacts.findLast(isTopic);
  if(!last)return;
  const [,version,seq]=last.path.match(topicPath);
  const link=(title,path)=>available(safePath(dirOf(t),path))?
    '- ['+title+'](./.kn/tasks/'+t.id+'/'+path+')':'- '+title+'（文档缺失）';
  return [
    link(current?'📄 本次探索完整文档':'📄 最近探索主题 e'+version+' · '+seq,last.path),
    link(current?'📚 当前探索版本汇总及目录':'📚 探索 e'+version+' 汇总','explorations/e'+version+'/summary.md')
  ].join('\n');
}

function describe(row,current){
  const parts=[escape(row.item)+' · '+labels[row.level]+'，'+escape(row.finding)];
  if(!current && row.basis)parts.push('依据或验证办法为'+escape(row.basis));
  if(row.reason)parts.push('重查原因是'+escape(row.reason));
  if(row.followUp)parts.push('待深入问题为「'+escape(row.followUp)+'」');
  return parts.map(sentence).join('');
}

export function renderCoverage(rows,{current=false}={}){
  if(!rows?.length)return;
  const groups=new Map();
  for(const row of rows){
    const key=row.domain+'/'+row.role;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  const compact=current && rows.every(row=>row.domain===rows[0].domain);
  const lines=[];
  for(const items of groups.values()){
    const name=escape(items[0].title);
    const role=items[0].role==='core'?'核心':'关联';
    const points=items.map(x=>describe(x,current));
    if(compact)lines.push('（'+role+'）'+points.join(''));
    else lines.push('| '+name+' | '+role+' | '+points.join('<br>')+' |');
  }
  if(compact)return '本次探索覆盖 · '+escape(rows[0].title)+lines.join(' ');
  return ['## '+(current?'本次探索覆盖情况':'本版探索累计覆盖情况'),'',
    '| 领域 | 类型 | 检查事项、程度与结论 |','| --- | --- | --- |',...lines].join('\n');
}
