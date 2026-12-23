import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {record} from './locks.mjs';
import {createReport, digest, policyFor} from './report.mjs';

function requireEvidence(ok) {
  if (!ok) throw new Error('Unsupported or missing evidence');
}

// Only reviewed scripts go in argv. Neither the checkout nor installed site
// packages enter Python's module search path. Never expose parser diagnostics.
function inspect(script, input) {
  requireEvidence(input instanceof Uint8Array && input.length && input.length <= 32 * 1024 * 1024);
  return JSON.parse(execFileSync('/usr/bin/python3', ['-I', '-S', '-c', script], {
    input, env:{}, timeout:5000, maxBuffer:1024 * 1024, stdio:['pipe', 'pipe', 'ignore'],
  }));
}

const archive = String.raw`
import io, json, resource, sys, zipfile
resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    files = z.infolist()
    assert len(files) <= 8192 and len(set(z.namelist())) == len(files)
    if wheel:
        selected = [f for f in files if f.filename.endswith(('.dist-info/METADATA', '.dist-info/WHEEL'))]
        assert all(f.filename.rsplit('/',1)[0] + '/RECORD' in z.NameToInfo for f in selected)
    else:
        selected = [f for f in files if f.filename.endswith('/pom.properties')]
    assert selected and sum(f.file_size for f in selected) <= 512 * 1024
    print(json.dumps({f.filename:z.read(f).decode() for f in selected}))
`;

function coordinate({groupId, artifactId, version}) {
  const parts = [groupId, artifactId, version];
  requireEvidence(parts.every(part => typeof part === 'string' && /^[\w.-]+$/.test(part)));
  return parts.join(':');
}

function maven({tree, jar}, findings) {
  const root = JSON.parse(tree);
  const expected = new Set();
  function visit(node) {
    requireEvidence(node.type === 'jar' && !node.classifier &&
      (node === root || ['compile','runtime'].includes(node.scope)));
    expected.add(coordinate(node));
    if (node.children !== undefined) {
      requireEvidence(Array.isArray(node.children));
      node.children.forEach(visit);
    }
  }
  visit(root);
  requireEvidence(expected.size > 1);
  const packaged = new Set();
  for (const [path, text] of Object.entries(inspect('wheel=False\n' + archive, jar))) {
    const fields = text.split(/\r?\n/).filter(line => line && !line.startsWith('#'));
    const props = Object.fromEntries(fields.map(line => line.split('=')));
    requireEvidence(fields.length === 3 && path === 'META-INF/maven/' + props.groupId + '/' +
      props.artifactId + '/pom.properties');
    packaged.add(coordinate(props));
  }
  for (const [entry, id] of [...expected].entries()) {
    findings.push(packaged.delete(id) ? {entry, rule:'maven-packaged', decision:'pass'}
      : {entry, rule:'maven-not-packaged', decision:'block'});
  }
  if (packaged.size) findings.push({rule:'maven-unlisted', decision:'block', count:packaged.size});
}

const verificationXML = String.raw`
import json, sys, xml.etree.ElementTree as ET
root = ET.fromstring(sys.stdin.buffer.read().decode())
ns = '{https://schema.gradle.org/dependency-verification}'
assert root.tag == ns + 'verification-metadata'
rows = []
for c in root.findall(ns + 'components/' + ns + 'component'):
    for a in c.findall(ns + 'artifact'):
        for s in a.findall(ns + 'sha256'):
            rows.append([c.attrib['group'], c.attrib['name'], c.attrib['version'],
                         a.attrib['name'], s.attrib['value']])
print(json.dumps(rows))
`;

function lines(text) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

function checksum(bytes, expected) {
  requireEvidence(bytes instanceof Uint8Array && bytes.length && /^[a-f0-9]{64}$/.test(expected));
  return createHash('sha256').update(bytes).digest('hex') === expected ? 'pass' : 'block';
}

function gradle({lock, verification, artifacts}, findings) {
  requireEvidence(typeof verification === 'string' && verification.length <= 1024 * 1024 &&
    !verification.includes('<!') && record(artifacts));
  const hashes = inspect(verificationXML, Buffer.from(verification));
  const expected = new Set();
  for (const [entry, line] of lines(lock).entries()) {
    if (/^empty=[\w, -]*$/.test(line)) continue;
    const [, group, name, version, configs] = /^([\w.-]+):([\w.-]+):([\w.-]+)=([\w, -]+)$/.exec(line);
    if (!configs.split(/,\s*/).includes('runtimeClasspath')) continue;
    const filename = name + '-' + version + '.jar';
    const rows = hashes.filter(([g,n,v,f]) => g === group && n === name && v === version && f === filename);
    const duplicate = expected.has(filename);
    expected.add(filename);
    if (duplicate || rows.length !== 1 || !artifacts[filename]) {
      findings.push({entry, rule:'gradle-evidence-unavailable', decision:'incomplete'});
    } else {
      findings.push({entry, rule:'gradle-checksum', decision:checksum(artifacts[filename], rows[0][4])});
    }
  }
  requireEvidence(expected.size > 0);
  if (Object.keys(artifacts).some(f => !expected.has(f))) findings.push({rule:'gradle-unlisted', decision:'block'});
}

