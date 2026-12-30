import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sandbox,main} from './fixture.mjs';
import {packageFiles} from '../plugin/build.mjs';

const title='首次启动时显示哪个页面？';
const options=['工作台，快速进入常用功能','数据总览，优先了解整体情况','空白页，自行组织内容'];
const text=[title,'1. '+options[0]+' ⭐ 推荐','2. '+options[1],'3. '+options[2]].join('\n');
const read=file=>fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
const example=read(new URL('../.agents/kn/用户手册.md',import.meta.url))
  .split('#### 在哪里回看探索图文')[1].split('**连续探索与恢复')[0];
const diagram=example.match(/```mermaid\n[\s\S]*?```/)[0];

test('两种分发遵循同一图示优先级，权限图的窄屏视图保留全部分支',()=>{
  const files=packageFiles();
  for(const load of [name=>read(new URL('../.agents/kn/workflows/'+name+'.md',import.meta.url)),
    name=>files['kn/workflows/'+name+'.md']]){
    const protocol=load('protocol');
    assert.match(protocol,/用户指定.*优先/);
    assert.match(protocol,/Codex App.*Mermaid.*一句/);
    assert.match(protocol,/CLI.*界面未知.*字符图.*72.*ASCII/);
    assert.match(protocol,/无法渲染.*说明.*字符图/);
    assert.match(protocol,/delivery\.alternate/);
    for(const name of ['plan','explore'])assert.match(load(name),/完整.*Mermaid.*异常/);
  }
  assert.match(diagram,/A\[收到请求\] --> B\{校验权限\}/);
  assert.match(diagram,/B -->\|拒绝\| C\[返回错误\]/);
  assert.match(diagram,/B -->\|允许\| D\[调用工具\]/);
  assert.match(diagram,/D -->\|成功\| E\[返回结果\]/);
  assert.match(diagram,/D -->\|超时\| F\[返回超时错误\]/);
  const compact=example.match(/```text\n([\s\S]*?)```/)[1];
  assert.match(compact,/收到请求\s*↓\s*校验权限/);
  assert.match(compact,/├─ 拒绝 → 返回错误\n.*└─ 允许 → 调用工具\s*├─ 成功 → 返回结果\s*└─ 超时 → 返回超时错误/);
  for(const line of compact.split('\n')){
    const width=Array.from(line).reduce((w,c)=>w+(/[\u3000-\u9fff\uff00-\uffef]/u.test(c)?2:1),0);
    assert.ok(width<=40,line);
  }
});

test('桌面、终端、未知界面各自按可用工具提问，排版偏好不触发终端快捷键',ctx=>{
  const s=sandbox(ctx);
  const {operation:{id}}=s.ok('plan','设计启动页');
  for(const [view,flag] of [['app',''],['cli',',cli'],['cli','']]){
    s.bind({KN_SESSION_ID:'one',KN_VIEW:view});
    for(const [mode,tool] of [['sync,async','request_user_input'],['async','request_user_input_async'],['text',null]]){
      const {pendingQuestion:q,delivery:d}=s.ok('ask',id,mode+flag,title,...options);
      assert.equal(q.text,text);
      assert.equal(d.tool,tool);
      if(mode==='sync,async')assert.equal(d.notice,'');
      else {
        assert.ok(d.notice.startsWith(text+'\n'));
        assert.match(d.notice,/直接回复编号或文字/);
        if(mode==='async' && flag)assert.match(d.notice,/若终端显示.*Shift \+ ←/);
        else assert.doesNotMatch(d.notice,/Shift|Queued/);
      }
      assert.equal(s.ok('answer',id,q.id,options[1]).answer.value,options[1]);
    }
  }
});

for(const [from,to,reply,expected] of [
  ['app','cli','2',options[1]],
  ['cli','app','工作台，另加快捷搜索','工作台，另加快捷搜索']
])test(from+' → '+to+' 跨会话恢复原题，保留权限图、文档定位和命令',ctx=>{
  const s=sandbox(ctx,undefined,'KN 启动页 (跨端) #1-');
  s.bind({KN_SESSION_ID:'first',KN_VIEW:from});
  const {task,operation:op}=s.ok('plan','--title','启动页权限校验及用户选择跨端恢复验证','--','规划启动页面');
  const doc='# 权限校验\n\n拒绝时不调用工具，超时不重试。\n\n'+diagram+'\n';
  fs.writeFileSync(path.join(s.dir(),op.draft),doc);
  const q=s.ok('ask',op.id,from==='app'?'async':'async,cli',title,...options).pendingQuestion;
  const waiting=s.ok('status');
  assert.equal(waiting.delivery.tool,null);
  assert.ok(waiting.delivery.notice.startsWith(text+'\n'));
  assert.doesNotMatch(waiting.delivery.notice,/Shift|卡片/);
  s.ok('pause');
  s.bind({KN_SESSION_ID:'second',KN_VIEW:to});
  const r=s.ok('resume',task);
  assert.deepEqual(r.pendingQuestion,q);
  assert.deepEqual(r.delivery,waiting.delivery);
  assert.notEqual(r.operation.id,op.id);
  assert.equal(read(path.join(s.dir(),r.operation.draft)),doc);
  s.fail('answer',op.id,q.id,'3');
  const a=s.ok('answer',r.operation.id,q.id,reply);
  assert.equal(a.answer.value,expected);
  assert.equal(a.delivery,undefined);
  s.fail('answer',r.operation.id,q.id,'1');
  const decisions=read(path.join(s.dir(),'decisions.md'));
  assert.equal(decisions.split(title).length,2);
  assert.ok(decisions.includes(expected));
  fs.writeFileSync(path.join(s.dir(),r.operation.payload),JSON.stringify({runtime:{main},critical:[]}));
  const result=s.ok('finish',r.operation.id);
  const plan=path.join(s.dir(),'plans/v1.md');
  assert.ok(read(plan).includes(diagram));
  const md=result.receiptMarkdown;
  assert.match(md,/⭐ 推荐 `\$kn-review-plan`/);
  assert.equal(md.match(/⭐/g)?.length,1);
  assert.match(md,/`\$kn-code`/);
  if(to==='app'){
    const target=md.match(/\]\(([^)]+\/plans\/v1\.md)\)/)[1];
    assert.match(target,/%20%28跨端%29%20%231/);
    assert.equal(fs.realpathSync(decodeURIComponent(target)),fs.realpathSync(plan));
  }else{
    const relative='.kn/tasks/'+task+'/plans/v1.md';
    assert.ok(md.includes('`'+relative+'`'));
    assert.equal(fs.realpathSync(s.at(relative)),fs.realpathSync(plan));
  }
});
