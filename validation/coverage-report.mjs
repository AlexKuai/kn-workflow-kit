const core=['rules','auto-plan','auto-code','convergence','code-convergence','panel','verification','explore'];
const other=['config','domains','explore-output','external','project','advisor','guidance','questions','naming','receipt','review-output','review-receipt','task-status','runtime','threads','store','workspace'];
const metrics=[['Line','行',90],['Function','函数',95],['Branch','分支',85]];
const script=name=>'.agents/kn/scripts/'+name+'.mjs';
const modules=[...core.map(script),...other.map(script),'plugin/install.mjs'];

function uncovered(lines){
  const ranges=[];
  for(const {line,count} of lines){
    if(count!==0)continue;
    const last=ranges.at(-1);
    if(last && last[1]+1===line)last[1]=line;
    else ranges.push([line,line]);
  }
  return ranges.map(([a,b])=>a===b?a:a+'–'+b).join(', ')||'—';
}

export function evaluate({files,passed,failed,skipped,missing}){
  const errors=[],rows=[];
  if(!passed || failed || skipped)errors.push('单元测试未全部执行并通过');
  for(const name of missing)errors.push('缺少关键用例 '+name);
  const totals=metrics.map(()=>[0,0]);
  for(const [index,path] of modules.entries()){
    const primary=index<core.length;
    const matches=files.filter(file=>file.path===path);
    if(!matches.length && !primary){
      rows.push(['P1',path.split('/').at(-1),'—','—','—','未采样']);
      continue;
    }
    if(matches.length!==1){
      errors.push(path+' 缺少或重复采样');
      continue;
    }
    const file=matches[0];
    const values=metrics.map(([key,label],i)=>{
      const n=file['covered'+key+'Count'],d=file['total'+key+'Count'];
      if(!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || n<0 || d<=0 || n>d){
        errors.push(path+' '+label+'计数异常');
        return '异常';
      }
      if(primary){
        totals[i][0]+=n;
        totals[i][1]+=d;
      }
      return (100*n/d).toFixed(2)+'%';
    });
    rows.push([primary?'P0':'P1',path.split('/').at(-1),...values,uncovered(file.lines)]);
  }
  const rates=totals.map(([n,d],i)=>{
    const [,label,min]=metrics[i];
    if(!d || n*100<min*d)errors.push('P0 '+label+'覆盖率低于 '+min+'%');
    return d?(100*n/d).toFixed(2)+'%':'—';
  });
  rows.push(['P0','按数量合计',...rates,'—'],['P0','最低要求',...metrics.map(([, ,min])=>min+'%'),'—']);
  return {errors,rows,passed,failed,skipped};
}

export function formatReport({errors,rows,passed,failed,skipped}){
  return ['### 核心规则单元测试与覆盖率','',
    '通过 '+passed+' 项，失败 '+failed+' 项，跳过 '+skipped+' 项。门禁'+(errors.length?'未通过':'通过')+'。',
    ...errors.map(message=>'- '+message),'',
    '| 优先级 | 模块 | 行 | 函数 | 分支 | 未覆盖行 |','| --- | --- | --- | --- | --- | --- |',
    ...rows.map(row=>'| '+row.join(' | ')+' |'),'',
    '仅统计直接调用模块的单元测试。P1 单独展示，不参与 P0 加权合计。',''].join('\n');
}
