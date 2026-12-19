// Development check only. No Mermaid or browser dependency is shipped in .agents.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {root} from './skills.mjs';
import {packageFiles} from '../plugin/build.mjs';

const manual = path.join(root,'.agents','kn','用户手册.md');
const diagrams=text=>text.replaceAll('\r','').match(/^```mermaid\n[\s\S]*?^```\s*$/gm) ?? [];
const standalone=diagrams(fs.readFileSync(manual,'utf8'));
const plugin=diagrams(packageFiles()['kn/用户手册.md']);
assert.ok(standalone.length>=12,'手册至少应有 12 幅图');
assert.equal(plugin.length,standalone.length);
const readme=diagrams(fs.readFileSync(path.join(root,'README.md'),'utf8'));
assert.ok(readme.length,'README 缺少安装流程图');
const charts=[...new Set([...standalone,...plugin,...readme])];
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kn-mermaid-'));
try {
  const config=path.join(tmp,'puppeteer.json');
  const browser={userDataDir:path.join(tmp,'profile')};
  if (process.env.PUPPETEER_EXECUTABLE_PATH) browser.executablePath=process.env.PUPPETEER_EXECUTABLE_PATH;
  fs.writeFileSync(config,JSON.stringify(browser));
  const cli=process.argv[2];
  // Limit concurrent browser pages on small runners.
  for(let i=0;i<charts.length;i+=4){
    const input=path.join(tmp,'batch-'+i+'.md');
    const output=path.join(tmp,'out-'+i+'.md');
    fs.writeFileSync(input,charts.slice(i,i+4).join('\n\n'));
    const args=['-p',config,'-i',input,'-o',output,'-e','svg','-q'];
    execFileSync(cli ? process.execPath : 'mmdc', cli ? [cli,...args] : args,
      {stdio:'inherit',windowsHide:true,timeout:90000});
  }
  const images=fs.readdirSync(tmp).filter(p=>p.endsWith('.svg'));
  assert.equal(images.length,charts.length);
  for(const image of images) {
    const svg=fs.readFileSync(path.join(tmp,image),'utf8');
    assert.match(svg,/<svg\b[^>]*viewBox=/,image);
    assert.doesNotMatch(svg,/aria-roledescription="error"|Syntax error in text/i,image);
  }
  console.log('两版手册各 '+standalone.length+' 幅图，README '+readme.length+' 幅图全部渲染成功，去重后共 '+images.length+' 幅。');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});
}
