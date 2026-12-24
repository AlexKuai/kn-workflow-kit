// 领域名称和结论只用于展示，避免原始内容破坏表格。
const escape=value=>value.replace(/[\\|`*_~[\]<>]/g,'\\$&');
const labels={deep:'✅ 已深入分析',partial:'🟡 部分涉及',identified:'⚪ 已识别'};
const sentence=text=>/[。？！.!?」）]$/.test(text)?text:text+'。';

function describe(row,current){
  const parts=[escape(row.item)+' · '+labels[row.level]+'，'+escape(row.finding)];
  if(!current && row.basis)parts.push('依据或验证办法为'+escape(row.basis));
  if(row.reason)parts.push('重查原因是'+escape(row.reason));
  if(row.followUp)parts.push('待深入问题为「'+escape(row.followUp)+'」');
  return parts.map(sentence).join('');
}

export function renderCoverage(rows,{current=false}={}){
  if(!rows?.length)return;
  const groups=new Map();
  for(const row of rows){
    const key=row.domain+'/'+row.role;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  const compact=current && rows.every(row=>row.domain===rows[0].domain);
  const lines=[];
  for(const items of groups.values()){
    const name=escape(items[0].title);
    const role=items[0].role==='core'?'核心':'关联';
    const points=items.map(x=>describe(x,current));
    if(compact)lines.push('（'+role+'）'+points.join(''));
    else lines.push('| '+name+' | '+role+' | '+points.join('<br>')+' |');
  }
  if(compact)return '本次探索覆盖 · '+escape(rows[0].title)+lines.join(' ');
  return ['## '+(current?'本次探索覆盖情况':'本版探索累计覆盖情况'),'',
    '| 领域 | 类型 | 检查事项、程度与结论 |','| --- | --- | --- |',...lines].join('\n');
}
