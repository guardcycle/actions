import test from 'node:test';
import assert from 'node:assert/strict';
import { cooldown, review } from '../src/review.mjs';

const now = Date.parse('2026-03-10T12:00:00Z');
const fresh = '2026-03-10T10:00:00Z';
const old = '2026-03-07T12:00:00Z';
const url = 'https://registry.example.invalid/lib.tgz';
const integrity = 'sha512-' + Buffer.alloc(64, 4).toString('base64');
const pkg = { version: '2.0.0', resolved: url, integrity };
const lock = (packages = {}) => ({ lockfileVersion: 3, packages: { '': {}, ...packages } });
const catalog = { 'npm:lib@2.0.0': { url, integrity, publishedAt: fresh } };
const input = { before: lock(), after: lock({ 'node_modules/lib': pkg }), catalog, now };

test('dependency review binds the result to the revision, effective policy and evidence', () => {
  const subject = {kind:'pull_request', repository:'demo/service', base:'1'.repeat(40),
    head:'2'.repeat(40), path:'app/package-lock.json'};
  const report = review({...input,subject});
  assert.deepEqual(report.subject,subject);
  assert.equal(report.evaluated_at,'2026-03-10T12:00:00.000Z');
  assert.match(report.producer.revision,/^sha256:[a-f0-9]{64}$/);
  assert.equal(report.policy.minimum_age_hours,72);
  assert.notEqual(report.policy.digest,review({...input,hours:2}).policy.digest);
  assert.deepEqual(report.evidence.sources,['lock','catalog']);
  assert.equal(report.decision,'block');
  assert.match(report.next_action,/2026-03-13T10:00:00.000Z/);
  assert.deepEqual(report.exclusions,[]);
  assert.match(report.summary,/npm:lib@2.0.0/);
  assert.equal(review({...input,subject:{...subject,head:'HEAD'}}).decision,'incomplete');
});

test('offline results identify snapshots without including their contents or filesystem paths', () => {
  const report = review(input);
  assert.equal(report.subject?.kind,'lock');
  assert.match(report.subject.digest,/^sha256:[a-f0-9]{64}$/);
  assert.notEqual(report.subject.digest,review({...input,after:lock()}).subject.digest);
  const mixed = review({...input,after:lock({'node_modules/lib':pkg,'node_modules/unknown':pkg})});
  assert.equal(mixed.decision,'block');
  assert.equal(mixed.coverage,'incomplete');
  assert.match(mixed.summary,/missing-evidence/);
  const missing = review({...input,after:null});
  assert.equal(missing.schema_version,report.schema_version);
  assert.match(missing.summary,/unsupported-lockfile/);
  assert.ok(missing.next_action);
});

test('release age is measured in hours at an inclusive boundary', () => {
  const result = cooldown(fresh, now);
  assert.equal(result.decision, 'block');
  assert.equal(result.eligible_at, '2026-03-13T10:00:00.000Z');
  assert.equal(result.remaining_seconds, 70 * 3600);
  assert.equal(cooldown(old, now).decision, 'pass');
  assert.equal(cooldown(old, now - 1).decision, 'block');
  assert.equal(cooldown(fresh, now, 2).decision, 'pass');
});

test('a severity block cannot be resolved by waiting for an already eligible release', () => {
  const report = review({...input, now:now + 72*3600000, advisories:{'npm:lib@2.0.0':'critical'}});
  assert.equal(report.findings[0].rule,'severity-threshold');
  assert.equal(report.decision,'block');
  assert.match(report.next_action,/Resolve/);
});

test('missing, future and normalized invalid calendar times never pass', () => {
  for (const date of [null, '', 'not-a-date', '2026-02-31T00:00:00Z', '2030-01-01T00:00:00Z', '2025-01-01']) {
    assert.equal(cooldown(date, now).decision, 'incomplete');
  }
  for (const hours of [0, -1, 0.1, NaN, Infinity, '0', 9999999999]) {
    assert.equal(cooldown(old, now, hours).decision, 'incomplete');
  }
});

