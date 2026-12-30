import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderMenu,renderRuntime,renderFooter,documentLink} from '../../.agents/kn/scripts/receipt.mjs';
import {artifact,location} from './fixture.mjs';
import {renderTaskStatus} from '../../.agents/kn/scripts/task-status.mjs';

const task='KN-20261230-金额';
const state={task,state:'code-blocked',round:1,plan:2,code:3,
  exploration:{version:1,active:false,pending:['需求'],gaps:['未决']},
  issues:[{status:'open',level:'P1'},{status:'pending-verification',level:'P3'}],
  verificationItems:[{id:'V1',status:'pending',critical:true,regression:true}]};
const display={model:'同型号',effort:'high',modelSource:'本轮报告',effortSource:'线程配置'};
const actor=(role,changes={})=>({role,display:{...display,...changes}});
const runtime={main:{display},reviewers:['CR1','CR2','CR3','CR4','CR5'].map(r=>actor(r))};
const review={roles:['CR1','CR2','CR3','CR4','CR5'],completedRoles:['CR1','CR2','CR3','CR4','CR5']};
const next=[
  {command:'$kn:code',recommended:true,argument:'[实现约束或修复说明]',description:'修复当前阻塞。'},
  {command:'$kn:plan',argument:'<需求或修订内容>',description:'开启第 2 轮。\n保留阻塞。'},
  {command:'$kn:status',argument:'',description:'查看任务状态。'}
];
test('日常状态保留版本、待复核、移交和异常，显式查询完整列出 13 项',()=>{
  const taskStatusMarkdown=renderTaskStatus({...state,id:task},state.state);
  const out={...state,runtime,next,taskStatusMarkdown};
  for(const app of [true,false]){
    const md=renderFooter(out,{app,review});
    assert.ok(!md.includes(taskStatusMarkdown));
    for(const k of [task,'code-blocked','第 1 轮','e1','v2','v3','待移交需求','探索缺口','待处理','待复核','关键行为验证','回归验证','移交验证','0/1'])assert.ok(md.includes(k),k);
    assert.equal(md.includes('| 需求轮次 | 探索'),app);
    assert.ok(renderFooter(out,{app,full:true}).includes(taskStatusMarkdown));
    assert.match(renderFooter({...out,verificationItems:undefined},{app}),/关键行为验证.*未记录/);
  }
});
test('菜单参数和命令分开，保留唯一推荐、顺序及重要影响',()=>{
  for(const app of [true,false]){
    const md=renderMenu(next,app);
    assert.equal(md.includes('| 命令 | 参数 |'),app);
    assert.equal(md.match(/⭐/g).length,1);
    assert.match(md,/⭐.*\x60\$kn:code\x60.*选填.*修复当前阻塞[\s\S]*\$kn:plan.*必填.*第 2 轮.*保留阻塞[\s\S]*\$kn:status.*无/);
    assert.doesNotMatch(md,/实现约束|需求或修订内容/);
  }
});
test('同一步内已核实的评审者按模型、强度、双来源、完成情况分组，不吞掉配置差异',()=>{
  for(const app of [true,false]){
    const md=renderRuntime(runtime,review,app);
    assert.match(md,/主会话.*同型号/);
    assert.match(md,/CR1–CR5.*同型号.*high.*本轮报告.*线程配置.*5\/5/);
    assert.equal(md.includes('| 执行者 |'),app);
    const different=structuredClone(runtime);
    different.reviewers[2]=actor('CR3',{modelSource:'线程配置'});
    different.reviewers[3]=actor('CR4',{effort:'xhigh'});
    different.threadComparison={status:'different',differences:[{role:'CR4',field:'effort',main:'high',value:'xhigh'}]};
    const rows=renderRuntime(different,{...review,completedRoles:review.roles.slice(0,4)},app);
    assert.match(rows,/CR1–CR2/);
    assert.match(rows,/CR3.*线程配置/);
    assert.match(rows,/CR4.*xhigh/);
    assert.match(rows,/CR5.*有缺口/);
    assert.match(rows,/主会话 high.*xhigh/);
    assert.doesNotMatch(rows,/CR1–CR5/);
  }
});
test('替代、仲裁、未启动及未核实不并入普通完成组，配置也不能覆盖角色',()=>{
  const rows=renderRuntime({main:{},reviewers:[actor('CR1'),actor('CR2'),actor('CR3'),
    actor('CR4',{effort:null,effortSource:'继承，未核实'}),{...actor('CR1'),replaced:true},actor('AR')]},
    {...review,verdicts:{F1:{}}},false);
  for(const check of [/主会话.*未知/,/CR1.*替补/,/CR1.*已替换/,/CR2–CR3/,/CR4.*继承，未核实/,/CR5.*未启动/,/AR.*已完成/])assert.match(rows,check);
  assert.match(renderRuntime({main:{},advisor:{...actor('EA'),status:'complete'}},undefined,true),/EA.*已完成/);
});

