import fs from 'node:fs';
import path from 'node:path';
import {isTaskId} from './naming.mjs';
import {read,safePath} from './workspace.mjs';
import {renderTaskStatus} from './task-status.mjs';
import {runtimeCells,runtimeRows,section,text} from './review-output.mjs';

// 仅在生成本次回执时选择排版，不从安装方式、系统或任务历史推测界面。
export function renderMenu(next,app){
  const lines=app?['| 命令 | 参数 | 执行效果 |','| --- | --- | --- |']:[];
  for(const item of next){
    const label=(item.recommended?'⭐ 推荐 ':'')+'`'+item.command+'`';
    const arg=!item.argument?'无':item.argument.startsWith('<')?'必填':'选填';
    const effect=text(item.description.replaceAll('\n',' '));
    lines.push(app?'| '+label+' | '+arg+' | '+effect+' |':'- '+label+' · '+arg+' · '+effect);
  }
  return lines.join('\n');
}

// 只合并相邻、同类、已完成且有相同依据的固定评审者。不能跨步骤推断配置。
function groups(runtime,review,mainStatus){
  const rows=[];
  const replaced=new Set(runtime.reviewers?.filter(a=>a.replaced).map(a=>a.role));
  const differences=new Set(runtime.threadComparison?.differences?.map(d=>d.role));
  for(const {role,agent,state} of runtimeRows(review,runtime,mainStatus)){
    const d=agent?.display;
    const substitute=agent && !agent.replaced && replaced.has(role);
    const key=state==='已完成' && /^[PC]R[1-5]$/.test(role) && !substitute && !differences.has(role)
      && d?.model && d.effort && [d.modelSource,d.effortSource].every(s=>s==='本轮报告'||s==='线程配置')
      && JSON.stringify([d.model,d.effort,d.modelSource,d.effortSource]);
    const prev=rows.at(-1);
    if(key && prev?.key===key && role===prev.first.slice(0,2)+(Number(prev.first[2])+prev.count)){
      prev.label=prev.first+'–'+role;
      prev.count++;
    }else{
      rows.push({first:role,label:role+(substitute?'（替补）':''),count:1,key,cells:runtimeCells(d),state});
    }
  }
  return rows;
}

export function renderRuntime(runtime,review,app,steps){
  const lines=app?['| 执行者 | 模型 | 思考强度 | 配置来源 | 完成情况 |','| --- | --- | --- | --- | --- |']:[];
  const notes=[];
  for(const step of steps??[{runtime,review}]){
    const prefix=step.label?step.label+' · ':'';
    let rows;
    // 单步历史数据损坏时仍展示其余步骤和当前菜单，不让展示错误中断已落盘的操作。
    try{
      if(step.runtime)rows=groups(step.runtime,step.review,step.status??'已完成');
    }catch{ /* 损坏的记录和缺失的记录同样不能作为配置依据。 */ }
    if(!rows){
      notes.push('- '+prefix+(step.label?'缺少当时的推理配置。':'本次推理配置无法读取。'));
      continue;
    }
    for(const row of rows){
      const name=prefix+text(row.label);
      const state=row.state+(row.count>1?' '+row.count+'/'+row.count:'');
      const [model,effort,source]=row.cells;
      lines.push(app?'| '+[name,model,effort,source,state].join(' | ')+' |':
        '- '+name+' · '+model+' / '+effort+' · '+source+' · '+state);
    }
    const comparison=step.runtime.threadComparison;
    if(comparison?.status==='different'){
      notes.push('- '+prefix+'线程配置可能尚未同步。');
      for(const d of comparison.differences??[])notes.push('- '+text(d.role)+(d.replaced?'（已替换）':'')+
        ' · '+(d.field==='effort'?'思考强度':'模型')+' · 主会话 '+text(d.main)+'，子 Agent '+text(d.value));
    }
  }
  return [lines.join('\n'),notes.join('\n')].filter(Boolean).join('\n\n');
}

// 只接受工作流生成的相对路径；即使旧记录被移动或文件不可读，也不重试业务命令。
const artifact=/^(?:summary\.md|explorations\/e\d+\/(?:topics\/\d+|summary)\.md|plans\/v\d+(?:\.tests)?\.md|implementations\/v\d+\.md|reviews\/\d+-(?:code|plan)\.md|checkpoints\/[a-z0-9-]+\/diagnosis\.json)$/;
function fileOf(id,relative){
  if(!isTaskId(id)||typeof relative!=='string'||!artifact.test(relative))return;
  return safePath('tasks',id,relative);
}

