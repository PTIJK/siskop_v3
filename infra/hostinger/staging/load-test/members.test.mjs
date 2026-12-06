import test from 'node:test';
import assert from 'node:assert/strict';
import {owned} from './members.mjs';
test('ownership checks reject foreign member IDs in list and detail responses',()=>{
 const member={id:'own'};
 assert.equal(owned([{memberId:'own'},{memberId:'own'}],member),true);
 assert.equal(owned([{memberId:'own'},{memberId:'other'}],member),false);
 assert.equal(owned({memberId:'other'},member),false);
 assert.equal(owned({totalSavingsBalance:'1000'},member),true);
});
