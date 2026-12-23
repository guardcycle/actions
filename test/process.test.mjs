import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync, execFileSync} from 'node:child_process';

const entry = fileURLToPath(new URL('../src/entry.mjs', import.meta.url));
const standalone = fileURLToPath(new URL('../dependency-cooldown/index.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const url = 'https://registry.example.invalid/demo';
const integrity = 'sha512-' + Buffer.alloc(64, 4).toString('base64');
const before = {lockfileVersion:3,packages:{'':{}}};
const after = {lockfileVersion:3,packages:{'':{},'node_modules/demo':{version:'1.0.0',resolved:url,integrity}}};
const evidence = publishedAt => ({'npm:demo@1.0.0':{url,integrity,publishedAt}});
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'guardcycle-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

function invoke(cwd, script, args = [], env = {}) {
  const run = spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8',env:{PATH:process.env.PATH,...env}});
  assert.equal(run.stderr,'');
  return run;
}

test('offline CLI returns JSON and distinct exit codes without leaking an unreadable path', t => {
  const cwd = temp(t);
  const files = ['old','new','evidence'];
  for (const [status, cat] of [[0,evidence('2020-01-01T00:00:00Z')],[1,evidence(new Date().toISOString())],[2,{}]]) {
    [before,after,cat].forEach((value,i) => writeFileSync(join(cwd,files[i]),JSON.stringify(value)));
    const run = invoke(cwd,cli,files);
    assert.equal(run.status,status);
    assert.equal(JSON.parse(run.stdout).decision,['pass','block','incomplete'][status]);
  }
  const bad = invoke(cwd,cli,['secret-path','new','evidence']);
  assert.equal(bad.status,2);
  assert.doesNotMatch(bad.stdout,/secret-path/);
  assert.match(JSON.parse(bad.stdout).summary,/unreadable-input/);
});

test('PR outputs match the CLI for pass, block, incomplete and a block with missing evidence', t => {
  const cwd = temp(t);
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const write = (p,value) => writeFileSync(join(cwd,p),JSON.stringify(value));
  git('init','--quiet');
  const commit = () => {
    git('add','--','lock','catalog');
    git('-c','user.name=Tests','-c','user.email=test@example.invalid','commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  write('old',before);
  for (const [status, cat, mixed] of [[0,evidence('2020-01-01T00:00:00Z')],
    [1,evidence(new Date().toISOString())],[2,{}],[1,evidence(new Date().toISOString()),true]]) {
    const candidate = structuredClone(after);
    if (mixed) candidate.packages['node_modules/unknown'] = candidate.packages['node_modules/demo'];
    write('lock',before);
    write('catalog',cat);
    const base = commit();
    write('lock',candidate);
    write('catalog',{});
    const head = commit();
    write('trusted',cat);
    const local = invoke(cwd,cli,['old','lock','trusted']);
    assert.equal(local.status,status);
    const report = JSON.parse(local.stdout);
    assert.equal(report.coverage,status === 2 || mixed ? 'incomplete':'complete');
    write('lock',before);
    for (const login of ['contributor','dependabot[bot]']) {
      write('event',{pull_request:{base:{sha:base},head:{sha:head},user:{login}}});
      const env = {GITHUB_EVENT_NAME:'pull_request', GITHUB_EVENT_PATH:join(cwd,'event'),
        GITHUB_REPOSITORY:'demo/service', GITHUB_OUTPUT:join(cwd,'outputs'),
        GITHUB_STEP_SUMMARY:join(cwd,'summary'), INPUT_LOCKFILE:'lock',INPUT_CATALOG:'catalog'};
      writeFileSync(env.GITHUB_OUTPUT,'');
      writeFileSync(env.GITHUB_STEP_SUMMARY,'');
      assert.equal(invoke(cwd,entry,[],env).status,status);
      assert.deepEqual(readFileSync(env.GITHUB_OUTPUT,'utf8').trim().split('\n').sort(),
        ['checked='+report.checked,'coverage='+report.coverage,'decision='+report.decision]);
      const summary = readFileSync(env.GITHUB_STEP_SUMMARY,'utf8');
      assert.ok(summary.includes(head));
      assert.ok(summary.includes(report.next_action));
      assert.match(summary,/npm:demo@1.0.0/);
      if (mixed) assert.match(summary,/missing-evidence/);
    }
  }
});

test('GitHub action reads the catalog from the event base and lock from event head, ignoring checkout files', t => {
  const cwd = temp(t);
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const write = (p,value) => writeFileSync(join(cwd,p),JSON.stringify(value));
  git('init','--quiet');
  const commit = () => {
    git('add','--all');
    git('-c','user.name=Tests','-c','user.email=test@example.invalid','commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  write('package-lock.json',before);
  write('trusted.json',evidence(new Date().toISOString()));
  const base = commit();
  write('package-lock.json',after);
  write('trusted.json',evidence('2020-01-01T00:00:00Z'));
  const head = commit();
  write('package-lock.json',before);
  const env = {
    GITHUB_EVENT_NAME:'pull_request', GITHUB_EVENT_PATH:join(cwd,'event'),
    GITHUB_OUTPUT:join(cwd,'output'), GITHUB_STEP_SUMMARY:join(cwd,'summary'),
    INPUT_CATALOG:'trusted.json', INPUT_LOCKFILE:'package-lock.json',
  };
  const event = (sha, user = 'dependabot[bot]') => write('event',{
    pull_request:{base:{sha:base},head:{sha},user:{login:user}}});
  event(head);
  const first = invoke(cwd, entry, [], env);
  assert.equal(first.status,1);
  assert.match(readFileSync(env.GITHUB_OUTPUT,'utf8'),/^decision=block$/m);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY,'utf8'),/npm:demo@1.0.0/);
  event(head, 'contributor');
  assert.equal(invoke(cwd,entry,[],env).status,1);
  for (const change of [{GITHUB_EVENT_NAME:'pull_request_target'},{INPUT_CATALOG:'../trusted.json'},
    {INPUT_LOCKFILE:'missing.json'},{'INPUT_MINIMUM-HOURS':'0'}]) {
    assert.equal(invoke(cwd,entry,[],{...env,...change}).status,2);
  }
  event('HEAD');
  assert.equal(invoke(cwd,entry,[],env).status,2);
  unlinkSync(join(cwd,'package-lock.json'));
  symlinkSync('trusted.json',join(cwd,'package-lock.json'));
  event(commit());
  assert.equal(invoke(cwd,entry,[],env).status,2);
});

test('standalone action uses caller evidence and writes only controlled outputs', t => {
  const cwd = temp(t);
  const out = join(cwd,'outputs');
  const summary = join(cwd,'summary');
  const run = value => invoke(cwd,standalone,[],{GITHUB_OUTPUT:out,GITHUB_STEP_SUMMARY:summary,'INPUT_PUBLISHED-AT':value});
  assert.equal(run('2020-01-01T00:00:00Z').status,0);
  assert.equal(run(new Date().toISOString()).status,1);
  assert.equal(run('bad\nother=secret').status,2);
  const outputs = readFileSync(out,'utf8');
  assert.match(outputs,/eligible-at=2020-01-04T00:00:00.000Z/);
  assert.doesNotMatch(outputs,/other=secret/);
  assert.match(readFileSync(summary,'utf8'),/Next action/);
  assert.doesNotMatch(readFileSync(summary,'utf8'),/other=secret/);
});

test('only a base policy can opt names in, even on a Dependabot PR', t => {
  const cwd = temp(t);
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const write = (p,value) => writeFileSync(join(cwd,p),JSON.stringify(value));
  git('init','--quiet');
  const commit = () => {
    git('add','--all');
    git('-c','user.name=Tests','-c','user.email=test@example.invalid','commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  const path = '.guardcycle/public-packages.json';
  mkdirSync(join(cwd,'.guardcycle'));
  const resolved = 'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz';
  const candidate = {lockfileVersion:3,packages:{'':{},
    'node_modules/demo':{version:'1.0.0',resolved,integrity},
    'node_modules/private':{version:'1.0.0',resolved:'https://registry.npmjs.org/private/-/p.tgz',integrity}}};
  write('package-lock.json',before);
  write('cat.json',{});
  write(path,{npm:['demo']});
  const base = commit();
  write('package-lock.json',candidate);
  write(path,{npm:['private']});
  const head = commit();
  write('event',{pull_request:{base:{sha:base},head:{sha:head},user:{login:'dependabot[bot]'}}});
  const mock = {name:'demo',versions:{'1.0.0':{name:'demo',version:'1.0.0',dist:{tarball:resolved,integrity}}},
    time:{'1.0.0':'2020-01-01T00:00:00Z'}};
  writeFileSync(join(cwd,'mock.mjs'),`
    import {appendFileSync} from 'node:fs';
    globalThis.fetch = async url => {
      appendFileSync('calls',String(url)+'\\n');
      return Response.json(${JSON.stringify(mock)});
    };
  `);
  const env = {GITHUB_EVENT_NAME:'pull_request', GITHUB_EVENT_PATH:join(cwd,'event'),
    INPUT_CATALOG:'cat.json', INPUT_LOCKFILE:'package-lock.json',NODE_OPTIONS:'--import=./mock.mjs'};
  const calls = () => readFileSync(join(cwd,'calls'),'utf8');
  writeFileSync(join(cwd,'calls'),'');
  for (const value of ['false','yes']) {
    assert.equal(invoke(cwd,entry,[],{...env,'INPUT_PUBLIC-LOOKUP':value}).status,2);
    assert.equal(calls(),'');
  }
  const summary = join(cwd,'summary');
  const run = invoke(cwd,entry,[],{...env,'INPUT_PUBLIC-LOOKUP':'true',GITHUB_STEP_SUMMARY:summary});
  assert.equal(run.status,2);
  assert.match(readFileSync(summary,'utf8'),/npm:demo@1.0.0. pass/);
  assert.equal(calls(),'https://registry.npmjs.org/demo\n');
  write('before',before);
  write('policy',{npm:['demo']});
  delete candidate.packages['node_modules/private'];
  write('after',candidate);
  const result = invoke(cwd,cli,['before','after','cat.json','--public-policy','policy'],env);
  assert.equal(result.status,0);
  assert.equal(JSON.parse(result.stdout).findings[0].evidence_source,'npm');
  assert.equal(calls(),'https://registry.npmjs.org/demo\n'.repeat(2));
});
