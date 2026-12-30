import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {root,expected} from './skills.mjs';
import {sandbox,issue,report} from './fixture.mjs';
import {decisionSummary} from '../.agents/kn/scripts/guidance.mjs';
import {renderTaskStatus} from '../.agents/kn/scripts/task-status.mjs';
import {authorize,menu} from '../.agents/kn/scripts/rules.mjs';

const manualPath=path.join(root,'.agents','kn','用户手册.md');
const manual=fs.readFileSync(manualPath,'utf8').replaceAll('\r','');
const rows=tag=>manual.split('<!-- '+tag+' -->\n')[1].split('\n\n')[0].split('\n')
  .slice(2).map(row=>row.split('|').slice(1,-1).map(x=>x.trim().replaceAll('`','')));
const args=Object.fromEntries(rows('命令表').map(([cmd,argument])=>[cmd,argument==='—'?'':argument]));
const states=rows('状态表');
const unbound=['idle','paused'];
test('手册的日常规划使用版本摘要，查询示例保留完整状态',()=>{
  const example=manual.split('**简化回执示例**')[1].split('## 5 核心概念')[0];
  assert.match(example,/\| 需求轮次 \| 探索 \| 规划 \| 实现 \|[\s\S]*\| 第 1 轮 \| 未探索 \| v1 \| v0 \|/);
  assert.doesNotMatch(example,/阻塞问题 \| 0 项/);
  const table=manual.split('**完整状态示例**')[1].split('\n\n')[1];
  const plan={id:'KN-20261215-命令行整数加法器',round:1,plan:1,code:0,issues:[],verificationItems:[]};
  assert.equal(table,renderTaskStatus(plan,'planned'));
});

test('手册三种首屏示例与指定评审状态、原因和推荐一致',()=>{
  const samples=manual.split('### 评审结束后怎样定位问题')[1].split('| 顺序 |')[0]
    .match(/^> \*\*.*(?:\n>.*)*/gm).map(s=>s.replace(/^> ?/gm,''));
  const inputs=[
    ['plan-advice','plan',[{id:'F1',phase:'plan',level:'P3',title:'补充空输入示例'},
      {id:'F2',phase:'plan',level:'P3'}],[],{done:4,total:4}],
    ['code-blocked','code',[{id:'F1',phase:'code',level:'P1',title:'保存写错工作区'},
      {id:'F3',phase:'code',level:'P2'}],[]],
    ['code-incomplete','review-code',[],['缺少实际入口验证 playwright']]
  ];
  assert.equal(samples.length,inputs.length);
  for(const [i,[state,cmd,issues,gaps,fixedRoles]] of inputs.entries()){
    const next=[{command:'$kn-'+cmd,argument:'[补充]',recommended:true}];
    const actual=decisionSummary({state,issues,next,lastReview:{newIssues:['F1','F3'],gaps,fixedRoles}});
    assert.equal(actual.markdown,samples[i]);
  }
});

function checkMenu(state,next) {
  const row=states.find(r=>r[0]===state);
  assert.ok(row,state);
  const legal=[row[2],...(row[3]==='—'?[]:row[3].split('、')),'$kn-status'];
  // 中断时暂停是恢复之外的第二个操作，状态查询排在最后。
  if(state==='interrupted')legal.splice(1,0,'$kn-pause');
  else if(!unbound.includes(state))legal.push('$kn-pause');
  assert.deepEqual(next.map(x=>x.command),legal,state);
  assert.deepEqual(next.filter(x=>x.recommended).map(x=>x.command),[row[2]]);
}

