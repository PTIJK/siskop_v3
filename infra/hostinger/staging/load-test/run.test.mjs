import test from 'node:test';
import assert from 'node:assert/strict';
import { percentile, summarize, needsRefresh } from './run.mjs';

test('nearest-rank percentiles and empty samples',()=>{
  assert.equal(percentile([], .95),null);
  assert.equal(percentile([100,1,20,3],.95),100);
  assert.equal(percentile(Array.from({length:100},(_,i)=>i+1),.95),95);
});
test('errors stay in latency samples and failure counts, split by endpoint class',()=>{
  const stats=summarize([{category:'read',ms:10,ok:true},{category:'write',ms:12000,ok:false},{category:'write',ms:30,ok:true}]);
  assert.equal(stats.all.count,3);assert.equal(stats.all.failed,1);
  assert.equal(stats.write.p95,12000);assert.equal(stats.read.failed,0);
});
test('renew sessions before expiry without changing their signed lifetime',()=>{
  const token=`header.${Buffer.from(JSON.stringify({exp:1000})).toString('base64url')}.signature`;
  assert.equal(needsRefresh(token,969000),false);
  assert.equal(needsRefresh(token,971000),true);
  assert.equal(needsRefresh(token,1001000),true);
});
test('large portal runs do not exceed JavaScript argument limits',()=>{
 const stats=summarize(Array.from({length:150000},(_,i)=>({category:'read',ms:i,ok:true})));
 assert.equal(stats.all.count,150000);assert.equal(stats.read.max,149999);
});
