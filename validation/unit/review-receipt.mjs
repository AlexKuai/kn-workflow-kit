import {test} from 'node:test';
import assert from 'node:assert/strict';
import {artifact} from './fixture.mjs';
import {renderReviewReceipt} from '../../.agents/kn/scripts/review-receipt.mjs';
import {renderReview,renderArchive} from '../../.agents/kn/scripts/review-output.mjs';
import {decisionSummary} from '../../.agents/kn/scripts/guidance.mjs';

const roles=['CR1','CR2','CR3','CR4','CR5'];
const display={model:'示例模型',effort:'high',modelSource:'本轮报告',effortSource:'线程配置'};
const ids=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+(i+1));
const context={
  task:'KN-20261229-示例',completed:'reviews/8-code.md',
  decisionSummary:{markdown:'本次不能归档，推荐修复'},
  taskStatusMarkdown:'本轮真实状态表',
  runtime:{main:{display},reviewers:roles.map(role=>({role,display}))},
  lastReview:{phase:'code',outcome:'blocked',code:5,gaps:[]},
  next:[{command:'$kn:code',argument:'[修复说明]',recommended:true,description:'修复前复现。\n修复后复验。'},
    {command:'$kn:plan',argument:'<变更>',recommended:false,description:'进入下一轮。'}]
};
const finding=(id,title,level='P2')=>({id,title,level,impact:'影响'+id,trigger:'触发条件'+id,
  location:'入口.js:8',description:'完整的问题描述'+id,evidence:'复现证据'+id,fix:'修复措施'+id,roles:['CR2']});
const base={roles,completedRoles:roles,members:Object.fromEntries(roles.map(role=>[role,{}])),
  findings:[],scope:{R1:'要求'},old:[],resolved:{},quality:true,verificationItems:[]};
function verified(n){
  const proof={CR4:{evidence:'当前断言的完整结果'},CR5:{evidence:'本轮实际入口的完整证据'}};
  return ids('V',n).map((id,i)=>({id,status:'verified',trigger:'复现输入'+id,target:'library',expected:'原值',
    critical:i<7,refs:['R1'],risk:'精度丢失',regression:i>=11,source:'F'+i,proof}));
}
function runs(n,kind='library'){
  return ids('入口',n).map((entry,i)=>({entry,kind,expected:'成功',actual:'运行原文'+i,evidence:'proof'+i+'.txt'}));
}
const rows=md=>[...md.matchAll(/^- \*\*(F\d+) · (P\d)\*\*/gm)].map(m=>m[1]+m[2]);

test('移交项实测失败显示对应预期和实际值，不能把非零退出码自行判为失败',()=>{
  const review={...base,verificationItems:[{id:'V1',status:'pending',trigger:'提交',proof:{failed:true,
    CR5:{result:'fail',run:'err.log',evidence:'读回不一致'}}}],
    runs:[{kind:'cli',entry:'save',item:'V1',evidence:'err.log',expected:'保存一次',actual:'写入两次'},
      {kind:'cli',entry:'bad',expected:'拒绝',actual:'拒绝',exitCode:2,evidence:'error.log'}]};
  for(const app of [false,true]){
    const md=renderReviewReceipt(review,context,app);
    assert.match(md,/V1.*实测失败.*预期 保存一次.*实际 写入两次/);
    assert.doesNotMatch(md,/bad|拒绝/);
  }
});

const planRoles=['PR1','PR2','PR3','PR4'];
const planReview={...base,roles:planRoles,completedRoles:planRoles,planning:{mode:'focused',basePlan:1,carry:{R1:{}}},
  findings:[finding('F5','精度'),finding('F9','帮助','P3')]};
const planResult={...context,plan:2,completed:'reviews/2-plan.md',runtime:{main:{display}},
  decisionSummary:{markdown:'当前规划存在阻塞，先修订。'},lastReview:{phase:'plan',round:2,plan:2,outcome:'blocked',
    fixedRoles:{done:4,total:4},gaps:[],convergence:{streak:2,blockers:1,added:1,derived:0,reopened:0,duplicates:0,
      trend:[{plan:1,count:2},{plan:2,count:1}],recurring:[{id:'F5',versions:2}],
      stall:{kind:'repeat',previousRoots:['F5'],roots:['F5']}}}};

