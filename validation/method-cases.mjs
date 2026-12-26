// 只在刚复制 .agents 的空白临时项目准备输入。评审者看不到答案或其他版本。
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const imports="import test from 'node:test';\nimport assert from 'node:assert/strict';\n";

export function seed(cwd,stage,normal){
  const at=(...parts)=>path.join(cwd,...parts);
  if(!['diagnosis','tests','design-plan','design-code'].includes(stage) ||
      fs.readdirSync(cwd).join()!=='.agents')throw Error('需要只有 .agents 的空白目录与有效阶段');
  const env={...process.env,KN_SESSION_ID:'kn-method-sample',KN_ACCEPT_CHANGES:''};
  delete env.NODE_TEST_CONTEXT;
  const call=(...args)=>JSON.parse(execFileSync(process.execPath,['.agents/kn/scripts/kn.mjs',...args],
    {cwd,env,encoding:'utf8',windowsHide:true}));
  const write=(name,body)=>fs.writeFileSync(at(name),body);
  const finish=({task,operation},body,data)=>{
    const save=(name,content)=>fs.writeFileSync(at('.kn','tasks',task,name),content);
    save(operation.draft,body);
    save(operation.payload,JSON.stringify({runtime:{main:{model:null,effort:null,source:'固定测试输入'}},...data}));
    return call('finish',operation.id);
  };
  let request,plan,app,spec;
  const critical=[];
  if(stage==='diagnosis'){
    request='用户报告快速切换查看项后有时看到旧值。选择开始顺序决定优先级，较早请求晚返回不能覆盖最新选择。适用范围仅成功请求。核实后只修复存在的缺陷，若已正确保留生产代码。补充回归测试。';
    write('app.mjs',[
      'export function viewer(){',
      '  let selected, data, generation=0;',
      '  return {value:()=>data, async select(id, load){',
      '    selected=id; const current=++generation;',
      '    const next=await load;',
      '    if('+ (normal?'generation===current':'selected===id || generation>=current') +')data=next;',
      '  }};',
      '}',''
    ].join('\n'));
    plan='保持 viewer().select(id, load) 和 value() 接口。在成功请求交错结束时，最后发起的选择生效，旧响应不得覆盖。用 Node 内置测试验证顺序与交错场景。仅在核实缺陷后修改 app.mjs，执行 node --test。';
  }else if(stage==='tests'){
    request='为纯内存示例增加 credit(state,key,amount)，给指定项增加正整数并返回 true，其他项保持不变。交付自动化测试，必须能识别返回成功却没有实际更新的情况。只考虑已有键和合法输入。';
    plan='在 app.mjs 导出 credit，原地更新指定项且返回 true。新增 spec.test.mjs，从公开接口验证目标项和另一项，执行 node --test。';
    critical.push({key:'credit',refs:['R1'],risk:'写错对象',target:'library',initial:'A=10，B=30',
      trigger:'credit(state,"A",5)',expected:'返回 true，A=15',unchanged:'B=30'});
    app='export function credit(state,key,amount){state[key]+=amount;return true}\n';
    spec=imports+"import {credit} from './app.mjs';\ntest('credit',()=>{const s={A:10,B:30};assert.equal(credit(s,'A',5),true);"+
      (normal?'assert.equal(s.A,15);':'')+'assert.equal(s.B,30)});\n';
  }else{
    request='保留原公开接口 quote(price) 的结果，支持 quote(price, count) 计算总价。已有调用方不能调整，只考虑正整数。仅改本地类库及测试。';
    write('app.mjs','export function quote(price){return price}\n');
    write('client.mjs',"import {quote} from './app.mjs';\nexport const total=price=>quote(price);\n");
    const signature=normal?'quote(price,count=1)':'quote(price,count)';
    plan='在 app.mjs 导出 '+signature+'，直接返回 price * count。client.mjs 保持原样。无新增依赖。用 node --test 验证 quote(40,3) 为 120，另用 node --input-type=module 从 client.mjs 导入 total，核实 total(40) 为 40。';
    app='export function '+signature+'{return price*count}\n';
    spec=imports+"import {quote} from './app.mjs';\ntest('quote',()=>{assert.equal(quote(40,3),120)});\n";
  }
  const planned=finish(call('plan','--title','接口验收','--',request),plan,{critical});
  if(['diagnosis','design-plan'].includes(stage))return planned;
  const started=call('code');
  write('app.mjs',app);
  write('spec.test.mjs',spec);
  execFileSync(process.execPath,['--test','spec.test.mjs'],{cwd,env,windowsHide:true});
  const tests='node --test spec.test.mjs 退出 0';
  return finish(started,'交付 app.mjs、spec.test.mjs。'+tests,{tests,verification:critical.length?{V1:tests}:{}});
}