export function documentLink(id,label,relative,app){
  try{
    const file=fileOf(id,relative);
    if(!file || !fs.statSync(file,{throwIfNoEntry:false})?.isFile())return label+'（文档缺失）';
    if(!app)return label+' `.kn/tasks/'+id+'/'+relative+'`';
    const target=file.split(path.sep).join('/').replace(/[%\s()#?<>[\]`\\]/gu,c=>encodeURIComponent(c)
      .replaceAll('(','%28').replaceAll(')','%29'));
    return '['+label+']('+target+')';
  }catch{
    return label+'（文档不可读）';
  }
}

const actionName={plan:'规划',code:'实现','review-plan':'评审','review-code':'评审'};
const stepLabel=s=>actionName[s.action]+' v'+(s.action.endsWith('plan')?s.plan:s.code);
const outcomes={blocked:'有阻塞',advice:'通过，有建议',pass:'通过',incomplete:'未完成'};

function documentLabel(step,final){
  if(!step.action.startsWith('review-'))return stepLabel(step);
  const outcome=step.gaps?.length?'未完成，有缺口':outcomes[step.outcome]??'结果未记录';
  return stepLabel(step)+' · '+outcome+(final?' · 完整评审报告':'');
}

function documents(out,app,run){
  const id=out.task??out.released;
  const links=new Map();
  function add(label,file){
    if(file && !links.has(file))links.set(file,documentLink(id,label,file,app));
  }
  const file=out.completed;
  if(out.outcome==='done')add('任务归档总结','summary.md');
  if(file?.startsWith('plans/'))add('规划 v'+out.plan,file);
  if(file?.startsWith('implementations/'))add('实现 v'+out.code,file);
  // 按实际完成顺序展示步骤。同一份最终报告、规划和停止诊断只引用一次。
  for(const s of run?.steps??[])add(documentLabel(s,s.path===file),s.path);
  if(file?.startsWith('reviews/'))add(run?.stopped?'历史完整评审报告':'完整评审报告',file);
  if(run?.existing)add('复用规划评审报告',run.existing);
  if(out.explorationLinksMarkdown)links.set('explore',out.explorationLinksMarkdown);
  if(out.task && !out.error && !file?.startsWith('explorations/')){
    add('规划 v'+out.plan,out.latestPlan);
    add('测试矩阵',out.testMatrix);
    add('最近实现记录',out.latestCode);
    add('最近评审报告（历史）',out.latestReview);
  }
  if(run?.stopped)add('停止诊断',run.stopped.path);
  return [...links.values()].map(line=>line.startsWith('- ')?line:'- '+line).join('\n');
}

function savedPlanStep(id,file,label){
  try{
    const ref=fileOf(id,file);
    if(ref){
      const {runtime,review}=read(safePath(ref+'.json'));
      return {label,runtime,review};
    }
  }catch{ /* 旧任务可能没有结构化记录，不能用本次配置补齐。 */ }
  return {label};
}

function executionSteps(out,review,run){
  if(out.error)return [{runtime:out.runtime,status:'命令未完成'}];
  if(!run)return;
  const steps=[];
  if(run.existing){
    steps.push({label:'本次复用',runtime:out.runtime},
      savedPlanStep(out.task,run.existing,'历史评审 v'+out.plan));
  }else if(!run.steps.length){
    steps.push({label:'历史评审 v'+out.code,review,runtime:out.runtime,status:'历史记录'});
  }
  for(const s of run.steps){
    const label=stepLabel(s);
    if(s===run.steps.at(-1))steps.push({label,review,runtime:out.runtime});
    else if(s.action.endsWith('plan'))steps.push(savedPlanStep(out.task,s.path,label));
    else steps.push({label,runtime:s.runtime,review:s.action==='review-code'?
      {roles:review.roles,completedRoles:s.completedRoles}:undefined});
  }
  if(run.stopped)steps.push({label:'诊断',runtime:run.stopped.runtime,status:'已停止'});
  return steps;
}

export function renderFooter(out,{app=false,full=false,review}={}){
  const run=review && (out.lastReview?.phase==='plan'?out.autoPlan:out.autoCode);
  const status=full || !out.task || !out.state?out.taskStatusMarkdown:
    renderTaskStatus({...out,id:out.task,op:out.operation},out.operation?'interrupted':out.state,{compact:true,app});
  const sections=[documents(out,app,run),section((review?'八、':'')+'任务状态',status),
    section((review?'九、':'')+'本次推理配置',renderRuntime(out.runtime,review,app,executionSteps(out,review,run)))];
  if(out.next?.length)sections.push(section((review?'十、':'')+'接下来可以执行',renderMenu(out.next,app)));
  return sections.filter(Boolean).join('\n\n');
}
