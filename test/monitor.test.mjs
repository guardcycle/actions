import test from 'node:test';
import assert from 'node:assert/strict';
import * as monitor from '../src/monitor.mjs';

const slot = Date.parse('2026-06-01T03:17:00Z');
const pin = 'sha256:'+'1'.repeat(64), other = 'sha256:'+'2'.repeat(64);

test('UTC calendar keeps the daily lock audit when six-hour rescans replace daily ones', () => {
  const due = (time,critical=false) => monitor.operationsDue({
    trigger:'scheduled',now:Date.parse('2026-06-01T'+time+':00Z'),critical});
  assert.deepEqual(due('03:16'),[]);
  assert.deepEqual(due('03:17'),['lock-audit','rescan']);
  assert.deepEqual(due('03:17',true),['lock-audit']);
  for (const hour of ['00','06','12','18']) assert.deepEqual(due(hour+':17',true),['rescan']);
  assert.deepEqual(due('06:17'),[]);
  assert.deepEqual(due('05:23'),['full-compare']);
  assert.deepEqual(due('06:41'),['monthly-review']);
  assert.deepEqual(monitor.operationsDue({trigger:'manual',now:slot}),
    ['lock-audit','rescan','full-compare','monthly-review']);
});

test('independent watcher requires a scheduled completion for each expected job and scope', () => {
  const receipt = {scope:'web',slot,job:'rescan',trigger:'scheduled',completed:slot+100};
  const check = receipts => monitor.checkReceipts({scope:'web',slot,expected:['rescan'],now:slot+200,receipts});
  assert.equal(check([receipt]).decision,'pass');
  for (const patch of [{slot:slot-86400000},{job:'lock-audit'},{scope:'worker'},
    {trigger:'manual'},{completed:slot+201}]) {
    assert.equal(check([{...receipt,...patch}]).decision,'incomplete');
  }
  assert.equal(check([]).findings[0].component,'rescan');
});

test('a process event can block even with incomplete digest evidence', () => {
  const target = {service:'web',role:'api',replica:'1',platform:'linux/amd64',digest:pin};
  const check = patch => monitor.runtimeReport({target,allowed:['serve'],
    observation:{...target,events:['serve'],...patch}});
  assert.equal(check({}).decision,'pass');
  assert.equal(check({replica:'2'}).decision,'incomplete');
  assert.equal(check({digest:other}).decision,'block');
  assert.equal(check({events:null}).decision,'incomplete');
  const alert = check({digest:null,events:['shell']});
  assert.equal(alert.decision,'block');
  assert.equal(alert.coverage,'incomplete');
  assert.ok(alert.findings.some(f => f.rule === 'unexpected-behavior' && f.component === 'shell'));
});

test('revocation overrides approval and traces permissions only for affected runs', () => {
  const run = {id:'r1',tool:pin,permissions:['contents:read'],artifact:other};
  const check = patch => monitor.toolReport({tool:pin,approved:[pin],revoked:[],
    runs:[run,{...run,id:'r2',tool:other}],...patch});
  assert.equal(check({}).decision,'pass');
  assert.equal(check({tool:other}).decision,'block');
  const alert = check({revoked:[pin]});
  assert.equal(alert.decision,'block');
  assert.deepEqual(alert.affected_runs,[run]);
  assert.equal(check({revoked:null}).decision,'incomplete');
  const missing = check({revoked:[pin],runs:null});
  assert.equal(missing.decision,'block');
  assert.equal(missing.coverage,'incomplete');
});

test('monthly review keeps excess permissions visible when cost is missing', () => {
  const check = changes => monitor.monthlyReport({scope:'web',permissions:['contents:read'],
    allowed:['contents:read'],costCents:100,budgetCents:100,...changes});
  assert.equal(check({}).decision,'pass');
  assert.equal(check({costCents:101}).decision,'block');
  const alert = check({permissions:['contents:write'],costCents:null});
  assert.equal(alert.decision,'block');
  assert.equal(alert.coverage,'incomplete');
});

test('bad rows cannot hide known behavior or known affected runs', () => {
  const target = {service:'web',role:'api',replica:'1',platform:'linux/amd64',digest:pin};
  const alert = monitor.runtimeReport({target,observation:{...target,events:['shell',null]},allowed:[]});
  assert.equal(alert.decision,'block');
  assert.equal(alert.coverage,'incomplete');
  const trace = monitor.toolReport({tool:pin,approved:[pin],revoked:[pin],
    runs:[{id:'r1',tool:pin,artifact:other}]});
  assert.equal(trace.affected_runs[0].id,'r1');
  assert.equal(trace.coverage,'incomplete');
});
