import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,main,issue} from './fixture.mjs';

const planText='# 搜索\n按名称查找\n## 连接\n断线仍能搜索';
const blocker={...issue('P2'),key:'locked',refs:['R1','P2'],trigger:'首次接触边界后后退',
  beforeCode:'后退同时被要求允许和禁止，测试无法决定正确结果'};
const transfer={...issue(),key:'offline',refs:['R1','P4'],trigger:'断线后重连前查询',
  verification:{target:'playwright',expected:'仍可找到本地内容'}};
function setup(ctx){
  const s=sandbox(ctx);
  const write=(name,data)=>fs.writeFileSync(path.join(s.dir(),name),data);
  function end(op,data={},bad=false){
    write(op.draft,data.body??'报告');
    write(op.payload,JSON.stringify({runtime:{main},critical:[],...data}));
    return (bad?s.fail:s.ok)('finish',op.id);
  }
  function plan(body=planText,extra={}){
    const op=s.ok('plan','搜索要求').operation;
    return end(op,{body,...extra});
  }
  function start(action='review-plan',input=''){
    let op=s.ok(action,input).operation;
    const initial=op.panel;
    const roles=initial.roles;
    const ids=Object.fromEntries([...roles,'AR'].map(role=>[role,{role,agent:randomUUID()}]));
    const impact={decision:'not_applicable',reason:'独立接口',evidence:'仅测试服务'};
    function submit(stage,rows,bad=false,extra={}){
      write(op.payload,JSON.stringify(stage==='reconcile'?rows:{members:rows,...extra}));
      const r=(bad?s.fail:s.ok)('panel',op.id,stage);
      if(!bad)op=r.operation;
      return r;
    }
    const register=names=>submit('register',names.map(r=>({...ids[r],independent:true,runtime:main})),false,
      {main,targets:['api'],browserImpact:impact});
    const row=r=>({...ids[r],summary:'独立核对',findings:[],...(r==='CR5'?{browserImpact:impact}:{})});
    const first=(names=roles)=>submit('first',names.map(row));
    const final=(extras={},bad=false,names=roles)=>submit('final',names.map(r=>({
      ...row(r),complete:true,coverage:Object.fromEntries(Object.keys(initial.scope).map(k=>[k,'核实原始输入'])),...extras[r]
    })),bad);
    const run=(kind='api')=>{
      write(initial.folder+'/'+kind+'.txt','真实入口返回');
      const v=initial.verificationItems?.find(v=>v.target===kind);
      return {kind,entry:'入口',item:v?.id,trigger:v?.trigger,expected:v?.expected??'成功',actual:'成功',exitCode:null,evidence:kind+'.txt'};
    };
    function finish(extras={},verdicts){
      final(extras);
      const {conflicts}=submit('reconcile',{}).operation.panel;
      assert.deepEqual(conflicts,Object.keys(verdicts??{}));
      if(verdicts){register(['AR']);first(['AR']);final({AR:{verdicts}},false,['AR']);}
      return end(op);
    }
    register(roles);first();
    return {initial,final,finish,run,resume:()=>op=s.ok('resume').operation};
  }
  plan();
  return {...s,start,plan,end,implement:(verification,bad,extra={})=>end(s.ok('code').operation,{tests:'已执行',verification,...extra},bad)};
}

test('首次全审，跨未评版本聚焦章节，保留删除和新增，补充重评与指定全审',ctx=>{
  const s=setup(ctx),a=s.start();
  assert.equal(a.initial.planning.mode,'full');
  a.finish();
  s.plan(planText+'\n支持重试');
  s.plan('# 搜索\n按名称查找\n## 重连\n恢复时重新查询');
  const b=s.start();
  assert.equal(b.initial.planning.mode,'focused');
  assert.equal(b.initial.planning.basePlan,1);
  assert.deepEqual(Object.keys(b.initial.planning.carry),['P1','P2']);
  assert.match(JSON.stringify(b.initial.planning.changes),/断线仍能搜索/);
  assert.deepEqual(b.resume().panel.planning,b.initial.planning);
  const coverage={R1:'核对',R2:'核对',R3:'核对',P3:'新增',P4:'新增'};
  const rows=Object.fromEntries(b.initial.roles.map(role=>[role,{coverage}]));
  assert.equal(b.finish(rows).state,'plan-pass');
  const c=s.start('review-plan','重点看重连');
  assert.equal(c.initial.planning.basePlan,3);
  assert.equal(c.initial.planning.mode,'focused');
  c.finish();
  const d=s.start('review-plan','请全面重新评审');
  assert.equal(d.initial.planning.mode,'full');
  d.finish();
  s.plan(planText,{scopeChanged:true});
  assert.equal(s.start().initial.planning.mode,'full');
});

