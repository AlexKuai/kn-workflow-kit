import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sandbox,main,issue} from './fixture.mjs';

const unrelated={decision:'not_applicable',reason:'仅后台导出',evidence:'页面只请求 /items，未调用 /export'};
const affected={decision:'required',reason:'关联页面',evidence:'主页读取 /items 的返回值'};
const unknown={decision:'uncertain',reason:'调用方不明',evidence:'由运行时配置选择 API'};
function project(ctx,web=true){
  const s=sandbox(ctx);
  if(web)s.write('index.html','<script>fetch("/items")</script>');
  s.doPlan();
  s.ok('code');
  s.write('api.js','export const route="/export"');
  s.finish();
  return s;
}
function review(s,{primary=unrelated,targets=['api'],input=''}={}){
  let op=s.ok('review-code',input).operation;
  const ids=['CR1','CR2','CR3','CR4','CR5'].map(role=>({role,agent:randomUUID()}));
  const write=(file,data)=>fs.writeFileSync(path.join(s.dir(),file),data);
  function submit(stage,data,bad=false){
    write(op.payload,JSON.stringify(data));
    const result=(bad?s.fail:s.ok)('panel',op.id,stage);
    if(!bad)op=result.operation;
    return result;
  }
  const member=id=>({...id,runtime:main,independent:true});
  submit('register',{main,targets,browserImpact:primary,members:ids.map(member)});
  const row=id=>({...id,summary:'检查调用者',findings:[]});
  const initial=(impact,bad=false,findings=[])=>submit('first',{members:ids.map(id=>({
    ...row(id),...(id.role==='CR2'?{findings}:{}),...(id.role==='CR5'?{browserImpact:impact}:{})
  }))},bad);
  function finish(kinds=['api'],extra={},peer=[]){
    const coverage=Object.fromEntries(Object.keys(op.panel.scope).map(k=>[k,'核实调用链']));
    const runs=kinds.map(kind=>{
      const evidence=kind+'.txt';
      write(op.panel.folder+'/'+evidence,'入口返回 200');
      const item=op.panel.verificationItems.find(v=>v.target===kind);
      return {kind,entry:'入口',expected:item?.expected??'200',actual:'200',evidence,item:item?.id,trigger:item?.trigger,exitCode:null};
    });
    const passed=op.panel.verificationItems.length && kinds.includes('playwright');
    const proof={V1:{result:'pass',test:'列表刷新',assertion:'数据未丢失',actual:'通过',exitCode:0,evidence:'读取列表',run:'playwright.txt'}};
    submit('final',{members:ids.map(id=>({...row(id),complete:true,coverage,
      ...(passed && ['CR4','CR5'].includes(id.role)?{checks:proof}:{}),
      ...(id.role==='CR2'?{findings:peer}:{}),...(id.role==='CR5'?{runs,...extra}:{})}))});
    submit('reconcile',{});
    write(op.draft,'# 评审');
    write(op.payload,JSON.stringify({runtime:{main}}));
    return s.ok('finish',op.id);
  }
  return {initial,finish,panel:()=>op.panel,resume:()=>op=s.ok('resume').operation,
    replace:impact=>{
      ids[4].agent=randomUUID();
      submit('replace',{members:[member(ids[4])]});
      submit('first',{members:[{...row(ids[4]),browserImpact:impact}]});
    }};
}

test('网页项目的独立 API 由五人评审，双方有依据时只实测 API，报告和状态保留依据',ctx=>{
  const s=project(ctx);
  const r=review(s);
  r.initial(unrelated);
  assert.deepEqual(r.panel().targets,['api']);
  const result=r.finish();
  assert.equal(result.state,'code-pass');
  assert.equal(result.web,true);
  assert.equal(result.runtime.reviewers.length,5);
  const impact=s.ok('status').lastReview.browserImpact;
  assert.equal(impact.required,false);
  assert.deepEqual(impact.main,unrelated);
  assert.deepEqual(impact.CR5,unrelated);
  const summary=fs.readFileSync(path.join(s.dir(),result.completed),'utf8');
  assert.match(summary,/无需.*Playwright/);
  assert.match(summary,/固定评审者.*5\/5/);
  assert.match(summary,/\(\.\.\/evidence\/[^)]+\/api\.txt\)/);
  const next=review(s);
  next.initial(unrelated);
  assert.match(next.finish([]).lastReview.gaps.join(),/api/);
});

