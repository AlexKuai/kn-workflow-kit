import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compatible,startPanel,panelStep,aggregate} from '../../.agents/kn/scripts/panel.mjs';
import {pendingQuestion} from '../../.agents/kn/scripts/questions.mjs';
import {task,main,finding,plan,artifact,baseline} from './fixture.mjs';

const exempt={decision:'not_applicable',reason:'单独 CLI',evidence:'仅命令行入口'};
const transfer={...finding('金额','P3'),verification:{target:'cli',expected:'返回整数'}};
const member=(role,agent='agent-'+role)=>({role,agent,independent:true,runtime:main});
function group(phase='plan',setup=()=>{}){
  const t=task();
  t.op.action='review-'+phase;
  setup(t);
  plan(t);
  startPanel(t,[{path:'a.js'}]);
  const p=t.op.panel;
  const send=(stage,input)=>panelStep(t,stage,input);
  const register=(roles=p.roles,extra={})=>send('register',{main,targets:['cli'],browserImpact:exempt,
    members:roles.map(role=>member(role)),...extra});
  const submit=(stage,role,findings=[],extra={})=>send(stage,{members:[{
    role,agent:p.members[role].agent,summary:'已检查',findings,
    ...(stage==='first'?{}:{complete:true,coverage:{R1:'已核实',P1:'已检查',...(phase==='code'?{C1:'命令行'}:{})}}),
    ...extra
  }]});
  function review(rows={},finals={},options={}){
    register(undefined,options);
    for(const r of p.roles)submit('first',r,rows[r]??[],r==='CR5'?{browserImpact:exempt}:{});
    for(const r of p.roles)submit('final',r,rows[r]??[],finals[r]);
  }
  function arbitrate(verdicts){
    register(['AR']);
    submit('first','AR');
    submit('final','AR',[],{verdicts});
  }
  function result(unavailable){
    const data={runtime:{main}};
    const agents=aggregate(t,data,unavailable);
    assert.equal(new Set(agents).size,agents.length);
    return data.review;
  }
  return {t,p,register,send,submit,review,result,arbitrate};
}

test('自动实现的必测范围与本版实际入口取并集，不允许主会话省略必测项',()=>{
  const {register,p}=group('code',t=>t.autoCode={targets:['api','playwright','cli']});
  register();
  assert.deepEqual(p.targets,['cli','api','playwright']);
  assert.equal(p.browserImpact.required,true);
});

test('[身份] 四人规划与五人代码固定分工，不得复用主会话或历史评审，禁止配置漂移',()=>{
  const {t,p,send,register,submit}=group();
  assert.deepEqual(p.roles,['PR1','PR2','PR3','PR4']);
  assert.deepEqual(group('code').p.roles,['CR1','CR2','CR3','CR4','CR5']);
  assert.doesNotThrow(()=>compatible([main,{...main,model:null,effort:null}]));
  for(const bad of [{source:''},{model:undefined},{effort:'low'},{model:'other'}]){
    assert.throws(()=>compatible([main,{...main,...bad}]),/来源|强度|不一致/);
  }
  t.owner=createHash('sha256').update('owner').digest('hex');
  t.reviews.push({agents:['earlier']},{agent:'legacy'});
  for(const agent of ['owner','earlier','legacy',' ']){
    assert.throws(()=>register([],{members:[member('PR1',agent)]}),/独立/);
  }
  assert.throws(()=>register(['CR5']),/固定角色/);
  register(['PR1'],{fullReview:true});
  assert.throws(()=>register(['PR1']),/登记/);
  assert.throws(()=>register([],{members:[member('PR2','agent-PR1')]}),/独立/);
  assert.throws(()=>submit('final','PR1'),/初审/);
  assert.throws(()=>submit('first','PR1',[{...finding(),id:'F1'}]),/历史问题/);
  assert.throws(()=>submit('first','PR1',[finding(),finding()]),/唯一根因/);
  assert.throws(()=>submit('first','PR1',[finding('__proto__')]),/唯一根因/);
  submit('first','PR1',[finding()]);
  assert.throws(()=>submit('first','PR1'),/重复/);
  assert.throws(()=>submit('final','PR1'),/消失/);
  assert.throws(()=>submit('final','PR1',[finding('精度','P3')]),/降级/);
  assert.throws(()=>send('reconcile',{}),/固定角色/);
  send('replace',{members:[member('PR1','fresh')]});
  assert.equal(p.members.PR1.first,undefined);
  assert.equal(p.replaced[0].agent,'agent-PR1');
});

