import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {review} from '../src/review.mjs';
import {inventoryReport} from '../src/delivery.mjs';
import {planUpdate} from '../src/fleet.mjs';

function library() {
  const before = {lockfileVersion:3,packages:{'':{}}};
  const url = 'https://example.invalid/demo.tgz';
  const integrity = 'sha512-' + 'A'.repeat(86) + '==';
  const after = {lockfileVersion:3,packages:{'':{dependencies:{demo:'1.0.0'}},
    'node_modules/demo':{version:'1.0.0',resolved:url,integrity}}};
  const publishedAt = '2026-01-01T00:00:00Z';
  const catalog = {'npm:demo@1.0.0':{url,integrity,publishedAt}};
  for (const [age,expected] of [[2,'block'],[72,'pass']]) {
    const report = review({before,after,catalog,now:Date.parse(publishedAt)+age*3600000});
    assert.equal(report.decision,expected);
    assert.equal(report.coverage,'complete');
    assert.equal(report.findings[0].remaining_seconds,(72-age)*3600);
    console.log(age+'h',report.decision,report.findings[0].eligible_at);
  }
}

// The demo build emits a JSON bundle with its own component list.
function service(path) {
  const bytes = readFileSync(path);
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const build = {repository:'example/service',revision:'a'.repeat(40),platform:'linux/amd64',digest};
  const {components} = JSON.parse(bytes);
  const report = inventoryReport({build,components,source:'demo-bundle'});
  console.log(report.subject.digest,report.decision,report.checked);
  if (report.decision !== 'pass') process.exitCode = 2;
}

function bases() {
  const parents = {worker:['php','supervisor'],web:['php'],cron:['php']};
  const services = Object.keys(parents).map(role => ({name:'demo',role,base:role}));
  for (const changed of ['supervisor','php']) {
    const {proposals} = planUpdate({changed,parents,services,available:[]});
    const roles = proposals.map(p => p.role);
    assert.deepEqual(roles,changed === 'php' ? ['worker','web','cron'] : ['worker']);
    console.log(changed,'->',roles.join(', '));
  }
}

switch (process.argv[2]) {
  case 'library': library(); break;
  case 'service': service(process.argv[3]); break;
  case 'bases': bases(); break;
  default: throw Error('Expected library, service <bundle.json> or bases');
}
