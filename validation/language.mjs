import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const chinese = /\p{Script=Han}/u;
function prose(text) {
  return text.replace(/<!--[\s\S]*?-->/g,'')
    .replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm,'')
    .replace(/`[^`\n]+`|https?:\/\/\S+/g,'')
    .replace(/^## (?:变更说明|变更原因|影响范围|验证结果|用户手册同步情况|兼容性说明)\s*$/gm,'')
    .replace(/^(?:(?:Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Change-Id):.*|This reverts commit [0-9a-f]+\.)$/gmi,'')
    .replace(/^\s*(?:功能|修复|文档|测试|重构|构建)\s*[:：]/gm,'');
}
export function checkLanguage({title='',body='',merge=false,pr=false}) {
  const errors=[];
  if (!(merge && /^Merge (pull request #\d+ from |branch '|remote-tracking branch ')/.test(title)) &&
      !chinese.test(prose(title))) errors.push('标题请用中文说明具体变化，例如「修复：恢复任务时保留原进度」');
  const content=prose(body);
  if(pr && !chinese.test(content)) errors.push('PR 正文请在模板标题下填写中文变更说明');
  for (const line of content.split(/\r?\n/)) {
    if (!chinese.test(line) && /[A-Za-z]{2,}/.test(line))
      errors.push('正文请使用中文，命令、标识符和原始报错可放入代码块');
  }
  return [...new Set(errors)];
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const pr=process.env.GITHUB_EVENT_NAME==='pull_request'
    ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).pull_request : null;
  const failures=[];
  if (pr) failures.push(...checkLanguage({pr:true,title:pr.title,body:pr.body ?? ''}));
  // Check actual commits only, never GitHub's temporary test merge.
  const rev=pr ? pr.base.sha+'..'+pr.head.sha : 'HEAD';
  const records=execFileSync('git',['log','-z','--format=%h%x00%P%x00%B',rev],{encoding:'utf8'}).split('\0');
  let count=0;
  for(let i=0;i+2<records.length;i+=3) {
    const [title,...body]=records[i+2].trim().split(/\r?\n/);
    const errors=checkLanguage({title,body:body.join('\n'),merge:records[i+1].includes(' ')});
    failures.push(...errors.map(e=>records[i]+' '+e));
    count++;
  }
  console.log('已检查 '+count+' 条提交'+(pr?'，包括 PR 标题和正文':''));
  for (const error of failures) console.error(error);
  if(failures.length) process.exitCode=1;
}
