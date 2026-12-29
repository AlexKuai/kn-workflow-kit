import fs from 'node:fs';
import path from 'node:path';
import {run} from 'node:test';
import {createSuite} from './unit.mjs';
import {evaluate,formatReport} from './coverage-report.mjs';

// 单独核对业务场景。即使分支覆盖率达标，也不能跳过关键门禁。
const required=new Set(['权限','探索','领域','联合探索','结论','自动','自动实现','基线','收敛','代码收敛','身份','仲裁','网页','证据','关键行为','回归','归档','回执','精简回执','外部变更','项目依据','测试基线']);
const project=createSuite();
const previous=process.cwd();
const stats={passed:0,failed:0,skipped:0};
let samples=[];
try{
  process.chdir(project.dir);
  const stream=run({files:[project.entry],coverage:true,
    coverageIncludeGlobs:['.agents/kn/scripts/*.mjs','plugin/install.mjs']});
  for await(const {type,data} of stream){
    if(type==='test:pass'){
      if(data.skip || data.todo)stats.skipped++;
      else{
        stats.passed++;
        required.delete(data.name.match(/^\[([^\]]+)\]/)?.[1]);
      }
    }
    if(type==='test:fail'){
      stats.failed++;
      console.error(data.name,data.details.error);
    }
    if(type==='test:stderr')process.stderr.write(data.message);
    if(type==='test:coverage')samples.push(...data.summary.files);
  }
}finally{
  process.chdir(previous);
  project.cleanup();
}
const files=samples.map(file=>({...file,path:path.relative(project.dir,file.path).split(path.sep).join('/')}));
const report=evaluate({...stats,files,missing:[...required]});
const output=formatReport(report);
console.log(output);
if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,output);
if(report.errors.length)process.exitCode=1;