test('CR3 有兼容建议但无用户取舍时，评审说明不产生待答问题或验证缺口',()=>{
  const {t,p,review,send,result}=group('code');
  const advice={key:'amount',level:'P3',location:'a.js:1',trigger:'省略数量',
    evidence:'同一正整数输入旧调用返回原值，新调用抛错，支持范围未定',
    impact:'使用该类型的调用可能中断',fix:'省略数量时直接返回原值'};
  artifact(t,p.folder+'/run.txt','金额 40');
  const runs=[{kind:'cli',entry:'金额',expected:'40',actual:'40',evidence:'run.txt'}];
  review({CR3:[advice]},{CR3:{summary:'范围未定，已有兼容方案，无需提问'},CR5:{runs}});
  send('reconcile',{});
  const r=result();
  assert.equal(pendingQuestion(t.op),undefined);
  assert.deepEqual(r.gaps,[]);
  assert.deepEqual(r.findings.map(f=>[f.key,f.level,f.roles]),[['amount','P3',['CR3']]]);
});

test('[外部变更] 只有证实不影响交付且来源匹配的复核发现可单列，旧项与验证失败不能规避',()=>{
  const external=t=>{t.op.quality=true;t.externalChanges=[{source:'other',files:[{path:'a.js'}],details:[]}];};
  const risk={...finding('导出'),location:'a.js:1',basis:'共享调用',mechanism:'未处理异常',highImpact:false};
  const unrelated={...risk,outside:{ref:'C1',reason:'另一应用单独加载且没有共享依赖'}};
  const {register,submit}=group('code',external);
  register();
  assert.throws(()=>submit('first','CR1',[unrelated]),/初审/);
  submit('first','CR1',[risk]);
  for(const bad of [{...unrelated,id:'F1'},{...unrelated,related:'F1'},{...unrelated,regression:{}},
    {...unrelated,location:'a.js.bak:3'},{...unrelated,location:'task.js:1'},{...unrelated,relation:'regression'},
    {...unrelated,verification:{}},
    {...unrelated,outside:{ref:'P1',reason:'不适用'}},{...unrelated,outside:{ref:'C1',reason:''}}]){
    assert.throws(()=>submit('final','CR1',[bad]),/旧|范围外/);
  }
  assert.throws(()=>submit('final','CR1',[unrelated],{coverage:{R1:'验收'}}),/范围外/);
  submit('final','CR1',[{...unrelated,location:'a.js'}]);
  const planGroup=group();
  assert.throws(()=>planGroup.review({PR1:[risk]},{PR1:{findings:[unrelated]}}),/仅代码/);
  const none=group('code');
  none.p.quality=true;
  assert.throws(()=>none.review({CR1:[risk]},{CR1:{findings:[unrelated]}}),/范围外/);
  const old=group('code',t=>{
    external(t);t.issues.push({phase:'code',key:'导出',status:'open',id:'F1',level:'P2'});
  });
  assert.throws(()=>old.review({CR1:[risk]},{CR1:{findings:[unrelated]}}),/旧项/);
  const a=group('code',external);
  a.review({CR1:[risk]},{CR1:{findings:[unrelated]}});
  a.send('reconcile',{});
  const result=a.result();
  assert.equal(result.outside[0].outside.reason,unrelated.outside.reason);
  assert.deepEqual(result.findings,[]);
  const b=group('code',external);
  b.review({CR1:[risk],CR2:[risk]},{CR1:{findings:[unrelated]}});
  b.send('reconcile',{});
  assert.deepEqual(b.p.conflicts,['导出']);
  b.arbitrate({'导出':{choice:'CR2',evidence:'共享接口实际中断'}});
  assert.equal(b.result().findings[0].level,'P2');
});