test('规划阻塞须引用约束、可达条件和实现前必须解决的原因',ctx=>{
  const s=setup(ctx),r=s.start();
  for(const changes of [{refs:['C8']},{refs:[]},{trigger:''},{beforeCode:' '},{requiredProperty:' '},{requiredProperty:undefined}]){
    r.final({PR1:{findings:[{...blocker,...changes}]}},true);
  }
  const result=r.finish({PR1:{findings:[blocker]}});
  assert.equal(result.state,'plan-blocked');
  assert.equal(result.issues[0].beforeCode,blocker.beforeCode);
  s.fail('code');
});

test('仅移交可进入实现，缺失记录、缺少逐项实测均不能归档，补测后才关闭',ctx=>{
  const s=setup(ctx);
  const p=s.start().finish({PR4:{findings:[transfer]}});
  assert.equal(p.state,'plan-pass');
  assert.equal(p.verificationItems[0].id,'V1');
  assert.equal(p.next[0].command,'$kn-code');
  const op=s.ok('code').operation;
  s.finish(undefined,{},true);
  s.finish(undefined,{verification:{V1:'已加入断线用例'}});
  const a=s.start('review-code');
  assert.equal(a.initial.verificationItems[0].trigger,transfer.trigger);
  const check={result:'pass',evidence:'按断线状态核实',test:'断线',assertion:'能找到本地内容',actual:'通过',exitCode:0};
  const cr4={checks:{V1:check}};
  const api=a.run(),browser=a.run('playwright');
  a.final({CR5:{runs:[api],checks:{V1:{...check,run:api.evidence}}}},true);
  const partial=a.finish({CR4:cr4,CR5:{runs:[api,browser]}});
  assert.equal(partial.state,'code-incomplete');
  assert.match(partial.lastReview.gaps.join(),/V1/);
  s.fail('done');
  const b=s.start('review-code');
  const result=b.finish({CR4:cr4,CR5:{runs:[b.run(),b.run('playwright')],checks:{V1:{...check,run:browser.evidence}}}});
  assert.equal(result.state,'code-pass');
  assert.equal(result.verificationItems[0].status,'verified');
  assert.equal(result.lastReview.browserImpact.required,true);
  s.ok('done');
});

test('真实验证失败必须关联阻塞，后续需求取消须有新的依据及两位复核',ctx=>{
  const s=setup(ctx);
  s.start().finish({PR4:{findings:[transfer]}});
  s.implement({V1:'完成'});
  const c=s.start('review-code');
  const checks={V1:{result:'fail',key:'broken',evidence:'实测返回空'}};
  c.final({CR4:{checks}},true);
  const r=c.finish({CR4:{checks,findings:[{...issue('P2'),key:'broken'}]},CR5:{runs:[c.run(),c.run('playwright')]}});
  assert.equal(r.state,'code-blocked');
  assert.equal(r.verificationItems[0].status,'pending');
  s.plan('新需求已取消页面');
  const again=s.start();
  assert.equal(again.initial.planning.mode,'full');
  again.finish();
  s.implement({V1:'新需求已取消页面'});
  const next=s.start('review-code');
  const retired={V1:{result:'retired',ref:'R2',evidence:'已删除整个入口'}};
  next.final({CR4:{checks:{V1:{...retired.V1,ref:'R1'}}}},true);
  const done=next.finish({CR1:{resolved:{F1:'入口已删除'}},CR4:{checks:retired},CR5:{checks:retired,runs:[next.run()]}});
  assert.equal(done.state,'code-pass',JSON.stringify(done.lastReview));
  assert.equal(done.verificationItems[0].status,'retired');
});

