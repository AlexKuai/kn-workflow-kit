import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Resolve the native package, avoiding .cmd shims and detached wrapper processes.
function installedCodex(prefix) {
  const dir = path.join(prefix,'node_modules','@openai');
  const binary = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const candidates = fs.readdirSync(dir,{recursive:true})
    .filter(p=>path.basename(p)===binary && fs.statSync(path.join(dir,p)).isFile());
  assert.equal(candidates.length,1,'Expected one native Codex binary in '+dir);
  return path.resolve(dir,candidates[0]);
}

export const codex = process.env.KN_CODEX_BIN || (process.env.KN_CODEX_DIR ? installedCodex(process.env.KN_CODEX_DIR) : 'codex');
