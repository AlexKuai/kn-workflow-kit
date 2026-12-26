import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,main,issue,report} from './fixture.mjs';

const plan=['PR1','PR2','PR3','PR4'], code=['CR1','CR2','CR3','CR4','CR5'];
const identity=(role,n='a')=>({role,agent:role+n,independent:true,runtime:main});
const first=(role,findings=[])=>({role,agent:role+'a',summary:'独立核对边界值',findings});
const last=(role,findings=[])=>({...first(role,findings),complete:true,coverage:{R1:'首项需求',P1:'规划正文'}});
function setup(ctx,action='review-plan'){
  const s=sandbox(ctx);
  s.doPlan();
  if(action==='review-code'){
    s.ok('code');s.write('a.js','console.log(1)');s.finish();
  }
  let op=s.ok(action).operation;
  const panel=(stage,rows,bad=false)=>{
    const input=stage==='reconcile'?rows:{main,targets:['cli'],members:rows};
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify(input));
    return (bad?s.fail:s.ok)('panel',op.id,stage);
  };
  const end=(bad=false)=>{
    fs.writeFileSync(path.join(s.dir(),op.draft),'# 汇总');
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify({runtime:{main}}));
    return (bad?s.fail:s.ok)('finish',op.id);
  };
  return {...s,panel,end,op,update:x=>op=x};
}
test('固定规划角色逐批完成，禁止乱序、伪造汇总、篡改独立证据及复用身份',ctx=>{
  const {op,panel,end,dir,ok,fail}=setup(ctx);
  assert.deepEqual(op.panel.roles,plan);
  end(true);
  panel('register',[identity('CR1')],true);
  panel('register',[identity('PR1'),{...identity('PR2'),agent:'PR1a'}],true);
  panel('register',[identity('PR1')]);
  panel('final',[last('PR1')],true);
  panel('first',[first('PR1')]);
  panel('first',[first('PR1')],true);
  panel('final',[last('PR1')]);
  panel('reconcile',{},true);
  for(const role of plan.slice(1)){
    panel('register',[identity(role)]);
    panel('first',[first(role)]);
    panel('final',[last(role)]);
  }
  const r=panel('reconcile',{});
  const file=path.join(dir(),r.operation.panel.members.PR1.first.path);
  const content=fs.readFileSync(file);
  fs.appendFileSync(file,' ');
  end(true);
  fs.writeFileSync(file,content);
  assert.equal(end().state,'plan-pass');
  const next=ok('review-plan').operation;
  fs.writeFileSync(path.join(dir(),next.payload),JSON.stringify({main,members:[identity('PR2')]}));
  fail('panel',next.id,'register');
});
test('复核合并同源发现，阻塞级别分歧只能由新仲裁者裁决',ctx=>{
  const {panel,end}=setup(ctx);
  const findings=role=>role==='PR1'?[{...issue('P1'),key:'size'}]:role==='PR2'?[{...issue(),key:'limit'}]:[];
  panel('register',plan.map(r=>identity(r)));
  panel('first',plan.map(r=>first(r,findings(r))));
  panel('final',plan.map(r=>last(r,[])),true);
  panel('final',plan.map(r=>last(r,findings(r))));
  const r=panel('reconcile',{groups:[['size','limit']]});
  assert.deepEqual(r.operation.panel.conflicts,['size']);
  end(true);
  panel('register',[{...identity('AR'),agent:'PR1a'}],true);
  panel('register',[identity('AR')]);
  panel('first',[first('AR')]);
  panel('final',[{...last('AR'),verdicts:{size:{choice:'PR1',evidence:'大数触发精度损失'}}}]);
  const result=end();
  assert.equal(result.state,'plan-blocked');
  assert.equal(result.issues.length,1);
  assert.equal(result.issues[0].level,'P1');
  assert.deepEqual(result.issues[0].roles,['PR1','PR2']);
  assert.equal(result.runtime.reviewers.length,5);
});
test('累计变更和实际入口均须有证据，缺口不可通过',ctx=>{
  const {panel,end,op}=setup(ctx,'review-code');
  assert.deepEqual(op.panel.roles,code);
  assert.equal(op.panel.scope.C1,'a.js');
  panel('register',code.map(r=>identity(r)));
  panel('first',code.map(r=>first(r)));
  panel('final',code.map(r=>last(r)));
  panel('reconcile',{});
  const r=end();
  assert.equal(r.state,'code-incomplete');
  assert.match(r.lastReview.gaps.join(),/C1/);
  assert.match(r.lastReview.gaps.join(),/cli/);
});
test('评审问答合并转交，恢复保留角色，替换失联者及重启使旧提交失效',ctx=>{
  const {ok,fail,panel,op,update}=setup(ctx);
  panel('register',plan.map(r=>identity(r)));
  panel('first',[first('PR1')]);
  const q=ok('ask',op.id,'--roles=PR2,PR3','text','范围？','全部','部分').pendingQuestion;
  assert.deepEqual(q.roles,['PR2','PR3']);
  fail('ask',op.id,'text','范围？','全部','部分');
  const a=ok('answer',op.id,q.id,'2').answer;
  assert.deepEqual(a.roles,q.roles);
  assert.equal(a.raw,'2');
  const resumed=ok('resume').operation;
  update(resumed);
  assert.ok(resumed.panel.members.PR1.first);
  fail('panel',op.id,'first');
  panel('replace',[identity('PR2','b')]);
  panel('first',[first('PR2')],true);
  const restarted=ok('restart',resumed.id,'需求已变化').operation;
  update(restarted);
  assert.deepEqual(restarted.panel.members,{});
  panel('register',[identity('PR2','b')],true);
});
test('CR3 必须取舍时，真实待答问题阻止提交，恢复回答后同一评审者可以继续初审',ctx=>{
  const {ok,fail,op,panel,update}=setup(ctx,'review-code');
  panel('register',[identity('CR3')]);
  const ask=['ask',op.id,'--roles=CR3','text','允许旧响应中缺省的字段改为 null 吗？'];
  assert.match(fail(...ask,'接受新格式').error,/选项/);
  assert.equal(ok('status').pendingQuestion,undefined);
  const q=ok(...ask,'接受新格式','暂缓接入').pendingQuestion;
  assert.deepEqual(q.roles,['CR3']);
  const submit=bad=>panel('first',[first('CR3')],bad);
  assert.match(submit(true).error,/待答/);
  const resumed=ok('resume');
  update(resumed.operation);
  assert.deepEqual(resumed.pendingQuestion,q);
  assert.match(submit(true).error,/待答/);
  const reply=ok('answer',resumed.operation.id,q.id,'1');
  assert.deepEqual(reply.answer.roles,['CR3']);
  assert.equal(reply.answer.value,'接受新格式');
  assert.equal(reply.pendingQuestion,undefined);
  assert.match(reply.operation.panel.scope.D1,/接受新格式/);
  assert.ok(submit(false).operation.panel.members.CR3.first);
});
test('单人旧报告不能提交，新版能恢复旧评审并保留历史',ctx=>{
  const {dir,op,fail,ok}=setup(ctx);
  const file=path.join(dir(),'task.json'),t=JSON.parse(fs.readFileSync(file));
  delete t.op.panel;
  t.reviews.push({phase:'plan',agent:'old',outcome:'pass'});
  fs.writeFileSync(file,JSON.stringify(t));
  fs.writeFileSync(path.join(dir(),op.payload),JSON.stringify({runtime:{main,reviewer:main},review:report()}));
  fs.writeFileSync(path.join(dir(),op.draft),'old');
  fail('finish',op.id);
  const restored=ok('resume');
  assert.deepEqual(restored.operation.panel.roles,plan);
  assert.equal(restored.lastReview.agent,'old');
  fs.writeFileSync(path.join(dir(),restored.operation.payload),JSON.stringify({main,members:[identity('PR1','old'),{...identity('PR2'),agent:'old'}]}));
  fail('panel',restored.operation.id,'register');
});