test('[外部变更] 已确认的其他工作仍需覆盖当前关键入口，不能省略网页要求或已有验证',()=>{
  const a=group('code',t=>{
    t.op.quality=true;
    t.externalChanges=[{source:'other',files:[{path:'a.js'}],details:[]}];
    t.verificationItems=[
      {id:'V1',target:'api',requirements:1,decisions:0},
      {id:'V2',target:'playwright',requirements:1,decisions:0},
      {id:'V3',target:'library',requirements:0,decisions:0}
    ];
  });
  a.register(undefined,{targets:['cli','playwright']});
  assert.deepEqual(a.p.target.otherRefs,['C1']);
  assert.deepEqual(a.p.targets,['cli','playwright','api']);
  assert.equal(a.p.browserImpact.required,true);
  const b=group('code',t=>{
    t.op.quality=true;
    t.issues.push({phase:'plan',id:'F2',status:'open',level:'P1'});
  });
  b.register();
  assert.deepEqual(b.p.old,['F2']);
  b.submit('first','CR1',[{...finding(),browser:true}]);
  assert.throws(()=>b.submit('final','CR1',[{...finding(),level:'P3'}]),/降级/);
});

test('[测试基线] 初审隔离实现结论，复核由 CR4 单独提交，未完成保留缺口',()=>{
  const after={command:'node --test',conditions:'根目录',exitCode:0,failures:[]};
  const setup=t=>{
    t.op.base='new';
    t.testComparison={code:0,plan:1,before:{reason:'未测'},after,fingerprint:'old',comparable:false};
  };
  const baseline={result:'pass',current:after,evidence:'独立核实旧调用'};
  const g=group('code',setup);
  g.register();
  assert.equal(g.p.testComparison.stale,true);
  assert.throws(()=>g.submit('first','CR4',[],{baseline}),/独立复核/);
  g.submit('first','CR2');
  assert.throws(()=>g.submit('final','CR2',[],{baseline}),/CR4/);
  const x=group('code',setup);
  x.review({},{CR4:{baseline}});
  x.send('reconcile',{});
  assert.deepEqual(x.result().baseline,baseline);
  const y=group('code',setup);
  y.review({},{CR4:{complete:false,gap:'环境未就绪'}});
  y.send('reconcile',{});
  assert.ok(y.result().gaps.some(s=>s.includes('测试基线')));
});

test('[测试基线] 仲裁未采纳测试缺陷时不能把未核实的失败直接算成通过',()=>{
  const g=group('code',t=>{
    t.testComparison={code:0,plan:1,comparable:false};
  });
  const baseline={result:'defect',key:'sum',evidence:'订单失败'};
  g.review({CR4:[finding('sum')],CR2:[finding('sum','P3')]},{CR4:{baseline}});
  g.send('reconcile',{});
  g.arbitrate({sum:{choice:'CR2',evidence:'无法复现精度变化，仅保留建议'}});
  const r=g.result();
  assert.ok(r.gaps.some(s=>s.includes('测试基线')));
  assert.equal(r.baseline.result,'gap');
});

test('[测试基线] CR4 缺陷与另一角色的不同代号合并后仍关联正式阻塞',()=>{
  const g=group('code',t=>{
    t.testComparison={code:0,plan:1,comparable:false};
  });
  const baseline={result:'defect',key:'sum',evidence:'独立复现订单失败'};
  g.review({CR1:[finding('other')],CR2:[finding('amount')],CR4:[finding('sum')]},{CR4:{baseline}});
  g.send('reconcile',{groups:[['amount','sum']]});
  const r=g.result();
  assert.deepEqual(r.baseline,baseline);
  assert.deepEqual(r.findings.map(f=>f.key),['other','amount']);
  assert.equal(r.gaps.some(s=>s.includes('测试基线')),false);
});