test('自动规划保留仲裁后的移交，未决仲裁停止且不消耗完整评审次数',ctx=>{
  const s=setup(ctx);
  const votes={PR1:{findings:[blocker]},PR2:{findings:[{...transfer,key:blocker.key}]}};
  const a=s.start('auto-plan').finish(votes,{locked:{choice:'unknown',evidence:'缺少关键前提'}});
  assert.equal(a.autoPlan.reason,'incomplete');
  assert.equal(a.autoPlan.reviews,0);
  assert.equal(a.state,'plan-incomplete');
  const b=s.start('auto-plan').finish(votes,{locked:{choice:'PR2',evidence:'验收依据已确认'}});
  assert.equal(b.autoPlan.reason,'ready');
  assert.equal(b.verificationItems[0].status,'pending');
  assert.equal(b.state,'plan-pass');
  assert.equal(b.next[0].command,'$kn-code');
  assert.equal(b.runtime.reviewers.length,5);
  assert.equal(b.operation,undefined);
});

test('同版本不重复计数，三版阻塞给出趋势，仲裁移交旧阻塞后停止连续计数',ctx=>{
  const s=setup(ctx);
  const review=()=>s.start().finish({PR3:{findings:[{...blocker,id:'F1'}]}});
  s.start().finish({PR3:{findings:[blocker]}});
  assert.equal(review().lastReview.convergence.streak,1);
  for(let i=2;i<=3;i++){
    s.plan(planText+i,{handled:{F1:'调整边界'}});
    const r=review();
    assert.equal(r.lastReview.convergence.streak,i);
    assert.equal(r.lastReview.convergence.stalled,i===3);
    assert.equal(r.state,'plan-blocked');
  }
  s.plan(planText,{handled:{F1:'已明确行为'}});
  const result=s.start().finish({PR3:{findings:[{...transfer,id:'F1'}]}},
    {F1:{choice:'PR3',evidence:'矛盾已解除，仅缺验证组合'}});
  assert.equal(result.state,'plan-pass');
  assert.equal(result.lastReview.convergence.streak,0);
  assert.equal(result.verificationItems[0].source,'F1');
});

test('已关闭根因重复不新建，衍生保留关联，真实回归经独立仲裁重开原编号',ctx=>{
  const s=setup(ctx);
  s.start().finish({PR3:{findings:[blocker]}});
  s.plan(planText,{handled:{F1:'修复'}});
  s.start().finish({PR3:{resolved:{F1:'重新计算已通过'}}});
  const r=s.start();
  assert.ok(r.initial.planning.history.some(x=>x.id==='F1'));
  r.final({PR3:{findings:[blocker]}},true);
  const rel={related:'F1',reason:'原条件仍成立'};
  const duplicate={...issue(),key:'locked',...rel,relation:'duplicate'};
  const dup=r.finish({PR3:{findings:[duplicate]}});
  assert.equal(dup.state,'plan-pass');
  assert.equal(dup.lastReview.convergence.duplicates,1);
  const advice=s.start().finish({PR3:{findings:[{...issue(),key:'corner',...rel,relation:'derived'}]}});
  assert.equal(advice.issues[0].related,'F1');
  s.plan(planText+'\n修订后撤销了约束');
  const reopened=s.start().finish({PR1:{resolved:{F2:'已覆盖'}},
    PR3:{findings:[{...blocker,...rel,reason:'最新规则撤销了修正',relation:'regression'}]}},
    {F1:{choice:'PR3',evidence:'重新复算确实复现'}});
  assert.equal(reopened.state,'plan-blocked');
  assert.equal(reopened.issues[0].id,'F1');
  assert.equal(reopened.lastReview.convergence.reopened,1);
  assert.equal(reopened.lastReview.convergence.stall.kind,'regression');
  assert.equal(s.ok('auto-plan').autoPlan.advisor.status,'pending');
});

test('同轮缺口不消耗连续版本，未完成与更换会话都不能成为可靠的新基线',ctx=>{
  const s=setup(ctx);
  s.start().finish({PR2:{findings:[blocker]}});
  s.plan(planText+'。',{handled:{F1:'待复核'}});
  const a=s.start();
  assert.equal(a.initial.planning.basePlan,1);
  const r=a.finish({PR2:{complete:false,gap:'缺少资料'}});
  assert.equal(r.state,'plan-blocked');
  assert.equal(r.lastReview.convergence.streak,1);
  s.ok('pause');s.bind('another');s.ok('resume',r.task);
  const b=s.start();
  assert.equal(b.initial.planning.basePlan,1);
  assert.equal(b.finish({PR2:{resolved:{F1:'已补充规则'}}}).lastReview.convergence.streak,0);
  s.implement({});
  s.plan('下一轮');
  const next=s.start();
  assert.equal(next.initial.planning.mode,'full');
  const other={...blocker,key:'missing',trigger:'新场景',refs:['R3','P1']};
  assert.equal(next.finish({PR3:{findings:[other]}}).lastReview.convergence.streak,1);
});