function header(text, field) {
  const rows = text.split(/\r?\n\r?\n/, 1)[0].split(/\r?\n/)
    .filter(row => row.toLowerCase().startsWith(field + ':'));
  requireEvidence(rows.length === 1);
  return rows[0].slice(field.length + 1).trim();
}

const wheelName = name => name.toLowerCase().replace(/[-._]+/g, '_');

function wheelMatches(bytes, name, version, tag) {
  const files = inspect('wheel=True\n' + archive, bytes);
  const prefix = name + '-' + version + '.dist-info/';
  const metadata = files[prefix + 'METADATA'];
  return Object.keys(files).length === 2 && !!metadata && !!files[prefix + 'WHEEL'] &&
    wheelName(header(metadata, 'name')) === name && header(metadata, 'version') === version &&
    header(files[prefix + 'WHEEL'], 'tag') === tag;
}

function pip({requirements, index, tag, artifacts}, findings) {
  requireEvidence(/^https:\/\/[\w.-]+(?:\/[\w./-]*)?$/.test(index) &&
    /^\w+-\w+-\w+$/.test(tag) && record(artifacts));
  const rows = lines(requirements.replace(/\\\r?\n/g, ' '));
  const expected = new Set();
  let declared = false;
  for (const [entry, line] of rows.entries()) {
    const source = /^(--index-url|--extra-index-url|-i)(?:=|\s+)(\S+)$/.exec(line);
    if (source) {
      const allowed = !declared && source[1] !== '--extra-index-url' && source[2] === index;
      findings.push({entry, rule:'pip-index', decision:allowed ? 'pass' : 'block'});
      declared = true;
      continue;
    }
    const [, distribution, version, hash] =
      /^([\w.-]+)==(\d+(?:\.\d+)*)(?:\s+--hash=sha256:([a-f0-9]{64}))?$/.exec(line);
    const name = wheelName(distribution);
    const filename = [name, version, tag].join('-') + '.whl';
    requireEvidence(!expected.has(filename));
    expected.add(filename);
    const bytes = artifacts[filename];
    if (!hash) findings.push({entry, rule:'pip-hash-unavailable', decision:'incomplete'});
    if (!bytes) {
      findings.push({entry, rule:'pip-evidence-unavailable', decision:'incomplete'});
      continue;
    }
    if (hash) findings.push({entry, rule:'pip-checksum', decision:checksum(bytes, hash)});
    const matches = wheelMatches(bytes, name, version, tag);
    findings.push({entry, rule:'pip-wheel-identity', decision:matches ? 'pass' : 'block'});
  }
  if (Object.keys(artifacts).some(f => !expected.has(f))) findings.push({rule:'pip-unlisted', decision:'block'});
  requireEvidence(declared && expected.size > 0);
}

function artifactDigest(bytes) {
  return bytes instanceof Uint8Array ? 'sha256:' + createHash('sha256').update(bytes).digest('hex') : null;
}

export function checkResolved(input) {
  const findings = [];
  const ecosystem = ['maven','gradle','pip'].includes(input?.ecosystem) ? input.ecosystem : 'unknown';
  try {
    if (ecosystem === 'maven') maven(input, findings);
    else if (ecosystem === 'gradle') gradle(input, findings);
    else if (ecosystem === 'pip') pip(input, findings);
    else findings.push({rule:'unsupported-ecosystem', decision:'incomplete'});
  } catch {
    findings.push({rule:ecosystem + '-evidence-unavailable', decision:'incomplete'});
  }
  const {jar, tree, lock, verification, requirements, artifacts, index, tag, now} = input ?? {};
  const resolution = ecosystem === 'maven' ? tree : ecosystem === 'gradle' ? lock : requirements;
  const settings = {ecosystem, resolution_digest:digest([resolution])};
  const subject = {kind:ecosystem === 'maven' ? 'jar' : 'artifact-set', ecosystem};
  if (ecosystem === 'maven') subject.digest = artifactDigest(jar);
  else if (record(artifacts)) {
    // Bind names and bytes without disclosing filenames or serializing large archives as JSON.
    subject.digest = digest(Object.keys(artifacts).sort().map(name => [name, artifactDigest(artifacts[name])]));
  }
  if (ecosystem === 'gradle') settings.verification_digest = digest([verification]);
  if (ecosystem === 'pip') {
    settings.index_digest = digest([index]);
    if (typeof tag === 'string' && /^\w+-\w+-\w+$/.test(tag)) subject.platform = tag;
  }
  return createReport({control:'resolved-review', subject, now, policy:policyFor(settings),
    evidence:{sources:[ecosystem,'build-output']}, findings,
    checked:findings.filter(row => row.decision !== 'incomplete').length});
}