test('跨阶段旧阻塞复核出现分歧时，未决仲裁不能关闭旧项或归档',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  s.ok('review-plan');
  s.finish(report([issue('P1')]));
  s.ok('plan');
  s.finish(undefined,{handled:{F1:'已修订'}});
  s.doCode();
  const op=s.ok('review-code').operation;
  assert.deepEqual(op.panel.old,['F1']);
  function submit(stage,rows,bad=false){
    const req=stage==='reconcile'?{}:{members:rows,targets:['cli'],main};
    fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify(req));
    return (bad?s.fail:s.ok)('panel',op.id,stage);
  }
  submit('register',code.map(r=>identity(r)));
  const f={...issue('P2'),key:'precision'};
  submit('first',code.map(r=>first(r,r==='CR1'?[f]:[])));
  const rows=code.map(r=>last(r));
  rows[0].findings=[{...f,id:'F1'}];
  rows[1].resolved={F1:'已处理'};
  submit('final',rows);
  assert.deepEqual(submit('reconcile').operation.panel.conflicts,['F1']);
  submit('register',[identity('AR')]);
  submit('first',[first('AR')]);
  const decision=choice=>({...last('AR'),verdicts:{F1:{choice,evidence:'缺少环境'}}});
  submit('final',[decision('CR4')],true);
  submit('final',[decision('unknown')]);
  fs.writeFileSync(path.join(s.dir(),op.draft),'# report');
  fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify({runtime:{main}}));
  const r=s.ok('finish',op.id);
  assert.notEqual(r.issues[0].status,'closed');
  assert.match(r.lastReview.gaps.join(),/争议/);
  s.fail('done');
});

