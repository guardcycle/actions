import test from 'node:test';
import assert from 'node:assert/strict';
import {review,reviewPolicy} from '../src/review.mjs';
import {matchesReport} from '../src/report.mjs';

const subject = {kind:'pull_request', repository:'demo/service', base:'1'.repeat(40),
  head:'2'.repeat(40),path:'package-lock.json'};
const lock = {lockfileVersion:3,packages:{'':{}}};
const decision = review({before:lock,after:lock,catalog:{},subject});
const expected = {subject,policyDigest:reviewPolicy({}).digest};
const build = {repository:subject.repository,revision:subject.head,digest:'sha256:'+'a'.repeat(64),platform:'linux/amd64'};
const target = {service:'store',role:'web',replica:'1',platform:build.platform};

test('a different subject, producer, policy, unsupported schema or contradictory finding cannot pass', () => {
  const match = input => matchesReport(JSON.parse(JSON.stringify(input)),{...expected,control:'dependency-review'});
  assert.equal(match(decision),true);
  for (const change of [{schema_version:'2.0'},{subject:{...subject,path:'other.lock'}},
    {producer:{...decision.producer,revision:'sha256:'+'f'.repeat(64)}},
    {policy:{...decision.policy,minimum_age_hours:1}},
    {findings:[{decision:'block',rule:'minimum-release-age'}]}]) {
    assert.equal(match({...decision,...change}),false,JSON.stringify(change));
  }
});

test('delivery requires the inventory for this build, revision, platform and service', async () => {
  const {inventoryReport,verifyDelivery} = await import('../src/delivery.mjs');
  const components = [{type:'npm',name:'demo',version:'1.0.0'}];
  const inventory = inventoryReport({build,components,source:'test'});
  const observation = {...target,digest:build.digest};
  const check = changes => verifyDelivery({expected:{...expected,target},review:decision,
    build,inventory,observation,...changes});
  assert.equal(check({}).decision,'pass');
  for (const change of [{inventory:{...inventory,schema_version:'2.0'}},
    {inventory:{...inventory,components:[]}}, {build:{...build,revision:subject.base}},
    {build:{...build,platform:'linux/arm64'}}, {observation:{...observation,service:'other'}},
    {review:{...decision,subject:{...subject,head:subject.base}}}, {observation:null}]) {
    assert.equal(check(change).status,'open');
  }
  assert.equal(inventoryReport({build,components:[],source:'test'}).decision,'incomplete');
  const blocked = review({before:lock,after:{...lock,packages:{'':{},
    'node_modules/demo':{version:'1',hasInstallScript:true}}},subject,catalog:{}});
  const result = check({review:blocked});
  assert.equal(result.coverage,'incomplete');
  assert.equal(result.decision,'block');
});
