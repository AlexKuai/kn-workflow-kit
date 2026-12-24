import test from 'node:test';
import assert from 'node:assert/strict';
import {minimumMajor,requireNode} from '../../.agents/kn/scripts/config.mjs';

test('最低 Node 版本按主版本判断，包含 24.0 和后续主版本',()=>{
  for(const version of ['24.0.0','24.1.0','24.2.0','25.0.0','26.0.0','27.0.0']){
    assert.doesNotThrow(()=>requireNode(version));
  }
  for(const version of ['22.22.0','23.11.1','23.99.99']){
    assert.throws(()=>requireNode(version),error=>error.message.includes(version) &&
      /需要 Node\.js 24\.0\.0.*升级/.test(error.message));
  }
});

test('最低版本配置只接受明确的主版本下限',()=>{
  assert.equal(minimumMajor('>=26'),26);
  for(const value of [undefined,null,24,'24','>=024','>=24.2','>=24 || 22','>=24 <27','>=0']){
    assert.throws(()=>minimumMajor(value),/Node\.js/);
  }
});
