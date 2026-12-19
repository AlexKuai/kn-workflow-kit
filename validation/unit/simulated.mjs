import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export function simulated(home){
  let market,installed;
  return (...args)=>{
    if(args[0]==='marketplace'){
      if(args[1]==='list')return {marketplaces:market?[{name:'kn-local',root:market}]:[]};
      if(args[1]==='remove'){market=undefined;return {};}
      market=args[2];
      return {marketplaceName:'kn-local',installedRoot:market};
    }
    if(args[0]==='list')return {installed:installed?[installed]:[]};
    if(args[0]==='remove'){installed=undefined;return {};}
    assert.deepEqual(args,['add','kn@kn-local']);
    const source=path.join(market,'plugins/kn');
    const {version}=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json')));
    const installedPath=path.join(home,'cache',version);
    fs.mkdirSync(installedPath,{recursive:true});
    for(const file of fs.readdirSync(source,{recursive:true})){
      if(fs.statSync(path.join(source,file)).isDirectory())continue;
      fs.mkdirSync(path.dirname(path.join(installedPath,file)),{recursive:true});
      fs.copyFileSync(path.join(source,file),path.join(installedPath,file));
    }
    installed={pluginId:'kn@kn-local',installedPath,version,enabled:true,installed:true,source:{source:'local',path:source}};
    return installed;
  };
}
