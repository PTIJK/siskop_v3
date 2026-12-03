const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
function extract(name) {
  const match = html.match(new RegExp('function '+name+'\\([^]*?\\n}'));
  assert.ok(match, `${name} exists`);
  return new Function(`return (${match[0]})`)();
}
const goal = extract('calculateGoal');
assert.deepEqual(goal(15000000, 500000), {months:26, additional:12550000});
assert.deepEqual(goal(3000000, 500000), {months:2, additional:550000});
assert.deepEqual(goal(2450000, 500000), {months:0, additional:0});
for (const invalid of [0, -1, NaN, Infinity, 1.5, 1e13]) {
  assert.equal(goal(3000000, invalid), null);
  assert.equal(goal(invalid, 500000), null);
}
const loan = extract('calculateLoan');
assert.deepEqual(loan(7500000, 12), {monthly:687500, interest:750000, total:8250000});
assert.equal(loan(10000000, 12).total, 11000000);
for (const invalid of [0, -1, NaN, Infinity, 1.5, 121]) assert.equal(loan(7500000, invalid), null);
for (const invalid of [0, -1, NaN, Infinity, 1.5, 1e13]) assert.equal(loan(invalid, 12), null);
console.log('Calculator checks passed, including invalid values and reached targets.');