test('shows why a hoisted dependency was introduced without executing it', () => {
  const parent = { ...pkg, dependencies: { lib: '2.x' } };
  const existing = { '': { dependencies: { app: '2' } }, 'node_modules/app': parent };
  const after = lock({ ...existing, 'node_modules/lib': pkg });
  const result = review({ ...input, before: lock(existing), after });
  assert.equal(result.decision, 'block');
  assert.equal(result.coverage, 'complete');
  assert.equal(result.checked, 1);
  assert.equal(result.findings[0].component, 'npm:lib@2.0.0');
  assert.equal(result.findings[0].scope, 'transitive');
  assert.deepEqual(result.findings[0].chain, ['app', 'lib']);
  assert.equal(result.findings[0].remaining_seconds, 252000);
  assert.equal(result.findings[0].origin, 'registry.example.invalid');
});

test('unchanged entries need no date and a moved replacement still blocks', () => {
  assert.equal(review({ ...input, before: input.after, catalog: {} }).decision, 'pass');
  const moved = { ...pkg, integrity: 'sha512-' + Buffer.alloc(64, 8).toString('base64') };
  const result = review({ ...input, before: input.after,
    after: lock({ 'node_modules/a/node_modules/lib': moved }), catalog: {} });
  assert.equal(result.decision, 'block');
  assert.equal(result.findings[0].rule, 'artifact-changed');
});

test('catalog binds the URL and integrity to the exact release', () => {
  for (const item of [{ ...pkg, resolved: url + '?token=private' }, { ...pkg, integrity: integrity + 'a' }]) {
    const result = review({ ...input, after: lock({ 'node_modules/lib': item }) });
    assert.equal(result.decision, 'block');
    assert.doesNotMatch(JSON.stringify(result), /token=private/);
  }
  assert.equal(review({ ...input, catalog: {} }).decision, 'incomplete');
  assert.equal(review({ ...input, after: lock() }).decision, 'pass');
});

test('missing evidence stays visible when another rule blocks', () => {
  const result = review({ ...input, after: lock({ 'node_modules/lib': pkg, 'node_modules/other': pkg }) });
  assert.equal(result.decision, 'block');
  assert.equal(result.coverage, 'incomplete');
  assert.equal(result.findings.length, 2);
});

test('a protected age exception applies only to its exact release and cannot waive integrity or severity', () => {
  const subject = {kind:'pull_request',repository:'demo/app',base:'1'.repeat(40),head:'2'.repeat(40),path:'app.lock'};
  const waiver = {rule:'minimum-release-age',component:'npm:lib@2.0.0',artifact:integrity,sha:subject.head,
    reason:'Urgent correction',owner:'team',expires_at:'2026-03-10T12:01:00Z'};
  const check = (exception,extra = {}) => review({...input,subject,exceptions:[exception],...extra});
  const allowed = check(waiver);
  assert.equal(allowed.decision,'pass');
  assert.equal(allowed.exceptions_applied[0].owner,'team');
  for (const change of [{expires_at:'2026-03-10T12:00:00Z'},{sha:subject.base},
    {artifact:'other'},{owner:''},{rule:'artifact-mismatch'},{component:'npm:lib@1.0.0'}]) {
    assert.equal(check({...waiver,...change}).decision,'block');
  }
  const moved = check(waiver,{after:lock({'node_modules/lib':{...pkg,resolved:url+'/other'}})});
  assert.equal(moved.findings[0].rule,'artifact-mismatch');
  assert.equal(moved.decision,'block');
  const severe = check(waiver,{advisories:{'npm:lib@2.0.0':'critical'}});
  assert.equal(severe.findings[0].rule,'severity-threshold');
  assert.equal(severe.decision,'block');
  const child = check(waiver,{after:lock({'':{dependencies:{lib:'2'}},
    'node_modules/lib':{...pkg,dependencies:{leaf:'2'}},'node_modules/leaf':pkg}),
    catalog:{...catalog,'npm:leaf@2.0.0':catalog['npm:lib@2.0.0']}});
  assert.equal(child.decision,'block');
  assert.equal(child.findings[1].scope,'transitive');
});