test('[仲裁] 同源合并后阻塞与建议冲突，显式裁定或保留缺口，禁止多数票覆盖',()=>{
  const {review,send,result,p,arbitrate}=group();
  review({PR1:[finding('A')],PR2:[finding('B','P3')],PR3:[finding('B','P3')]});
  assert.throws(()=>send('reconcile',{groups:[['A','未知']]}),/未知/);
  send('reconcile',{groups:[['A','B']]});
  assert.deepEqual(p.conflicts,['A']);
  assert.throws(()=>result(),/仲裁者/);
  arbitrate({A:{choice:'PR1',evidence:'金额溢出'}});
  const r=result();
  assert.equal(r.findings[0].level,'P2');
  assert.deepEqual(r.findings[0].roles,['PR1','PR2','PR3']);
  assert.deepEqual(r.gaps,[]);
  assert.throws(()=>send('reconcile',{}),/仅汇总一次/);
});

test('回执采用仲裁选中的描述，不把提出反证的评审者计作来源',()=>{
  const {review,send,arbitrate,result}=group('plan',t=>{
    t.issues=[{id:'F1',phase:'plan',status:'open',level:'P2',location:'第 2 节'}];
  });
  const f={...finding('A'),title:'金额取整',description:'分值被舍弃'};
  review({PR1:[f]},{PR1:{findings:[{...f,id:'F1'}]},PR2:{resolved:{F1:'已调整'}}});
  send('reconcile',{});
  arbitrate({F1:{choice:'PR1',evidence:'仍能触发'}});
  const r=result();
  assert.deepEqual(r.findings[0].roles,['PR1']);
  assert.equal(r.findings[0].description,'分值被舍弃');
  assert.deepEqual(r.previous.F1,{title:'第 2 节',level:'P2'});
  assert.equal(r.verdicts.F1.evidence,'仍能触发');
});

test('已关闭问题回归恢复原编号和旧证据，重复建议单列，旧阻塞移交须经仲裁',()=>{
  const {t,review,send,arbitrate,result}=group('plan',t=>{
    t.issues=[{id:'F1',key:'精度',phase:'plan',status:'closed',proof:'旧依据'},
      {id:'F2',key:'取整',phase:'plan',status:'closed',proof:'旧结论'},
      {id:'F3',key:'金额',phase:'plan',level:'P2',status:'open'}];
  });
  const old={...finding(),relation:'regression',related:'F1',reason:'符号位再次丢失'};
  const duplicate={...finding('取整','P3'),relation:'duplicate',related:'F2',reason:'已核实'};
  review({PR1:[finding()],PR2:[transfer]},{
    PR1:{findings:[old,duplicate]},PR2:{findings:[{...transfer,id:'F3'}]}
  });
  send('reconcile',{});
  arbitrate({F1:{choice:'PR1',evidence:'复现'},F3:{choice:'PR2',evidence:'可在实现验证'}});
  const r=result();
  assert.equal(r.findings[0].id,'F1');
  assert.equal(t.issues[0].previousProof,'旧依据');
  assert.equal(t.issues[0].status,'open');
  assert.equal(r.duplicates[0].related,'F2');
  assert.equal(r.transfers[0].source,'F3');
  assert.match(r.resolved.F3,/V1/);
});

