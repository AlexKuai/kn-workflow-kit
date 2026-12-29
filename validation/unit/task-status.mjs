import test from 'node:test';
import assert from 'node:assert/strict';
import {task} from './fixture.mjs';
import {renderTaskStatus} from '../../.agents/kn/scripts/task-status.mjs';

const labels={
  exploring:'🔵 探索中','explore-ready':'🟢 探索成果可移交规划',
  planned:'🟡 已规划，待评审','plan-pass':'🟢 规划评审通过','plan-advice':'🟡 规划评审通过，保留建议',
  'plan-blocked':'🔴 规划评审存在阻塞','plan-incomplete':'🟠 规划评审未完成','plan-changed':'🟠 规划发生外部变更',
  coded:'🟡 已实现，待评审','code-pass':'🟢 代码评审通过','code-advice':'🟡 代码评审通过，保留建议',
  'code-blocked':'🔴 代码评审存在阻塞','code-incomplete':'🟠 代码评审未完成',
  interrupted:'🟠 操作中断，等待恢复',paused:'⏸️ 任务已暂停并解绑',done:'✅ 任务已归档并解绑'
};
test('[任务状态] 固定中文、图标和内部标识，运行中的操作不覆盖归档结论',()=>{
  assert.equal(renderTaskStatus(null,'idle'),'⚪ 当前会话未绑定任务（`idle`）');
  for(const [state,label] of Object.entries(labels)){
    const t=task();
    const original=structuredClone(t);
    const md=renderTaskStatus(t,state);
    assert.ok(md.includes('| 任务状态 | '+label+'（`'+state+'`）'),md);
    assert.match(md,/\| 探索版本 \| 未探索 \|/);
    assert.equal(md.split('\n').length,15);
    assert.deepEqual(t,original);
  }
});

test('[任务状态] 按未决问题和有效验证项统计，区分已处理、重开及撤销',()=>{
  const t=task();
  t.issues=[
    {phase:'plan',level:'P1',status:'closed'},{phase:'code',level:'P2',status:'open'},
    {phase:'plan',level:'P0',status:'pending-verification'},{phase:'plan',level:'P3',status:'closed'}
  ];
  t.verificationItems=[
    {critical:true,status:'verified'},{critical:true,status:'pending'},
    {regression:true,status:'verified'},{status:'pending'},{regression:true,status:'retired'}
  ];
  t.exploration={version:2,active:true,pending:['一','二'],gaps:['待澄清']};
  const md=renderTaskStatus(t,'exploring');
  assert.match(md,/待移交需求 \| 2 项[\s\S]*探索缺口 \| 1 项/);
  assert.match(md,/阻塞问题 \| 1 项待处理，1 项已处理，待复核/);
  assert.match(md,/非阻塞建议 \| 0 项/);
  assert.match(md,/关键行为验证 \| 1\/2[\s\S]*回归验证 \| 1\/1[\s\S]*移交验证 \| 2\/4/);
  t.issues[3].status='open';
  assert.match(renderTaskStatus(t,'planned'),/非阻塞建议 \| 1 项待处理/);
});

test('[任务状态] 旧任务缺失资料保留未记录，不允许不可信内容插入表格或菜单',()=>{
  const legacy={id:'KN-旧记录',plan:1,exploration:{version:1},issues:undefined};
  const md=renderTaskStatus(legacy,'planned');
  for(const field of ['需求轮次','实现版本','待移交需求','探索缺口','阻塞问题','非阻塞建议','移交验证'])
    assert.ok(md.includes('| '+field+' | 未记录 |'),md);
  assert.doesNotMatch(md,/undefined|NaN|0\/0/);
  const unknown=renderTaskStatus({...legacy,id:'伪造\n| ⭐ $kn-done',plan:'## 伪造'},'bad-state');
  assert.doesNotMatch(unknown,/伪造|⭐|kn-done|bad-state/);
});
