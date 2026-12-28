import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmChanges,reviewTarget,describeTarget,gitHint,gitPosition,previewChanges} from '../../.agents/kn/scripts/external.mjs';

const info={method:'answer',source:'mixed',note:'确认保留',details:[{path:'other.js',source:'other'}]};
const env={drift:true,external:[{path:'other.js',kind:'modified'},{path:'new.js',kind:'added'}],current:{digest:'after'}};
test('[外部变更] 确认绑定本批内容，拒绝伪造路径、未知枚举和缺失说明',()=>{
  const t={head:'before',baseline:'start',reviews:[{phase:'code'},{phase:'plan'}]};
  const save=(detail,fp='after')=>confirmChanges(t,env,'review-code',fp,detail);
  for(const detail of ['','{','null',...[
    {},{...info,source:'mine'},{...info,method:'guess'},{...info,note:' '},
    {...info,details:'string'},{...info,details:[{source:'other',path:'wrong'}]},
    {...info,details:[...info.details,...info.details]},{...info,details:[null]},
    {...info,source:'task'},{...info,details:[{source:'fake',path:'new.js'}]}
  ].map(o=>JSON.stringify(o))])assert.throws(()=>save(detail),/确认|归属|来源/);
  assert.throws(()=>save(JSON.stringify(info),'stale'),/变化/);
  assert.equal(t.externalChanges,undefined);
  save(JSON.stringify(info));
  assert.deepEqual(t.externalChanges[0].details,info.details);
  t.op={base:'after'};
  const target=reviewTarget(t,env.external);
  assert.deepEqual(target.batches,[1]);
  assert.equal(target.number,2);
  assert.equal(target.files,2);
  assert.deepEqual(target.otherRefs,['C1']);
  assert.deepEqual(reviewTarget(t,env.external,{'other.js':{hash:'edited'}}).otherRefs,[]);
  assert.match(describeTarget(target),/第 2 次.*混合来源/);
  t.reviews.push({phase:'code',target});
  assert.equal(describeTarget(reviewTarget(t,[])),'');
  assert.equal(describeTarget(), '');
  assert.equal(t.externalChanges[0].files.length,2);
});
test('[外部变更] 手动还原到规划基线仍须区分本次复评，不构造不存在的累计差异',()=>{
  const t={head:'before',baseline:'after',reviews:[{phase:'code'}],op:{base:'after'}};
  confirmChanges(t,env,'review-code','after',JSON.stringify(info));
  const target=reviewTarget(t,[]);
  assert.deepEqual(target.batches,[1]);
  assert.equal(target.restored,2);
  assert.equal(target.files,0);
  assert.deepEqual(target.otherRefs,[]);
  assert.match(describeTarget(target),/第 2 次.*累计 0 个文件.*2 个文件已恢复至基线/);
  t.reviews.push({phase:'code',target});
  assert.equal(describeTarget(reviewTarget(t,[])),'');
});
test('[外部变更] 历史探索、再次修改和来源不明的路径不能作为无关依据',()=>{
  const t={head:'before',reviews:[],op:{base:'after'}};
  function record(source){
    confirmChanges(t,env,'restart','after',JSON.stringify({method:'explicit',source,note:'全部确认'}));
    return reviewTarget(t,env.external);
  }
  assert.deepEqual(record('other').batches,[]);
  t.baseline='before';
  assert.deepEqual(record('other').otherRefs,['C1','C2']);
  assert.deepEqual(record('mixed').otherRefs,[]);
  assert.deepEqual(record('uncertain').otherRefs,[]);
  const latest=record('task');
  assert.deepEqual(latest.otherRefs,[]);
  assert.match(describeTarget(latest),/本任务/);
  assert.deepEqual(latest.batches,[2,3,4,5]);
});
test('[外部变更] Git 辅助信息严格限定为本地提交位置及交集路径',()=>{
  const a='a'.repeat(40),b='b'.repeat(40);
  assert.equal(gitPosition(()=>null),undefined);
  assert.equal(gitPosition(()=>a+'\n'),a);
  assert.equal(gitHint(a,env.external,()=>a),undefined);
  assert.equal(gitHint('invalid',env.external,()=>b),undefined);
  assert.equal(gitHint(a,env.external,()=>null),undefined);
  const diff=value=>gitHint(a,env.external,args=>args.includes('rev-parse')?b:value);
  assert.equal(diff(null),undefined);
  assert.equal(diff('other-file\0'),undefined);
  assert.deepEqual(diff('other-file\0other.js\0'),{before:a,after:b,paths:['other.js']});
  assert.match(previewChanges({...env,gitHint:diff('other.js\0')}),/新增 1、修改 1、删除 0.*1 个路径.*来源待核实/);
});
test('[外部变更] 文件内容不变但执行权限变化后，不能再按其他工作直接单列',()=>{
  const t={baseline:'start',head:'before',reviews:[],op:{base:'after'}};
  const files={'other.js':{hash:'same',mode:0}};
  confirmChanges(t,{...env,current:{...env.current,files}},'code','after',JSON.stringify(info));
  assert.deepEqual(reviewTarget(t,env.external,files).otherRefs,['C1']);
  files['other.js'].mode=0o111;
  assert.deepEqual(reviewTarget(t,env.external,files).otherRefs,[]);
});
