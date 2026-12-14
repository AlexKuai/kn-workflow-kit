import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {checkLanguage} from './language.mjs';

test('允许中文说明、技术名词、原始代码、标准尾注及 Git 自动合并标题',()=>{
  const title='修复：兼容 Codex CLI 的 Windows 短路径';
  const body='修复路径判断。\n\n```sh\nnode --test sample.js\n```\n\nSigned-off-by: Test Author <dev@example.com>';
  assert.deepEqual(checkLanguage({title,body}),[]);
  assert.deepEqual(checkLanguage({title:"Merge branch 'main'",merge:true}),[]);
  assert.deepEqual(checkLanguage({title,body:'已通过 Node.js 测试。\nhttps://example.com',pr:true}),[]);
});
test('拒绝只有中文类型的英文标题、英文正文和未填写的 PR 模板',()=>{
  const title='测试：补齐恢复流程';
  const template=fs.readFileSync(new URL('../.github/pull_request_template.md',import.meta.url),'utf8');
  for(const options of [{title:'fix output'},{title:'功能：fix output'},{title,body:'Fix test'},
    {title,pr:true,body:template},{title,pr:true,body:template+'Update docs'},
    {title,body:'Update'},{title,body:'## Summary\n已验证'},
    {title:'Merge branch main'},{title,pr:true,body:'`中文`'}])
    assert.ok(checkLanguage(options).length,JSON.stringify(options));
});