test('撤回反证与主动争议须逐一裁定，驳回旧项并保留未决冲突',()=>{
  const {review,send,result,arbitrate}=group('plan',t=>{
    t.issues=[{id:'F1',phase:'plan',status:'open',level:'P2'}];
  });
  review({PR1:[finding('A'),finding('B')],PR2:[finding('A')]},{
    PR1:{findings:[{...finding('A'),id:'F1'},finding('B')]},
    PR2:{findings:[],withdrawn:{A:'已覆盖'}},
    PR3:{complete:false,gap:'资源不可用',coverage:{}}
  });
  send('reconcile',{disputes:{B:'复现不一致'}});
  arbitrate({F1:{choice:'dismiss',evidence:'已经修复'},B:{choice:'unknown',evidence:'无法复现'}});
  const r=result();
  assert.deepEqual(r.resolved,{F1:'已经修复'});
  assert.deepEqual(r.findings,[]);
  assert.deepEqual(r.gaps,['PR3 资源不可用','PR3 缺少检查范围','未决争议 B']);
});

test('不同验证目标触发争议，评审不可用时禁止无依据移交或关闭',()=>{
  const {p,review,send,result}=group();
  review({PR1:[transfer],PR2:[{...transfer,verification:{target:'api',expected:'整数'}}],PR3:[{...transfer,key:'独立'}]});
  send('reconcile',{});
  assert.deepEqual(p.conflicts,['金额']);
  const r=result('无法创建仲裁者');
  assert.deepEqual(r.transfers,[]);
  assert.deepEqual(r.gaps,['无法创建仲裁者','未决争议 金额']);
  assert.ok(group('code').result('无法委派').gaps.includes('缺少 Playwright 实测'));
});

test('[网页] 初审网页风险不能撤销，旧网页缺陷缺少实测不得关闭',()=>{
  const {p,review,send,result}=group('code',t=>{
    t.issues=[{phase:'code',id:'F1',browser:true,status:'open'}];
  });
  review({CR2:[{...finding(),browser:true}]},{
    CR2:{findings:[finding()]},CR3:{resolved:{F1:'已改'}},CR5:{browserImpact:exempt}
  });
  send('reconcile',{});
  assert.deepEqual(p.targets,['cli','playwright']);
  const r=result();
  assert.equal(r.findings[0].browser,true);
  assert.equal(r.resolved.F1,undefined);
  assert.deepEqual(r.gaps,['缺少实际入口验证 cli','缺少实际入口验证 playwright']);
});

test('主会话或 CR5 未判明影响时必须实测，换人也保留要求，证据篡改即失效',()=>{
  const {t,p,register,send,submit,result}=group('code',t=>{
    t.verificationItems=[{id:'V1',target:'playwright',requirements:1,decisions:0}];
  });
  assert.throws(()=>panelStep(structuredClone(t),'register',{members:[member('CR1')],main,targets:[]}),/入口/);
  register(undefined,{browserImpact:undefined});
  submit('first','CR5');
  send('replace',{members:[member('CR5','new')]});
  for(const role of p.roles)submit('first',role,[],role==='CR5'?{browserImpact:exempt}:{});
  assert.equal(p.browserImpact.replaced[0].decision,'uncertain');
  assert.equal(p.browserImpact.required,true);
  const run=kind=>({kind,entry:'金额',expected:'1',actual:'1',evidence:kind+'.txt'});
  const runs=['cli','playwright'].map(run);
  for(const r of runs)artifact(t,p.folder+'/'+r.evidence,'1');
  for(const role of p.roles)submit('final',role,[],role==='CR5'?{runs}:{});
  send('reconcile',{});
  assert.equal(result().browserImpact.ran,true);
  artifact(t,p.folder+'/playwright.txt','2');
  assert.throws(()=>result(),/证据发生变化/);
});