test('旧版或损坏的已评基线回退到完整检查，不能沿用受损证据',ctx=>{
  const s=setup(ctx);
  const passed=s.start().finish();
  s.plan();
  fs.appendFileSync(path.join(s.dir(),passed.completed+'.json'),' ');
  const next=s.start();
  assert.equal(next.initial.planning.mode,'full');
  const coverage={R1:'需求',R2:'补充'};
  const result=next.finish(Object.fromEntries(next.initial.roles.map(role=>[role,{coverage}])));
  assert.equal(result.state,'plan-incomplete');
  assert.match(result.lastReview.gaps.join(),/P1/);
});

test('历史拒绝决定须可定位，变更后的证据仍可提出新问题',ctx=>{
  const s=setup(ctx);
  const finding={...issue(),key:'format'};
  s.start().finish({PR1:{findings:[finding]}});
  s.plan(planText,{decisions:['明确保留原格式']});
  s.start().finish({PR1:{resolved:{F1:'D1 已确认不改'}}});
  const next=s.start();
  const prior={...finding,relation:'rejected',related:'F1',reason:'决定适用且条件未变'};
  next.final({PR1:{findings:[prior]}},true);
  const r=next.finish({PR1:{findings:[{...prior,decision:'D1'}]}});
  assert.equal(r.issues.length,0);
  const changed=s.start().finish({PR2:{findings:[{...blocker,key:'new-format',related:'F1',relation:'derived',reason:'新增入口的协议冲突'}]}});
  assert.equal(changed.state,'plan-blocked');
  assert.equal(changed.lastReview.convergence.derived,1);
});

test('相同移交不增号，验证项跨重启、复审及跳过代码评审后继续保留',ctx=>{
  const s=setup(ctx);
  const one=s.start();
  one.final({PR4:{findings:[{...transfer,verification:{target:'n/a',expected:'不合法'}}]}},true);
  one.finish({PR4:{findings:[transfer]}});
  const r=s.start().finish({PR4:{findings:[transfer]}});
  assert.deepEqual(r.verificationItems.map(v=>v.id),['V1']);
  s.implement({V1:'已加断言'});
  s.plan('追加查询能力');
  s.implement({V1:'再次执行'});
  const review=s.start('review-code');
  const p=review.resume().panel;
  assert.equal(p.verificationItems[0].id,'V1');
  const result=review.finish({CR5:{runs:[review.run()]}});
  assert.equal(result.state,'code-incomplete');
  assert.equal(result.lastReview.browserImpact.required,true);
  s.fail('done');
});

test('旧版进行中的四人评审可以接续，新评审必须按新协议提交',ctx=>{
  const s=setup(ctx),r=s.start();
  const file=path.join(s.dir(),'task.json');
  const old=JSON.parse(fs.readFileSync(file));
  delete old.op.panel.planning;
  fs.writeFileSync(file,JSON.stringify(old));
  r.resume();
  const legacy={...blocker,beforeCode:undefined,trigger:undefined,refs:undefined};
  const result=r.finish({PR1:{findings:[legacy]}});
  assert.equal(result.state,'plan-blocked');
  assert.match(result.reviewMarkdown,/旧版评审未记录/);
  assert.match(result.reviewMarkdown,/F1.*P[012]/);
  assert.match(fs.readFileSync(path.join(s.dir(),result.completed),'utf8'),/必须在实现前解决的原因.*未记录/);
  const next=s.start();
  assert.equal(next.initial.planning.mode,'full');
  next.final({PR1:{findings:[{...legacy,id:'F1'}]}},true);
});