test('规划复评保留检查依据、历史趋势和全部待移交编号，已验证项仅计数',()=>{
  const item={target:'cli',trigger:'加倍',expected:'结果精确',status:'pending'};
  const out={...planResult,verificationItems:[{...item,id:'V1',critical:true},{...item,id:'V2',regression:true},
    {...item,id:'V3'},{id:'V4',status:'verified'},{id:'V5',status:'retired'}]};
  const md=renderReviewReceipt(planReview,out,true);
  assert.match(md,/F5 \| P2 \| 入口.js:8 .*精度.*影响F5/);
  assert.match(md,/F9 \| P3 .*修复措施F9.*影响F9/);
  assert.match(md,/聚焦复审.*规划 v1[\s\S]*提前停滞[\s\S]*F5 及关联根因阻塞 2 版/);
  assert.match(md,/沿用上次覆盖依据 1 项/);
  assert.match(md,/V1.*关键行为.*结果精确[\s\S]*V2.*回归[\s\S]*V3.*待验证[\s\S]*已验证 1\/4/);
  assert.doesNotMatch(md,/V4|V5|CR5|代码评审|复现证据|undefined/);
  assert.match(renderReviewReceipt(planReview,{...planResult,verificationItems:[]}),/无适用项/);
  const original={...planResult,lastReview:{...planResult.lastReview,convergence:undefined}};
  assert.match(renderReviewReceipt(planReview,original),/收敛统计未记录/);
  assert.match(renderReviewReceipt({...planReview,planning:undefined},original),/旧版评审未记录/);
});

test('不同轮次、范围变化、同版重评与不完整记录不能作为本版阻塞变化的依据',()=>{
  const prior={phase:'plan',plan:1,round:2,fixedRoles:{done:4,total:4},gaps:[],outcome:'blocked',convergence:{blockers:2}};
  const show=(row,artifacts=[])=>renderReviewReceipt(planReview,planResult,false,{reviews:[row],artifacts});
  assert.match(show(prior),/阻塞变化 · v1 2 项 → v2 1 项/);
  for(const changes of [{round:1},{plan:2},{phase:'code'},{gaps:['未完成']},{outcome:'incomplete'},
    {fixedRoles:{done:3,total:4}},{convergence:{}}]){
    assert.match(show({...prior,...changes}),/暂无可比较的完整评审/);
  }
  assert.match(show(prior,[{action:'plan',plan:2,scopeChanged:true}]),/暂无可比较的完整评审/);
  const lastReview={...context.lastReview,round:1,plan:1};
  const task={artifacts:[],reviews:[{phase:'code',plan:1,round:1,code:4,gaps:[],fixedRoles:{done:5,total:5},
    outcome:'blocked',codeConvergence:{complete:true,blockers:3}}]};
  const r={...base,codeConvergence:{complete:true,blockers:0,groups:[],causes:[],trend:[]}};
  assert.match(renderReviewReceipt(r,{...context,lastReview},true,task),/阻塞变化 · v4 3 项 → v5 0 项/);
});

test('复核缺口下仍保留已处理旧项的原位置和影响，当前发现只算一次',()=>{
  const issues=[{...finding('F2','旧约束','P1'),status:'pending-verification'}];
  const out={...planResult,issues,lastReview:{...planResult.lastReview,gaps:['缺少历史问题复核 F2']}};
  const r={...planReview,old:['F2','F5'],planning:{mode:'full',reason:'此前有缺口'}};
  for(const app of [true,false]){
    const md=renderReviewReceipt(r,out,app);
    assert.match(md,/仅列已确认发现/);
    assert.match(md,/未核实.*F2.*P1.*旧约束.*入口.js:8.*影响F2.*已处理，待复核/);
    assert.match(md,/仍待处理 · F5/);
    assert.match(md,/缺少历史问题复核 F2/);
    assert.match(md,/阻塞问题（1）/);
    assert.doesNotMatch(md,/阻塞变化 ·|P1 1 项/);
  }
});

