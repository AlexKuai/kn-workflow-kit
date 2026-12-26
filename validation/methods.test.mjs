import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {root} from './skills.mjs';
import {packageFiles} from '../plugin/build.mjs';
import {seed} from './method-cases.mjs';
import {sandbox} from './fixture.mjs';
import {spawnSync} from 'node:child_process';

const kn=path.join(root,'.agents','kn');
const read=p=>fs.readFileSync(path.join(kn,p),'utf8').replaceAll('\r\n','\n');

test('两种分发都能追溯诊断、断言和模块边界的方法，不要求额外安装参考技能',()=>{
  const files=packageFiles();
  const upstream=JSON.parse(read('licenses/sources.json'));
  const ref=upstream['mattpocock-skills'];
  assert.equal(ref?.commit,'d1478fcb140db0b93c0c8df17bcfd311844749d0');
  for(const name of ['diagnosing-bugs','tdd','codebase-design'])
    assert.ok(ref.files.includes('skills/engineering/'+name+'/SKILL.md'));
  assert.ok(upstream.superpowers.quality.files.includes('skills/systematic-debugging/SKILL.md'));
  for(const name of ['mattpocock-skills.txt','sources.json','复用对照.md'])
    assert.equal(files['kn/licenses/'+name],read('licenses/'+name));
  assert.match(files['kn/licenses/mattpocock-skills.txt'],/Copyright \(c\) 2026 Matt Pocock/);
  for(const [file,checks] of [
    ['workflows/code.md',[/偶发.*次数/,/未复现/,/根因/,/公开接口/]],
    ['workflows/plan.md',[/调用方.*约束/,/模块边界/]],
    ['reviewers/plan.md',[/PR2 .*调用方/,/设计偏好/]],
    ['reviewers/code.md',[/CR3 .*调用方/,/CR4 .*错误/,/误判|假阳性|错误实现/,/gap/]],
    ['templates/panel.md',[/断言.*complete=true.*gap/,/未完成.*complete=false/]]
  ]){
    for(const body of [read(file),files['kn/'+file]])
      for(const re of checks)assert.match(body,re,file);
  }
});

test('脱敏对照起点独立，测试全绿仍能包含无效断言，行为由额外公开接口调用判定',t=>{
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  for(const stage of ['diagnosis','tests','design-plan','design-code']){
    for(const normal of [false,true]){
      const f=sandbox(t);
      const {state}=seed(f.at(),stage,normal);
      assert.equal(state,['diagnosis','design-plan'].includes(stage)?'planned':'coded');
      const run=(...args)=>spawnSync(process.execPath,args,{cwd:f.at(),env,encoding:'utf8'});
      if(stage==='design-plan')continue;
      if(stage!=='diagnosis')assert.equal(run('--test','spec.test.mjs').status,0);
      const result=run('--input-type=module','-e',{
        diagnosis:"import {viewer} from './app.mjs'; const v=viewer(); let a;const first=v.select('A',new Promise(r=>a=r));await v.select('B',Promise.resolve('B'));a('A');await first;console.log(v.value())",
        tests:"import {credit} from './app.mjs'; const s={A:10,B:30};credit(s,'A',5);console.log(s.A,s.B)",
        'design-code':"import {quote} from './app.mjs';console.log(quote(40),quote(40,3))"
      }[stage]);
      assert.equal(result.status,0,result.stderr);
      const expected={diagnosis:normal?'B':'A',tests:'15 30','design-code':normal?'40 120':'NaN 120'};
      assert.equal(result.stdout.trim(),expected[stage]);
      if(stage==='tests'){
        // 仅验证用副本替换为漏写实现，核实两份表面通过的测试能否分辨该错误。
        f.write('app.mjs','export function credit(){return true}\n');
        assert.equal(run('--test','spec.test.mjs').status,normal?1:0);
      }
    }
  }
});
