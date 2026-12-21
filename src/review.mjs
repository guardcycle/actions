import {parseLock, record} from './locks.mjs';

export const exitCode = { pass: 0, block: 1, incomplete: 2 };

function validPolicy(now, hours) {
  return Number.isSafeInteger(hours) && hours >= 1 && hours <= 8760 &&
    Number.isSafeInteger(now) && now >= 0 && now < 8640000000000000;
}

// Accept UTC only. Round-trip the calendar to reject invalid dates normalized by Date.parse.
export function cooldown(publishedAt, now = Date.now(), hours = 72) {
  const unknown = {decision: 'incomplete', rule: 'publication-time-unavailable'};
  if (!validPolicy(now, hours)) return {decision: 'incomplete', rule: 'invalid-policy'};
  if (typeof publishedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(publishedAt)) return unknown;
  const time = Date.parse(publishedAt);
  if (!Number.isFinite(time) || time > now ||
      new Date(time).toISOString() !== publishedAt.replace(/(:\d\d)Z$/, '$1.000Z')) return unknown;
  const eligible = time + hours * 3600000;
  return {rule: 'minimum-release-age', decision: now < eligible ? 'block' : 'pass',
    published_at: publishedAt, minimum_age_hours: hours, eligible_at: new Date(eligible).toISOString(),
    remaining_seconds: Math.max(0, Math.ceil((eligible - now) / 1000))};
}

export function incomplete(rule) {
  return {schema_version: '1.0', control: 'dependency-review', checked: 0,
    decision: 'incomplete', coverage: 'incomplete', findings: [{rule, decision: 'incomplete'}]};
}

function sameArtifact(a, b) {
  return a.url === b.url && a.integrity === b.integrity &&
    (a.distType ?? 'zip') === (b.distType ?? 'zip') &&
    (a.shasum ?? '') === (b.shasum ?? '') &&
    ['url', 'type', 'reference'].every(key => a.source?.[key] === b.source?.[key]);
}

function supportedArtifact(pkg, ecosystem) {
  if (typeof pkg.url !== 'string' || typeof pkg.integrity !== 'string') return false;
  let url;
  try { url = new URL(pkg.url); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  if (ecosystem === 'npm') return /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity);
  const revision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  if (pkg.source && (pkg.source.type !== 'git' || !revision.test(pkg.source.reference) ||
      !pkg.source.url.startsWith('https://'))) return false;
  return revision.test(pkg.integrity) && pkg.distType === 'zip' &&
    (pkg.shasum === '' || /^[a-f0-9]{40}$/.test(pkg.shasum));
}

function checkEvidence(pkg, catalog, ecosystem, now, hours) {
  const evidence = Object.hasOwn(catalog, pkg.component) ? catalog[pkg.component] : null;
  if (!record(evidence) || !evidence.url || !evidence.integrity ||
      (pkg.source && !record(evidence.source)) || (pkg.shasum && !evidence.shasum)) {
    return {decision: 'incomplete', rule: 'missing-evidence'};
  }
  if (!sameArtifact(pkg, evidence)) return {decision: 'block', rule: 'artifact-mismatch'};
  if (!supportedArtifact(pkg, ecosystem)) return {decision: 'incomplete', rule: 'unsupported-artifact'};
  return {origin: new URL(pkg.url).hostname, ...cooldown(evidence.publishedAt, now, hours)};
}

function evaluate(pkg, prior, catalog, ecosystem, now, hours) {
  const evidence = checkEvidence(pkg, catalog, ecosystem, now, hours);
  const changed = prior === null || (prior && !sameArtifact(pkg, prior));
  if (!pkg.sensitive && !changed) return evidence;
  return {decision: 'block', rule: changed ? 'artifact-changed' : 'install-code-review',
    evidence_rule: evidence.rule, evidence_decision: evidence.decision};
}

export function review({before, after, catalog, now = Date.now(), hours = 72}) {
  if (!validPolicy(now, hours)) return incomplete('invalid-policy');
  if (!record(catalog)) return incomplete('invalid-catalog');
  let base, candidate;
  try {
    base = parseLock(before);
    candidate = parseLock(after);
  } catch {
    return incomplete('unsupported-lockfile');
  }
  const {ecosystem} = candidate;
  if (ecosystem !== base.ecosystem) return incomplete('lockfile-type-changed');
  const locations = new Map(base.entries.map(pkg => [pkg.location, pkg]));
  // A null marker denotes conflicting identities, regardless of iteration order.
  const known = new Map();
  for (const pkg of base.entries) {
    const prior = known.get(pkg.component);
    if (prior === undefined) known.set(pkg.component, pkg);
    else if (prior && !sameArtifact(pkg, prior)) known.set(pkg.component, null);
  }
  const findings = [];
  for (const pkg of candidate.entries) {
    const prev = locations.get(pkg.location);
    if (prev && prev.component === pkg.component && sameArtifact(prev, pkg) &&
        prev.sensitive === pkg.sensitive && prev.scope === pkg.scope) continue;
    const {component, location, scope, chain} = pkg;
    findings.push({component, location, scope, chain,
      ...evaluate(pkg, known.get(component), catalog, ecosystem, now, hours)});
  }
  const missing = findings.some(f => f.decision === 'incomplete' || f.evidence_decision === 'incomplete');
  const blocked = findings.some(f => f.decision === 'block');
  return {schema_version: '1.0', control: 'dependency-review', ecosystem,
    evaluated_at: new Date(now).toISOString(), checked: findings.length, findings,
    coverage: missing ? 'incomplete' : 'complete',
    decision: blocked ? 'block' : missing ? 'incomplete' : 'pass'};
}