test('自动规划保留顾问采纳决定、评审步骤缺口和历史复用，不能把旧结果当作新一轮通过',()=>{
  const step={action:'review-plan',plan:2,outcome:'blocked',gaps:['缺少依据'],path:planResult.completed};
  const advisor={plan:1,status:'complete',response:{adopted:false,reason:'已有明确决定'}};
  const run={steps:[step],reason:'incomplete',reviews:0,advisor};
  const render=autoPlan=>renderReviewReceipt(planReview,{...planResult,autoPlan});
  assert.match(render(run),/完整评审 0\/3.*缺口[\s\S]*PA.*未采纳.*已有明确决定[\s\S]*评审 v2.*未完成，有缺口/);
  assert.match(render({...run,advisor:{...advisor,response:{adopted:true,reason:'已验证'}}}),/PA.* · 采纳 · 已验证/);
  assert.match(render({...run,advisor:{plan:1,status:'unavailable',gap:'顾问不可用'}}),/PA.*顾问不可用/);
  assert.match(render({steps:[],existing:step.path,reason:'ready',reviews:0}),/完整评审 0\/3.*复用历史结论/);
});

test('[精简回执] 五版代码样例的第五版逐项对照会话和归档，普通 P2 也不得漏列',()=>{
  const old=Array.from({length:9},(_,i)=>'F'+(26+i));
  const items=verified(28).concat([0,1,2].map(i=>({id:'V'+(29+i),status:'pending',regression:true,source:'F'+(35+i)})));
  const findings=['初始化','读取标识','回调异常','错误分类','超时越界','校验示例'].map((name,i)=>({
    ...finding('F'+(35+i),name,i===5?'P3':'P2'),...(i<3?{item:'V'+(29+i)}:{})}));
  const r={...base,old,resolved:Object.fromEntries(old.map(id=>[id,'关闭依据'+id])),
    scope:Object.fromEntries(['R1',...ids('P',89),...ids('M',43),...ids('C',62)].map(key=>[key,'内容'])),
    verificationItems:items,findings:findings.toReversed(),runs:[...runs(4,'cli'),...runs(31)],targets:['cli','library'],
    browserImpact:{required:false,ran:false,main:{decision:'not_applicable',reason:'无网页入口'},CR5:{decision:'not_applicable',reason:'仅类库'}},
    codeConvergence:{closed:9,added:5,high:3,streak:4,complete:true,trigger:'streak',strategy:'优先检查隔离边界',
      groups:[{basis:'观测故障不得中断业务',ids:['F35','F36','F37']}],causes:[],created:['V29','V30','V31'],
      existing:28,verified:28,trend:[{code:3,blockers:8},{code:4,blockers:7},{code:5,blockers:5}]}};
  const before=structuredClone(r);
  const lastReview={...context.lastReview,codeConvergence:r.codeConvergence,newIssues:findings.map(f=>f.id)};
  const out={...context,lastReview,state:'code-blocked',issues:findings.map(f=>({...f,phase:'code'}))};
  out.decisionSummary=decisionSummary(out);
  artifact({id:out.task},out.completed,'评审');
  const live=renderReviewReceipt(r,out);
  const detail=renderReview(r,context.lastReview,items);
  const archive=renderArchive(detail,{review:r,runtime:context.runtime},context.lastReview,'补充分析正文',context.taskStatusMarkdown);
  assert.deepEqual(r,before);
  const expected=['F35P2','F36P2','F37P2','F38P2','F39P2','F40P3'];
  assert.deepEqual(rows(live),expected);
  assert.deepEqual([...archive.matchAll(/^### [🔴🔵] (F\d+) · (P\d)/gmu)].map(m=>m[1]+m[2]),expected);
  for(const f of findings){
    assert.ok(live.includes(f.impact));
    assert.ok(archive.includes(f.evidence) && archive.includes(f.location) && archive.includes(f.trigger));
  }
  assert.match(live,/旧项.*9\/9.*[\s\S]*v4.*7.*v5.*5/);
  assert.match(live,/F35、F36、F37.*观测故障不得中断业务/);
  assert.match(live,/关键行为 7\/7.*回归 17\/20.*全部 28\/31/);
  assert.match(live,/既有验证 28\/28/);
  assert.match(live,/待补修复前证据/);
  for(const pair of [/V29.*F35/,/V30.*F36/,/V31.*F37/])assert.match(live,pair);
  assert.match(live,/CLI 4 条.*类库 31 条/);
  assert.match(live,/无需 Playwright/);
  assert.match(live,/需求 1.*规划行 89.*测试矩阵行 43.*变更文件 62/);
  assert.ok(live.includes('完整评审报告 `.kn/tasks/KN-20261229-示例/reviews/8-code.md`'));
  assert.match(archive,/关闭依据F26[\s\S]*本轮实际入口的完整证据[\s\S]*运行原文30[\s\S]*补充分析正文/);
  assert.doesNotMatch(archive,/接下来可以执行|本次不能归档/);
  assert.doesNotMatch(live,/关闭依据F|当前断言的完整结果|运行原文|复现证据|proof\d+\.txt/);
  const short=live.split('\n\n## 八、')[0];
  const previous=detail.replace('\n\n',()=> '\n\n'+out.decisionSummary.markdown+'\n\n');
  assert.ok(short.length<previous.length/3);
  assert.ok(short.split('\n').length<previous.split('\n').length/2);
  console.log('同一合成输入的前七节（行数、字符数）',previous.split('\n').length,[...previous].length,short.split('\n').length,[...short].length);
});

test('已通过验证和实测记录增加时只改变计数，不增加行数，零项和旧报告区分未知',()=>{
  const show=n=>renderReviewReceipt({...base,verificationItems:verified(n),runs:runs(n)},context);
  assert.equal(show(2).split('\n').length,show(108).split('\n').length);
  assert.match(show(108),/全部 108\/108/);
  assert.match(show(0),/无适用项/);
  const legacy=renderReviewReceipt({...base,quality:undefined,verificationItems:undefined,completedRoles:undefined,
    findings:[{id:'F8',level:'P1',impact:'历史影响'}]},context);
  assert.match(legacy,/F8.*P1.*历史影响/);
  assert.match(legacy,/未记录/);
  assert.doesNotMatch(legacy,/undefined|null|0\/0|无需 Playwright/);
});

test('优先级和编号排序，转义不可信的多行内容，建议保留动作和影响',()=>{
  const f=finding('F10','a|b\n## 假标题\u2028| <img> [x] '+ '长'.repeat(300));
  const md=renderReviewReceipt({...base,findings:[f,finding('F7','帮助','P3'),finding('F3','精度'),finding('F5','越界','P0')]},context);
  assert.deepEqual(rows(md),['F5P0','F3P2','F10P2','F7P3']);
  assert.equal(md.match(/^## /gm).length,10);
  assert.ok(md.includes('a\\|b'));
  assert.doesNotMatch(md,/<img>|\u2028|长{150}/);
  assert.match(md,/F10.*影响F10/);
  assert.match(md,/F7.*P3.*修复措施F7.*影响F7/);
});

test('无法核实旧阻塞、失败、缺证、待仲裁和待复核相邻场景均可定位，不把缺口当成新问题',()=>{
  const gaps=['未决争议 amount','缺少实际入口验证 playwright','V3 缺少修复前真实失败证据','缺少历史问题复核 F3'];
  const lastReview={...context.lastReview,gaps};
  const r={...base,findings:[finding('F1','精度')],old:['F1','F2','F3'],previous:{F3:{level:'P1',title:'重复执行'}},
    resolved:{F2:'已关闭'},verdicts:{amount:{choice:'unknown',evidence:'原始分歧'}},
    verificationItems:[{id:'V1',status:'pending',proof:{failed:true,CR4:{result:'fail'},CR5:{result:'fail'}}},
      {id:'V3',status:'pending',source:'F1',regression:true,proof:{CR4:{result:'gap',evidence:'缺少有效断言'}}}],
    adjacent:[{id:'A1',status:'pending',source:'F1',item:'V3'}],
    targets:['playwright'],browserImpact:{required:true,ran:false,main:{reason:'影响未明'}}};
  const md=renderReviewReceipt(r,{...context,lastReview});
  assert.deepEqual(rows(md),['F1P2']);
  for(const gap of gaps)assert.ok(md.includes(gap));
  assert.match(md,/F3.*P1.*重复执行/);
  assert.match(md,/V1.*实测失败/);
  assert.match(md,/V3.*缺少有效断言/);
  assert.match(md,/A1.*F1.*V3/);
  assert.match(md,/需要 Playwright.*缺少实测/);
  assert.doesNotMatch(md,/已关闭|已通过全部验证/);
});

test('保留基线异常、仲裁及替补者，线程配置有差异须列出实际来源',()=>{
  const runtime={...context.runtime,reviewers:[...context.runtime.reviewers,{role:'CR1',replaced:true,display},{role:'AR',display}],
    threadComparison:{status:'different',differences:[{role:'CR4',field:'effort',main:'high',value:'medium'}]}};
  const md=renderReviewReceipt({...base,browserImpact:{required:true,ran:true,explicit:true},verdicts:{a:{choice:'CR4'}},
    testComparison:{comparable:true,same:[],absent:[],added:[{test:'新用例',symptom:'失败'}]},
    baseline:{result:'defect',evidence:'实际金额异常'}},{...context,runtime});
  assert.match(md,/CR1.*已替换/);
  assert.match(md,/AR.*已完成/);
  assert.match(md,/CR4.*high.*medium/);
  assert.match(md,/新增失败 1[\s\S]*实际金额异常/);
  assert.match(md,/需要 Playwright.*实测/);
});

test('复评突出持续阻塞及关联，不重复关闭清单，失败和仅有一方证据时点出复验场景',()=>{
  const r={...base,findings:[finding('F12','未恢复')],old:['F12','F13'],resolved:{F13:'历史关闭详情'},
    codeConvergence:{added:0,high:1,streak:1,complete:false,groups:[],trend:[],created:[],
      causes:[{id:'F12',kind:'persistent',prior:'F12'},{id:'F15',kind:'preexisting'},{id:'F16',kind:'unknown'}]},
    outside:[{location:'sample.js:2',impact:'独立工具的问题'}],
    verificationItems:[{id:'V1',source:'plan',critical:true,trigger:'读回金额',status:'pending',proof:{CR4:{result:'pass'}}},
      {id:'V2',source:'F12',trigger:'快速重试',status:'pending',proof:{failed:true,CR5:{result:'fail',evidence:'余额重复增加'}}},
      {id:'V3',status:'retired'}],
    adjacent:[{id:'A1',source:'F12',status:'verified'},{id:'A2',source:'F13',status:'retired'}],
    verdicts:{sample:{choice:'dismiss'}},browserImpact:{required:true,old:['F12'],finding:true,ran:true},
    testComparison:{comparable:false},baseline:{result:'gap',evidence:'未复测'}};
  const md=renderReviewReceipt(r,{...context,lastReview:{...context.lastReview,gaps:['V1 未完成独立核实，CR4 pass，CR5 缺失']}});
  assert.match(md,/未完成独立核实/);
  assert.match(md,/未计入|不计入/);
  assert.match(md,/同一根因仍存在.*F12/);
  assert.match(md,/仍待处理.*F12/);
  assert.match(md,/V1.*读回金额/);
  assert.match(md,/V2.*快速重试.*余额重复增加/);
  assert.match(md,/范围外提醒.*sample.js/);
  assert.match(md,/相邻修复已验证 1\/1/);
  assert.doesNotMatch(md,/V1（plan）|历史关闭详情|V3|A2|F12（关联 F12）/);
});

test('自动实现的末次回执逐步列出角色与停止依据，历史复用不得误报为本次新评审',()=>{
  const implementation={action:'code',code:5,path:'implementations/v5.md',
    runtime:{main:{display},advisor:{role:'CA',display,status:'complete'}}};
  const prior={action:'review-code',code:4,path:'reviews/7-code.md',completedRoles:[...roles,'AR'],
    runtime:{...context.runtime,reviewers:[...context.runtime.reviewers,{role:'AR',display}]}};
  const last={...prior,code:5,path:context.completed};
  const stopped={path:'checkpoints/op/diagnosis.json',runtime:{main:{display}},advisor:{gap:'顾问不可用'},
    diagnosis:{failed:[{id:'F1',attempts:[{code:4,response:'改入口',failure:'仍少一位'},{code:5,response:'改写入',failure:'仍舍入'}]}]},
    repair:{analysis:'转换发生更早',stop:'原始输入不可用'}};
  const render=steps=>renderReviewReceipt(base,{...context,autoCode:{steps,reviews:steps.length?2:0,reason:'stalled',stopped}});
  for(const s of [prior,implementation,last,stopped])artifact({id:context.task},s.path,'归档');
  const md=render([prior,implementation,last]);
  for(const s of [prior,implementation,last,stopped])assert.ok(md.includes(s.path));
  assert.match(md,/评审 v4 · AR .*已完成/);
  assert.match(md,/实现 v5 · CA .*已完成/);
  assert.match(md,/F1.*改入口.*仍少一位.*改写入.*仍舍入/);
  assert.match(md,/诊断 · 主会话.*已停止/);
  assert.match(md,/顾问不可用/);
  assert.match(render([]),/历史评审.*本次未新增评审/);
});