test('未变章节可以沿用历史依据，变动章节缺少检查不能通过',ctx=>{
  const s=setup(ctx);
  const first=s.start().finish();
  s.plan(planText.replace('断线仍能搜索','断线时改为只读'));
  const r=s.start();
  assert.ok(!r.initial.planning.carry.P4);
  const coverage={R1:'需求',R2:'修订'};
  const missing=r.finish(Object.fromEntries(r.initial.roles.map(role=>[role,{coverage}])));
  assert.equal(missing.state,'plan-incomplete');
  assert.match(missing.lastReview.gaps.join(),/P4/);
  assert.doesNotMatch(missing.lastReview.gaps.join(),/P2/);
  assert.ok(first.lastReview.coverageHash);
});

test('独立测试矩阵计入评审覆盖，矩阵被外部更改时不能沿用通过结论',ctx=>{
  const s=setup(ctx);
  const planned=s.plan(planText,{testMatrix:'慢网重试\n组合测试'});
  assert.ok(planned.testMatrix);
  const r=s.start();
  assert.equal(r.initial.scope.M2,'组合测试');
  const result=r.finish();
  assert.equal(result.state,'plan-pass');
  fs.appendFileSync(path.join(s.dir(),planned.testMatrix),'篡改');
  assert.equal(s.ok('status').state,'plan-changed');
  s.fail('code');
});

test('仅改测试矩阵也保留原始场景的删除证据',ctx=>{
  const s=setup(ctx);
  s.plan(planText,{testMatrix:'弱网查询'});
  s.start().finish();
  s.plan(planText,{testMatrix:'断线恢复'});
  const r=s.start();
  assert.equal(r.initial.planning.mode,'focused');
  assert.equal(r.initial.planning.previousMatrix,'弱网查询');
  assert.equal(r.initial.scope.M1,'断线恢复');
});

test('范围或验证字段格式错误时不能绕过核实，移交判定及复审依据可追溯',ctx=>{
  const s=setup(ctx),a=s.start();
  a.final({PR1:{findings:[{...blocker,refs:['P2']}]}},true);
  a.final({PR1:{findings:[{...transfer,verification:false}]}},true);
  const p=a.finish({PR4:{findings:[transfer]}});
  assert.equal(p.verificationItems[0].review,1);
  s.implement({V1:'测试完成'});
  const c=s.start('review-code');
  const checks={V1:{result:'pass',evidence:'核实',test:'断线',assertion:'仍能搜索',actual:'通过',exitCode:0,run:'playwright.txt'}};
  const result=c.finish({CR4:{checks},CR5:{checks,runs:[c.run(),c.run('playwright')]}});
  const report=JSON.parse(fs.readFileSync(path.join(s.dir(),result.completed+'.json')));
  assert.equal(report.review.verificationItems[0].status,'verified');
  assert.match(fs.readFileSync(path.join(s.dir(),result.completed),'utf8'),/V1.*已验证/);
  const again=s.start('review-code');
  assert.equal(again.finish({CR5:{runs:[again.run(),again.run('playwright')]}}).state,'code-incomplete');
});

test('同一根因重复出现时聚合连续阻塞，验收章节长度单独统计',ctx=>{
  const s=setup(ctx);
  s.start().finish({PR2:{findings:[blocker]}});
  for(let i=2;i<=3;i++){
    s.plan(planText+'\n## 验收\n验证上一步'+i,{handled:{F1:'修订'}});
    const r=s.start().finish({PR2:{findings:[{...blocker,id:'F1'}]}});
    if(i===3){
      assert.deepEqual(r.lastReview.convergence.recurring,[{id:'F1',versions:3}]);
      assert.ok(r.lastReview.convergence.acceptance>0);
      assert.match(fs.readFileSync(path.join(s.dir(),r.completed),'utf8'),/连续阻塞分析[\s\S]*F1.*3 版/);
    }
  }
});

test('已引用的独立终稿遭改写，跨多次聚焦复审也须回退到全审',ctx=>{
  const s=setup(ctx);
  const a=s.start().finish();
  const archive=JSON.parse(fs.readFileSync(path.join(s.dir(),a.completed+'.json')));
  const first=archive.review.members.PR1.final.path;
  const b=s.start();
  assert.equal(b.initial.planning.mode,'focused');
  b.finish();
  fs.appendFileSync(path.join(s.dir(),first),' ');
  const next=s.start();
  assert.equal(next.initial.planning.mode,'full');
  assert.deepEqual(next.initial.planning.carry,{});
});
test('代码块中的缩进变化不能被裁剪为空白而复用覆盖',ctx=>{
  const s=setup(ctx);
  s.plan('# 伪代码\n~~~python\nif ok:\n    run()\n    commit()\n~~~');
  s.start().finish();
  s.plan('# 伪代码\n~~~python\nif ok:\n    run()\ncommit()\n~~~');
  const p=s.start().initial.planning;
  assert.ok(!p.carry.P5);
  assert.match(JSON.stringify(p.changes),/    commit/);
});

