// Codex 的本地索引是可选数据源。只支持已核对的结构，不枚举其他数据库或回退到会话文件。
import fs from 'node:fs';
import path from 'node:path';
import {hash} from './workspace.mjs';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const rolePath=/^\/root\/[a-zA-Z0-9_-]{1,128}$/;
const efforts=new Set(['none','minimal','low','medium','high','xhigh']);

// 登记时固定父线程及时间范围。恢复或接管不能让同名新线程顶替旧角色。
export function threadWindow(op,parent=process.env.CODEX_THREAD_ID){
  const start=Date.parse(op.started);
  if(uuid.test(parent) && Number.isFinite(start))return {parent:hash(parent),start,end:Date.now()};
}

function config(row){
  const model=typeof row?.model==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(row.model)?row.model:null;
  const effort=efforts.has(row?.reasoning_effort)?row.reasoning_effort:null;
  if(model || effort)return {model,effort};
}

function match(db,parent,{agent,threadWindow:w}){
  if(w?.parent!==hash(parent) || !Number.isSafeInteger(w.start) || !Number.isSafeInteger(w.end) ||
      w.start>w.end || w.end>Date.now())return;
  const column=uuid.test(agent)?'id':rolePath.test(agent)?'agent_path':null;
  if(!column || agent===parent)return;
  const rows=db.prepare('SELECT t.id, t.model, t.reasoning_effort FROM thread_spawn_edges e '+
    'JOIN threads t ON t.id=e.child_thread_id WHERE e.parent_thread_id=? AND t.'+column+
    '=? AND t.created_at_ms BETWEEN ? AND ? LIMIT 2').all(parent,agent,w.start,w.end);
  if(rows.length===1 && uuid.test(rows[0].id) && rows[0].id!==parent)return rows[0];
}

export function readThreads(home,parent,members){
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!uuid.test(parent) || (major===22 && minor<13) || (major===23 && minor<4))return [];
  try{
    if(!path.isAbsolute(home) || /^[/\\]{2}/.test(home))return [];
    const file=path.join(home,'state_5.sqlite');
    if(!fs.lstatSync(file).isFile())return [];
    const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
    const db=new DatabaseSync(file,{readOnly:true});
    try{
      db.exec('BEGIN');
      const main=db.prepare('SELECT model, reasoning_effort FROM threads WHERE id=?').get(parent);
      if(!main)return [];
      const values=[config(main)];
      try{
        const rows=members.map(m=>match(db,parent,m));
        // 同一个子线程分别用 ID 和路径登记时，不能当作两份独立证据。
        for(const row of rows)values.push(row && rows.filter(r=>r?.id===row.id).length===1?config(row):undefined);
      }catch{ /* 子线程关系表不可用时仍可展示主线程配置。 */ }
      return values;
    }finally{db.close();}
  }catch{return [];}
}
