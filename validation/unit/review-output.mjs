import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderReview,renderArchive} from '../../.agents/kn/scripts/review-output.mjs';

const last={phase:'plan',round:1,plan:2,code:0,outcome:'blocked',gaps:[]};
const review={roles:['PR1','PR2','PR3','PR4'],members:{},old:[],findings:[],planning:{mode:'full',reason:'首次'}};
test('旧范围说明只指向评审开始前，完成情况与是否放行分别显示',()=>{
  const prior={...review,planning:{mode:'full',reason:'本轮尚无完整评审'},completedRoles:review.roles};
  const convergence={ready:false,streak:1,added:1,reopened:0,derived:0,duplicates:0};
  const blocked=renderReview(prior,{...last,convergence},[]);
  assert.match(blocked,/完整评审 · 评审开始前.*可复用/);
  assert.match(blocked,/评审已完成.*4\/4[\s\S]*尚未通过/);
  assert.doesNotMatch(blocked,/本轮尚无完整评审/);
  const missing=renderReview({...prior,completedRoles:['PR1'],planning:{mode:'focused',basePlan:1}},
    {...last,outcome:'incomplete',gaps:['缺少覆盖'],convergence},[]);
  assert.match(missing,/聚焦复审 · 基于规划 v1[\s\S]*评审未完成.*1\/4/);
  assert.doesNotMatch(missing,/评审已完成|可进入实现/);
  const gaps=renderReview(prior,{...last,gaps:['缺口'],convergence},[]);
  assert.match(gaps,/评审未完成.*4\/4/);
});
test('[测试基线] 在原第六节列出两次执行和独立核实，外部文本不会制造新标题',()=>{
  const after={command:'node --test',conditions:'根目录',exitCode:1,failures:[{test:'报表',symptom:'失败\n## 假标题'}]};
  const testComparison={before:{reason:'无执行环境'},after,comparable:false};
  const baseline={result:'gap',evidence:'缺少历史结果'};
  const md=renderReview({...review,testComparison,baseline},{...last,phase:'code'},[]);
  assert.match(md,/六、实际效果验证[\s\S]*未测.*无执行环境[\s\S]*退出码 1[\s\S]*报表[\s\S]*缺少历史结果/);
  const kept=renderReview({...review,testComparison,baseline:{result:'existing',current:after,evidence:'仍然存在'}},{...last,phase:'code'},[]);
  assert.match(kept,/本次实现前已有失败[\s\S]*报表/);
  assert.equal(md.match(/^## /gm).length,7);
});
const issue=(id,level)=>({id,level,location:'规划第 2 节',description:'超出范围',title:'金额溢出',
  trigger:'超过上限',evidence:'结果为负',impact:'金额错误',fix:'限制上限',roles:['PR1','PR2'],
  beforeCode:'必须先约定边界',requiredProperty:'拒绝溢出'});

test('[回执] 同版复评展示变更来源，单列范围外提醒并转义路径与证据',()=>{
  const target={number:3,files:2,batches:[1],counts:{task:1,other:1}};
  const outside=[{location:'a.js',impact:'不兼容',evidence:'独立命令\n## 假章节',outside:{reason:'独立工具'},fix:'单独修复'}];
  const md=renderReview({...review,planning:undefined,findings:[],outside,target},
    {...last,phase:'code',outcome:'pass'},[]);
  assert.match(md,/代码评审第 3 次.*本任务 1 个文件.*其他工作 1 个文件/);
  assert.match(md,/范围外提醒.*独立工具/);
  assert.equal(md.match(/^## /gm).length,7);
});

test('[回执] 按严重性和编号数值排序，规划阻塞和建议分节且字段固定',()=>{
  const findings=['F10P2','F3P3','F12P0','F2P2','F4P1'].map(s=>issue(s.slice(0,-2),s.slice(-2)));
  const md=renderReview({...review,findings},last,[]);
  assert.deepEqual([...md.matchAll(/^### [🔴🔵] (F\d+) /gmu)].map(m=>m[1]),['F12','F4','F2','F10','F3']);
  assert.deepEqual(md.match(/^## .+$/gm),['## 一、评审结果总览','## 二、阻塞问题（4）','## 三、非阻塞建议（1）',
    '## 四、历史问题复核','## 五、移交实现验证项','## 六、规划可实施性与收敛分析','## 七、评审范围与缺口']);
  const first=md.split('### 🔴')[1];
  assert.deepEqual([...first.matchAll(/^- \*\*([^*]+)\*\*/gm)].map(m=>m[1]),['问题位置','问题描述','触发条件','实际影响','评审证据',
    '必须在实现前解决的原因','修订必须满足的条件','修复建议','评审来源']);
  assert.match(first,/评审来源.*PR1、PR2/);
  const advice=md.split('### 🔵')[1];
  assert.doesNotMatch(advice,/实施前|实现前|修订必须/);
  assert.match(advice,/改进建议.*限制上限/);
  assert.equal(findings[0].id,'F10');
});

test('旧发现和多行证据保留原意，不能插入标题或额外字段',()=>{
  const f={id:'F9',level:'P2',evidence:'x|y\n## 篡改\r\n- **伪造** <b>test</b>',location:'a_b[1].js:2',impact:'影响',fix:'建议'};
  const md=renderReview({...review,findings:[f]},last,[]);
  assert.equal(md.match(/^## /gm).length,7);
  assert.doesNotMatch(md,/^[-] \*\*伪造|<b>|undefined|null/gm);
  assert.match(md,/评审证据.*篡改/);
  assert.match(md,/问题描述.*未单独记录/);
  assert.match(md,/触发条件.*未记录/);
});

test('区分旧项未核实、保留、回归和衍生，未决争议不会冒充已解决',()=>{
  const r={...review,old:['F2','F3','F4'],previous:{F4:{level:'P2',title:'金额溢出'}},resolved:{F2:'已补回归测试'},findings:[
    issue('F3','P1'),{...issue('F5','P1'),relation:'regression',related:'F5'},
    {...issue('F6','P1'),relation:'derived',related:'F2'}]};
  const md=renderReview(r,{...last,gaps:['未决争议 F4']},[]);
  assert.match(md,/F2.*已解决.*已补回归测试/);
  assert.match(md,/F3.*仍待处理/);
  assert.match(md,/仍需复核旧项 F4，原结论保留/);
  assert.match(md,/F4.*原 P2.*金额溢出.*未核实/);
  assert.match(md,/历史关联.*回归.*F5/);
  assert.match(md,/历史关联.*衍生.*F2/);
  assert.match(md,/未决争议 F4/);
});

test('代码评审区分未实测、验证缺口、仲裁和已替换角色，归档保留证据',()=>{
  const r={roles:['CR5'],members:{CR5:{final:{path:'evidence/a.json'}}},old:[],findings:[],completedRoles:[],
    browserImpact:{required:true,ran:false,old:[],main:{decision:'uncertain',reason:'调用不明',evidence:'共享接口'}},
    targets:['playwright'],verdicts:{A:{choice:'unknown',evidence:'无法确定'}}};
  const result={...last,phase:'code',code:1,outcome:'incomplete',gaps:['浏览器不可用']};
  const md=renderReview(r,result,[{id:'V1',target:'playwright',expected:'出现按钮',status:'pending'}]);
  assert.match(md,/固定评审者.*0\/1/);
  assert.match(md,/需要 Playwright.*缺少实测/);
  assert.match(md,/调用不明/);
  assert.match(md,/V1.*待验证/);
  assert.match(md,/无法确定/);
  const status='| 项目 | 当前状态 |\n| --- | --- |\n| 任务 ID | KN-示例 |';
  const body=renderArchive(md,{review:r,runtime:{main:{},reviewers:[{role:'CR5',replaced:true}]}},result,'附加说明',status);
  assert.ok(body.includes('## 八、任务状态\n\n'+status+'\n\n## 九、本次推理配置'));
  assert.match(body,/CR5.*已替换/);
  assert.match(body,/附加说明/);
  assert.match(body,/\.\.\/evidence\/a.json/);
});

test('已验证的入口逐项展示证据，旧版没有新增字段也能重新显示',()=>{
  const r={roles:['CR4','CR5'],members:{CR4:{final:{path:'evidence/test.json'}},
    CR5:{first:{path:'evidence/first.json'},final:{path:'evidence/end.json'},proofs:[{path:'evidence/run.txt'}]}},
    targets:['cli'],runs:[{kind:'cli',entry:'示例命令',expected:'返回 2',actual:'返回 2',evidence:'run.txt'}],
    scope:{C1:'cli.js'},browserImpact:{required:false,ran:false,old:[],main:{decision:'not_applicable',reason:'独立命令',evidence:'cli.js'}},
    old:[],findings:[]};
  const result={...last,phase:'code',code:1,outcome:'pass'};
  const items=[{id:'V1',target:'cli',trigger:'输入 1',expected:'返回 2',status:'verified',
    proof:{CR4:{evidence:'断言有效'},CR5:{evidence:'已运行命令'}}}];
  const md=renderReview(r,result,items);
  assert.match(md,/固定评审者完成.*2\/2/);
  assert.match(md,/移交验证通过.*1\/1/);
  assert.match(md,/CR4.*断言有效[\s\S]*CR5.*已运行命令/);
  assert.match(md,/无需 Playwright/);
  assert.match(md,/cli.*示例命令.*实际 返回 2.*run.txt/);
  const display={model:'test',effort:'high',modelSource:'本轮报告',effortSource:'线程配置'};
  const runtime={main:{display},reviewers:r.roles.map(role=>({role,display}))};
  const archive=renderArchive(md,{review:{...r,completedRoles:r.roles},runtime},result,'无','KN-示例');
  assert.match(archive,/CR4.*test.*high.*模型 本轮报告、强度 线程配置.*已完成/);
  assert.match(archive,/\[实测证据 run.txt\]\(\.\.\/evidence\/run.txt\)/);
  assert.doesNotMatch(archive,/补充分析|undefined/);
});

test('[回执] 关键行为和高影响回归给出来源、保护对象、修复前证据和余项',()=>{
  const result={...last,phase:'code',code:3};
  const items=[{id:'V1',critical:true,risk:'误写',refs:['R1'],initial:'A=12',unchanged:'A',status:'pending'},
    {id:'V2',regression:true,source:'F1',status:'verified',before:{method:'review',code:1,actual:'A=37',file:{path:'evidence/old.json'}}},
    {id:'V3',regression:true,source:'F2',status:'pending'}];
  const f={...issue('F1','P1'),basis:'R1',mechanism:'写错记录',item:'V2'};
  const r={quality:true,roles:[],members:{},old:[],findings:[f],verificationItems:items};
  const md=renderReview(r,result,items);
  for(const field of ['回归已验证 | 1/2','待核实 V1、V3','保持 A','风险 误写','修复前 v1','A=37','缺少真实失败证据','错误机制','回归验证'])
    assert.ok(md.includes(field),field);
  const runtime={main:{display:{}},reviewers:[]};
  assert.match(renderArchive(md,{review:r,runtime},result,'无','KN-示例'),/V2 修复前失败证据.*evidence\/old.json/);
  assert.match(renderReview({...review,quality:true},last,items),/随规划交给实现/);
});
