import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';

const entry = fileURLToPath(new URL('../src/entry.mjs',import.meta.url));
const cli = fileURLToPath(new URL('../src/cli.mjs',import.meta.url));

test('base policy survives head edits, a second lock, independent fixes and a merge group', async t => {
  const cwd = mkdtempSync(join(tmpdir(),'review-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const write = (path,value) => {
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    writeFileSync(join(cwd,path),typeof value === 'string' ? value : JSON.stringify(value));
  };
  const commit = () => {
    git('add','--all');
    git('-c','user.name=Tests','-c','user.email=test@example.invalid','commit','-qm','sample');
    return git('rev-parse','HEAD');
  };
  const repository = 'demo/service';
  git('init','-q');
  const lock = 'web/package-lock.json';
  const empty = {lockfileVersion:3,packages:{'':{}}};
  const url = 'https://registry.example.invalid/demo';
  const integrity = 'sha512-'+Buffer.alloc(64,2).toString('base64');
  const app = {version:'1.0.0',resolved:url,integrity,dependencies:{leaf:'1'}};
  const workflow = pin => write('.github/workflows/test.yml',
    'on: pull_request\npermissions: {}\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: demo/action@'+pin);
  // The consumer keeps its own native audit. Its commands are inert workflow data.
  const auditPath = '.github/workflows/audit.yml';
  const audit = 'on: pull_request\npermissions: {}\njobs:\n  audit:\n    runs-on: ubuntu-24.04\n' +
    '    steps:\n      - run: composer audit --locked --no-plugins --no-scripts\n';
  write(auditPath,audit);
  const pin = '3'.repeat(40);
  const plan = {locks:[lock,'api/composer.lock'],manifests:{[lock]:'web/package.json'},hours:72,
    ci:{required:['.github/workflows/test.yml',auditPath],external:{['demo/action@'+pin]:'runs:\n  using: node24\n  main: index.js'}},
    sources:{paths:['app.js']},requires_private_build:true};
  write('.guardcycle/review.json',plan);
  const old = new Date(Date.now()-96*3600000).toISOString();
  write('.guardcycle/releases.json',{'npm:app@1.0.0':{url,integrity,publishedAt:old},
    'composer:demo/api@1.0.0':{url,integrity:pin,publishedAt:old},
    'npm:leaf@1':{url,integrity,publishedAt:new Date().toISOString()},
    'npm:leaf@2':{url,integrity,publishedAt:old}});
  write('api/composer.lock',{packages:[],'packages-dev':[]});
  write('web/package.json',{});
  write(lock,empty);
  write('app.js','const x = 1;');
  workflow(pin);
  const base = commit();
  const run = (head,status) => {
    const proc = spawnSync(process.execPath,[cli,'--change',repository,base,head],{cwd,encoding:'utf8'});
    assert.equal(proc.status,status,proc.stderr || proc.stdout);
    return JSON.parse(proc.stdout);
  };
  const root = {dependencies:{app:'1.0.0'}};
  write('api/composer.lock',{packages:[{name:'demo/api',version:'1.0.0',dist:{url,reference:pin}}],'packages-dev':[]});
  write('web/package.json',root);
  const candidate = version => write(lock,{lockfileVersion:3,packages:{'':root,
    'node_modules/app':{...app,dependencies:{leaf:version}},
    'node_modules/leaf':{version,resolved:url,integrity}}});
  candidate('1');
  workflow('v1');
  write('.guardcycle/review.json',{locks:['api/composer.lock'],hours:1});
  const first = commit();
  const both = run(first,1);
  assert.ok(both.findings.some(f => f.path === lock && f.scope === 'transitive' && f.decision === 'block'));
  assert.ok(both.findings.some(f => f.rule === 'ci-mutable-reference'));
  assert.equal(both.reviews.length,2);
  assert.ok(both.findings.some(f => f.path === 'api/composer.lock' && f.decision === 'pass'));
  assert.ok(both.controls.some(r => r.control === 'manifest-review' && r.subject.path === lock));
  candidate('2');
  const remaining = run(commit(),1);
  assert.deepEqual(remaining.findings.filter(f => f.decision === 'block').map(f => f.rule),['ci-mutable-reference']);
  workflow(pin);
  const head = commit();
  write('app.js','eval(ignored)');
  const passed = run(head,0);
  assert.equal(passed.subject.head,head);
  assert.equal(readFileSync(join(cwd,auditPath),'utf8'),audit);
  git('mv',auditPath,'disabled.txt');
  const removed = run(commit(),1);
  assert.ok(removed.findings.some(f => f.path === auditPath && f.rule === 'ci-required-removed'));
  git('mv','disabled.txt',auditPath);
  const {checkAdmission} = await import('../src/promotion.mjs');
  const expected = {subject:{kind:'pull_request',repository,base,head,path:'.guardcycle/review.json'},
    policyDigest:passed.policy.digest,check:'review',app:'trusted-ci'};
  const receipt = {repository,revision:head,app:'trusted-ci',check:'review',required:true,conclusion:'success'};
  assert.equal(checkAdmission(passed,expected,receipt).decision,'pass');
  for (const change of [{required:false},{revision:first},{app:'another-app'},{conclusion:'skipped'}]) {
    assert.notEqual(checkAdmission(passed,expected,{...receipt,...change}).decision,'pass');
  }
  assert.equal(checkAdmission(passed,expected,null).decision,'incomplete');
  const env = {PATH:process.env.PATH,GITHUB_REPOSITORY:repository,INPUT_LOCKFILE:lock,
    INPUT_CATALOG:'.guardcycle/releases.json',GITHUB_EVENT_PATH:join(cwd,'event'),GITHUB_STEP_SUMMARY:join(cwd,'summary')};
  function event(name,data,status) {
    write('event',data);
    write('summary','');
    const proc = spawnSync(process.execPath,[entry],{cwd,env:{...env,GITHUB_EVENT_NAME:name},encoding:'utf8'});
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY,'utf8');
    assert.equal(proc.status,status,proc.stderr || summary);
    return summary;
  }
  for (const login of ['contributor','dependabot[bot]']) {
    const pr = {base:{sha:base},head:{sha:first},user:{login}};
    assert.match(event('pull_request',{pull_request:pr},1),/ci-mutable-reference/);
    pr.head = {sha:head,repo:{fork:true}};
    assert.match(event('pull_request',{pull_request:pr},2),/private-build-unavailable/);
  }
  const summary = event('merge_group',{merge_group:{base_sha:base,head_sha:head}},0);
  assert.ok(summary.includes(head));
  env['INPUT_MINIMUM-HOURS'] = '168';
  const stricter = event('merge_group',{merge_group:{base_sha:base,head_sha:head}},1);
  assert.match(stricter,/npm:app@1.0.0. block · minimum-release-age/);
  assert.match(stricter,/composer:demo\/api@1.0.0. block · minimum-release-age/);
  delete env['INPUT_MINIMUM-HOURS'];

  write('app.js','const x = 1;');
  write('api/composer.lock',{packages:[{name:'demo/api',version:'1.0.0',
    dist:{url:'https://other.example.invalid/demo',reference:pin}}],'packages-dev':[]});
  const update = {base:{sha:base},head:{sha:commit()},user:{login:'dependabot[bot]'},labels:[{name:'security'}]};
  assert.match(event('pull_request',{pull_request:update},1),/artifact-mismatch/);

  env.INPUT_CATALOG = '.guardcycle/missing.json';
  const partial = event('pull_request',{pull_request:{base:{sha:base},head:{sha:first}}},1);
  assert.match(partial,/ci-mutable-reference/);
  assert.match(partial,/Coverage: incomplete/);
});
