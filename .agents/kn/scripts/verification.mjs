import {check,hasText} from './rules.mjs';

export const targets=['cli','api','library','playwright','other'];
export const activeItems=t=>(t.verificationItems??[]).filter(v=>v.status!=='retired');
const pending=v=>v.status==='pending';

export function addVerification(t,f){
  const items=t.verificationItems??=[];
  const {target,expected}=f.verification;
  let v=items.find(x=>x.key===f.key && x.target===target && x.trigger===f.trigger && x.expected===expected && x.status!=='retired');
  if(!v){
    v={id:'V'+(items.length+1),key:f.key,source:f.id??f.related??f.key,refs:f.refs,plan:t.plan,review:t.reviews.length+1,
      requirements:t.requirements.length,decisions:t.decisions.length,trigger:f.trigger,target,expected,
      roles:['CR4','CR5'],status:'pending'};
    items.push(v);
  }
  return v;
}

export function implementation(t,data){
  const items=activeItems(t);
  const notes=data.verification??{};
  check(notes && typeof notes==='object' && !Array.isArray(notes) &&
    Object.keys(notes).every(id=>items.some(v=>v.id===id)),'实现验证编号无效');
  for(const v of items){
    check(hasText(notes[v.id]),'请记录验证结果或缺口 verification.'+v.id);
    v.implementation={code:t.code+1,note:notes[v.id]};
    v.status='pending';
    delete v.proof;
  }
}

export function validateChecks(p,row){
  if(row.checks==null)return;
  check(['CR4','CR5'].includes(row.role) && typeof row.checks==='object' && !Array.isArray(row.checks),
    '验证项由 CR4 和 CR5 分别核实');
  for(const [id,c] of Object.entries(row.checks)){
    const item=p.verificationItems?.find(v=>v.id===id);
    check(item && hasText(c?.evidence) && ['pass','fail','gap','retired'].includes(c.result),'未知验证项或缺少核实依据 '+id);
    if(c.result==='retired'){
      const match=/^([RD])(\d+)$/.exec(c.ref);
      check(match && Object.hasOwn(p.scope,c.ref) &&
        Number(match[2])>(match[1]==='R'?item.requirements:item.decisions),'不适用须引用移交之后的需求或决定 '+id);
    }
    if(c.result==='fail')check(row.findings.some(f=>f.key===c.key && f.level!=='P3'),'实测失败必须引用本人报告的阻塞根因 '+id);
    if(row.role==='CR5' && c.result==='pass')
      check(row.runs?.some(run=>run.kind===item.target && run.evidence===c.run),'实测通过须引用本轮对应入口的证据文件 '+id);
  }
}

// 两位分别提交，主会话的实现记录、其他入口的实测均不能替代。
export function verifyItems(t,p,reports,gaps,unavailable){
  const cr4=reports.find(r=>r.role==='CR4'),cr5=reports.find(r=>r.role==='CR5');
  for(const item of p.verificationItems??[]){
    const v=t.verificationItems.find(x=>x.id===item.id);
    const a=cr4?.checks?.[v.id],b=cr5?.checks?.[v.id];
    const complete=!unavailable && cr4?.complete && cr5?.complete;
    const retired=complete && a?.result==='retired' && b?.result==='retired' && a.ref===b.ref;
    if(!retired){
      if(!p.targets?.includes(v.target))(p.targets??=[]).push(v.target);
      if(v.target==='playwright' && p.browserImpact)p.browserImpact.required=true;
    }
    v.status=retired?'retired':complete && a?.result==='pass' && b?.result==='pass'?'verified':'pending';
    v.proof={code:t.code,review:t.reviews.length+1,CR4:a,CR5:b};
    Object.assign(item,v);
    if(pending(v))gaps.push(v.id+' 未完成独立核实，CR4 '+(a?.result??'缺失')+'，CR5 '+(b?.result??'缺失'));
  }
}

export function checkArchive(t){
  check(activeItems(t).every(v=>v.status==='verified' && v.proof?.code===t.code),'尚有必须验证的移交项，不能归档');
}
