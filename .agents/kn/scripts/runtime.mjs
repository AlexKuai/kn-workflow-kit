// 文件默认值只供显式诊断。日常回执只看本轮报告和当前线程的配置。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './workspace.mjs';
import { readThreads } from './threads.mjs';

const codexHome=()=>process.env.CODEX_HOME || path.join(os.homedir(),'.codex');

const keys = new Map([
  ['model','model'], ['model_reasoning_effort','effort'],
  ['agents.default_subagent_model','subagentModel'],
  ['agents.default_subagent_reasoning_effort','subagentEffort'],
  ['agents.default.model','subagentModel'], ['agents.default.model_reasoning_effort','subagentEffort']
]);
function lines(file){
  try {
    if(fs.lstatSync(file).isFile())return fs.readFileSync(file,'utf8').split(/\r?\n/);
  }catch{ /* 可选配置不可读 */ }
  return [];
}
function reference(file) {
  const out = {};
  let table = '';
  for (const line of lines(file)) {
    if (line.trimStart().startsWith('[')) {
      table = line.match(/^\s*\[([\w.]+)\]\s*(?:#.*)?$/)?.[1] ?? '?';
      continue;
    }
    const pair = line.match(/^\s*([\w.]+)\s*=\s*(['"])([a-zA-Z0-9._:/-]+)\2\s*(?:#.*)?$/);
    if (!pair) continue;
    const key = keys.get(table ? table + '.' + pair[1] : pair[1]);
    if (key) out[key]=pair[3];
  }
  return out;
}
export function hints() {
  return {source:'仅配置参考，可能被配置层、启动参数或会话选择覆盖',
    user:reference(path.join(codexHome(),'config.toml')),
    project:reference(path.join(root,'.codex','config.toml'))};
}

function indexHome(){
  const home=codexHome();
  // 只识别用户配置顶层的单行路径，项目配置不能将查询重定向到其他位置。
  for(const line of lines(path.join(home,'config.toml'))){
    if(line.trimStart().startsWith('['))break;
    if(!/^\s*sqlite_home\s*=/.test(line))continue;
    const value=line.match(/^\s*sqlite_home\s*=\s*(?:'([^']+)'|("(?:[^"\\]|\\.)+"))\s*(?:#.*)?$/);
    if(!value)return '';
    try{return value[1]??JSON.parse(value[2]);}catch{return '';}
  }
  return process.env.CODEX_SQLITE_HOME || home;
}

function sample(members){
  const parent=process.env.CODEX_THREAD_ID;
  return parent?readThreads(indexHome(),parent,members):[];
}

// 仅保留宿主报告的字段。display 和 threadConfig 不能通过 payload 注入或进入 compatible 门禁。
export function reported({model,effort,source}){
  return {model:model??null,effort:effort??null,source};
}

function describe(report,threadConfig){
  const display={};
  const fallback=report.role && report.source.includes('继承')?'继承，未核实':'未知';
  for(const key of ['model','effort']){
    display[key]=report[key] || threadConfig?.[key] || null;
    display[key+'Source']=report[key]?'本轮报告':threadConfig?.[key]?'线程配置':fallback;
  }
  return {...report,...(threadConfig && {threadConfig}),display};
}

function compare(values,members,roles){
  const differences=[];
  let complete=roles.every(role=>members.some(m=>m.role===role));
  for(const key of ['model','effort']){
    const main=values[0]?.[key];
    for(const [i,m] of members.entries()){
      const value=values[i+1]?.[key];
      if(!main || !value)complete=false;
      else if(value!==main)differences.push({role:m.role,replaced:!!m.replaced,field:key,main,value});
    }
  }
  return {status:differences.length?'different':complete?'consistent':'incomplete',differences};
}

// 只接收已登记的角色，逐步归档。管理命令不回查历史角色。
export function receipt({main={source:'未知'},reviewers,advisor}={},roles=[],read=sample){
  const members=reviewers??(advisor?[advisor]:[]);
  if(advisor)roles=[advisor.role??'PA'];
  let values=read(members);
  let comparison;
  if(roles.length){
    comparison=compare(values,members,roles);
    if(comparison.status==='different'){
      values=read(members);
      comparison=compare(values,members,roles);
    }
  }
  const result={main:describe(reported(main),values[0])};
  const rows=members.map(({threadWindow,...m},i)=>describe(m,values[i+1]));
  if(reviewers)result.reviewers=rows;
  if(advisor)result.advisor=rows[0];
  if(comparison)result.threadComparison=comparison;
  return result;
}