test('实际入口证据必须在本轮且不可被更换，混合入口需全部实测',ctx=>{
  const s=setup(ctx,'review-code');
  const {panel,end,dir,op}=s;
  const send=(stage,rows,bad=false)=>{
    const data={members:rows,main,targets:['api','library','playwright']};
    fs.writeFileSync(path.join(dir(),op.payload),JSON.stringify(data));
    return (bad?fail:ok)('panel',op.id,stage);
  };
  const {ok,fail}=s;
  send('register',code.map(r=>identity(r)));
  panel('first',code.map(r=>first(r)));
  const result=code.map(r=>last(r));
  result[0].coverage.C1='调用路径';
  const run={kind:'api',entry:'get',expected:'1',actual:'1',evidence:'../etc.txt'};
  result[4].runs=[run];
  panel('final',result,true);
  run.evidence='response.json';
  const file=path.join(dir(),op.panel.folder,run.evidence);
  fs.writeFileSync(file,'');
  panel('final',result,true);
  fs.writeFileSync(file,'1');
  panel('final',result);
  panel('reconcile',{});
  fs.writeFileSync(file,'2');
  end(true);
  fs.writeFileSync(file,'1');
  const r=end();
  assert.equal(r.state,'code-incomplete');
  assert.match(r.lastReview.gaps.join(),/library/);
  assert.match(r.lastReview.gaps.join(),/playwright/);
});

test('部分角色失联时归档可用证据，保留已经证实的阻塞',ctx=>{
  const {panel,op,ok,fail}=setup(ctx);
  panel('register',[identity('PR1')]);
  const f={...issue('P1'),key:'login'};
  panel('first',[first('PR1',[f])]);
  panel('final',[last('PR1',[f])]);
  const r=ok('unavailable',op.id,'无法再分配线程');
  assert.equal(r.state,'plan-blocked');
  assert.equal(r.issues[0].level,'P1');
  assert.ok(r.lastReview.gaps.length);
  fail('code');
});