const saveCase={key:'save-back',refs:['R1'],initial:'A=12，B=25',target:'playwright',trigger:'选择 B 后退后保存 37',
  expected:'B=37',unchanged:'A=12',risk:'跨区错写'};
const oldWrite={method:'review',entry:'后退保存再读取 A、B',actual:'A=37，B=25',exitCode:null};
const defect={...issue('P1'),key:'wrong-owner',title:'后退后写错工作区',trigger:saveCase.trigger,
  basis:'R1 只改当前工作区',mechanism:'页面恢复时仍绑定 A',browser:true,
  regression:{initial:saveCase.initial,expected:'B=37',unchanged:'A=12',target:'playwright',failure:oldWrite}};
function replay(r,extras={}){
  const run={...r.run('playwright'),item:'V1',trigger:saveCase.trigger,expected:'B=37',actual:'B=37，A 仍为 12',exitCode:null};
  const pass={result:'pass',evidence:'核对了两个工作区'};
  return {CR4:{checks:{V1:{...pass,test:'node --test owner',assertion:'只写 B',actual:'1 项通过',exitCode:0}}},
    CR5:{runs:[r.run(),run],checks:{V1:{...pass,run:run.evidence}}},...extras};
}
test('关键行为的测试漏验目标值，实测成功也保留缺口，补断言复核后归档',ctx=>{
  const s=setup(ctx);
  s.plan('按选择保存',{critical:[{...saveCase,refs:['R2']}]});
  s.implement({V1:'测试返回成功，退出 0'});
  const a=s.start('review-code');
  const gap='只检查 A，漏写 B 仍会通过';
  const first=a.finish(replay(a,{CR4:{checks:{V1:{result:'gap',evidence:gap}}}}));
  assert.equal(first.state,'code-incomplete');
  assert.equal(first.verificationItems[0].proof.CR4.evidence,gap);
  assert.equal(first.verificationItems[0].proof.CR5.result,'pass');
  assert.equal(first.issues.length,0);
  assert.deepEqual(first.lastReview.gaps,['V1 未完成独立核实，CR4 gap，CR5 pass']);
  assert.ok(!first.next.some(x=>x.command==='$kn-done'));
  s.fail('done');
  s.implement({V1:'补验 B=37，A=12'});
  const b=s.start('review-code');
  const reports=replay(b);
  reports.CR4.checks.V1.assertion='漏写时 B 仍为 25，断言 B=37 会失败，A 仍为 12';
  assert.equal(b.finish(reports).state,'code-pass');
  s.ok('done');
});
test('规划直接创建关键行为，跳过两类评审仍移交，证据被改后禁止归档',ctx=>{
  const s=setup(ctx);
  const p=s.plan('按选择保存',{critical:[{...saveCase,refs:['R2']}]});
  const req=fs.readFileSync(path.join(s.dir(),'requirements.md'),'utf8');
  assert.match(req,/## R2 \/ v2/);
  assert.equal(p.round,1);
  assert.equal(p.verificationItems?.[0]?.id,'V1');
  assert.match(fs.readFileSync(path.join(s.dir(),p.latestPlan),'utf8'),/A=12/);
  s.implement({V1:'已检查两区'});
  const q=s.plan('新增筛选');
  assert.equal(q.verificationItems[0].unchanged,'A=12');
  s.implement({V1:'复验'});
  const r=s.start('review-code');
  r.resume();
  const wrong=replay(r);
  wrong.CR5.runs[1].trigger='只打开首页';
  r.final(wrong,true);
  const pass=r.finish(replay(r));
  assert.equal(pass.state,'code-pass');
  assert.match(pass.reviewMarkdown,/关键行为/);
  assert.match(pass.taskStatusMarkdown,/关键行为验证 \| 1\/1/);
  fs.appendFileSync(path.join(s.dir(),r.initial.folder,'playwright.txt'),'事后修改');
  const invalid=s.ok('status');
  assert.equal(invalid.state,'coded');
  assert.equal(invalid.evidenceChanged,true);
  assert.match(invalid.decisionSummary.reason,/证据/);
  assert.equal(invalid.decisionSummary.command,'$kn-review-code');
  assert.doesNotMatch(invalid.decisionSummary.markdown,/可以归档|\$kn-done/);
  assert.match(invalid.receiptMarkdown,/最近评审报告（历史）[\s\S]*关键行为验证 \| 0\/1[\s\S]*⭐ 推荐 .\$kn-review-code/);
  assert.doesNotMatch(invalid.receiptMarkdown,/代码评审通过|\$kn-done/);
  assert.deepEqual(invalid.verificationSummary,{critical:'0/1',regression:'0/0',pending:['V1']});
  assert.equal(invalid.verificationItems[0].status,'pending');
  assert.match(invalid.taskStatusMarkdown,/已实现，待评审[\s\S]*关键行为验证 \| 0\/1[\s\S]*移交验证 \| 0\/1/);
  assert.doesNotMatch(invalid.taskStatusMarkdown,/代码评审通过/);
  assert.equal(invalid.next.some(i=>i.command==='$kn-done'),false);
  s.fail('done');
  const again=s.start('review-code');
  again.finish(replay(again));
  s.ok('done');
  assert.match(fs.readFileSync(path.join(s.dir(),'summary.md'),'utf8'),/V1.*B=37/);
});
test('高影响缺陷在首次确认后形成回归项，单方关闭无效，新实现必须重验',ctx=>{
  const s=setup(ctx);
  s.implement();
  const a=s.start('review-code');
  const blocked=a.finish({CR2:{findings:[defect]},CR5:{runs:[a.run(),a.run('playwright')]}});
  assert.equal(blocked.verificationItems?.[0]?.source,'F1');
  assert.equal(blocked.verificationItems[0].before.actual,oldWrite.actual);
  s.implement({V1:'修正归属'},false,{handled:{F1:'同步选项'}});
  const b=s.start('review-code'),resolved={F1:'重放后只修改 B'};
  const gap=b.finish(replay(b,{CR2:{resolved},CR4:{}}));
  assert.equal(gap.state,'code-blocked');
  const c=s.start('review-code');
  assert.equal(c.finish(replay(c,{CR2:{resolved}})).state,'code-pass');
  s.plan('新增批量保存');
  s.implement({V1:'再次核对'});
  const next=s.start('review-code');
  assert.equal(next.initial.verificationItems[0].status,'pending');
  assert.equal(next.finish(replay(next)).state,'code-pass');
  s.ok('done');
});
test('实际失败依据不可得时保留缺口，隔离最小复现可以补证',ctx=>{
  const s=setup(ctx);
  s.implement();
  const a=s.start('review-code');
  const high={...defect,level:'P2',highImpact:true,regression:{...defect.regression,failure:undefined}};
  a.finish({CR1:{findings:[high]},CR5:{runs:[a.run(),a.run('playwright')]}});
  s.implement({V1:'缺旧数据'});
  const b=s.start('review-code'),proof={CR1:{resolved:{F1:'当前只改 B'}}};
  const gap=b.finish(replay(b,proof));
  assert.equal(gap.state,'code-blocked');
  assert.match(gap.lastReview.gaps.join(),/修复前/);
  s.implement({V1:'隔离复现'},false,{failures:{V1:{...oldWrite,method:'minimal'}}});
  const c=s.start('review-code');
  assert.equal(c.finish(replay(c,proof)).state,'code-pass');
});
test('计划的关键行为不可遗漏声明或编造引用，旧版进行中操作仍能恢复',ctx=>{
  const s=setup(ctx);
  const op=s.ok('plan','验证保存').operation;
  s.end(op,{critical:undefined},true);
  s.end(op,{critical:[{...saveCase,refs:['R999']}]},true);
  const file=path.join(s.dir(),'task.json'),t=JSON.parse(fs.readFileSync(file));
  delete t.op.quality;
  fs.writeFileSync(file,JSON.stringify(t));
  assert.equal(s.end(s.ok('resume').operation,{critical:undefined}).state,'planned');
});
