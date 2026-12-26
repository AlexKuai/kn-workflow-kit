import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,issue,report} from './fixture.mjs';

const finding=(n,level)=>({...issue(level),title:'输入边界 '+n,description:'未处理第 '+n+' 种输入',trigger:'输入 '+n});
const archive=(s,name)=>fs.readFileSync(path.join(s.dir(),name),'utf8');
function check(s,r,expected){
  const content=r.reviewMarkdown;
  assert.equal(typeof content,'string','脚本应返回可直接展示的评审正文');
  const body=archive(s,r.completed);
  assert.ok(body.includes(content));
  assert.deepEqual([...content.matchAll(/^### [🔴🔵] (F\d+) · (P\d) · /gmu)].map(m=>m[1]+m[2]),expected);
  assert.equal((body.match(/^### [🔴🔵] F/gmu)??[]).length,expected.length);
  assert.doesNotMatch(body,/接下来可以执行/);
  return content;
}

test('自动规划的移交、两条建议、复用与关闭均按最终评审结论展示',ctx=>{
  const s=sandbox(ctx);
  s.ok('auto-plan','处理输入');s.finish();
  const moves=Array.from({length:6},(_,i)=>({...finding(i,'P3'),verification:{target:'cli',expected:'结果 '+i}}));
  const first=s.finish(report(moves));
  const md=check(s,first,[]);
  assert.match(md,/非阻塞建议（0）\n\n无/);
  assert.match(md,/V6.*结果 5/);
  s.ok('review-plan');
  const second=s.finish(report([finding(1,'P3'),finding(2,'P3')]));
  check(s,second,['F1P3','F2P3']);
  const before=archive(s,second.completed);
  const reuse=s.ok('auto-plan');
  assert.equal(reuse.reviewMarkdown,second.reviewMarkdown);
  assert.equal(reuse.autoPlan.reviews,0);
  assert.equal(archive(s,second.completed),before);
  s.ok('review-plan');
  const third=s.finish(report([],{resolved:{F1:'已核验一',F2:'已核验二'}}));
  assert.match(check(s,third,[]),/F2.*已解决.*已核验二/);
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
  const md=check(s,r,[]);
  assert.match(md,/评审未完成/);
  assert.match(md,/固定评审者.*0\/4/);
  assert.match(md,/评审范围与缺口[\s\S]*无法委派/);
});
