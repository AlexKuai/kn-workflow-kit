import {autoEntry} from './auto-plan.mjs';
import {commandPrefix} from './layout.mjs';
import {inCode,menu,planTarget,required,pending} from './rules.mjs';
import {activeItems} from './verification.mjs';

const actions={explore:'探索',plan:'规划',code:'实现','review-plan':'规划评审','review-code':'代码评审'};
const carry={
  coded:'上轮代码尚未通过评审，保留未决问题。',
  'code-incomplete':'上轮代码评审未完成，保留未决问题。',
  'code-blocked':'保留上轮代码的阻塞问题，后续仍须复核。',
  'code-advice':'保留上轮代码评审建议。'
};

function reviewVerb(t,phase){
  const reviewed=t.reviews.some(r=>r.phase===phase && r[phase]===t[phase]);
  return reviewed?'重新评审':'评审';
}

function automatic(t,inspection){
  const entry=autoEntry(t,'',inspection);
  if(entry==='reuse')return '复用规划 v'+t.plan+(t.state==='plan-advice'?' 的评审结论，保留建议。':' 的通过结论，不再评审。');
  if(entry==='revise')return '先根据阻塞问题修订，再自动复评。';
  return '先'+reviewVerb(t,'plan')+'规划 v'+t.plan+'。';
}

function planning(task,t,inspection,auto){
  const {round,plan}=planTarget(task);
  const version='规划 v'+plan;
  const end=auto?'，并自动评审。':'。';
  if(!t)return '创建并绑定新任务，制定第 '+round+' 轮'+version+end;
  const changed=t.state==='plan-changed';
  if(pending(t)){
    const warning=carry[task.state];
    return '按探索 e'+t.exploration.version+' 已确认的需求'+(changed?'及明确重建依据':'')+
      '，在第 '+round+' 轮生成'+version+end+(warning?'\n'+warning:'');
  }
  if(inCode(task)){
    const warning=carry[changed?task.state:t.state];
    return '在当前任务开启第 '+round+' 轮需求，'+(changed?'按明确依据重建':'生成')+version+end+
      (warning?'\n'+warning:'');
  }
  const same='在第 '+round+' 轮';
  if(changed)return same+'按明确依据重建'+version+end;
  if(auto)return '有补充时'+same+'修订为'+version+end+'\n无补充时'+automatic(t,inspection);
  if(required(t))return same+'补充需求，生成'+version+'。';
  const basis=t.state==='plan-blocked'?'阻塞问题':t.state==='plan-advice'?'评审建议':'评审意见';
  return same+'根据'+basis+'修订为'+version+'，可补充需求。';
}

function implementation(t){
  const edit={
    coded:'继续修改',
    'code-advice':'按评审建议修改',
    'code-blocked':'修复评审指出的问题，更新',
    'code-incomplete':'针对验证缺口补充'
  };
  let text;
  if(inCode(t))text=edit[t.state]+'实现 v'+t.code+'，生成实现 v'+(t.code+1)+'。';
  else{
    const prefix=t.state==='planned'?'跳过本次规划评审，按':t.state==='plan-advice'?'保留评审建议，按':'按已通过的';
    text=prefix+'规划 v'+t.plan+(t.code?' 继续实现。':' 开始实现。');
  }
  const notes=[];
  if(t.state==='planned' && t.issues.some(i=>i.phase==='plan' && i.level!=='P3' && i.status!=='closed'))
    notes.push('遗留规划阻塞须由代码评审核实。');
  if(activeItems(t).length)notes.push('须逐项记录移交验证结果或缺口。');
  return notes.length?text+'\n'+notes.join(''):text;
}

function describe(action,task,{active:t,inspection,hasTasks}){
  switch(action){
    case 'explore':
      if(!t)return '创建并绑定新任务，探索一个主题。';
      if(t.exploration?.active){
        const direction=t.exploration.followUp;
        const hint=direction && !/[\r\n\u2028\u2029⭐]|\$kn[:-]/i.test(direction)?' 可先讨论「'+direction+'」。':'';
        return '继续探索 e'+t.exploration.version+'，可补充、确认或撤回待移交的需求。'+hint;
      }
      return '在当前任务探索一个主题，保留原阶段进度。';
    case 'plan':
    case 'auto-plan':return planning(task,t,inspection,action==='auto-plan');
    case 'review-plan':return '由四位新的独立评审者'+reviewVerb(t,'plan')+'规划 v'+t.plan+'。';
    case 'code':return implementation(t);
    case 'review-code':return '由五位新的独立评审者'+reviewVerb(t,'code')+'实现 v'+t.code+' 的累计变更并验证实际入口。';
    case 'status':return t?'查看任务状态、进度和未决问题。':'查看未结束的任务及绑定情况。';
    case 'pause':return '暂停当前任务，保留进度并解绑。';
    case 'resume':
      if(!t)return hasTasks?'选择并恢复未结束的任务，绑定到当前会话。':'当前没有可恢复的任务。';
      if(inspection.planChanged)return '恢复检查点并核对规划外改，失效的操作将停止。';
      return '从检查点继续中断的'+(t.autoPlan && !t.autoPlan.reason?'自动规划':actions[t.op.action])+'。';
    case 'done':return t.state==='code-advice' || t.issues.some(i=>i.level==='P3' && i.status!=='closed')?
      '归档当前任务并解绑，保留未采纳的建议。':'归档当前任务并解绑。';
  }
}

// 只为回执补充说明。权限校验仍直接使用 menu，不触发评审证据读取。
export function nextCommands(task,{active=task,inspection={},paused=false,hasTasks=true}={}){
  return menu(active,paused).map(item=>({
    ...item,description:describe(item.command.slice(commandPrefix.length),task,{active,inspection,hasTasks})
  }));
}