test('文档只引用本任务中存在的工作流文件，拒绝跨任务和任意路径',()=>{
  const other='KN-20261230-其他';
  for(const id of [task,other])artifact({id},'plans/v1.md','规划');
  artifact({id:task},'extra.md','其他内容');
  assert.equal(decodeURIComponent(documentLink(task,'规划','plans/v1.md',true)),
    '[规划]('+location({id:task},'plans/v1.md').replaceAll('\\','/')+')');
  assert.equal(documentLink(task,'规划','plans/v1.md',false),'规划 `.kn/tasks/'+task+'/plans/v1.md`');
  for(const file of ['../'+other+'/plans/v1.md','extra.md','plans/v2.md',location({id:other},'plans/v1.md')])
    assert.equal(documentLink(task,'规划',file,true),'规划（文档缺失）');
  assert.equal(documentLink('../'+other,'规划','plans/v1.md',false),'规划（文档缺失）');
  fs.symlinkSync(location({id:other},'plans'),location({id:task},'implementations'),
    process.platform==='win32'?'junction':'dir');
  assert.equal(documentLink(task,'实现','implementations/v1.md',true),'实现（文档不可读）');
});

test('自动规划独立呈现每步的配置，历史配置损坏或缺失时不能复用当前值',()=>{
  const plan={action:'plan',plan:1,path:'plans/v1.md'};
  const last={action:'review-plan',plan:1,path:'reviews/1-plan.md'};
  const out={...state,plan:1,code:0,lastReview:{phase:'plan'},runtime,next,autoPlan:{steps:[plan,last]}};
  const file=plan.path+'.json';
  artifact({id:task},file,JSON.stringify({runtime:{main:actor('主会话',{model:'历史模型'})}}));
  const render=()=>renderFooter(out,{review});
  assert.match(render(),/规划 v1 · 主会话.*历史模型[\s\S]*评审 v1 · 主会话.*同型号/);
  for(const data of ['{','{}','{"runtime":{"reviewers":{}}}']){
    artifact({id:task},file,data);
    assert.match(render(),/规划 v1 · 缺少当时的推理配置/);
  }
  const reuse=renderFooter({...out,autoPlan:{steps:[],existing:last.path}},{review});
  assert.match(reuse,/本次复用.*主会话[\s\S]*历史评审 v1 · 缺少当时/);
});

test('诊断停止、未完成和状态不可读都不伪造可用命令',()=>{
  const md=renderFooter({error:'读取失败',runtime,taskStatusMarkdown:'无法读取任务状态。'});
  assert.match(md,/无法读取任务状态[\s\S]*主会话.*命令未完成/);
  assert.doesNotMatch(md,/接下来可以执行/);
  const stopped={runtime:{main:actor('主会话')},path:'checkpoints/abc/diagnosis.json'};
  const out={...state,runtime,autoCode:{steps:[],stopped}};
  assert.match(renderFooter(out,{review}),/停止诊断[\s\S]*历史评审 v3.*历史记录[\s\S]*诊断 · 主会话.*已停止/);
  out.autoCode.steps=[{action:'code',code:2,runtime},{action:'review-code',code:2,runtime,completedRoles:review.roles},
    {action:'review-code',code:3}];
  assert.match(renderFooter(out,{review}),/实现 v2 · 主会话[\s\S]*评审 v2 · CR1–CR5[\s\S]*评审 v3 · CR1–CR5/);
});
