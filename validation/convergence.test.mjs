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
    write(op.payload,JSON.stringify({runtime:{main},...data}));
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
      return {kind,entry:'入口',expected:'成功',actual:'成功',evidence:kind+'.txt'};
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
  return {...s,start,plan,implement:(verification,bad)=>end(s.ok('code').operation,{tests:'已执行',verification},bad)};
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
  const check={result:'pass',evidence:'按断线状态核实'};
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
  assert.match(result.reviewMarkdown,/必须在实现前解决的原因.*未记录/);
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
  const checks={V1:{result:'pass',evidence:'核实',run:'playwright.txt'}};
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