test('验收矩阵逐行纳入范围，同一终稿不能同时保留和关闭旧阻塞',()=>{
  const t=task();
  t.decisions=['精确到分'];
  t.issues=[{id:'F1',phase:'plan',status:'open',level:'P1'}];
  plan(t).matrix=artifact(t,'matrix.md','正数\r\n\r\n  负数  ');
  startPanel(t,[]);
  const p=t.op.panel;
  assert.deepEqual(p.scope,{R1:'精确保存金额',D1:'精确到分',P1:'精确保存金额',M1:'正数',M2:'负数'});
  panelStep(t,'register',{main,members:[member('PR1')]});
  const row={role:'PR1',agent:'agent-PR1',summary:'精度核对',findings:[finding()]};
  panelStep(t,'first',{members:[row]});
  const final={...row,coverage:{M2:'可复现'},complete:true,findings:[{...finding(),id:'F1'}]};
  assert.throws(()=>panelStep(t,'final',{members:[{...final,resolved:{F1:'已关闭'}}]}),/矛盾/);
  panelStep(t,'final',{members:[final]});
  const data={runtime:{main}};
  aggregate(t,data,'其他角色暂不可用');
  assert.ok(data.review.gaps.includes('未覆盖 M1'));
  assert.ok(!data.review.gaps.includes('未覆盖 M2'));
});

test('聚焦复核在汇总时重验基线，主会话不能手写结论替代评审',()=>{
  const {t,review,send,result}=group('plan',t=>{
    baseline(t,'精确保存金额');
    t.plan++;
  });
  review({});
  send('reconcile',{});
  assert.equal(result().planning.mode,'focused');
  assert.throws(()=>aggregate(t,{review:{},runtime:{main}}),/手写结论/);
  artifact(t,t.reviews[0].report,'已被修改');
  assert.throws(()=>result(),/复审依据已变化/);
});

const bug={...finding('size','P1'),basis:'R1',mechanism:'先转成浮点',regression:{
  initial:'合法金额',target:'cli',expected:'精确输出',unchanged:'输入不变'}};
const again={...bug,related:'F1',relation:'regression',reason:'按同一命令重现精度丢失'};
function quality(t){
  t.op.quality=true;
  t.issues.push({id:'F1',phase:'code',level:'P1',key:'size',status:'closed',proof:'旧版通过'});
}
test('[仲裁] 已关闭代码问题只有新证据和裁定齐全才重开，重复不阻塞，衍生保留关联',()=>{
  const a=group('code',quality);
  a.register();
  a.submit('first','CR1',[bug]);
  for(const bad of [bug,{...again,related:'F2'},{...again,reason:''},{...again,relation:'derived'},
    {...again,relation:'duplicate'},{...again,level:'P3'}])
    assert.throws(()=>a.submit('final','CR1',[bad]));
  const b=group('code',quality);
  b.review({CR1:[bug]},{CR1:{findings:[again]}});
  b.send('reconcile',{});
  assert.deepEqual(b.p.conflicts,['F1']);
  b.arbitrate({F1:{choice:'CR1',evidence:'入口真实可达'}});
  const r=b.result();
  assert.equal(r.findings[0].id,'F1');
  assert.equal(b.t.issues[0].status,'open');
  assert.equal(b.t.issues[0].previousProof,'旧版通过');
  const c=group('code',quality);
  c.review({},{
    CR1:{findings:[{...again,level:'P3',relation:'duplicate'}]},
    CR2:{findings:[{...again,key:'rounding',relation:'derived'}]}
  });
  c.send('reconcile',{});
  const x=c.result();
  assert.equal(x.duplicates.length,1);
  assert.equal(x.findings[0].related,'F1');
  assert.equal(x.findings[0].rootKey,'rounding');
  assert.equal(c.t.issues[0].status,'closed');
});
test('[证据] 未决代码根因不得换编号，分组优先保留实际失败，场景不同须仲裁',()=>{
  const a=group('code',t=>{quality(t);t.issues[0].status='open';});
  a.register();
  a.submit('first','CR1',[bug]);
  assert.throws(()=>a.submit('final','CR1',[bug]),/沿用/);
  assert.throws(()=>a.submit('final','CR1',[{...again,id:'F1'}]),/关联/);
  a.submit('final','CR1',[{...bug,id:'F1'}]);
  const withFailure={...bug,regression:{...bug.regression,failure:{method:'review',entry:'node cli',actual:'0',exitCode:0}}};
  const b=group('code',t=>t.op.quality=true);
  b.review({CR1:[bug],CR3:[withFailure]});
  b.send('reconcile',{});
  assert.equal(b.result().findings[0].regression.failure.actual,'0');
  const c=group('code',t=>t.op.quality=true);
  c.review({CR1:[bug],CR2:[{...bug,trigger:'导入'}]});
  c.send('reconcile',{});
  assert.deepEqual(c.p.conflicts,['size']);
});

