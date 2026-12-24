import {check,hasText,pending} from './rules.mjs';
import {dirOf,hash,safePath,write} from './workspace.mjs';
import {compatible,load,record} from './panel.mjs';
import {reported} from './runtime.mjs';
import {threadWindow} from './threads.mjs';
import {requireAnswered} from './questions.mjs';
import {validId} from './domains.mjs';
import {renderCoverage} from './explore-output.mjs';

const texts=values=>Array.isArray(values) && values.every(hasText);
const folder=t=>'explorations/e'+t.exploration.version;

export function prepareExplore(t){
  if(t.exploration?.active)return;
  const version=(t.exploration?.version??0)+1;
  t.exploration={version,active:true,topics:0,pending:[],gaps:[],coverage:[]};
  if(!t.plan)t.state='exploring';
}

// 在入口合并一次，恢复或自动循环只使用已保存的 operation.input。
export function planningInput(t,input){
  if(!pending(t))return input;
  const e=t.exploration;
  return ['探索 e'+e.version+' 已确认的需求',...e.pending.map(s=>'- '+s),
    ...(hasText(input)?['','本次补充',input]:[])].join('\n');
}

export function leaveExplore(t,action){
  const e=t.exploration;
  if(!e?.active)return;
  if(action==='plan' && pending(t)){
    e.handoff={round:t.round,plan:t.plan,requirements:e.pending};
    e.pending=[];
  }
  e.active=false;
}

// 只把有用户输入依据的增删写入待移交清单。讨论、引用和顾问意见单独留档。
function changes(t,change){
  const prior=t.exploration.pending;
  if(change===undefined)return prior;
  const {basis,add=[],remove=[]}=change;
  const refs=Array.isArray(basis)?basis:[basis];
  check(refs.length && refs.every(id=>id==='input'?hasText(t.op.input):
    t.op.notes.some(n=>n.answer?.id===id && hasText(n.answer?.value))),
    '变更必须引用当前命令输入或真实答复编号');
  check(texts(add) && texts(remove) && add.length+remove.length>0 &&
    remove.every(s=>prior.includes(s)),'请列出已确认的增项或待移交清单中的撤回项');
  return [...new Set([...prior.filter(s=>!remove.includes(s)),...add])];
}

const singleLine=value=>hasText(value) && value===value.trim() && !/[\x00-\x1f\u2028\u2029]/.test(value);
const keyOf=row=>row.domain+'\n'+row.item;
const depth={identified:0,partial:1,deep:2};

// 正文和 JSON 按主题归档。只替换本次明确涉及的同一检查事项，不清空别的主题。
function mergeCoverage(previous,rows){
  check(Array.isArray(rows),'请提交本次领域覆盖记录，没有相关领域时填空数组');
  const all=new Map(previous.map(row=>[keyOf(row),row]));
  const touched=new Set();
  for(const row of rows){
    const {domain,title,role,item,level,finding,basis,reason,followUp}=row??{};
    check(singleLine(domain) && validId(domain.replace(/^other:/,'')) &&
      singleLine(title) && singleLine(item) && singleLine(finding) &&
      ['core','related'].includes(role) && typeof level==='string' && Object.hasOwn(depth,level),
      '领域覆盖需要合法标识、名称、类型、事项、程度和具体结论');
    check((level!=='deep' && basis===undefined) || singleLine(basis),'深入分析需写明具体依据或验证方法');
    check(followUp===undefined || (level!=='deep' && singleLine(followUp) && !/⭐|\$kn[:-]/i.test(followUp)),
      '领域覆盖仅为值得继续的未完成事项填写单行问题，不能包含命令或推荐标记');
    const key=keyOf(row);
    check(!touched.has(key),'同一主题不能重复提交相同的领域检查事项');
    touched.add(key);
    const prior=all.get(key);
    check(reason===undefined || singleLine(reason),'领域覆盖的重查原因须为单行说明');
    check(!prior || depth[level]>=depth[prior.level] || reason,'降低分析程度须提供重查原因');
    all.set(key,{domain,title,role,item,level,finding,basis,reason,followUp});
  }
  return [...all.values()];
}

// 只选择下次讨论的方向，不向规划缺口或需求中写入覆盖信息。
function nextTopic(gaps,rows){
  if(gaps.length)return gaps[0];
  const candidates=rows.filter(x=>x.followUp);
  const score=x=>(x.role==='core'?2:0)+depth[x.level];
  return candidates.sort((a,b)=>score(b)-score(a))[0]?.followUp;
}

