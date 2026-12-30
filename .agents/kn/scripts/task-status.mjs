import {operationName} from './guidance.mjs';
import {isTaskId} from './naming.mjs';
import {pendingQuestion} from './questions.mjs';
import {activeItems,verificationSummary} from './verification.mjs';

// 只翻译已确定的状态。允许的动作和唯一推荐仍由菜单决定。
const labels={
  idle:'⚪ 当前会话未绑定任务',
  exploring:'🔵 探索中',
  'explore-ready':'🟢 探索成果可移交规划',
  planned:'🟡 已规划，待评审',
  'plan-pass':'🟢 规划评审通过',
  'plan-advice':'🟡 规划评审通过，保留建议',
  'plan-blocked':'🔴 规划评审存在阻塞',
  'plan-incomplete':'🟠 规划评审未完成',
  'plan-changed':'🟠 规划发生外部变更',
  coded:'🟡 已实现，待评审',
  'code-pass':'🟢 代码评审通过',
  'code-advice':'🟡 代码评审通过，保留建议',
  'code-blocked':'🔴 代码评审存在阻塞',
  'code-incomplete':'🟠 代码评审未完成',
  interrupted:'🟠 操作中断，等待恢复',
  paused:'⏸️ 任务已暂停并解绑',
  done:'✅ 任务已归档并解绑'
};
const unknown='未记录';
const number=n=>Number.isSafeInteger(n) && n>=0;
const count=list=>Array.isArray(list)?list.length+' 项':unknown;
const progress=value=>value==='0/0'?'0/0（无适用项）':value;

function issues(rows,advice){
  if(!Array.isArray(rows))return unknown;
  const items=rows.filter(i=>i.status!=='closed' && (i.level==='P3')===advice);
  if(!items.length)return '0 项';
  const open=items.filter(i=>i.status==='open').length;
  const pending=items.filter(i=>i.status==='pending-verification').length;
  if(open+pending!==items.length)return unknown;
  return [open && open+' 项待处理',pending && pending+' 项已处理，待复核'].filter(Boolean).join('，');
}

function exploration(e){
  if(!e)return '未探索';
  if(!number(e.version))return unknown;
  return 'e'+e.version+(typeof e.active==='boolean'?(e.active?'（探索中）':'（已结束）'):'');
}

export function renderTaskStatus(t,state,{compact=false,app=false}={}){
  let label=Object.hasOwn(labels,state)?labels[state]+'（`'+state+'`）':unknown;
  if(!t)return label;
  if(state==='interrupted' && t.op){
    label+=' · '+operationName(t)+(pendingQuestion(t.op)?'待答':'检查点');
  }
  const e=t.exploration;
  // 首次规划前没有 V 项。旧版规划没有验证记录时不能推断为零。
  const items=Array.isArray(t.verificationItems)?activeItems(t):t.plan===0?[]:null;
  const counts=items && verificationSummary(items);
  const rows=[
    ['任务 ID',isTaskId(t.id)?t.id:unknown],
    ['任务状态',label],
    ['需求轮次',!number(t.round)?unknown:t.round?'第 '+t.round+' 轮':'第 0 轮（尚未规划）'],
    ['探索版本',exploration(e)],
    ['规划版本',number(t.plan)?'v'+t.plan:unknown],
    ['实现版本',number(t.code)?'v'+t.code:unknown],
    ['待移交需求',e?count(e.pending):'0 项'],
    ['探索缺口',e?count(e.gaps):'0 项'],
    ['阻塞问题',issues(t.issues,false)],
    ['非阻塞建议',issues(t.issues,true)],
    ['关键行为验证',counts?progress(counts.critical):unknown],
    ['回归验证',counts?progress(counts.regression):unknown],
    ['移交验证',items?progress(items.filter(v=>v.status==='verified').length+'/'+items.length):unknown]
  ];
  if(compact){
    const versions=rows.slice(2,6);
    const details=rows.slice(6).filter(([,value])=>value!=='0 项' && value!=='0/0（无适用项）');
    const lines=[rows[0][1]+' · '+label];
    if(app)lines.push('','| 需求轮次 | 探索 | 规划 | 实现 |','| --- | --- | --- | --- |',
      '| '+versions.map(([,value])=>value).join(' | ')+' |');
    else lines.push('',versions.map(([key,value],i)=>i?key.slice(0,2)+' '+value:value).join(' · '));
    if(details.length)lines.push('',details.map(([k,v])=>k+' '+v).join(' · '));
    return lines.join('\n');
  }
  return ['| 项目 | 当前状态 |','| --- | --- |',...rows.map(([field,value])=>'| '+field+' | '+value+' |')].join('\n');
}
