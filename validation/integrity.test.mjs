import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {root, verifySkills} from './skills.mjs';

const agents = path.join(root,'.agents');
const kn = path.join(agents,'kn');
const read = file => fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');

test('所有工具包和验证脚本通过 Node.js 语法检查',()=>{
  for (const dir of [agents,path.join(root,'plugin'),path.join(root,'validation')]) {
    for (const file of fs.readdirSync(dir,{recursive:true}).filter(p=>p.endsWith('.mjs'))) {
      execFileSync(process.execPath,['--check',path.join(dir,file)],{windowsHide:true});
    }
  }
});

test('十一项 KN 技能的名称、元数据和内部引用完整',()=>verifySkills(agents));

test('技能丢失、名称错误或引用失效时检查必须失败',ctx=>{
  const copy = fs.mkdtempSync(path.join(os.tmpdir(),'kn-integrity-'));
  ctx.after(()=>fs.rmSync(copy,{recursive:true,force:true,maxRetries:3}));
  fs.cpSync(agents,copy,{recursive:true});
  const plan = path.join(copy,'skills','kn-plan');
  const missing = path.join(copy,'missing');
  fs.renameSync(plan,missing);
  assert.throws(()=>verifySkills(copy),/KN skill directories/);
  fs.renameSync(missing,plan);
  const file = path.join(plan,'SKILL.md');
  const source = read(file);
  fs.writeFileSync(file,source.replace('name: kn-plan','name: kn-other'));
  assert.throws(()=>verifySkills(copy),/SKILL.md/);
  fs.writeFileSync(file,source+'\n[引用](missing.md)');
  assert.throws(()=>verifySkills(copy),/broken reference missing.md/);
});

test('运行配置、MIT 许可证和第三方移植来源齐全',()=>{
  const config = JSON.parse(read(path.join(kn,'version.json')));
  assert.ok(Number.isInteger(config.schema) && config.schema>0);
  assert.equal(config.node,'>=24');
  const license = read(path.join(root,'LICENSE'));
  assert.equal(read(path.join(kn,'LICENSE')),license);
  const sources = JSON.parse(read(path.join(kn,'licenses','sources.json')));
  assert.deepEqual(Object.keys(sources).sort(),['compound-engineering-plugin','gsd-core','gstack','mattpocock-skills','superpowers']);
  const canonical = license.slice(license.indexOf('Permission is hereby granted')).trim();
  assert.match(canonical,/THE SOFTWARE IS PROVIDED "AS IS"/);
  for (const [name,ref] of Object.entries(sources)) {
    const notice = read(path.join(kn,'licenses',name+'.txt'));
    assert.match(notice,/Copyright \(c\) \d{4} .+/);
    assert.ok(notice.trim().endsWith(canonical),name);
    assert.match(ref.repository,/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    assert.match(ref.commit,/^[a-f0-9]{40}$/);
    assert.ok(ref.files.length && ref.files.every(p=>typeof p==='string' && p.length));
    assert.ok(ref.adaptedInto.length);
    assert.match(ref.quality.commit,/^[a-f0-9]{40}$/);
    assert.ok(ref.quality.files.length && ref.quality.files.every(p=>typeof p==='string' && p.length));
    for(const target of ref.quality.adaptedInto)assert.ok(fs.statSync(path.join(kn,target)).isFile(),target);
    assert.ok(read(path.join(kn,ref.reuseNotes)).includes(name+'.txt'));
    for (const target of ref.adaptedInto) assert.ok(fs.statSync(path.join(kn,target)).isFile(),target);
  }
});

test('独立领域资料保留 KN 与 GSD 许可、改编来源及对应的十份文档',()=>{
  const library=path.join(root,'kn-domains');
  const notice=read(path.join(library,'NOTICE.txt'));
  for(const license of [path.join(root,'LICENSE'),path.join(kn,'licenses','gsd-core.txt')]){
    assert.ok(notice.includes(read(license).trim()),license);
  }
  assert.match(notice,/https:\/\/github\.com\/open-gsd\/gsd-core\/blob\/[a-f0-9]{40}\/gsd-core\/references\/domain-probes\.md/);
  const adapted=['authentication','realtime','dashboard','api','database','search','file-management','caching','testing','deployment'];
  for(const id of adapted){
    const name=id+'.md';
    assert.ok(notice.includes(name),name);
    assert.ok(fs.statSync(path.join(library,name)).isFile(),name);
  }
});
