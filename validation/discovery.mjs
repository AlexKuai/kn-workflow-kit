// Probe Codex's native skill discovery without sending inference requests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'kn-discovery-'));
const cwd = path.join(tmp,'sample');
const home = path.join(tmp,'codex');
fs.mkdirSync(home);
fs.cpSync(fileURLToPath(new URL('../.agents',import.meta.url)),path.join(cwd,'.agents'),{recursive:true});
const exe = process.argv[2] || 'codex';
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
send({method:'initialize',id:1,params:{clientInfo:{name:'kn-discovery',version:''}}});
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
      const skills=data.skills.filter(s=>s.name.startsWith('kn-') && s.path.includes('sample'));
      console.log(skills.map(s=>[s.name,s.enabled,s.scope]));
      if(!skills.length) console.log(data.errors);
      assert.deepEqual(skills.filter(s=>s.enabled).map(s=>s.name).sort(),fs.readdirSync(path.join(cwd,'.agents/skills')).sort());
      success=true;
      break;
    }
  }
} finally {p.stdin.end();p.kill();}
