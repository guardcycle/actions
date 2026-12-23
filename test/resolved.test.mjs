import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {checkResolved} from '../src/resolved.mjs';

// Build archives independently from the resolution inputs. No build tool or installer runs.
function zip(entries) {
  return execFileSync('/usr/bin/python3', ['-I', '-S', '-c', String.raw`
import io, json, sys, zipfile
out = io.BytesIO()
with zipfile.ZipFile(out, 'w') as archive:
    for path, body in json.load(sys.stdin).items():
        archive.writestr(zipfile.ZipInfo(path), body)
sys.stdout.buffer.write(out.getvalue())
`], {input: JSON.stringify(entries), env: {}});
}

function expectFinding(input, rule, decision) {
  const {findings} = checkResolved(input);
  assert.ok(findings.some(row => row.rule === rule && row.decision === decision), JSON.stringify(findings));
  assert.doesNotMatch(JSON.stringify(findings), /private|token|example\.invalid/);
}

const root = {groupId:'demo', artifactId:'app', version:'1', type:'jar', scope:''};
const child = {...root, artifactId:'core', scope:'compile'};
const nested = {...root, artifactId:'private', scope:'runtime'};
const tree = JSON.stringify({...root, children:[{...child, children:[nested]}]});
const jar = zip({
  'META-INF/MANIFEST.MF':'Manifest-Version: 1.0\n',
  'META-INF/maven/demo/app/pom.properties':'groupId=demo\nartifactId=app\nversion=1',
  'META-INF/maven/demo/core/pom.properties':'groupId=demo\nartifactId=core\nversion=1',
  'META-INF/maven/demo/private/pom.properties':'groupId=demo\nartifactId=private\nversion=1',
});

test('Maven compares transitive entries against the shaded JAR in both directions', () => {
  const input = {ecosystem:'maven', tree, jar};
  const clean = checkResolved(input);
  assert.equal(clean.schema_version, '1.1');
  assert.equal(clean.subject.digest, 'sha256:' + hash(jar));
  assert.equal(clean.decision, 'pass');
  assert.match(clean.summary, /maven-packaged/);
  assert.doesNotMatch(JSON.stringify(clean), /private/);
  assert.equal(clean.checked, 3);
  assert.ok(clean.findings.every(row => row.decision === 'pass'));
  expectFinding({...input, tree:JSON.stringify({...root, children:[child]})}, 'maven-unlisted', 'block');
  const extra = {...nested, artifactId:'other'};
  expectFinding({...input, tree:JSON.stringify({...root, children:[child, nested, extra]})}, 'maven-not-packaged', 'block');
});

test('a POM alone or unreadable JAR leaves Maven coverage incomplete', () => {
  expectFinding({ecosystem:'maven', tree:'<project/>', jar}, 'maven-evidence-unavailable', 'incomplete');
  expectFinding({ecosystem:'maven', tree, jar:Buffer.from('private')}, 'maven-evidence-unavailable', 'incomplete');
});

const hash = data => createHash('sha256').update(data).digest('hex');
const gradle = {
  ecosystem:'gradle',
  lock:'# fixture\ndemo:app:1=compileClasspath,runtimeClasspath\nempty=testFixtures',
  verification:'<verification-metadata xmlns="https://schema.gradle.org/dependency-verification">' +
    '<components><component group="demo" name="app" version="1">' +
    '<artifact name="app-1.jar"><sha256 value="' + hash(jar) + '"/></artifact>' +
    '</component></components></verification-metadata>',
  artifacts:{'app-1.jar':jar},
};

test('Gradle compares the verified checksum with the bytes of the locked JAR', () => {
  expectFinding(gradle, 'gradle-checksum', 'pass');
  const artifacts = {'app-1.jar':zip({'changed.txt':'private'})};
  const changed = checkResolved({...gradle, artifacts});
  assert.equal(changed.decision, 'block');
  assert.notEqual(changed.subject.digest, checkResolved(gradle).subject.digest);
  expectFinding({...gradle, artifacts}, 'gradle-checksum', 'block');
  expectFinding({...gradle, artifacts:{...gradle.artifacts, 'private.jar':jar}}, 'gradle-unlisted', 'block');
});

