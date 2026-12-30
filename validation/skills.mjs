import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../',import.meta.url));
export const expected = [
  'kn-auto-code','kn-auto-plan','kn-code','kn-done','kn-explore','kn-pause','kn-plan','kn-resume','kn-review-code','kn-review-plan','kn-status'
];

export function verifySkills(agents) {
  const dir = path.join(agents,'skills');
  const dirs = fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory() && e.name.startsWith('kn-'));
  assert.deepEqual(dirs.map(e=>e.name).sort(),expected,'KN skill directories');
  for (const name of expected) {
    const file = path.join(dir,name,'SKILL.md');
    const source = fs.readFileSync(file,'utf8');
    const header = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert.ok(header, file + ' missing frontmatter');
    assert.equal(header[1].match(/^name: +(\S+)\s*$/m)?.[1],name,file);
    assert.match(header[1],/^description: +["']?[^\s"'].*$/m,file);
    const ui = path.join(dir,name,'agents','openai.yaml');
    const metadata = fs.readFileSync(ui,'utf8');
    for (const key of ['display_name','short_description','default_prompt']) {
      const value = metadata.match(new RegExp('^  '+key+': +(.+)$','m'))?.[1];
      assert.ok(value && JSON.parse(value).trim(),ui+' missing '+key);
      if (key==='default_prompt') assert.equal(JSON.parse(value).split(/\s+/)[0],'$'+name,ui);
    }
    assert.match(metadata,/^policy:\r?\n  allow_implicit_invocation: false\s*$/m,ui);
  }
  for (const name of fs.readdirSync(agents,{recursive:true}).filter(p=>p.endsWith('.md'))) {
    const file = path.join(agents,name);
    for (const [,target] of fs.readFileSync(file,'utf8').matchAll(/\]\(([^)\s#]+)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const resolved = path.resolve(path.dirname(file),target);
      assert.ok(resolved.startsWith(path.resolve(agents)+path.sep) &&
        fs.statSync(resolved,{throwIfNoEntry:false})?.isFile(),name+' broken reference '+target);
    }
  }
}
