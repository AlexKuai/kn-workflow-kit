import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach} from 'node:test';
import {createHash} from 'node:crypto';
import {root,base} from '../../.agents/kn/scripts/workspace.mjs';

// 直接运行用例文件时也不允许写到仓库或真实任务目录。
if(path.relative(fs.realpathSync(os.tmpdir()),path.dirname(root)) ||
   !/^kn-unit-[A-Za-z0-9]+$/.test(path.basename(root))){
  throw Error('请用 node validation/unit.mjs 在独立临时项目中执行');
}
afterEach(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}));

export const main={model:'sample',effort:'high',source:'测试配置'};
export function task(state='planned'){
  return {id:'KN-20261220-金额校验',state,round:1,plan:1,code:0,issues:[],reviews:[],artifacts:[],
    decisions:[],requirements:['精确保存金额'],op:{id:'review-1',action:'review-plan',notes:[]}};
}

export function finding(key='精度',level='P2'){
  return {key,level,refs:['R1'],trigger:'超过安全整数范围',requiredProperty:'精确到分',
    beforeCode:'需先确定金额的表示方式',location:'P1',evidence:'使用浮点数',impact:'丢失精度',fix:'改用整数'};
}

export const location=(t,name)=>path.join(base,'tasks',t.id,name);
export function artifact(t,name,text){
  const file=location(t,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,text);
  return {path:name,hash:createHash('sha256').update(text).digest('hex')};
}

export function plan(t,body='精确保存金额'){
  const item={...artifact(t,'plan-'+t.plan+'.md',body),action:'plan',plan:t.plan};
  t.artifacts.push(item);
  return item;
}

// 独立构造已有完整评审的文件及摘要，不调用待测的评审或聚合函数。
export function baseline(t,body,carry={}){
  const version=t.plan;
  plan(t,body);
  const report='report-'+version+'.md';
  t.artifacts.push({...artifact(t,report,'已核实'),plan:version,action:'review-plan'});
  const members={PR1:{first:artifact(t,report+'.first','初审'),final:artifact(t,report+'.final','复核')}};
  const planning={carry,baseReport:t.reviews.at(-1)?.report};
  const proof=artifact(t,report+'.json',JSON.stringify({review:{members,planning}}));
  const last={round:t.round,phase:'plan',plan:version,outcome:'pass',report,gaps:[],coverageHash:proof.hash};
  t.reviews.push(last);
  return last;
}
