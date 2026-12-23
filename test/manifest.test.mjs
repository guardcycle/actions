import test from 'node:test';
import assert from 'node:assert/strict';
import {checkManifest, checkInstalled} from '../src/manifest.mjs';

const npmManifest = {dependencies:{app:'^1.0.0'}, devDependencies:{tool:'3.0.0'}};
const npm = {
  lockfileVersion:3, packages:{
    '':npmManifest,
    'node_modules/app':{version:'1.1.0', dependencies:{lib:'2.0.0'}},
    'node_modules/lib':{version:'2.0.0', resolved:'https://registry.example.invalid/lib.tgz'},
    'node_modules/tool':{version:'3.0.0', dev:true},
  },
};
const composerManifest = {require:{'demo/app':'1.0.0'}, 'require-dev':{'demo/tool':'3.0.0'}};
const composer = {
  packages:[{name:'demo/app', version:'v1.0.0', require:{'demo/lib':'2.0.0'}},
    {name:'demo/lib', version:'2.0.0'}],
  'packages-dev':[{name:'demo/tool',version:'3.0.0'}],
};
const introduced = (ecosystem, after, afterManifest) => checkManifest({
  ecosystem, before:ecosystem === 'npm' ? {lockfileVersion:2, packages:{'':{}}} : {packages:[], 'packages-dev':[]},
  beforeManifest:{}, after, afterManifest,
});

test('npm and Composer attribute direct, transitive and development additions', () => {
  for (const result of [introduced('npm', npm, npmManifest), introduced('composer', composer, composerManifest)]) {
    assert.equal(result.checked, 3);
    assert.deepEqual(result.findings.map(row => [row.scope, row.phase, row.decision, row.changes]),
      [['direct','runtime','pass',['added']], ['transitive','runtime','pass',['added']], ['direct','dev','pass',['added']]]);
  }
});

test('a same-version origin change and new install hook remain visible without leaking the URL', () => {
  const after = structuredClone(npm);
  const lib = after.packages['node_modules/lib'];
  lib.resolved = 'https://token@other.example.invalid/lib.tgz';
  lib.hasInstallScript = true;
  const result = checkManifest({ecosystem:'npm', before:npm, after, beforeManifest:npmManifest, afterManifest:npmManifest});
  assert.equal(result.findings.length, 1);
  const [risk] = result.findings;
  assert.equal(risk.component, 'npm:lib@2.0.0');
  assert.equal(risk.decision, 'block');
  assert.deepEqual(risk.changes, ['origin', 'install']);
  assert.doesNotMatch(JSON.stringify(result), /token|example\.invalid/);
});

test('a newly added plugin still blocks under an unsupported constraint', () => {
  const after = structuredClone(composer);
  after.packages[0].type = 'composer-plugin';
  const result = introduced('composer', after, {...composerManifest, require:{'demo/app':'dev-main'}});
  const plugin = result.findings.find(row => row.component === 'composer:demo/app@v1.0.0');
  assert.equal(plugin.decision, 'block');
  assert.equal(plugin.evidence_decision, 'incomplete');
  assert.deepEqual(plugin.changes, ['added','install']);
});

test('a manifest-only edit cannot silently approve a missing or inconsistent resolution', () => {
  for (const [ecosystem, lock, manifest, changed] of [
    ['npm',npm,npmManifest,{...npmManifest, dependencies:{app:'^1.1.0'}}],
    ['composer',composer,composerManifest,{...composerManifest, require:{'demo/app':'2.0.0'}}],
    ['composer',composer,composerManifest,{...composerManifest, require:{'demo/absent':'1.0.0'}}],
  ]) {
    const result = checkManifest({ecosystem,before:lock,after:lock,beforeManifest:manifest,afterManifest:changed});
    assert.ok(result.findings.some(row => row.rule === 'manifest-mismatch' && row.decision === 'block'));
  }
  const unsupported = introduced('composer', composer, {require:{'demo/app':'dev-main'}});
  assert.ok(unsupported.findings.some(row => row.decision === 'incomplete'));
});

// Independently observed package metadata from the synthetic production output.
const bundled = [
  {location:'node_modules/app', name:'app', version:'1.1.0'},
  {location:'node_modules/lib', name:'lib', version:'2.0.0'},
];
const installed = {dev:false, packages:[{name:'demo/app', version:'v1.0.0'}, {name:'demo/lib', version:'2.0.0'}]};

test('production metadata excludes dev dependencies and catches a missing transitive', () => {
  for (const [ecosystem, lock, inventory, partial] of [
    ['npm',npm,bundled,[bundled[0]]],
    ['composer',composer,installed,{packages:[installed.packages[0]]}],
  ]) {
    const clean = checkInstalled({ecosystem, lock, installed:inventory});
    assert.equal(clean.schema_version, '1.1');
    assert.equal(clean.decision, 'pass');
    assert.match(clean.summary, /installed-runtime/);
    assert.equal(clean.checked, 2);
    assert.equal(clean.exclusions.length, 1);
    assert.ok(clean.findings.every(row => row.decision === 'pass'));
    const report = checkInstalled({ecosystem, lock, installed:partial});
    assert.equal(report.decision, 'block');
    assert.notEqual(report.subject.digest, clean.subject.digest);
    assert.equal(report.policy.digest, clean.policy.digest);
    assert.ok(report.findings.some(row => row.component.endsWith('lib@2.0.0') &&
      row.decision === 'block' && row.rule === 'installed-missing'));
  }
});

test('a different release, development tool and unexpected production package all block', () => {
  const packages = [{name:'demo/app',version:'1.0.1'}, {name:'demo/lib',version:'2.0.0'},
    {name:'demo/tool',version:'3.0.0'}, {name:'demo/extra', version:'4.0.0'}];
  const result = checkInstalled({ecosystem:'composer', lock:composer, installed:{packages}});
  const risks = result.findings.filter(row => row.decision === 'block');
  assert.deepEqual(risks.map(row => row.rule), ['installed-version','installed-dev','installed-extra']);
});

test('a stripped bundle or ambiguous metadata gives incomplete coverage', () => {
  for (const inventory of [undefined, [], {}, [bundled[0], bundled[0]], [{name:'app'}]]) {
    const result = checkInstalled({ecosystem:'npm', lock:npm, installed:inventory});
    assert.equal(result.coverage, 'incomplete');
    assert.equal(result.findings[0].rule, 'installed-unavailable');
    assert.equal(result.findings[0].decision, 'incomplete');
  }
});