for(const [label,primary,cr5] of [
  ['主会话发现页面间接调用',affected,unrelated],
  ['CR5 发现页面间接调用',unrelated,affected],
  ['共享逻辑影响未知',unknown,unrelated],
  ['CR5 无法确认',unrelated,unknown],
  ['主会话未判断',null,unrelated],
  ['CR5 未判断',unrelated,undefined]
])test(label+'时不能省略 Playwright',ctx=>{
  const s=project(ctx,false),r=review(s,{primary});
  r.initial(cr5);
  assert.deepEqual(r.panel().targets,['api','playwright']);
  const result=r.finish();
  assert.equal(result.state,'code-incomplete');
  assert.match(result.lastReview.gaps.join(),/playwright/i);
  s.fail('done');
});
test('无依据的免测无效，复核补充的网页影响会升级验证要求',ctx=>{
  const s=project(ctx),r=review(s);
  r.initial({...unrelated,evidence:' '},true);
  r.initial({...unrelated,reason:''},true);
  r.initial(unrelated);
  const result=r.finish(['api'],{browserImpact:affected});
  assert.equal(result.state,'code-incomplete');
  assert.equal(result.lastReview.browserImpact.required,true);
});
test('显式要求、恢复与 CR5 替换均不能撤销已要求的验证',ctx=>{
  const s=project(ctx);
  const r=review(s,{targets:['api','playwright'],input:'请检查页面'});
  r.initial(unrelated);
  assert.equal(r.finish().state,'code-incomplete');
  const next=review(s);
  next.initial(unknown);
  next.resume();
  next.replace(unrelated);
  assert.equal(next.finish().state,'code-incomplete');
  const verdict=s.ok('status').lastReview.browserImpact;
  assert.deepEqual(verdict.replaced,[unknown]);
  assert.equal(verdict.required,true);
  const mixed=review(s,{primary:affected});
  mixed.initial(affected);
  assert.equal(mixed.finish(['api','playwright']).state,'code-pass');
});
test('历史网页缺陷在没有浏览器实测时不可关闭，即使本轮只改后端',ctx=>{
  const s=project(ctx);
  const r=review(s,{primary:affected});
  r.initial(affected);
  const findings=[{...issue('P1'),key:'items',browser:true,regression:{
    target:'playwright',initial:'第 1 页',expected:'200',unchanged:'列表记录',
    failure:{method:'review',entry:'刷新',actual:'页面空白',exitCode:null}}}];
  assert.equal(r.finish(['api','playwright'],{findings}).state,'code-blocked');
  s.ok('code');
  s.write('api.js','export const route="/export/v2"');
  s.finish(undefined,{handled:{F1:'调整接口'},verification:{V1:'已核对列表'}});
  const next=review(s);
  next.initial(unrelated);
  assert.deepEqual(next.panel().browserImpact.old,['F1']);
  const resolved={F1:'已检查'};
  const missing=next.finish(['api'],{resolved,complete:false,gap:'无法登录'});
  assert.equal(missing.state,'code-blocked');
  assert.match(missing.lastReview.gaps.join(),/playwright/i);
  const retry=review(s);
  retry.initial(unrelated);
  assert.equal(retry.finish(['api','playwright'],{resolved}).state,'code-pass');
  const last=review(s);
  last.initial(unrelated);
  assert.equal(last.finish().state,'code-incomplete');
  const verified=review(s);
  verified.initial(unrelated);
  assert.equal(verified.finish(['api','playwright']).state,'code-pass');
});
test('基线覆盖跨轮页面改动与删除，撤销后重新判断，旧 web 标记不强制实测',ctx=>{
  const s=project(ctx);
  s.ok('code');
  fs.renameSync(s.at('index.html'),s.at('new.html'));
  s.finish();
  s.ok('plan','补充导出');s.finish();
  s.ok('code');s.write('api.js','export const route="/export/v2"');s.finish();
  const r=review(s,{primary:affected});
  for(const file of ['index.html','new.html','api.js'])assert.ok(Object.values(r.panel().scope).includes(file));
  r.initial(affected);
  assert.equal(r.finish().state,'code-incomplete');
  s.ok('code');
  fs.renameSync(s.at('new.html'),s.at('index.html'));
  s.finish();
  const reverted=review(s);
  assert.ok(!Object.values(reverted.panel().scope).includes('index.html'));
  reverted.initial(unrelated);
  assert.equal(reverted.finish().state,'code-pass');
});
test('旧版评审恢复时保留已登记的 Playwright 要求',ctx=>{
  const s=project(ctx),r=review(s,{targets:['api','playwright']});
  const file=path.join(s.dir(),'task.json'),t=JSON.parse(fs.readFileSync(file));
  delete t.op.panel.browserImpact;
  fs.writeFileSync(file,JSON.stringify(t));
  r.resume();
  r.initial(unrelated);
  assert.equal(r.finish().state,'code-incomplete');
});
test('其他角色新发现网页缺陷时升级验证，初审标记随同一根因保留',ctx=>{
  const s=project(ctx),r=review(s);
  const finding={...issue('P2'),key:'empty-page'};
  r.initial(unrelated,false,[{...finding,browser:true}]);
  assert.deepEqual(r.panel().targets,['api','playwright']);
  const result=r.finish(['api'],{},[finding]);
  assert.equal(result.state,'code-blocked');
  assert.equal(result.issues[0].browser,true);
  assert.match(result.lastReview.gaps.join(),/playwright/i);
});
test('旧版未登记入口的网页评审恢复后仍要求浏览器验证',ctx=>{
  const s=project(ctx);
  s.ok('review-code');
  const file=path.join(s.dir(),'task.json'),t=JSON.parse(fs.readFileSync(file));
  delete t.op.panel.browserImpact;
  fs.writeFileSync(file,JSON.stringify(t));
  const op=s.ok('resume').operation;
  fs.writeFileSync(path.join(s.dir(),op.payload),JSON.stringify({
    main,targets:['api'],browserImpact:unrelated,
    members:[{role:'CR1',agent:randomUUID(),independent:true,runtime:main}]
  }));
  const panel=s.ok('panel',op.id,'register').operation.panel;
  assert.deepEqual(panel.targets,['api','playwright']);
});
test('同仓库的独立命令、类库和文档示例按适用入口验收，不免除其他实测',ctx=>{
  const s=sandbox(ctx);
  s.write('index.html','<title>静态页</title>');
  s.doPlan();
  s.ok('code');
  s.write('double.cjs','module.exports=n=>n*2');
  s.write('cli.cjs','console.log(require("./double.cjs")(2))');
  s.write('README.md','运行 node cli.cjs，输出 4');
  s.finish();
  const primary={decision:'not_applicable',reason:'仅命令行调用类库',evidence:'index.html 无脚本或外部调用'};
  const cr5={decision:'not_applicable',reason:'网页与示例无关联',evidence:'入口仅 cli.cjs 引用 double.cjs'};
  const targets=['cli','library','other'];
  const r=review(s,{primary,targets});
  r.initial(cr5);
  const partial=r.finish(['cli','library']);
  assert.equal(partial.state,'code-incomplete');
  assert.deepEqual(partial.lastReview.gaps,['缺少实际入口验证 other']);
  const retry=review(s,{primary,targets});
  retry.initial(cr5);
  assert.equal(retry.finish(targets).state,'code-pass');
});
