import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {catalog,hasDomainSources,readLibrary,parseDomain} from '../../.agents/kn/scripts/domains.mjs';

const sample='# 显示策略\n\n关键词：视图、选中、视图\n\n## 适用范围\n楼层切换\n\n## 需求完整性\n切换楼层后，选中项是否仍然可见？\n';
function fixture(ctx){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kn-domains-'));
  ctx.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const project=path.join(root,'工程'),general=path.join(project,'.kn','kn-domains');
  const dir=path.join(project,'.kn','domains');
  fs.mkdirSync(general,{recursive:true});
  fs.writeFileSync(path.join(general,'viewer.md'),sample);
  return {general,project,dir};
}

test('领域文档支持中文、英文标点与 Windows 换行，缺少元数据或检查内容时拒绝',()=>{
  const meta=parseDomain('\ufeff'+sample.replaceAll('\n','\r\n'));
  assert.equal(meta.title,'显示策略');
  assert.equal(meta.scope,'楼层切换');
  assert.deepEqual(meta.keywords,['视图','选中']);
  assert.deepEqual(parseDomain(sample.replace('：视图、选中、视图',': 视图, 选中')).keywords,meta.keywords);
  for(const invalid of [sample.replace('# 显示策略',''),sample.replace('视图、选中、视图',' 、 '),
    sample.replace('楼层切换',''),sample.replace('适用范围','概念'),sample.split('切换楼层')[0],
    sample.replace('需求完整性','参考资料'),sample.replace('切换楼层后，选中项是否仍然可见？','<!-- 请补充 -->')]){
    assert.throws(()=>parseDomain(invalid));
  }
});

test('无资料时安静跳过，不创建目录，也不读取复制版遗留资料',ctx=>{
  const {general,project}=fixture(ctx);
  const old=path.join(project,'.agents','kn','domains');
  fs.mkdirSync(path.dirname(old),{recursive:true});
  fs.renameSync(general,old);
  fs.rmdirSync(path.join(project,'.kn'));
  assert.equal(hasDomainSources(project),false);
  assert.deepEqual(catalog({project}),{domains:[],warnings:[]});
  assert.equal(fs.existsSync(path.join(project,'.kn')),false);
  fs.mkdirSync(path.join(project,'.kn'));
  assert.equal(hasDomainSources(project),false);
  assert.deepEqual(catalog({project}),{domains:[],warnings:[]});
});

test('[领域] 索引只返回元数据，按有效标识读取并区分通用与项目来源',ctx=>{
  const {project,dir}=fixture(ctx);
  assert.equal(hasDomainSources(project),true);
  const initial=catalog({project});
  assert.deepEqual(initial.domains,[{id:'viewer',source:'general',title:'显示策略',scope:'楼层切换',keywords:['视图','选中']}]);
  assert.deepEqual(initial.warnings,[]);
  assert.equal(fs.existsSync(dir),false);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'viewer.md'),sample.replace('显示策略','本项目显示策略'));
  fs.writeFileSync(path.join(dir,'my-sdk.md'),sample);
  fs.writeFileSync(path.join(dir,'ignored.txt'),'不应读取');
  const read=catalog({project,ids:['viewer','viewer']});
  assert.deepEqual(read.domains.map(x=>x.source),['general','project']);
  assert.ok(read.domains[1].content.includes('本项目显示策略'));
  assert.equal(read.domains[0].content,sample);
  assert.equal(catalog({project}).domains.length,3);
  fs.unlinkSync(path.join(dir,'my-sdk.md'));
  const unknown=catalog({project,ids:['my-sdk']});
  assert.deepEqual(unknown.domains,[]);
  assert.equal(unknown.warnings.length,1);
  for(const id of ['../viewer','..\\viewer','a/b','viewer.md','A','a--b','c:','-a','', 'nul']){
    assert.throws(()=>catalog({project,ids:[id]}));
  }
});