test('仅有建议的同源问题合并，保留每个角色出处',ctx=>{
  const {panel,end}=setup(ctx);
  const findings=role=>role==='PR4'?[]:[{...issue('P3'),key:'readability'}];
  panel('register',plan.map(r=>identity(r)));
  panel('first',plan.map(r=>first(r,findings(r))));
  panel('final',plan.map(r=>last(r,findings(r))));
  panel('reconcile',{});
  panel('register',[identity('AR')],true);
  const result=end();
  assert.equal(result.state,'plan-advice');
  assert.equal(result.issues.length,1);
  assert.deepEqual(result.issues[0].roles,['PR1','PR2','PR3']);
});

test('遗漏决定和规划不能通过，主会话不能用汇总覆盖成员报告',ctx=>{
  const {panel,end,ok,op,dir,fail}=setup(ctx);
  const q=ok('ask',op.id,'text','业务条件','只读','可编辑').pendingQuestion;
  ok('answer',op.id,q.id,'1');
  panel('register',plan.map(r=>identity(r)));
  panel('first',plan.map(r=>first(r)));
  panel('final',plan.map(r=>({...last(r),coverage:{R1:'已核实'}})));
  panel('reconcile',{});
  fs.writeFileSync(path.join(dir(),op.draft),'# report');
  fs.writeFileSync(path.join(dir(),op.payload),JSON.stringify({runtime:{main},review:report()}));
  fail('finish',op.id);
  const r=end();
  assert.equal(r.state,'plan-incomplete');
  assert.match(r.lastReview.gaps.join(),/D1/);
  assert.match(r.lastReview.gaps.join(),/P1/);
});

test('主线程不能担任评审者，换人后配置按人保留，已知覆盖冲突被拒绝',ctx=>{
  const {panel,end}=setup(ctx);
  panel('register',[{...identity('PR1'),agent:'one'}],true);
  panel('register',[identity('PR1','lost')]);
  panel('first',[{...first('PR1'),agent:'PR1lost'}]);
  panel('replace',[{...identity('PR1'),runtime:{...main,model:'different'}}],true);
  panel('replace',[identity('PR1')]);
  panel('register',plan.slice(1).map(r=>identity(r)));
  panel('first',plan.map(r=>first(r)));
  panel('final',plan.map(r=>last(r)));
  panel('reconcile',{});
  const result=end();
  assert.equal(result.runtime.reviewers.length,5);
  assert.equal(result.runtime.reviewers.find(r=>r.agent==='PR1lost').replaced,true);
});

test('同一缺陷的反证与阻塞冲突须额外仲裁，未决时不得通过',ctx=>{
  const {panel,end}=setup(ctx);
  const f={...issue('P1'),key:'precision'};
  panel('register',plan.map(r=>identity(r)));
  panel('first',plan.map((r,i)=>first(r,i<2?[f]:[])));
  const rows=plan.map(r=>last(r));
  rows[0].findings=[f];
  rows[1].withdrawn={precision:'另一运行环境未复现，原测试无效'};
  panel('final',rows);
  assert.deepEqual(panel('reconcile',{}).operation.panel.conflicts,['precision']);
  panel('register',[identity('AR')]);
  panel('replace',[identity('AR','b')],true);
  panel('first',[first('AR')]);
  panel('final',[{...last('AR'),verdicts:{precision:{choice:'unknown',evidence:'无法取得受影响的运行环境'}}}]);
  const r=end();
  assert.equal(r.state,'plan-incomplete');
  assert.match(r.lastReview.gaps.join(),/precision/);
});

test('评审时工作区变化使先前分批结果失效，确认后重启不能沿用旧人',ctx=>{
  const {panel,ok,op,fail,write,accept,update}=setup(ctx);
  panel('register',[identity('PR1')]);
  panel('first',[first('PR1')]);
  write('external.txt','modified');
  panel('final',[last('PR1')],true);
  fail('unavailable',op.id,'名额不足');
  fail('restart',op.id,'已变化');
  accept(ok('status').fingerprint);
  const next=ok('restart',op.id,'已确认');
  assert.deepEqual(next.operation.panel.members,{});
  update(next.operation);
  panel('register',[identity('PR1')],true);
});