test('Gradle rejects a checksum from another group, missing artifacts and unsupported XML', () => {
  for (const change of [{verification:gradle.verification.replace('demo', 'private')},
    {verification:'<!DOCTYPE verification-metadata>' + gradle.verification},
    {verification:undefined}, {artifacts:{}}, {lock:'empty=runtimeClasspath'}]) {
    expectFinding({...gradle, ...change}, 'gradle-evidence-unavailable', 'incomplete');
  }
});

test('a missing Gradle checksum cannot hide a later mismatch', () => {
  const mixed = {...gradle, lock:'demo:other:1=runtimeClasspath\n' + gradle.lock,
    artifacts:{'app-1.jar':Buffer.from('private')}};
  expectFinding(mixed, 'gradle-evidence-unavailable', 'incomplete');
  expectFinding(mixed, 'gradle-checksum', 'block');
});

const index = 'https://packages.example.invalid/simple';
const tag = 'cp312-cp312-manylinux_2_17_x86_64';
const filename = 'demo_lib-2.0-' + tag + '.whl';
function wheel(name = 'demo-lib', platform = tag) {
  const prefix = 'demo_lib-2.0.dist-info/';
  const entries = {
    'demo_lib/__init__.py':'raise RuntimeError("never import an artifact")',
    [prefix + 'METADATA']:'Metadata-Version: 2.1\nName: ' + name + '\nVersion: 2.0\n',
    [prefix + 'WHEEL']:'Wheel-Version: 1.0\nRoot-Is-Purelib: false\nTag: ' + platform + '\n',
  };
  const records = Object.entries(entries).map(([path, body]) =>
    [path, 'sha256=' + Buffer.from(hash(body), 'hex').toString('base64url'), body.length].join(','));
  entries[prefix + 'RECORD'] = [...records, prefix + 'RECORD,,'].join('\n');
  return zip(entries);
}

function pip(bytes) {
  const requirements = '--index-url ' + index + '\ndemo-lib==2.0 \\\n    --hash=sha256:' + hash(bytes);
  return {ecosystem:'pip', index, tag, requirements, artifacts:{[filename]:bytes}};
}

test('pip compares the trusted index, pinned hash and actual platform wheel', () => {
  const input = pip(wheel());
  const result = checkResolved(input);
  assert.equal(result.subject.platform, tag);
  assert.notEqual(result.policy.digest, checkResolved({...input, index:'https://other.invalid'}).policy.digest);
  assert.ok(result.checked > 0 && result.findings.every(row => row.decision === 'pass'));
  expectFinding({...input, artifacts:{[filename]:wheel('private')}}, 'pip-checksum', 'block');
  for (const bytes of [wheel('private'), wheel('py3-none-any')]) {
    expectFinding(pip(bytes), 'pip-wheel-identity', 'block');
  }
  expectFinding({...input, artifacts:{'private.tar.gz':jar}}, 'pip-unlisted', 'block');
});

test('pip retains an index change alongside missing hashes and conceals the URL', () => {
  const input = {...pip(wheel()), requirements:'--index-url https://token@private.example.invalid/simple\ndemo-lib==2.0'};
  const result = checkResolved(input);
  assert.equal(result.decision, 'block');
  assert.equal(result.coverage, 'incomplete');
  assert.doesNotMatch(JSON.stringify(result), /private|token|example\.invalid/);
  expectFinding(input, 'pip-index', 'block');
  expectFinding(input, 'pip-hash-unavailable', 'incomplete');
  expectFinding(pip(Buffer.from('private')), 'pip-evidence-unavailable', 'incomplete');
  expectFinding({...pip(wheel()), artifacts:{}}, 'pip-evidence-unavailable', 'incomplete');
});
