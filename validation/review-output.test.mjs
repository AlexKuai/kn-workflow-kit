import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,issue,report} from './fixture.mjs';

const finding=(n,level)=>({...issue(level),title:'输入边界 '+n,description:'未处理第 '+n+' 种输入',trigger:'输入 '+n});
const archive=(s,name)=>fs.readFileSync(path.join(s.dir(),name),'utf8');
test('App 规划到代码使用相同问题列，保留全部影响和位置，证据只写完整报告',ctx=>{
  const s=sandbox(ctx);
  s.bind({KN_SESSION_ID:'one',KN_VIEW:'app'});
  s.doPlan();
  s.ok('review-plan');
  const sample=[{...finding(1,'P3'),location:'帮助第 3 行',impact:'无法判断负数支持范围'},
    {...finding(2,'P2'),location:'边界 | 第 8 行',impact:'重复'.repeat(40)+'最终丢失精度'}];
  const checkTable=(result,ids)=>{
    const md=result.reviewMarkdown;
    assert.equal(result.receiptMarkdown,undefined);
    assert.ok(md.includes(result.decisionSummary.markdown));
    assert.match(md,/\| 编号 \| 级别 \| 位置 \| 问题与影响 \|/);
    assert.match(md,/\| 编号 \| 级别 \| 位置 \| 建议与影响 \|/);
    assert.deepEqual([...md.matchAll(/^\| (F\d+) \| (P\d) \|/gm)].map(m=>m[1]+m[2]),ids);
    assert.ok(md.includes('边界 \\| 第 8 行') && md.includes('最终丢失精度'));
    assert.match(md,/帮助第 3 行.*无法判断负数支持范围/);
    assert.doesNotMatch(md,/未处理第|评审证据|必须在实现前解决的原因/);
    assert.match(archive(s,result.completed),/未处理第 2 种输入[\s\S]*评审证据/);
    assert.match(md,/暂无可比较的完整评审/);
    assert.equal(md.match(/## 十、接下来可以执行/g).length,1);
  };
  checkTable(s.finish(report(sample)),['F2P2','F1P3']);
  s.ok('plan');
  s.finish(null,{handled:{F1:'补充帮助',F2:'限制输入'}});
  s.ok('review-plan');
  s.finish(report([],{resolved:{F1:'已有示例',F2:'使用整数'}}));
  s.doCode();
  s.ok('review-code');
  checkTable(s.finish(report(sample)),['F4P2','F3P3']);
});
function check(s,r,expected){
  const content=r.reviewMarkdown;
  assert.equal(typeof content,'string','脚本应返回可直接展示的评审正文');
  const body=archive(s,r.completed);
  assert.equal(r.receiptMarkdown,undefined);
  assert.equal(content.match(/^## /gm).length,10);
  assert.equal(content.match(/## 十、接下来可以执行/g).length,1);
  assert.ok(content.startsWith('## 一、评审结果总览\n\n'+r.decisionSummary.markdown));
  assert.ok(!content.includes(r.taskStatusMarkdown));
  assert.ok(body.includes(r.taskStatusMarkdown));
  assert.deepEqual([...content.matchAll(/^- \*\*(F\d+) · (P\d)\*\*/gm)].map(m=>m[1]+m[2]),expected);
  assert.ok(content.includes('`.kn/tasks/'+r.task+'/'+r.completed+'`'));
  assert.deepEqual([...body.matchAll(/^### [🔴🔵] (F\d+) · (P\d) · /gmu)].map(m=>m[1]+m[2]),expected);
  assert.equal((body.match(/^### [🔴🔵] F/gmu)??[]).length,expected.length);
  assert.doesNotMatch(body,/接下来可以执行/);
  return body;
}

test('自动规划的移交、两条建议、复用与关闭均按最终评审结论展示',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','处理输入');s.finish();
  const moves=Array.from({length:6},(_,i)=>({...finding(i,'P3'),verification:{target:'cli',expected:'结果 '+i}}));
  const first=s.finish(report(moves));
  const md=check(s,first,[]);
  assert.match(md,/完整评审 · 本轮首次规划评审[\s\S]*评审已完成.*4\/4[\s\S]*可进入实现/);
  assert.match(md,/非阻塞建议（0）\n\n无/);
  assert.match(md,/V6.*结果 5/);
  s.ok('review-plan');
  const second=s.finish(report([finding(1,'P3'),finding(2,'P3')]));
  check(s,second,['F1P3','F2P3']);
  const before=archive(s,second.completed);
  assert.equal(second.decisionSummary.command,'$kn-plan');
  assert.match(second.decisionSummary.markdown,/可以进入实现.*[\s\S]*2 项.*建议/);
  assert.match(second.decisionSummary.markdown,/4\/4.*0 项阻塞.*建议先处理 F1「输入边界 1」、F2.*直接实现/);
  assert.doesNotMatch(before,/⭐|\$kn-plan|decisionSummary/);
  const reuse=s.ok('auto-plan');
  assert.match(reuse.reviewMarkdown,/复用.*本次没有重新评审/);
  assert.match(reuse.reviewMarkdown,/完整评审 0\/3/);
  assert.match(reuse.reviewMarkdown,/历史评审 v1/);
  assert.ok(reuse.reviewMarkdown.includes(reuse.decisionSummary.markdown));
  assert.match(second.reviewMarkdown,/可以进入实现[\s\S]*推荐执行 .\$kn-plan/);
  assert.match(first.reviewMarkdown,/V6.*结果 5/);
  assert.doesNotMatch(second.reviewMarkdown,/### 🔵|评审证据|必须在实现前/);
  assert.equal(reuse.autoPlan.reviews,0);
  assert.equal(reuse.decisionSummary.command,'$kn-code');
  assert.match(reuse.decisionSummary.reason,/复用/);
  assert.match(reuse.decisionSummary.action,/保留.*建议.*实现/);
  assert.deepEqual(s.ok('status').decisionSummary,reuse.decisionSummary);
  assert.equal(archive(s,second.completed),before);
  s.ok('review-plan');
  const third=s.finish(report([],{resolved:{F1:'已核验一',F2:'已核验二'}}));
  assert.match(check(s,third,[]),/F2.*已解决.*已核验二/);
});

test('仅代码建议时说明可直接归档并推荐修订，状态查询与菜单一致',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.doCode();
  s.ok('review-code');
  const out=s.finish(report([finding(2,'P3')]));
  assert.match(out.decisionSummary.markdown,/可以归档[\s\S]*5\/5.*0 项阻塞.*建议先处理 F1「输入边界 2」.*直接归档/);
  assert.equal(out.decisionSummary.command,'$kn-code');
  assert.ok(out.next.some(i=>i.command==='$kn-done' && !i.recommended));
  assert.deepEqual(s.ok('status').decisionSummary,out.decisionSummary);
});

test('多次代码评审使用同一固定字段，位置、证据、角色和验证入口可追溯',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();
  let old=[];
  for(const [count,advice,start] of [[12,2,1],[8,2,15],[3,4,25]]){
    s.ok('code');
    s.write('a.js','console.log('+count+')');
    s.finish(null,{handled:Object.fromEntries(old.map(id=>[id,'修复输入']))});
    s.ok('review-code');
    const findings=Array.from({length:count+advice},(_,i)=>({...finding(i,i<advice?'P3':'P2'),key:'boundary-'+(start+i)}));
    const r=s.finish(report(findings,{resolved:Object.fromEntries(old.map(id=>[id,'复核通过']))}));
    old=findings.map((_,i)=>'F'+(start+i));
    const text=check(s,r,[...old.slice(advice).map(id=>id+'P2'),...old.slice(0,advice).map(id=>id+'P3')]);
    assert.doesNotMatch(r.reviewMarkdown,/\| 编号 \|/);
    for(const id of old)assert.ok(r.reviewMarkdown.split('\n').some(line=>
      line.startsWith('- **'+id+' · P') && line.includes('a.js:1') && line.includes('effect')),id);
    assert.doesNotMatch(r.reviewMarkdown,/未处理第|评审证据|复核通过|fixture/);
    assert.ok(text.includes('阻塞问题（'+count+'）'));
    assert.ok(text.includes('非阻塞建议（'+advice+'）'));
    assert.match(text,/输入边界 0[\s\S]*未处理第 0 种输入[\s\S]*触发条件.*输入 0/);
    assert.match(text,/评审来源.*CR1/);
    assert.match(text,/cli.*fixture.*result/);
    assert.match(archive(s,r.completed),/\[初审\]\(\.\.\/evidence\//);
  }
});

test('恢复后评审不可用时展示已知缺口，不能输出通过',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.ok('review-plan');
  const resumed=s.ok('resume');
  const r=s.ok('unavailable',resumed.operation.id,'无法委派');
  assert.match(r.decisionSummary.markdown,/评审不可用/);
  assert.equal(r.decisionSummary.command,'$kn-review-plan');
  assert.deepEqual(s.ok('status').decisionSummary,r.decisionSummary);
  const md=check(s,r,[]);
  assert.match(md,/评审未完成/);
  assert.match(md,/固定评审者.*0\/4/);
  assert.match(md,/六、规划可实施性与收敛分析[\s\S]*评审未完成.*0\/4/);
  assert.match(md,/评审范围与缺口[\s\S]*无法委派/);
  s.ok('review-plan');
  const retried=s.finish(report());
  assert.match(retried.reviewMarkdown,/此前.*缺口.*无法复用/);
  assert.equal(retried.decisionSummary.command,'$kn-code');
});

test('首屏区分本轮新增、历史未决和验证缺口，状态查询不改写报告或任务',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.doCode();
  s.ok('review-code');
  const a=s.finish(report([{...issue('P2'),key:'old',title:'输入越界'}]));
  assert.match(a.decisionSummary.reason,/新增.*F1/);
  s.ok('review-code');
  const b=s.finish(report([{...issue('P2'),key:'new',title:'缺少边界检查'}]));
  assert.equal(b.state,'code-blocked');
  assert.match(b.decisionSummary.reason,/新增.*F2.*历史.*F1.*缺口/);
  assert.match(b.reviewMarkdown,/未核实.*F1.*P2.*输入越界.*a.js:1.*effect/);
  assert.equal(b.reviewMarkdown.match(/^- \*\*F\d+ · P/gm).length,1);
  assert.match(b.reviewMarkdown,/缺少历史问题复核 F1/);
  const task=archive(s,'task.json');
  assert.deepEqual(s.ok('status').decisionSummary,b.decisionSummary);
  assert.equal(archive(s,'task.json'),task);
  assert.doesNotMatch(archive(s,b.completed+'.json'),/decisionSummary/);
  const op=s.ok('code').operation;
  s.ok('ask',op.id,'text','是否保留原行为？','保留','调整');
  const waiting=s.ok('status');
  assert.match(waiting.decisionSummary.markdown,/待答.*[\s\S]*直接回复/);
  assert.equal(waiting.decisionSummary.command,'$kn-resume');
  assert.equal(s.fail('done').decisionSummary,undefined);
});

test('首次规划尚未提交时按检查点提示恢复或回答，不能提示另开任务',ctx=>{
  const s=sandbox(ctx);
  const o=s.ok('plan','首次需求').operation;
  const first=s.ok('status');
  assert.match(first.decisionSummary.conclusion,/恢复/);
  assert.doesNotMatch(first.decisionSummary.markdown,/未绑定/);
  s.ok('ask',o.id,'text','需要支持断网吗？','支持','仅在线');
  const pending=s.ok('status');
  assert.match(pending.decisionSummary.conclusion,/待答/);
  assert.match(pending.decisionSummary.action,/直接回复/);
  assert.equal(pending.decisionSummary.command,'$kn-resume');
});

test('精简代码回执由脚本直接生成十节，恢复和无法委派时也沿用本次菜单及证据',ctx=>{
  const s=sandbox(ctx);
  s.doPlan();s.doCode();
  s.ok('review-code');
  const op=s.ok('resume').operation;
  const missing=s.ok('unavailable',op.id,'宿主无法委派');
  assert.match(missing.reviewMarkdown,/固定评审者完成 0\/5[\s\S]*宿主无法委派/);
  assert.match(missing.reviewMarkdown,/CR5.*未启动/);
  assert.doesNotMatch(missing.reviewMarkdown,/可以归档/);
  const history=archive(s,missing.completed);
  s.ok('review-code');
  const passed=s.finish(report());
  assert.equal(passed.state,'code-pass');
  assert.equal(passed.decisionSummary.command,'$kn-done');
  for(const response of [missing,passed]){
    const md=response.reviewMarkdown;
    assert.deepEqual(md.match(/^## .+$/gm),['## 一、评审结果总览','## 二、阻塞问题（0）','## 三、非阻塞建议（0）',
      '## 四、历史问题复核与收敛分析','## 五、移交验证结果','## 六、实际效果验证','## 七、评审范围与缺口',
      '## 八、任务状态','## 九、本次推理配置','## 十、接下来可以执行']);
    assert.ok(md.includes(response.task) && md.includes(response.state));
    assert.ok(archive(s,response.completed).includes(response.taskStatusMarkdown));
    assert.ok(md.includes(response.decisionSummary.markdown));
    assert.ok(md.includes('`.kn/tasks/'+response.task+'/'+response.completed+'`'));
    const menu=md.split('## 十、接下来可以执行')[1];
    assert.equal(menu.match(/⭐/g).length,1);
    let position=-1;
    for(const item of response.next){
      const label=item.command;
      const index=menu.indexOf('`'+label+'`');
      assert.ok(index>position,menu);
      assert.equal(menu.slice(0,index).split('\n').at(-1).includes('⭐'),item.recommended);
      const kind=item.argument.startsWith('<')?'必填':item.argument?'选填':'无';
      assert.ok(menu.slice(index).startsWith('`'+label+'` · '+kind+' · '));
      position=index;
      for(const line of item.description.split('\n')){
        position=menu.indexOf(line,position);
        assert.ok(position>index);
      }
    }
    assert.doesNotMatch(archive(s,response.completed),/接下来可以执行|推荐执行/);
  }
  assert.match(passed.reviewMarkdown,/CR1–CR5.*5\/5/);
  assert.equal(archive(s,passed.completed).match(/^\| CR[1-5] \|/gm).length,5);
  assert.equal(archive(s,missing.completed),history);
  assert.match(archive(s,passed.completed),/cli.*fixture.*result/);
  assert.doesNotMatch(passed.reviewMarkdown,/fixture|宿主无法委派/);
  s.ok('done');
});
