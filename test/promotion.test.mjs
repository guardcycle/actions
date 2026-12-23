import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {digest} from '../src/report.mjs';

const build = {repository:'demo/app',revision:'a'.repeat(40),platform:'linux/arm64',digest:digest('image')};
const metadata = {digest:build.digest,scanner:'trivy',version:'0.77.0',database:'example.invalid/db@'+digest('db'),
  updated_at:'2026-03-10T00:00:00Z',scanned_at:'2026-03-10T01:00:00Z'};
const now = Date.parse('2026-03-10T02:00:00Z');
const packages = [{Name:'demo',Version:'1.0'}];
const sbom = {bomFormat:'CycloneDX',specVersion:'1.6',components:[{name:'demo',version:'1.0'}]};
const report = {SchemaVersion:2,Results:[{Type:'alpine',Packages:packages}]};
const inputs = {build,metadata,direct:report,replay:report,sbom,now};

test('a stale database, missing inventory or incompatible SBOM cannot establish a clean scan', async () => {
  const {scanReport} = await import('../src/scan.mjs');
  assert.equal(scanReport(inputs).decision,'pass');
  for (const change of [{now:now+8*86400000},{sbom:{...sbom,components:[]}},
    {replay:{SchemaVersion:2,Results:[{}]}},
    {replay:{SchemaVersion:2,Results:[{Type:'alpine',Packages:[{Name:'other',Version:'1.0'}]}]}},
    {sbom:{...sbom,bomFormat:'unknown'}},{direct:{SchemaVersion:2,Results:[]}},
    {metadata:{...metadata,digest:digest('other')}}]) {
    assert.equal(scanReport({...inputs,...change}).decision,'incomplete');
  }
  const bad = {SchemaVersion:2,Results:[{Type:'alpine',Packages:packages,Vulnerabilities:[
    {VulnerabilityID:'DEMO-1',PkgName:'demo',InstalledVersion:'1.0',FixedVersion:'1.1',Severity:'CRITICAL'}]}]};
  const mixed = scanReport({...inputs,direct:bad});
  assert.equal(mixed.decision,'block');
  assert.equal(mixed.coverage,'incomplete');
  assert.ok(mixed.findings.some(f => f.fixed_version === '1.1'));
});

test('CycloneDX can reorder repeated DiffID properties but cannot change the image or drop a layer', async () => {
  const {scanReport} = await import('../src/scan.mjs');
  const config_digest = digest('config'), artifact_digest = digest('artifact'), parent = digest('parent');
  const image = (DiffIDs,ImageID=config_digest) => ({...report,Metadata:{ImageID,DiffIDs}});
  const direct = image([parent,parent,artifact_digest]);
  const replay = image([artifact_digest,parent,parent]);
  const check = changes => scanReport({...inputs,build:{...build,config_digest,artifact_digest},direct,replay,...changes});
  assert.equal(check({}).decision,'pass');
  for (const change of [{replay:image([parent,artifact_digest])},{replay:image([parent,artifact_digest,artifact_digest])},
    {replay:image(direct.Metadata.DiffIDs,digest('other'))},{direct:replay}]) {
    assert.equal(check(change).coverage,'incomplete');
  }
});

test('release signature binds the admitted build and SBOM to an independently authorized producer', async () => {
  const {signRelease,verifyRelease} = await import('../src/promotion.mjs');
  const {publicKey,privateKey} = generateKeyPairSync('ed25519');
  const expectation = {producer:'builder',build,origin:'trusted-build',policy_digest:digest('policy'),
    sbom_digest:digest(sbom),review_digest:digest('review'),scan_digest:digest(report)};
  const signed = signRelease(expectation,privateKey);
  const check = (expected, key=publicKey, envelope=signed) => verifyRelease(envelope,expected,key);
  assert.equal(check(expectation).decision,'pass');
  for (const change of [{producer:'other'},{build:{...build,digest:digest('other')}},
    {sbom_digest:digest('changed')},{policy_digest:digest('weaker')},{origin:'pull_request'}]) {
    assert.equal(check({...expectation,...change}).decision,'block');
  }
  assert.equal(check(expectation,generateKeyPairSync('ed25519').publicKey).decision,'block');
  assert.equal(check(expectation,publicKey,{...signed,signature:'invalid'}).decision,'block');
  assert.throws(() => signRelease({...expectation,origin:'pull_request'},privateKey));
});