test('expiring Git evidence needs renewal without resetting the original observation', async () => {
  const {collect} = await import('../src/collect.mjs');
  const sha = 'a'.repeat(40);
  const route = {'npm:lib':{kind:'git',repo:'git.example.invalid/team/lib',commits:[sha],maxAgeHours:24}};
  const after = lock({'node_modules/lib':{version:'1',resolved:'git+https://git.example.invalid/team/lib#'+sha}});
  const original = await collect(route,{now});
  const later = now + 72*3600000;
  const check = privatePackages => review({...input,after,now:later,privatePackages});
  assert.equal(check(original).findings[0].rule,'stale-private-snapshot');
  assert.equal(check(original).coverage,'incomplete');
  const renewed = await collect(original,{now:later});
  assert.equal(check(renewed).decision,'pass');
  assert.equal(check(renewed).findings[0].first_observed_at,new Date(now).toISOString());
});

test('npm v2 nested scoped packages and direct metadata', () => {
  const after = { ...lock({ '': { dependencies: { '@org/tool': '*' } }, 'node_modules/@org/tool': pkg }), lockfileVersion: 2 };
  const result = review({ ...input, after, catalog: { 'npm:@org/tool@2.0.0': { url, integrity, publishedAt: old } } });
  assert.equal(result.decision, 'pass');
  assert.equal(result.checked, 1);
  assert.equal(result.findings[0].scope, 'direct');
});

test('invalid input or unsupported lock profiles fail closed', () => {
  for (const after of [null, [], {}, { packages: [] }, {lockfileVersion: 1, packages: {}},
    {lockfileVersion: 3, packages: {}}, lock({ 'node_modules/x': {link: true}}),
    lock({ 'node_modules/foo': { ...pkg, name: 'bar' } }), lock({ '../bad': pkg })]) {
    assert.equal(review({ ...input, after }).decision, 'incomplete');
  }
});

test('composer separates dev, ignores author time, and verifies a trusted dist reference', () => {
  const reference = '1'.repeat(40);
  const entry = { name: 'acme/lib', version: 'v1.0.0', time: old, dist: {url, reference} };
  const before = { packages: [], 'packages-dev': [] };
  const after = { ...before, 'packages-dev': [entry] };
  const args = {before, after, now, catalog: {}};
  assert.equal(review(args).decision, 'incomplete');
  const result = review({ ...args, catalog: { 'composer:acme/lib@v1.0.0': {url, integrity:reference, publishedAt:fresh} } });
  assert.equal(result.decision, 'block');
  assert.equal(result.findings[0].scope, 'dev');
  assert.equal(review({ ...args, after: { packages: [entry, entry], 'packages-dev': [] } }).decision, 'incomplete');
});

test('new install scripts and Composer plugins are sensitive even for old releases', () => {
  const result = review({ ...input, before: input.after, after: lock({ 'node_modules/lib': {...pkg,hasInstallScript:true} }) });
  assert.equal(result.decision, 'block');
  const c = {packages: [], 'packages-dev': []};
  const plugin = {name:'acme/tool',version:'1.0',type:'composer-plugin', dist:{url,reference:'1'.repeat(40)}};
  assert.equal(review({before:c, after:{...c,packages:[plugin]},catalog:{},now}).decision, 'block');
});

test('ambiguous prior identities cannot hide a replacement through ordering or relocation', () => {
  const alternate = {...pkg, resolved: 'https://other.example.invalid/lib.tgz'};
  const pairs = [['node_modules/lib', alternate], ['node_modules/app/node_modules/lib', pkg]];
  for (const order of [pairs, [...pairs].reverse()]) {
    const before = lock(Object.fromEntries(order));
    for (const target of ['node_modules/lib','node_modules/b/node_modules/lib']) {
      const after = lock({[target]:pkg});
      const result = review({before,after,now,catalog:{'npm:lib@2.0.0':{url,integrity,publishedAt:old}}});
      assert.equal(result.decision,'block');
      assert.equal(result.findings[0].rule,'artifact-changed');
    }
  }
});

