import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewWithRegistries as review} from '../src/review.mjs';

const now = Date.parse('2026-03-10T12:00:00Z');
const old = '2026-03-07T12:00:00Z';
const fresh = '2026-03-10T10:00:00Z';
const name = '@demo/public';
const integrity = 'sha512-' + Buffer.alloc(64, 4).toString('base64');
const resolved = 'https://registry.npmjs.org/@demo/public/-/public-1.0.0.tgz';
const pkg = {version:'1.0.0', resolved, integrity};
const npmLock = (deps = {}) => ({lockfileVersion:3,packages:{'':{}, ...deps}});
const npm = {before:npmLock(),after:npmLock({['node_modules/'+name]:pkg}),
  now,catalog:{},publicPackages:{npm:[name]}};
const npmDoc = () => ({name, time:{created:old, '1.0.0':fresh},
  versions:{'1.0.0':{name,version:'1.0.0',dist:{tarball:resolved,integrity}}}});

const reference = 'a'.repeat(40);
const tool = {name:'demo/tool',version:'v2.0.0', time:old,
  source:{type:'git',url:'https://source.example.invalid/tool.git',reference},
  dist:{type:'zip',url:'https://dist.example.invalid/tool.zip',reference,shasum:''}};
const composerLock = (...packages) => ({packages,'packages-dev':[]});
const composer = {before:composerLock(),after:composerLock(tool),now,catalog:{},
  publicPackages:{composer:['demo/tool']}};
const p2 = (changes = {}) => ({minified:'composer/2.0',packages:{'demo/tool':[
  {...tool,version:'v2.0.1','published-time':old},
  {version:'v2.0.0','published-time':'2026-03-10T10:00:00+00:00',...changes},
]}});

function transport(body, calls = []) {
  return async (url, options) => {
    calls.push({url:String(url),options});
    return Response.json(body);
  };
}

test('npm sends only the exact approved name, once across versions and nested paths', async () => {
  const calls = [];
  const doc = npmDoc();
  doc.time['2.0.0'] = old;
  const tarball = resolved.replace('1.0.0','2.0.0');
  doc.versions['2.0.0'] = {name,version:'2.0.0',dist:{tarball,integrity}};
  const unchanged = {'node_modules/unchanged':{...pkg,resolved:'https://registry.npmjs.org/unchanged/-/u.tgz'}};
  const after = npmLock({...unchanged, ['node_modules/'+name]:pkg,
    ['node_modules/secret/node_modules/'+name]:{...pkg,version:'2.0.0',resolved:tarball},
    'node_modules/secret':{...pkg,resolved:'https://registry.npmjs.org/secret/-/secret-1.0.0.tgz'},
    'node_modules/@demo/private':{...pkg,resolved:'https://registry.npmjs.org/@demo/private/-/s.tgz'},
    'node_modules/@internal/secret':{...pkg,resolved:'https://token@private.invalid/secret'}});
  const result = await review({...npm, before:npmLock(unchanged), after,
    publicPackages:{npm:[name,'unchanged']},fetchImpl:transport(doc,calls)});
  assert.equal(result.coverage,'incomplete');
  assert.equal(result.decision,'block');
  assert.deepEqual(result.findings.map(f=>f.decision),['block','pass','incomplete','incomplete','incomplete']);
  assert.equal(result.findings[0].remaining_seconds,252000);
  assert.equal(result.findings[0].evidence_source,'npm');
  assert.deepEqual(calls.map(c=>c.url),['https://registry.npmjs.org/@demo%2Fpublic']);
  const opts = calls[0].options;
  assert.equal(opts.redirect,'error');
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.referrerPolicy,'no-referrer');
  assert.ok(opts.signal instanceof AbortSignal);
  assert.equal(opts.body,undefined);
  assert.doesNotMatch(JSON.stringify(calls),/private|secret|internal|token|authorization|1\.0\.0/i);
});

test('reject the entire malformed policy before making any request', async () => {
  const calls = [];
  for (const publicPackages of [null, [], {npm:[name,'*']}, {npm:[name,'@demo/*']},
    {npm:[name,'../x']}, {npm:[name],composer:['vendor/..']}, {npm:[name],other:[]},
    {npm:[name,'https://private.invalid']}, {npm:[name],composer:'vendor/tool'}]) {
    const report = await review({...npm, publicPackages,fetchImpl:transport(npmDoc(),calls)});
    assert.equal(report.decision,'incomplete');
    assert.equal(report.findings[0].rule,'invalid-public-policy');
  }
  for (const override of [{hours:0},{after:{}},{before:npm.after},{after: npmLock({
    ['node_modules/'+name]:{...pkg,resolved:'https://registry.npmjs.org.private.invalid/pkg'}})}]) {
    await review({...npm,...override,fetchImpl:transport(npmDoc(),calls)});
  }
  assert.deepEqual(calls,[]);
});

