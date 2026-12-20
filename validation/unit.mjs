import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {after} from 'node:test';

const root=fileURLToPath(new URL('../',import.meta.url));

// 每次运行只用一份未改写的源码。覆盖率读取完成前必须保留它。
export function createSuite(){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'kn-unit-')));
  const cleanup=()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  function copy(file){
    const dest=path.join(dir,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(root,file),dest);
  }
  try{
    for(const folder of ['.agents/kn/scripts','validation/unit']){
      for(const name of fs.readdirSync(path.join(root,folder))){
        if(name.endsWith('.mjs'))copy(path.join(folder,name));
      }
    }
    copy('.agents/kn/version.json');
    copy('plugin/install.mjs');
    return {dir,entry:path.join(dir,'validation/unit/index.mjs'),cleanup};
  }catch(error){
    cleanup();
    throw error;
  }
}

export async function runUnit(){
  const {entry,cleanup}=createSuite();
  after(cleanup);
  await import(pathToFileURL(entry));
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await runUnit();
