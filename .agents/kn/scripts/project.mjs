import {check,hasText} from './rules.mjs';

// 只从现成的工作区索引给出线索，不再扫描目录、读取脚本或执行项目命令。
const brief=s=>hasText(s) && s.length<=500 && !/[\u0000-\u001f]/.test(s);
const readable=(files,path)=>brief(path) && Object.hasOwn(files,path) && files[path].copy===true;
export function projectHints(files){
  const rules=[],tools=[],tests=[];
  for(const path of Object.keys(files)){
    if(!readable(files,path))continue;
    const name=path.split('/').at(-1);
    if(/^(AGENTS|README|CONTRIBUTING)\.md$/i.test(name))rules.push(path);
    else if(/^(package\.json|pyproject\.toml|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|Makefile|.*\.csproj|CMakeLists\.txt|Package\.swift|pubspec\.yaml)$/i.test(name))tools.push(path);
    else if(/(?:^|[./_-])(tests?|specs?)([./_-]|$)/i.test(path))tests.push(path);
  }
  const first=paths=>paths.sort((a,b)=>a.length-b.length).slice(0,4);
  const hints=[...first(rules),...first(tools),...first(tests)];
  return hints.length?hints:undefined;
}

export function projectView(t,files){
  if(!t?.project)return;
  const {sources,...details}=t.project;
  const changed=sources.filter(s=>!readable(files,s.path) ||
    files[s.path].hash!==s.hash || files[s.path].mode!==s.mode).map(s=>s.path);
  return {...details,files:sources.map(s=>s.path),changed};
}

export function planProject(t,data,files){
  let project=data.project;
  if(project===null && data.scopeChanged===true){
    delete t.project;
    return '';
  }
  if(project===undefined){
    project=projectView(t,files);
    if(!project)return '';
    check(!data.scopeChanged && !project.changed.length,'项目依据或范围变化，请核对当前入口和测试后更新 project');
  }
  check(project && [project.entry,project.preserve,project.check].every(brief) &&
    Array.isArray(project.files) && project.files.length && new Set(project.files).size===project.files.length &&
    project.files.every(path=>readable(files,path)),'项目依据需要有效的入口、保留行为、验证方式和当前可读文本路径');
  const {entry,preserve,check:method}=project;
  const sources=project.files.map(path=>({path,hash:files[path].hash,mode:files[path].mode}));
  t.project={plan:t.plan,entry,preserve,check:method,sources};
  const escape=s=>s.replace(/[\\|\x60*_[\]<>]/g,'\\$&');
  return ['','','## 现有项目约束','- 入口与调用 · '+escape(entry),'- 保持不变 · '+escape(preserve),
    '- 验证方式 · '+escape(method),'- 项目依据 · '+project.files.map(escape).join('、'),''].join('\n');
}

// 每次实现选取一个最相关的既有检查。其他测试继续按原来的 tests 和 V 项协议记录。
const key=f=>JSON.stringify([f.test,f.symptom]);
export function normalizeRun(run){
  if(brief(run?.reason) && Object.keys(run).length===1)return {reason:run.reason};
  check(run?.reason===undefined && brief(run?.command) && brief(run.conditions) && Number.isInteger(run.exitCode) &&
    Array.isArray(run.failures) && run.failures.every(f=>brief(f?.test) && brief(f.symptom)) &&
    new Set(run.failures.map(key)).size===run.failures.length && (run.exitCode===0)===(run.failures.length===0),
    '测试记录需要命令、条件、退出码和逐项失败事实，无法判断时只填 reason');
  return {command:run.command,conditions:run.conditions,exitCode:run.exitCode,
    failures:run.failures.map(({test,symptom})=>({test,symptom}))};
}

export function compareRuns(before,after){
  const comparable=!before.reason && !after.reason && before.command===after.command &&
    before.conditions===after.conditions && (!before.exitCode || !after.exitCode || before.exitCode===after.exitCode);
  if(!comparable)return {comparable:false,same:[],added:[],absent:[]};
  const a=new Set(before.failures.map(key)),b=new Set(after.failures.map(key));
  return {comparable:true,same:after.failures.filter(f=>a.has(key(f))),
    added:after.failures.filter(f=>!a.has(key(f))),absent:before.failures.filter(f=>!b.has(key(f)))};
}

export function recordBaseline(op,run,snap){
  check(op.action==='code' && !op.baseline && !op.needsConfirmation,'仅在实现开始时登记一次测试基线');
  const value=normalizeRun(run);
  check(value.reason || op.testStart===snap.digest,'工作区已经修改或缺少实现前快照，只能记录未测原因');
  op.baseline={run:value,at:new Date().toISOString(),fingerprint:snap.digest};
}

export function finishTests(t,data,snap){
  const op=t.op;
  if(!op.baseline && !t.project){
    delete t.testComparison;
    return;
  }
  check(op.baseline,'缺少测试基线，请在实现前登记，已经改动则如实说明未测原因');
  const before=op.baseline.run,after=normalizeRun(data.after);
  data.baseline=op.baseline;
  data.after=after;
  t.testComparison={plan:t.plan,code:t.code+1,fingerprint:snap.digest,before,after,...compareRuns(before,after)};
}

export function currentTests(t,fingerprint){
  const c=t?.testComparison;
  if(c && c.code===t.code && c.plan===t.plan)return {...c,stale:c.fingerprint!==fingerprint};
}

export function validateBaselineReview(comparison,row){
  const b=row.baseline;
  if(b==null)return;
  check(comparison && row.role==='CR4','只有 CR4 可以复核测试基线');
  check(['existing','pass','gap','defect'].includes(b.result) && brief(b.evidence),'测试基线复核需要结论和依据');
  if(b.result==='gap')return;
  if(b.result==='defect'){
    check(row.findings.some(f=>f.key===b.key && f.level!=='P3' && !f.outside),'测试缺陷须引用本人确认的阻塞问题');
    return;
  }
  const current=normalizeRun(b.current);
  if(b.result==='pass'){
    check(current.exitCode===0,'测试通过需要当前独立复测结果');
    const reference=comparison.after.command?comparison.after:comparison.before;
    check(!reference.command || (current.command===reference.command && current.conditions===reference.conditions) ||
      brief(b.equivalent),'测试命令或条件改变，须说明等价复验依据');
  }
  else{
    const diff=compareRuns(comparison.before,current);
    check(diff.same.length && !diff.added.length,'已有失败必须有相同条件、用例和症状，不得包含新增失败');
  }
}

export function baselineGaps(c,row){
  if(!c)return [];
  const required=c.stale || !c.comparable || c.same.length || c.added.length || c.absent.length;
  if(row?.baseline?.result==='gap')return ['测试基线待核实 · '+row.baseline.evidence];
  if(required && (!row?.complete || !row.baseline))return ['测试基线缺少 CR4 独立复核'];
  return [];
}

export function testSummary(c){
  if(!c)return '';
  if(c.stale)return '测试基线 · 实现后工作区已变化，原结果仅供对照';
  if(!c.comparable)return '测试基线 · 前后不可直接比较';
  return '测试基线 · 同症状 '+c.same.length+'，新增失败 '+c.added.length+'，不再出现 '+c.absent.length;
}