test('npm metadata must bind the exact version, tarball, integrity and time', async () => {
  for (const [change, decision] of [
    [d=>{delete d.time['1.0.0'];},'incomplete'],
    [d=>{d.time['1.0.0']='2030-01-01T00:00:00Z';},'incomplete'],
    [d=>{d.name='other';},'incomplete'],
    [d=>{d.versions['1.0.0'].name='other';},'incomplete'],
    [d=>{d.versions['1.0.0'].version='2.0.0';},'incomplete'],
    [d=>{d.versions['1.0.0'].dist.integrity+='x';},'block'],
    [d=>{d.versions['1.0.0'].dist.tarball+='x';},'block'],
  ]) {
    const doc = npmDoc();
    change(doc);
    const report = await review({...npm,fetchImpl:transport(doc)});
    assert.equal(report.decision,decision);
    if (decision==='block') assert.equal(report.findings[0].rule,'artifact-mismatch');
  }
});

test('Packagist P2 expands deltas and uses publication, never source time or unlisted names', async () => {
  const calls = [];
  const after = composerLock(tool,{...tool,name:'demo/confidential'});
  const report = await review({...composer,after,fetchImpl:transport(p2(),calls)});
  assert.deepEqual(calls.map(c=>c.url),['https://repo.packagist.org/p2/demo/tool.json']);
  assert.doesNotMatch(JSON.stringify(calls),/confidential|source\.example|dist\.example/);
  const [approved,other] = report.findings;
  assert.equal(approved.evidence_source,'packagist');
  assert.equal(approved.remaining_seconds,252000);
  assert.equal(approved.published_at,fresh);
  assert.equal(approved.decision,'block');
  assert.equal(other.rule,'missing-evidence');
  assert.equal(report.coverage,'incomplete');
});

test('a null P2 source permits only an exact distribution without a source fallback', async () => {
  const {source,...archive} = tool;
  const run = entry => review({...composer,after:composerLock(entry),fetchImpl:transport(p2({source:null}))});
  const result = await run(archive);
  assert.equal(result.coverage,'complete');
  assert.equal(result.findings[0].rule,'minimum-release-age');
  assert.equal(result.findings[0].remaining_seconds,252000);
  assert.equal((await run(tool)).decision,'incomplete');
  const changed = {...archive,dist:{...archive.dist,reference:'b'.repeat(40)}};
  assert.equal((await run(changed)).findings[0].rule,'artifact-mismatch');
});

test('P2 respects removed fields, exact tag, source, dist and missing publication', async () => {
  for (const [doc,decision] of [
    [p2({'published-time':'__unset'}),'incomplete'],[p2({version:'2.0.0'}),'incomplete'],
    [p2({'published-time':'2026-02-31T12:00:00+00:00'}),'incomplete'],
    [p2({source:'__unset'}),'incomplete'],[p2({dist:'__unset'}),'incomplete'],
    [{...p2(),minified:'unknown'},'incomplete'],
    [{packages:{'demo/tool':[tool]}},'incomplete'],
    [p2({name:'other/pkg'}),'incomplete'],
    [p2({source:{...tool.source,reference:'b'.repeat(40)}}),'block'],
    [p2({dist:{...tool.dist,url:'https://other.invalid/file'}}),'block'],
    [p2({'published-time':old}),'pass'],
  ]) {
    const report = await review({...composer,fetchImpl:transport(doc)});
    assert.equal(report.decision,decision);
    if (decision==='block') assert.equal(report.findings[0].rule,'artifact-mismatch');
  }
});

test('transport failures never pass, retry elsewhere or echo response details', async () => {
  for (const response of [
    () => { throw Error('private-error'); }, () => new Response('private-error',{status:429}),
    () => new Response('private-error',{status:404}), () => new Response('private-error'),
    () => Response.redirect('https://private-error.invalid/'), () => new Response('x'.repeat(8*1024*1024+1)),
  ]) {
    let calls = 0;
    const report = await review({...npm,fetchImpl:()=>{calls++;return response();}});
    assert.equal(calls,1);
    assert.equal(report.decision,'incomplete');
    assert.equal(report.findings[0].rule,'registry-unavailable');
    assert.doesNotMatch(JSON.stringify(report),/private-error/);
  }
});

test('each review has a bounded request budget', async () => {
  const names = Array.from({length:35},(_,i)=>'demo/pkg'+i);
  const after = composerLock(...names.map(name=>({...tool,name})));
  const calls = [];
  const result = await review({...composer,after,publicPackages:{composer:names},fetchImpl:transport({},calls)});
  assert.equal(result.decision,'incomplete');
  assert.equal(calls.length,32);
  assert.equal(result.findings.filter(f=>f.rule==='registry-limit').length,3);
});
