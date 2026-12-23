import {parseLock, record} from './locks.mjs';
import {sameArtifact} from './review.mjs';
import {createReport, digest, policyFor} from './report.mjs';

function requireInput(valid) {
  if (!valid) throw new Error('Unsupported dependency input');
}

function result(findings, exclusions = []) {
  return {findings, exclusions, checked:findings.filter(row => row.decision !== 'incomplete').length};
}

function packages(ecosystem, lock) {
  const parsed = parseLock(lock);
  requireInput(parsed.ecosystem === ecosystem);
  return new Map(parsed.entries.map(pkg => {
    const dev = ecosystem === 'npm' ? lock.packages[pkg.location].dev : pkg.scope === 'dev';
    requireInput(dev === undefined || typeof dev === 'boolean');
    return [pkg.location, {...pkg, phase:dev ? 'dev':'runtime'}];
  }));
}

function declared(ecosystem, manifest) {
  requireInput(record(manifest));
  const deps = new Map();
  const npm = ecosystem === 'npm';
  const fields = npm ? ['dependencies','devDependencies'] : ['require','require-dev'];
  for (const [i, field] of fields.entries()) {
    if (!Object.hasOwn(manifest, field)) continue;
    requireInput(record(manifest[field]));
    for (const [name, range] of Object.entries(manifest[field])) {
      if (!npm && /^(?:php|ext-[\w-]+|lib-[\w-]+)$/.test(name)) continue;
      const location = npm ? 'node_modules/' + name : name;
      requireInput(typeof range === 'string' && !deps.has(location) &&
        (npm ? /^(?:@[\w.-]+\/)?[\w.-]+$/ : /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/).test(name));
      deps.set(location, {name, range, phase:i ? 'dev':'runtime'});
    }
  }
  return deps;
}

// Exact stable releases and caret ranges from 1.0.0 up. Defer other forms.
function satisfies(range, version) {
  const expected = /^(\^?)v?(\d+)\.(\d+)\.(\d+)$/.exec(range);
  const actual = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!expected || !actual || expected[1] && expected[2] === '0') return undefined;
  if (!expected[1]) return range.replace(/^v/,'') === version.replace(/^v/,'');
  return expected[2] === actual[1] && (+actual[2] > +expected[3] ||
    (actual[2] === expected[3] && +actual[3] >= +expected[4]));
}

function changes(old, pkg, prior, next) {
  if (!pkg) return ['removed'];
  if (!old) return pkg.sensitive ? ['added','install'] : ['added'];
  const list = [];
  if (old.version !== pkg.version) list.push('version');
  if (old.url !== pkg.url || old.source?.url !== pkg.source?.url) list.push('origin');
  else if (!sameArtifact(old, pkg)) list.push('integrity');
  if (old.sensitive !== pkg.sensitive) list.push('install');
  if (prior?.range !== next?.range) list.push('declaration');
  if (old.phase !== pkg.phase || prior?.phase !== next?.phase) list.push('scope');
  return list;
}

export function checkManifest({ecosystem, before, after, beforeManifest, afterManifest} = {}) {
  try {
    const old = packages(ecosystem, before), current = packages(ecosystem, after);
    const prior = declared(ecosystem, beforeManifest), direct = declared(ecosystem, afterManifest);
    const root = ecosystem === 'npm' ? declared(ecosystem, after.packages['']) : direct;
    const findings = [];
    for (const location of new Set([...current.keys(), ...old.keys(), ...direct.keys(), ...root.keys()])) {
      const pkg = current.get(location), prev = old.get(location);
      const dep = direct.get(location), declaredRoot = root.get(location);
      const delta = changes(prev, pkg, prior.get(location), dep);
      const compatible = dep && pkg && satisfies(dep.range, pkg.version);
      const risk = pkg && (pkg.sensitive && !prev?.sensitive ||
        prev?.version === pkg.version && !sameArtifact(prev, pkg));
      const detail = {location, component:(pkg ?? prev)?.component ?? ecosystem + ':' + (dep ?? declaredRoot).name,
        scope:(pkg ? dep : prior.get(location) ?? dep) ? 'direct':'transitive',
        phase:(pkg ?? prev ?? dep ?? declaredRoot).phase, changes:delta};
      if (dep?.range !== declaredRoot?.range || dep?.phase !== declaredRoot?.phase ||
          dep && (!pkg || dep.phase !== pkg.phase || compatible === false)) {
        findings.push({...detail, rule:'manifest-mismatch', decision:'block'});
      } else if (risk) {
        const missing = dep && compatible === undefined
          ? {evidence_rule:'manifest-range-unsupported', evidence_decision:'incomplete'} : {};
        findings.push({...detail, rule:'resolution-change', decision:'block', ...missing});
      } else if (dep && compatible === undefined) {
        findings.push({...detail, rule:'manifest-range-unsupported', decision:'incomplete'});
      } else if (delta.length) {
        findings.push({...detail, rule:'resolution-change', decision:'pass'});
      }
    }
    return result(findings);
  } catch {
    return result([{rule:'manifest-unavailable', decision:'incomplete'}]);
  }
}

// Reuse the lock parser's identity and path validation on independently read
// metadata. Never fill gaps in the observed inventory from the expected lock.
function inventory(ecosystem, installed) {
  const rows = ecosystem === 'npm' ? installed : installed?.packages;
  requireInput(Array.isArray(rows) && rows.length);
  if (ecosystem === 'composer') return packages(ecosystem, {packages:rows, 'packages-dev':[]});
  const entries = new Map([['', {}]]);
  for (const {location, name, version} of rows) {
    requireInput(typeof location === 'string' && !entries.has(location) && typeof name === 'string');
    entries.set(location, {name, version});
  }
  return packages(ecosystem, {lockfileVersion:3, packages:Object.fromEntries(entries)});
}

function compareInstalled(ecosystem, lock, installed) {
  try {
    const expected = packages(ecosystem, lock);
    const observed = inventory(ecosystem, installed);
    const findings = [], exclusions = [];
    for (const [location, {component, phase, version}] of expected) {
      const actual = observed.get(location);
      observed.delete(location);
      if (phase === 'dev' && !actual) {
        exclusions.push('dev:' + component);
        continue;
      }
      const rule = phase === 'dev' ? 'installed-dev' : !actual ? 'installed-missing'
        : actual.version !== version ? 'installed-version' : 'installed-runtime';
      findings.push({component, location, phase, rule, decision:rule === 'installed-runtime' ? 'pass':'block'});
    }
    for (const {component, location} of observed.values()) {
      findings.push({component, location, rule:'installed-extra', decision:'block'});
    }
    return result(findings, exclusions);
  } catch {
    return result([{rule:'installed-unavailable', decision:'incomplete'}]);
  }
}

export function checkInstalled({ecosystem, lock, installed, now} = {}) {
  // Only metadata is available here, never claim a digest of the shipped code.
  const profile = ['npm','composer'].includes(ecosystem) ? ecosystem : 'unknown';
  return createReport({control:'installed-review', now,
    subject:{kind:'installed-metadata', ecosystem:profile, digest:digest([installed])},
    policy:policyFor({ecosystem:profile, phase:'runtime', lock_digest:digest([lock])}),
    evidence:{sources:['lock','installed-metadata']}, ...compareInstalled(ecosystem, lock, installed)});
}