export function archiveTopic(t,data){
  const e=t.exploration,op=t.op;
  check(!('decisions' in data || 'advisor' in data || 'advisor' in data.runtime),'探索不能写入正式决定或自行填写顾问记录');
  const {topic,summary,change,gaps=e.gaps,sources=[]}=data.exploration??{};
  check(hasText(topic) && hasText(summary) && texts(gaps),'探索需要主题、累计摘要及关键缺口列表');
  check(Array.isArray(sources) && sources.every(s=>hasText(s?.source) && hasText(s.finding) &&
    ['verified','refuted','unknown'].includes(s.status)),'调研须记录来源、发现和核实状态');
  const next=changes(t,change);
  // 升级前已开始的操作允许沿用旧契约，不猜测历史主题的覆盖程度。
  const rows=data.exploration.coverage;
  const coverage=mergeCoverage(e.coverage??[],rows===undefined && !op.coverageRequired?[]:rows);
  const followUp=nextTopic(gaps,coverage);
  const a=op.consultant;
  if(a){
    check(['complete','unavailable'].includes(a.status),'请先完成 EA 分析或记录缺口');
    if(a.status==='complete'){
      compatible([data.runtime.main,a.main,a.runtime]);
      load(t,a.first);
      load(t,a.final);
    }
    data.advisor=a;
    if(a.agent)data.runtime.advisor={...a.runtime,agent:a.agent,role:'EA',status:a.status,threadWindow:a.threadWindow};
  }
  data.discussion={input:op.input,notes:op.notes.filter(n=>n.answer || n.question)};
  const base=folder(t);
  const seq=String(e.topics+1).padStart(3,'0');
  const path=base+'/topics/'+seq+'.md';
  const list=items=>items.length?items.map(s=>'- '+s).join('\n'):'无';
  const content=['# 探索 e'+e.version,summary,'## 已确认的需求',list(next),'## 规划前待解决',list(gaps),
    renderCoverage(coverage)].filter(Boolean).join('\n\n')+'\n';
  if(sources.length)write(safePath(dirOf(t),base,'research',seq+'.json'),sources);
  write(safePath(dirOf(t),base,'summary.md'),content);
  Object.assign(e,{topics:e.topics+1,topic,latest:path,summary:base+'/summary.md',pending:next,gaps,coverage,followUp});
  return path;
}

// EA 在同一主题内最多一位。先保存独立意见，才可对照候选方案。
export function consult(t,stage,data){
  const op=t.op,a=op.consultant;
  requireAnswered(op);
  if(stage==='unavailable'){
    check(hasText(data) && a?.status!=='unavailable','请记录独立顾问不可用的具体原因');
    if(a?.status==='complete'){
      let intact=true;
      try{load(t,a.first);load(t,a.final);}catch{intact=false;}
      check(!intact,'不能丢弃已完成的 EA 报告');
    }
    op.consultant={...a,status:'unavailable',gap:data};
    return;
  }
  const {agent,main,runtime,question,facts}=data;
  if(stage==='register'){
    check(!a && data.independent===true && hasText(agent) && agent.trim()===agent &&
      hasText(question) && texts(facts),'请提供全新独立 EA、待判断问题与客观事实');
    const used=t.reviewAgents??=[];
    check(hash(agent)!==t.owner && !used.includes(agent) &&
      !t.reviews.some(r=>r.agent===agent || r.agents?.includes(agent)),'EA 不可复用主会话或历史角色');
    compatible([main,runtime]);
    used.push(agent);
    op.consultant={agent,main:reported(main),runtime:reported(runtime),question,facts,
      status:'registered',threadWindow:threadWindow(op),folder:folder(t)+'/research'};
    return;
  }
  check(a?.agent && agent===a.agent,'EA 身份不符');
  if(stage==='first'){
    check(a.status==='registered' && hasText(data.analysis),'请先登记 EA 并提交独立分析');
    a.first=record(t,a,{role:'EA',agent,analysis:data.analysis},stage);
    a.status='first';
    return;
  }
  const {recommendation,tradeoffs,verification}=data;
  check(stage==='final' && a.status==='first' && [recommendation,tradeoffs,verification].every(hasText),
    '请先保存独立意见，再提交建议、取舍和验证方法');
  load(t,a.first);
  a.final=record(t,a,{role:'EA',agent,recommendation,tradeoffs,verification},stage);
  a.status='complete';
}
