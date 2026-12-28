import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {root} from './workspace.mjs';
import {check,hasText} from './rules.mjs';

// Git 只解释已由快照检测到的路径。不读日志、工作树差异或远端，缺对象也不触发下载。
const oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
function localGit(args){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
  const r=spawnSync('git',['--no-optional-locks','--no-lazy-fetch','-C',root,'-c','core.fsmonitor=false',...args],{
    cwd:path.dirname(process.execPath),windowsHide:true,encoding:'utf8',timeout:1500,maxBuffer:2*1024*1024,
    env:{...env,GIT_ALLOW_PROTOCOL:'',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'}
  });
  return !r.error && r.status===0?r.stdout:null;
}

export function gitPosition(run=localGit){
  const value=run(['rev-parse','--verify','HEAD'])?.trim();
  return oid.test(value)?value:undefined;
}

export function gitHint(before,files,run=localGit){
  if(!oid.test(before))return;
  const after=gitPosition(run);
  if(!after || before===after)return;
  const changed=run(['diff','--no-ext-diff','--no-textconv','--no-renames','--relative','--name-only','-z',before,after,'--','.']);
  if(!changed)return;
  const paths=new Set(changed.split('\0'));
  const overlap=files.map(f=>f.path).filter(p=>paths.has(p));
  if(overlap.length)return {before,after,paths:overlap};
}

const labels={task:'本任务',other:'其他工作',mixed:'混合来源',uncertain:'来源未定'};
export function confirmChanges(t,env,action,fingerprint=process.env.KN_ACCEPT_CHANGES,raw=process.env.KN_CHANGE_INFO){
  check(env.drift && fingerprint===env.current.digest,'发现工作区变化，确认归属后携带当前 fingerprint 重试');
  let info;
  try{info=JSON.parse(raw);}catch{throw Error('请提供本批变化的归属确认信息');}
  check(info && ['answer','explicit'].includes(info.method) && typeof info.source==='string'
    && Object.hasOwn(labels,info.source) && hasText(info.note) && info.note.length<=500,'缺少有效的来源、确认方式或简短依据');
  const files=env.external.map(({path,kind})=>({path,kind,hash:env.current.files?.[path]?.hash,mode:env.current.files?.[path]?.mode}));
  const paths=new Set(files.map(f=>f.path));
  const details=info.details??[];
  check(Array.isArray(details),'归属明细须为数组');
  const batch={at:new Date().toISOString(),action,before:t.head,after:fingerprint,files,
    method:info.method,source:info.source,note:info.note.trim(),git:env.gitHint,prePlan:!t.baseline,
    details:details.map(row=>{
      check(row && paths.delete(row.path) && ['task','other','uncertain'].includes(row.source)
        && (info.source==='mixed'||info.source===row.source),'来源明细须匹配本批路径且不能重复或矛盾');
      return {path:row.path,source:row.source};
    })};
  (t.externalChanges??=[]).push(batch);
}

// 批号只引用本任务的追加记录。按当前累计路径去重，后一次确认替代旧归属，不推断行作者。
export function reviewTarget(t,changes,current){
  const refs=new Map(changes.map(({path},i)=>[path,'C'+(i+1)]));
  const byRef=new Map(),batches=[],restored=new Set();
  const reviews=t.reviews.filter(r=>r.phase==='code');
  const through=reviews.at(-1)?.target?.through??0;
  for(const [index,batch] of (t.externalChanges??[]).entries()){
    if(batch.prePlan)continue;
    const details=new Map(batch.details.map(d=>[d.path,d.source]));
    let applies=false;
    for(const {path,hash,mode} of batch.files){
      if(!refs.has(path)){
        // 上轮后手动还原的文件需要留痕，但不能凭空增加累计 C 项。
        if(index>=through){restored.add(path);applies=true;}
        continue;
      }
      applies=true;
      const source=details.get(path)??batch.source;
      // 后续实现再次编辑该路径时，旧来源仍可追溯，但不能据此把整个文件当成其他工作。
      const changed=current && (current[path]?.hash!==hash || current[path]?.mode!==mode);
      byRef.set(refs.get(path),changed && source==='other'?'mixed':source);
    }
    if(applies)batches.push(index+1);
  }
  const counts={},otherRefs=[];
  for(const [ref,source] of byRef){
    counts[source]=(counts[source]??0)+1;
    if(source==='other')otherRefs.push(ref);
  }
  return {number:reviews.length+1,fingerprint:t.op.base,through:t.externalChanges?.length??0,
    files:changes.length,batches,counts,otherRefs,restored:restored.size};
}

export function describeTarget(target){
  if(!target?.batches.length)return '';
  const parts=Object.entries(target.counts).map(([key,n])=>labels[key]+' '+n+' 个文件');
  const label=parts.length>1?'混合来源，':'';
  if(target.restored)parts.push(target.restored+' 个文件已恢复至基线');
  return '代码评审第 '+target.number+' 次 · 累计 '+target.files+' 个文件 · 外部变更记录（'+label+parts.join('、')+'）';
}

export function previewChanges(r){
  const count=kind=>r.external.filter(f=>f.kind===kind).length;
  const hint=r.gitHint?'其中 '+r.gitHint.paths.length+' 个路径也出现在本地提交差异中，来源待核实。':'';
  return '新增 '+count('added')+'、修改 '+count('modified')+'、删除 '+count('deleted')+'。'+hint;
}
