import {requestAdvisor} from './advisor.mjs';
import {randomUUID} from 'node:crypto';
import {check,hasText,inCode,pending} from './rules.mjs';
import {validateBaseline} from './convergence.mjs';

// 菜单与实际启动共用只读判断。执行时重新检查，不能采信先前菜单里的结论。
export function autoEntry(t,input,env){
  if(hasText(input) || pending(t))return 'plan';
  check(t.plan && !inCode(t) && !env.planChanged,'自动规划需要需求或修订依据');
  const last=t.reviews.at(-1);
  if(t.state==='planned' || !last || last.phase!=='plan' || last.plan!==t.plan ||
      last.gaps?.length || last.outcome==='incomplete')return 'review-plan';
  if(t.state==='plan-blocked')return 'revise';
  if(env.drift || !['plan-pass','plan-advice'].includes(t.state))return 'review-plan';
  // 只复用可核实的已有通过结论，不沿用缺失或被篡改的评审材料。
  try{validateBaseline(t,last);}
  catch{return 'review-plan';}
  return 'reuse';
}

// 一次调用的额度与同一需求轮次的连续阻塞趋势分别统计。
export function beginAuto(t,input,env){
  const entry=autoEntry(t,input,env);
  const run=t.autoPlan={id:randomUUID(),contract:2,limit:3,reviews:0,steps:[]};
  if(env.planChanged)run.rebuildFrom=env.changedPlanHash;
  if(entry==='revise'){
    requestAdvisor(t);
    return 'plan';
  }
  if(entry!=='reuse')return entry;
  run.reason='ready';
  run.existing=t.reviews.at(-1).report;
}

export function advanceAuto(t,action,path){
  const run=t.autoPlan;
  if(!run || run.reason)return;
  const step={action,path,plan:t.plan};
  run.steps.push(step);
  if(action==='plan'){
    delete run.rebuildFrom;
    return 'review-plan';
  }
  check(action==='review-plan','自动规划不能执行其他动作');
  const last=t.reviews.at(-1);
  step.outcome=last.outcome;
  step.gaps=last.gaps;
  if(last.gaps.length || last.outcome==='incomplete'){
    run.reason='incomplete';
    return;
  }
  run.reviews++;
  if(['pass','advice'].includes(last.outcome) && last.convergence?.ready)run.reason='ready';
  else if(last.outcome!=='blocked')run.reason='incomplete';
  else if(run.reviews>=run.limit)run.reason='limit';
  else {
    requestAdvisor(t);
    return 'plan';
  }
}
