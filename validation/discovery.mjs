// Probe Codex's native skill discovery without sending inference requests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {expected,root} from './skills.mjs';

// Resolve the native package, avoiding .cmd shims and detached wrapper processes.
function installedCodex(prefix) {
  const dir = path.join(prefix,'node_modules','@openai');
  const binary = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const candidates = fs.readdirSync(dir,{recursive:true})
    .filter(p=>path.basename(p)===binary && fs.statSync(path.join(dir,p)).isFile());
  assert.equal(candidates.length,1,'Expected one native Codex binary in '+dir);
  return path.resolve(dir,candidates[0]);
}

const exe = process.argv[2] || (process.env.KN_CODEX_DIR ? installedCodex(process.env.KN_CODEX_DIR) : 'codex');
const version = execFileSync(exe,['--version'],{encoding:'utf8',windowsHide:true}).trim();
console.log(version);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,'version='+version.split(/\r?\n/)[0]+'\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'kn-discovery-'));
const cwd = path.join(tmp,'sample');
const home = path.join(tmp,'codex');
fs.mkdirSync(home);
fs.cpSync(path.join(root,'.agents'),path.join(cwd,'.agents'),{recursive:true});
const p = spawn(exe,['app-server','--listen','stdio://'],{
  cwd, windowsHide:true,stdio:['pipe','pipe','inherit'],
  env:{...process.env,CODEX_HOME:home}
});
const timeout = setTimeout(()=>{console.error('Codex timeout');p.kill();process.exitCode=1;},25000);
const send = msg => p.stdin.write(JSON.stringify(msg)+'\n');
const lines = createInterface({input:p.stdout});
let success=false;
p.on('exit',()=>{clearTimeout(timeout);if(!success)process.exitCode=1;});
p.on('close',()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
send({method:'initialize',id:1,params:{clientInfo:{name:'kn-discovery',version:'1.0.0'}}});
try {
  for await (const line of lines) {
    const msg=JSON.parse(line);
    if(msg.error) throw new Error(JSON.stringify(msg.error));
    if(msg.id===1) {
      send({method:'initialized'});
      send({method:'skills/list',id:2,params:{cwds:[cwd],forceReload:true}});
    }
    if(msg.id===2) {
      const data=msg.result.data[0];
      const skills=data.skills.filter(s=>s.name.startsWith('kn-') && s.scope==='repo');
      console.log(skills.map(s=>[s.name,s.enabled,s.scope]));
      if(data.errors?.length) console.error(data.errors);
      assert.deepEqual(skills.map(s=>s.name).sort(),expected);
      for(const skill of skills) {
        assert.equal(skill.enabled,true,skill.name);
        const local = path.join(cwd,'.agents','skills',skill.name,'SKILL.md');
        // Windows runner TEMP may use an 8.3 alias while Codex reports the long path.
        const actual = fs.statSync(skill.path,{bigint:true});
        const source = fs.statSync(local,{bigint:true});
        assert.deepEqual([actual.dev,actual.ino],[source.dev,source.ino],skill.name);
      }
      success=true;
      break;
    }
  }
} finally {p.stdin.end();p.kill();}