test('Composer source and archive identity cannot drift under an unchanged version', () => {
  const reference = '1'.repeat(40);
  const source = {url:'https://source.example.invalid/lib',type:'git',reference};
  const dist = {url,type:'zip',reference,shasum:'2'.repeat(40)};
  const original = {name:'demo/tool',version:'1.0',source,dist};
  const snapshot = item => ({packages:item ? [item] : [],'packages-dev':[]});
  const args = {before:snapshot(original),catalog:{},now};
  for (const changed of [{source:{...source,url:'https://other.example.invalid/lib'}},
    {source:{...source,reference:'3'.repeat(40)}},{dist:{...dist,type:'tar'}},{dist:{...dist,shasum:''}}]) {
    const result = review({...args,after:snapshot({...original,...changed})});
    assert.equal(result.decision,'block');
    assert.equal(result.findings[0].rule,'artifact-changed');
  }
  const row = {url,integrity:reference,publishedAt:old,distType:'zip',shasum:dist.shasum,source};
  const check = value => review({before:snapshot(),after:snapshot(original),now,catalog:{'composer:demo/tool@1.0':value}});
  assert.equal(check(row).decision,'pass');
  assert.equal(check({...row,source:undefined}).decision,'incomplete');
  assert.equal(check({...row,source:{...source,reference:'4'.repeat(40)}}).decision,'block');
});

test('a single blocked script cannot conceal missing evidence on that same component', () => {
  const result = review({...input,catalog:{},after:lock({'node_modules/lib':{...pkg,hasInstallScript:true}})});
  assert.equal(result.decision,'block');
  assert.equal(result.coverage,'incomplete');
  assert.equal(result.findings[0].rule,'install-code-review');
  assert.equal(result.findings[0].evidence_rule,'missing-evidence');
});

test('network evidence is opt-in and a trusted catalog entry always wins', async () => {
  const {reviewWithRegistries} = await import('../src/review.mjs');
  const resolved = 'https://registry.npmjs.org/lib/-/lib-2.0.0.tgz';
  const after = lock({'node_modules/lib': {...pkg,resolved}});
  const calls = [];
  const fetchImpl = (...args) => { calls.push(args); throw Error('unexpected network'); };
  const opts = {...input, after, fetchImpl, catalog: {}};
  for (const publicPackages of [undefined, {}, {composer:['vendor/lib']}, {npm:[]}, {npm:['other']}]) {
    const report = await reviewWithRegistries({...opts,publicPackages});
    assert.equal(report.findings[0].rule,'missing-evidence');
    assert.equal(report.decision,'incomplete');
  }
  for (const [row, decision] of [[null,'incomplete'], [{...catalog['npm:lib@2.0.0'],url:resolved},'block']]) {
    const report = await reviewWithRegistries({...opts,publicPackages:{npm:['lib']}, catalog:{'npm:lib@2.0.0':row}});
    assert.equal(report.decision,decision);
  }
  assert.deepEqual(calls,[]);
});

test('direct git requires a complete commit and trusted observation, never a commit date', async () => {
  const sha = 'a'.repeat(40);
  const gitLock = ref => lock({'node_modules/lib':{
    version:'1.0.0',resolved:'git+ssh://git@git.example.invalid/team/lib.git#'+ref}});
  const route = {'npm:lib':{kind:'git',repo:'git.example.invalid/team/lib',commits:[sha]}};
  const base = {before:lock(),catalog:{},now};
  assert.equal(review({...base,after:gitLock('main')}).findings[0].rule,'unpinned-git');
  assert.equal(review({...base,after:gitLock(sha)}).decision,'incomplete');
  const {collect} = await import('../src/collect.mjs');
  const privatePackages = await collect(route,{now});
  const result = review({...base,privatePackages,after:gitLock(sha)});
  assert.equal(result.decision,'block');
  assert.equal(result.findings[0].first_observed_at,new Date(now).toISOString());
  assert.equal(result.findings[0].published_at,undefined);
  assert.equal(review({...base,privatePackages,after:gitLock(sha),now:now+72*3600000}).decision,'pass');
});