test('[回归] 同根因最高等级和实际失败来自两位评审者时复用同场景的原始观察',()=>{
  const failure={method:'review',entry:'node cli 9007199254740993',actual:'丢失末位',exitCode:0};
  const b=group('code',t=>t.op.quality=true);
  b.review({CR1:[bug],CR5:[{...bug,level:'P2',highImpact:true,regression:{...bug.regression,failure}}]});
  b.send('reconcile',{});
  const f=b.result().findings[0];
  assert.equal(f.level,'P1');
  assert.equal(f.failureRole,'CR5');
  assert.deepEqual(f.regression.failure,failure);
  const c=group('code',t=>t.op.quality=true);
  c.review({CR1:[bug],CR2:[{...bug,regression:{...bug.regression,initial:'不同的初始状态',failure}}]});
  c.send('reconcile',{});
  assert.deepEqual(c.p.conflicts,['size']);
  c.arbitrate({size:{choice:'CR1',evidence:'只有初始场景匹配'}});
  assert.equal(c.result().findings[0].regression.failure,undefined);
});

test('实测失败按仲裁后的阻塞根因核对，异名同根可合并，驳回、单方或异因仍为缺口',()=>{
  for(const mode of ['merge','dismiss','other','missing','gap','pass','different']){
    const {t,p,review,send,arbitrate,result}=group('code',t=>{
      t.op.quality=true;
      t.verificationItems=[{id:'V1',status:'pending',trigger:'金额',expected:'40',target:'cli'}];
    });
    const f={...finding(),basis:'R1',mechanism:'提前舍入',highImpact:false};
    const four={checks:{V1:{result:'fail',evidence:'实际 4',test:'node test',assertion:'40',actual:'4',exitCode:1,key:'精度'}}};
    const five={checks:{V1:{result:'fail',key:'金额',evidence:'实测 4',run:'run.txt'}},runs:[{
      item:'V1',trigger:'金额',kind:'cli',entry:'读回',expected:'40',actual:'4',exitCode:0,evidence:'run.txt'}]};
    if(mode==='missing')delete five.checks;
    if(mode==='gap')five.checks.V1.result='gap';
    if(mode==='pass')five.checks.V1.result='pass';
    if(mode==='different')five.runs[0].trigger='另一场景';
    artifact(t,p.folder+'/run.txt','4');
    review({CR4:[f],CR5:[{...f,key:'金额'}]},{CR4:four,CR5:five});
    send('reconcile',{groups:mode==='other'?[]:[['精度','金额']],disputes:mode==='dismiss'?{精度:'涉及旧版本'}:{}});
    if(mode==='dismiss')arbitrate({精度:{choice:'dismiss',evidence:'非当前行为'}});
    const r=result();
    assert.equal(r.gaps.length,mode==='merge'?0:1,mode);
    assert.equal(r.verificationItems[0].status,'pending');
    assert.equal(Boolean(r.verificationItems[0].proof.failed),mode==='merge');
  }
});

test('只向复核移交未核实的相邻修复，初审拒绝带入历史归因与 A 结果',()=>{
  const {p,register,submit}=group('code',t=>{
    t.op.quality=true;
    t.adjacent=[{id:'A1',status:'verified'},{id:'A2',status:'pending',target:'api'}];
  });
  assert.deepEqual(p.adjacent.map(a=>a.id),['A2']);
  register();
  assert.ok(p.targets.includes('api'));
  assert.throws(()=>submit('first','CR4',[],{checks:{A2:{}}}),/初审/);
  assert.throws(()=>submit('first','CR1',[{...finding(),cause:{kind:'related'}}]),/初审/);
});
