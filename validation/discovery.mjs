// Probe Codex's native skill discovery without sending inference requests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {querySkills} from '../plugin/install.mjs';
import {expected,root} from './skills.mjs';
import {codex} from './codex.mjs';

const plugin=process.argv[2]==='--plugin' ? process.argv[3] : null;
const exe=plugin ? codex : process.argv[2] || codex;
const version = execFileSync(exe,['--version'],{encoding:'utf8',windowsHide:true}).trim();
console.log(version);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,'version='+version.split(/\r?\n/)[0]+'\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'kn-discovery-'));
const cwd = path.join(tmp,'sample');
const home = plugin ? process.env.CODEX_HOME : path.join(tmp,'codex');
fs.mkdirSync(home,{recursive:true});
fs.mkdirSync(cwd);
if(!plugin)fs.cpSync(path.join(root,'.agents'),path.join(cwd,'.agents'),{recursive:true});
try {
  const data=await querySkills([exe],home,cwd);
  const skills=data.skills.filter(s=>plugin ? s.name.startsWith('kn:') : s.name.startsWith('kn-') && s.scope==='repo');
  console.log(skills.map(s=>[s.name,s.enabled,s.scope]));
  if(data.errors?.length) console.error(data.errors);
  assert.deepEqual(skills.map(s=>s.name).sort(),plugin ? expected.map(n=>'kn:'+n.slice(3)) : expected);
  for(const skill of skills) {
    assert.equal(skill.enabled,true,skill.name);
    if(plugin)assert.equal(skill.scope,'user');
    const local = plugin ? path.join(plugin,'skills',skill.name.slice(3),'SKILL.md') : path.join(cwd,'.agents','skills',skill.name,'SKILL.md');
    // Windows runner TEMP may use an 8.3 alias while Codex reports the long path.
    const actual = fs.statSync(skill.path,{bigint:true});
    const source = fs.statSync(local,{bigint:true});
    assert.deepEqual([actual.dev,actual.ino],[source.dev,source.ino],skill.name);
  }
} finally {
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