test('手册目录、章节、相对链接和场景标记可用',()=>{
  const headings=[...manual.matchAll(/^## (\d+) (.+)$/gm)];
  assert.deepEqual(headings.map(m=>Number(m[1])),Array.from({length:20},(_,i)=>i+1));
  const anchors=headings.map(m=>m[1]+'-'+m[2]);
  for(const id of anchors)assert.ok(manual.includes('](#'+id+')'),id);
  // 目录仍须完整列出二十章。正文和 README 可直达编号小节或纯中文四级标题。
  for(const [,chapter,section,title] of manual.matchAll(/^### (\d+)\.(\d+) ([\p{Script=Han}]+)$/gmu))
    anchors.push(chapter+section+'-'+title);
  for(const [,title] of manual.matchAll(/^#### ([\p{Script=Han}]+)$/gmu))anchors.push(title);
  assert.ok(anchors.includes('163-已有项目的规划与测试'));
  assert.ok(anchors.includes('在哪里回看探索图文'));
  for(const [,link] of manual.matchAll(/\]\(#([^)]+)\)/g))assert.ok(anchors.includes(link),link);
  for(const rel of ['README.md','CONTRIBUTING.md','AGENTS.md','产品设计原则与演进路线.md','参考技能能力对照.md','validation/README.md','validation/验收报告.md']) {
    const md=fs.readFileSync(path.join(root,rel),'utf8');
    for(const [,target,anchor] of md.matchAll(/\]\(([^)\s#]+)(?:#([^)]*))?\)/g)) {
      if(target.includes('://'))continue;
      const absolute=path.resolve(root,path.dirname(rel),target);
      assert.ok(fs.existsSync(absolute),rel+' '+target);
      if(absolute===manualPath && anchor)assert.ok(anchors.includes(anchor),rel+' '+anchor);
    }
  }
  assert.ok(fs.readFileSync(path.join(root,'README.md'),'utf8').includes('](.agents/kn/用户手册.md)'));
  assert.deepEqual(Object.keys(args).sort(),expected.map(k=>'$'+k));
  assert.deepEqual(states.map(row=>row[0]).sort(),['idle','paused','interrupted','exploring','explore-ready','plan-changed','planned',
    'plan-pass','plan-blocked','plan-advice','plan-incomplete','coded','code-pass','code-blocked','code-advice','code-incomplete'].sort());
  assert.deepEqual([...scenarios.keys()].sort(),Object.keys(cases).sort());
  assert.equal(scenarios.size,manual.match(/<!-- 场景 /g).length);
});

test('手册列明两类评审的独立问题模板与移交、复用和不完整评审',()=>{
  const section=manual.split('### 评审结束后怎样定位问题\n')[1].split('### 独立规划顾问')[0];
  assert.match(section,/\$kn-auto-code[\s\S]*完整评审 2\/3[\s\S]*停止诊断/);
  assert.match(section,/\| F2 \| P1 \| src\/double.js 第 8 行 \|[\s\S]*\*\*F2 · P1\*\*.*src\/double.js 第 8 行/);
  assert.match(section,/复用可靠结论.*不新增评审次数/);
  assert.match(section,/阻塞问题（1）[\s\S]*🔴 F2 · P1[\s\S]*修复建议[\s\S]*非阻塞建议（1）[\s\S]*🔵 F1 · P3[\s\S]*改进建议/);
  assert.match(section,/必须在实现前解决的原因.*修订必须满足的条件/);
  assert.match(section,/V 项.*不计入普通建议/);
  assert.match(section,/评审未完成.*未核实的旧项仍然保留/);
});

test('手册区分 CLI 恢复入口与任务恢复，覆盖原线程和解绑情形',()=>{
  const section=manual.split('### 日常启动、关闭与恢复会话\n')[1]?.split(/^##+ /m)[0];
  assert.ok(section);
  const flags='--approve-for-me --enable default_mode_request_user_input';
  const shell=[...section.matchAll(/^```sh\n([^\n]+)\n```$/gm)].map(m=>m[1]);
  assert.deepEqual(shell,['codex resume --last','codex resume','codex'].map(cmd=>cmd+' '+flags));
  assert.match(section,/`\/resume`/);
  assert.match(section,/```mermaid\nflowchart/);
  const cases=rows('会话恢复');
  assert.deepEqual(cases.map(([scenario,bound,action])=>[scenario,bound,action]),[
    ['原会话，命令已完成','是','按回执继续'],
    ['原会话，命令中断','是','$kn-resume'],
    ['全新会话','否','$kn-resume 任务ID'],
    ['已暂停','否','$kn-resume 任务ID'],
    ['已归档','否','不可恢复']
  ]);
});

test('逐项核对手册 16 种情形下的白名单、推荐项及参数规则',()=>{
  for(const [state] of states) {
    const hasPlanIssues=['plan-advice','plan-blocked'].includes(state);
    const t=unbound.includes(state)?null:{state,op:state==='interrupted'?{}:null,
      issues:hasPlanIssues?[{phase:'plan',status:'open'}]:[]};
    if(state.startsWith('explor'))t.exploration={active:true,pending:['订单查询'],gaps:state==='exploring'?['范围']:[]};
    const next=menu(t,state==='paused');
    checkMenu(state,next);
    for(const skill of expected) {
      const name='$'+skill, action=skill.slice(3);
      const item=next.find(x=>x.command===name);
      const optionalAuto=['planned','plan-blocked','plan-advice','plan-incomplete','plan-pass'].includes(state);
      const ready=state==='explore-ready';
      const label=name==='$kn-plan'?args[name].split(' 或 ')[hasPlanIssues||ready?1:0]:
        name==='$kn-auto-plan'?args[name].split(' 或 ')[optionalAuto||ready?1:0]:
        name==='$kn-explore'?args[name].split(' 或 ')[state.startsWith('explor')?1:0]:args[name];
      if(item) assert.equal(item.argument,label,state+' '+name);
      for(const input of ['','测试']) {
        const allowed=item && (input?label!=='':!label.startsWith('<'));
        const invoke=()=>authorize(t,action,input);
        if(allowed)assert.doesNotThrow(invoke,state+' '+name);
        else assert.throws(invoke,state+' '+name);
      }
    }
  }
});

test('手册的首次规划、同轮 v13 和实现后换轮菜单与真实脚本回执逐行一致',ctx=>{
  const s=sandbox(ctx);
  function compare(result,commands){
    const menu=(result.reviewMarkdown??result.receiptMarkdown).split('接下来可以执行\n\n')[1];
    const lines=menu.split('\n').filter(line=>!commands || commands.some(cmd=>line.includes('`'+cmd+'`')));
    if(!commands)assert.deepEqual(lines.slice(0,2),['| 命令 | 参数 | 执行效果 |','| --- | --- | --- |']);
    assert.equal(commands?lines.length:lines.length-2,commands?.length??8);
    assert.ok(manual.includes(lines.join('\n')),lines.join('\n'));
  }
  s.bind({KN_SESSION_ID:'one',KN_VIEW:'app'});
  compare(s.doPlan());
  s.bind('one');
  for(let version=2;version<=13;version++){
    s.ok('plan','补充验收条件');
    assert.equal(s.finish().plan,version);
  }
  s.ok('review-plan');
  const passed=s.finish(report());
  const commands=['$kn-plan','$kn-auto-plan'];
  compare(passed,commands);
  compare(s.doCode(),commands);
  s.ok('plan','增加切换动画');
  const next=s.finish();
  assert.deepEqual([next.task,next.round,next.plan,next.code],[passed.task,2,14,1]);
});

const scenarios=new Map([...manual.matchAll(/<!-- 场景 (\w+) -->\n```text\n([\s\S]+?)\n```/g)]
  .map(([,name,body])=>[name,body.split('\n')]));
// Each step independently specifies the expected result. ! means refusal without changes.
const cases={
  orientation:['exploring','explore-ready','planned'],
  adaptive:['exploring','explore-ready','explore-ready','explore-ready','planned'],
  explore:['exploring','explore-ready','planned','plan-pass','explore-ready','planned','coded','explore-ready','planned'],
  autoCode:['planned','plan-pass','code-pass','done'],
  automatic:['planned','plan-pass','coded'],
  stall:['planned','plan-pass','coded'],
  quick:['planned','plan-pass','coded','code-pass','done'],
  invalid:['!','!','planned','!','!','planned'],
  skip:['planned','coded','planned','coded','code-pass','done'],
  handoff:['planned','plan-pass','coded','code-incomplete','!','code-pass','done'],
  replan:['planned','plan-blocked','planned','plan-pass','plan-pass','coded'],
  switch:['planned','paused','planned','coded','code-pass','done','planned','planned'],
  fix:['planned','coded','code-blocked','coded','code-pass','done'],
  advice:['planned','plan-advice','coded','code-advice','code-advice','done'],
  web:['planned','coded','code-incomplete','!','code-advice','planned','coded','code-pass','done'],
  carry:['planned','plan-blocked','planned','coded','code-blocked','planned','coded','code-pass','done'],
  interrupt:['planned','interrupted','interrupted','coded','code-pass','done','planned']
};
function reviewInput(name,outcome,index) {
  const old=name==='advice'?'F2':'F1';
  const data={};
  if(name==='web')data.entry='playwright';
  if(name==='web' && outcome!=='code-incomplete')data.browser={tool:'playwright',ran:true,evidence:'模拟页面证据'};
  if(name==='carry'&&index===4)data.resolved={F1:'权限验证已实现'};
  if(name==='carry'&&index===7)data.resolved={F2:'旧入口已移除'};
  if(name==='web'&&index===7||name==='fix'&&index===4||name==='replan'&&index===3)data.resolved={F1:'复核通过'};
  const findings=outcome.endsWith('blocked')?[issue('P1')]:outcome.endsWith('advice')?[issue()]:[];
  if(name==='handoff' && index===1)findings.push({...issue(),trigger:'断线后按名称查询',verification:{target:'cli',expected:'仍能找到本地记录'}});
  if(name==='handoff' && index===5)data.checks={V1:{result:'pass',test:'按名称查询',assertion:'断线能搜索',actual:'已找到',exitCode:0,evidence:'离线时返回本地记录',run:'run.txt'}};
  if((name==='fix' || name==='carry') && outcome==='code-pass')
    data.checks={V1:{result:'pass',test:'CLI 精度回归',assertion:'无舍入',actual:'正确',exitCode:0,evidence:'结果精确',run:'run.txt'}};
  if(name==='advice'&&index===4)findings[0].id=old;
  return report(findings,data);
}
for(const [name,steps] of Object.entries(cases))test('回放手册示例 '+name,ctx=>{
  const {at,ok,fail,finish,write,dir}=sandbox(ctx);
  assert.ok(fs.existsSync(at('.agents','kn','用户手册.md')));
  if(name==='web')write('index.html','<title>模拟网页</title>');
  if(name==='fix')write('sum.cjs','module.exports=a=>a.reduce((x,y)=>x+y)');
  const lines=scenarios.get(name);
  assert.ok(lines,'手册中缺少示例 '+name);
  assert.equal(lines.length,steps.length);
  let task,paused,previous,round=0,plan=0,code=0,state='idle';
  for(const [i,line] of lines.entries()) {
    const [,skill,arg='']=line.match(/^\$(kn-[a-z-]+)(?: (.*))?$/);
    assert.ok(expected.includes(skill));
    const command=skill.slice(3), outcome=steps[i];
    if(outcome==='!'){
      const before=ok('status');
      const file=before.task && path.join(dir(),'task.json');
      const content=file && fs.readFileSync(file,'utf8');
      fail(command,...arg?[arg]:[]);
      assert.deepEqual(ok('status'),before);
      if(file)assert.equal(fs.readFileSync(file,'utf8'),content);
      continue;
    }
    // A bare resume in the switch example represents choosing A from the card.
    const detail=command==='resume'&&paused?paused:arg;
    let result=ok(command,...detail?[detail]:[]);
    if(name==='orientation' && command==='explore'){
      task??=result.task;
      const exploration={topic:'工具调用',summary:'先讨论重复建单，日志细节待定',coverage:[]};
      if(i===0){
        const id=result.operation.id;
        const {pendingQuestion:q}=ok('ask',id,'text','想了解哪个方向？','避免重复建单','日志记录');
        ok('answer',id,q.id,'1');
      }else{
        exploration.change={basis:'input',add:[arg]};
      }
      result=finish(undefined,{exploration});
      assert.deepEqual(result.exploration.pending,i===0?[]:[arg]);
      assert.equal(result.exploration.version,1);
      assert.equal(result.exploration.topics,i+1);
    }else if(name==='adaptive' && command==='explore'){
      task??=result.task;
      const topic=['工具重试','超时处理','幂等性','范围复核'][i];
      const summary=['响应可能丢失，重试可能重复执行','只读工具超时即停止','解释幂等性，未来可考虑自动重试','本期范围已明确'][i];
      const exploration={topic,summary,coverage:[]};
      if(i===1)exploration.change={basis:'input',add:['只读工具超时即停止并报告超时']};
      result=finish(undefined,{exploration});
      assert.equal(result.exploration.version,1);
      assert.equal(result.exploration.topics,i+1);
      assert.deepEqual(result.exploration.gaps,[]);
    }else if(command==='explore'){
      task??=result.task;
      const exploration={topic:'离线订单',summary:'讨论离线读取',coverage:[]};
      if(i>0)exploration.change={basis:'input',add:[arg]};
      result=finish(undefined,{exploration});
      assert.equal(result.exploration.version,i<4?1:i<7?2:3);
    }else if(command==='plan'){
      if(name==='orientation'){
        assert.equal(arg,'');
        assert.match(result.operation.input,/超时.*停止/);
        assert.doesNotMatch(result.operation.input,/避免重复建单|日志记录/);
      }
      if(name==='adaptive'){
        assert.equal(arg,'');
        assert.match(result.operation.input,/只读工具超时即停止并报告超时/);
        assert.doesNotMatch(result.operation.input,/自动重试|幂等性/);
      }
      if(!task){
        assert.notEqual(result.task,previous);
        task=result.task;round=1;plan=code=0;
      } else if(!round || state.startsWith('code') || (name==='explore' && i===8))round++;
      plan++;
      result=finish(undefined,{handled:{F1:'已按案例修订'}});
    } else if(command==='auto-code'){
      assert.equal(result.operation.action,'code');
      write('example.js','// 初次实现 '+(++code));
      assert.equal(finish().operation.action,'review-code');
      assert.equal(finish(report([issue('P2')])).operation.action,'code');
      write('example.js','// 修复 '+(++code));
      assert.equal(finish(undefined,{handled:{F1:'已修正精度'}}).operation.action,'review-code');
      result=finish(report([],{resolved:{F1:'金额读回通过'}}));
      assert.equal(result.autoCode.reviews,2);
      assert.equal(result.autoCode.reason,'ready');
    } else if(command==='auto-plan'){
      assert.equal(result.operation.action,'review-plan');
      result=finish(report([issue('P1')]));
      assert.equal(result.operation.action,'plan');
      result=finish(undefined,{handled:{F1:'改用精确整数运算'},revisions:{F1:{kind:'technical'}}});
      plan++;
      assert.equal(result.operation.action,'review-plan');
      if(name==='stall'){
        result=finish(report([{...issue('P1'),id:'F1'}]));
        assert.equal(result.autoPlan.advisor.status,'pending');
        ok('advisor',result.operation.id,'unavailable','没有独立线程');
        result=finish(undefined,{handled:{F1:'改用逐位运算'},revisions:{F1:{kind:'equivalent'}}});
        plan++;
      }
      result=finish(report([],{resolved:{F1:'已覆盖精度边界'}}));
      assert.equal(result.autoPlan.reviews,name==='stall'?3:2);
      assert.equal(result.autoPlan.reason,'ready');
    } else if(command.startsWith('review-')){
      result=finish(reviewInput(name,outcome,i));
      if(name==='handoff')assert.equal(result.verificationItems[0].status,i===5?'verified':'pending');
    } else if(command==='code' && outcome==='interrupted'){
      result=ok('checkpoint',result.operation.id,'中断前的进度');
    } else if(command==='code' || result.continueAction==='code'){
      if(command==='resume')assert.equal(result.operation.notes[0].note,'中断前的进度');
      if(name==='web')write('index.html','<title>任务列表 '+(++code)+'</title>');
      else write('example.js','// 模拟实现 '+(++code));
      result=finish(undefined,{handled:{F1:'已修复'},...(name==='handoff'?{verification:{V1:'离线用例已执行'}}:{}),
        ...((name==='fix'||name==='carry') && code===2?{verification:{V1:'复核未舍入'}}:{})});
    } else if(command==='resume'){
      task=paused;paused=null;round=plan=1;code=0;
    }
    if(['done','paused'].includes(outcome)){
      assert.equal(result.released,task);
      if(outcome==='paused')paused=task;
      else assert.ok(fs.existsSync(path.join(dir(),'summary.md')));
      previous=task;task=null;
    } else {
      assert.equal(result.task,task);
      assert.equal(result.operation?'interrupted':result.state,outcome);
    }
    assert.deepEqual([result.round,result.plan,result.code],[round,plan,code],line);
    checkMenu(outcome==='done'?'idle':outcome,result.next);
    state=outcome;
  }
});

test('手册记录固定角色和按需仲裁，分工与任务类型匹配',()=>{
  const expected=[
    ['PR1','规划需求符合性'],['PR2','技术可行性'],['PR3','风险与反例'],['PR4','验收与可测试性'],
    ['CR1','代码需求符合性'],['CR2','正确性与反例'],['CR3','工程质量'],['CR4','测试有效性'],
    ['CR5','实际效果'],['AR','争议复核']
  ];
  assert.deepEqual(rows('评审角色').map(r=>r.slice(0,2)),expected);
  assert.match(rows('评审角色')[8][2],/Playwright/);
  assert.match(rows('评审角色')[9][2],/额外创建 1 位/);
});
