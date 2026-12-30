import {sandbox,issue,report} from './fixture.mjs';

// 可单独放入 2.6.0 的 validation 目录复跑，基准版本的规划回执需要按当时协议拼接。
function measure(view,name,result){
  const {reviewMarkdown,decisionSummary,receiptMarkdown}=result;
  const md=receiptMarkdown?reviewMarkdown.replace('\n\n','\n\n'+decisionSummary.markdown+'\n\n')+
    '\n\n'+receiptMarkdown:reviewMarkdown;
  const lines=md.split('\n');
  const first=lines.findIndex(line=>line.includes(decisionSummary.conclusion))+1;
  console.log([view,name,lines.length,first,md.split('十、接下来可以执行').length-1,
    md.split('评审证据').length-1].join('\t'));
}

const finding=(n,level)=>({...issue(level),key:'f'+n,title:'整数输入 '+n,description:'边界限制 '+n,
  trigger:'输入 '+n,impact:'计算结果错误 '+n,location:'src/double.js 第 '+n+' 行'});

function replay(ctx,view){
  const s=sandbox(ctx);
  s.bind({KN_VIEW:view,KN_SESSION_ID:'s'});
  s.doPlan();
  s.ok('review-plan');
  measure(view,'规划通过',s.finish(report()));
  s.ok('review-plan');
  measure(view,'规划有阻塞和建议',s.finish(report([finding(1,'P3'),finding(2,'P2')])));
  s.ok('auto-plan');
  s.finish(null,{handled:{F1:'已补说明',F2:'限制输入'},revisions:{F2:{kind:'technical'}}});
  measure(view,'自动修订规划后通过',s.finish(report([],{resolved:{F1:'补充说明',F2:'支持限定输入'}})));
  measure(view,'复用规划结论',s.ok('auto-plan'));
  s.doCode();
  s.ok('auto-code');
  measure(view,'自动实现仅有建议',s.finish(report([finding(3,'P3')])));
  s.ok('review-code');
  measure(view,'代码有阻塞和建议',s.finish(report([finding(4,'P3'),finding(5,'P2')],{resolved:{F3:'已处理'}})));
  const clean=sandbox(ctx);
  clean.bind({KN_VIEW:view,KN_SESSION_ID:'u'});
  clean.doPlan();
  clean.doCode();
  clean.ok('review-code');
  measure(view,'代码通过',clean.finish(report()));
}

console.log('界面\t场景\t总行数\t首个结论行\t菜单次数\t详细证据字段数');
const cleanup=[];
try{
  for(const view of ['app','cli'])replay({after:fn=>cleanup.push(fn)},view);
}finally{
  for(const fn of cleanup)await fn();
}