test('仓库独立资料严格校验，项目内坏文件只给出警告且不回显正文',ctx=>{
  const {general,project,dir}=fixture(ctx);
  fs.mkdirSync(dir,{recursive:true});
  for(const [name,data] of [['MixedCase.md',sample],['bad.md','private value'],['bytes.md',Buffer.from([255])],
    ['large.md',sample+'a'.repeat(65536)]]){
    const file=path.join(general,name);
    fs.writeFileSync(file,data);
    assert.throws(()=>readLibrary(general),err=>err.message.includes(name));
    fs.renameSync(file,path.join(dir,name));
  }
  fs.mkdirSync(path.join(dir,'nested.md'));
  const result=catalog({project});
  assert.deepEqual(result.domains.map(x=>x.id),['viewer']);
  assert.equal(result.warnings.length,5);
  assert.deepEqual(catalog({project,ids:['mixedcase']}).domains,[]);
  assert.doesNotMatch(JSON.stringify(result),/private value/);
  fs.unlinkSync(path.join(general,'viewer.md'));
  assert.throws(()=>readLibrary(general));
});

test('任一来源失效时仍可读取另一来源，有效资料只按标识选读',ctx=>{
  const {general,project,dir}=fixture(ctx);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'viewer.md'),sample);
  fs.writeFileSync(path.join(general,'broken.md'),'private');
  assert.equal(catalog({project,ids:['viewer']}).warnings.length,0);
  assert.equal(catalog({project}).warnings.length,1);
  fs.renameSync(general,path.join(project,'backup'));
  assert.equal(hasDomainSources(project),true);
  assert.deepEqual(catalog({project}).domains.map(row=>row.source),['project']);
  fs.writeFileSync(general,'private');
  assert.equal(hasDomainSources(project),true);
  const result=catalog({project});
  assert.deepEqual(result.domains.map(row=>row.source),['project']);
  assert.match(result.warnings[0],/kn-domains/);
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('路径与句柄设备号不同时拒绝，Windows 路径设备号为零时复核两个句柄',ctx=>{
  const {general}=fixture(ctx);
  const lstat=fs.lstatSync;
  let device=123456789n;
  ctx.mock.method(fs,'lstatSync',(file,options)=>{
    const stat=lstat(file,options);
    if(options?.bigint && stat.isFile())stat.dev=device;
    return stat;
  });
  assert.throws(()=>readLibrary(general),/文件已变化/);
  device=0n;
  if(process.platform==='win32')assert.equal(readLibrary(general)[0].content,sample);
});

test('领域文件在检查后被替换或被新增硬链接时拒绝读取',ctx=>{
  const {general,project}=fixture(ctx);
  const file=path.join(general,'viewer.md'),other=path.join(project,'other.md');
  fs.writeFileSync(other,sample);
  const open=fs.openSync;
  let change=()=>fs.renameSync(other,file);
  ctx.mock.method(fs,'openSync',(name,...args)=>{
    if(name===file && change){
      change();
      change=null;
    }
    return open(name,...args);
  });
  assert.throws(()=>readLibrary(general),/文件已变化/);
  change=()=>fs.linkSync(file,other);
  assert.throws(()=>readLibrary(general),/文件已变化/);
});

test('领域读取跳过链接文件和目录，包括整个 .kn 指向项目外的情况',ctx=>{
  const {general,project,dir}=fixture(ctx);
  const remote=path.join(project,'outside.md');
  fs.writeFileSync(remote,sample);
  fs.mkdirSync(dir,{recursive:true});
  const alias=path.join(dir,'alias.md');
  if(process.platform==='win32')fs.linkSync(remote,alias);
  else fs.symlinkSync(remote,alias);
  const check=()=>{
    const r=catalog({project});
    assert.equal(r.domains.length,1);
    assert.equal(r.warnings.length,1);
  };
  check();
  fs.unlinkSync(alias);
  fs.rmdirSync(dir);
  const kind=process.platform==='win32'?'junction':'dir';
  fs.symlinkSync(general,dir,kind);
  check();
  fs.unlinkSync(dir);
  const outside=path.join(project,'external');
  fs.renameSync(path.dirname(dir),outside);
  fs.symlinkSync(outside,path.dirname(dir),kind);
  const result=catalog({project});
  assert.deepEqual(result.domains,[]);
  assert.equal(result.warnings.length,1);
  const link=path.join(project,'linked');
  fs.symlinkSync(outside,link,kind);
  assert.throws(()=>readLibrary(link+path.sep),/目录/);
});
