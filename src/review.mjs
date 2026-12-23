import {parseLock, record} from './locks.mjs';
import {publicEndpoints, resolvePublic} from './registries.mjs';
import {commitId, gitRoute, privateRecord, sourcesValid} from './sources.mjs';
import {createReport, digest, policyFor} from './report.mjs';

export {exitCode} from './report.mjs';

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

export function cooldownReport(publishedAt, now = Date.now(), hours = 72) {
  const finding = cooldown(publishedAt,now,hours);
  return {...createReport({control:'dependency-cooldown',subject:{kind:'release',digest:digest([publishedAt])},
    policy:policyFor({minimum_age_hours:hours}),evidence:{sources:['caller']},
    now,findings:[finding]}),eligible_at:finding.eligible_at};
}

export function validChange(subject) {
  return record(subject) && ['pull_request','merge_group'].includes(subject.kind) &&
    [subject.base,subject.head].every(id => typeof id === 'string' && commitId.test(id)) &&
    typeof subject.repository === 'string' && /^[\w.-]+\/[\w.-]+$/.test(subject.repository) &&
    typeof subject.path === 'string' && /^[\w./-]+$/.test(subject.path) &&
    !subject.path.split('/').some(part => ['', '.', '..'].includes(part));
}

export function reviewPolicy({hours = 72, publicPackages, privatePackages = {},exceptions = [],advisories = {}}) {
  return policyFor({minimum_age_hours:hours,sources_digest:digest({publicPackages,privatePackages}),
    exceptions_digest:digest(exceptions),advisories_digest:digest(advisories)});
}

function reviewReport(input, findings, checked = findings.length, exceptions_applied = []) {
  const {before,after,subject,now = Date.now(),catalog} = input;
  const sources = [...new Set(['lock',...findings.map(f => f.evidence_source).filter(Boolean)])];
  return createReport({control:'dependency-review',policy:reviewPolicy(input),
    subject:validChange(subject) ? subject : {kind:'lock',base_digest:digest([before]),digest:digest([after])},
    evidence:{sources,catalog_digest:digest([catalog])},findings,checked,exceptions_applied,
    now:validPolicy(now,1) ? now : Date.now()});
}

export function incomplete(rule, input = {}) {
  return reviewReport(input,[{rule,decision:'incomplete'}],0);
}

export function sameArtifact(a, b) {
  return a.url === b.url && a.integrity === b.integrity &&
    (a.distType ?? 'zip') === (b.distType ?? 'zip') &&
    (a.shasum ?? '') === (b.shasum ?? '') &&
    ['url', 'type', 'reference'].every(key => a.source?.[key] === b.source?.[key]);
}

export function supportedArtifact(pkg, ecosystem) {
  if (typeof pkg.url !== 'string' || typeof pkg.integrity !== 'string') return false;
  let url;
  try { url = new URL(pkg.url); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  if (ecosystem === 'npm') return /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity);
  if (pkg.source && (pkg.source.type !== 'git' || typeof pkg.source.reference !== 'string' || !commitId.test(pkg.source.reference) ||
      !pkg.source.url.startsWith('https://'))) return false;
  return commitId.test(pkg.integrity) && pkg.distType === 'zip' &&
    (pkg.shasum === '' || /^[a-f0-9]{40}$/.test(pkg.shasum));
}

function checkEvidence(pkg, evidence, ecosystem, now, hours) {
  if (!record(evidence) || !evidence.url || !evidence.integrity ||
      (pkg.source && !record(evidence.source)) || (pkg.shasum && !evidence.shasum)) {
    return {decision: 'incomplete', rule: 'missing-evidence'};
  }
  if (!sameArtifact(pkg, evidence)) return {decision: 'block', rule: 'artifact-mismatch'};
  if (!supportedArtifact(pkg, ecosystem)) return {decision: 'incomplete', rule: 'unsupported-artifact'};
  return {origin: new URL(pkg.url).hostname, ...cooldown(evidence.publishedAt, now, hours)};
}

function verify(pkg, row, {ecosystem, now, hours}) {
  if ((pkg.directGit && !commitId.test(pkg.gitRef)) ||
      (pkg.source?.type === 'git' && !commitId.test(pkg.source.reference))) {
    return {decision:'block',rule:'unpinned-git'};
  }
  if (row?.rule) return {decision:row.decision ?? 'incomplete',rule:row.rule};
  if (row?.observed || row?.observedRegistry) {
    const age = row.observed ? cooldown(row.timestamp,now,hours)
      : checkEvidence(pkg,{...row.evidence,publishedAt:row.evidence?.observedAt},ecosystem,now,hours);
    if (!age.published_at) return row.observed ? {decision:'incomplete',rule:'missing-git-observation'} : age;
    const {published_at,...rest} = age;
    return {...rest,rule:'minimum-observed-age',first_observed_at:published_at};
  }
  if (pkg.directGit || (pkg.source && !pkg.hasDist)) return {decision:'incomplete',rule:'missing-git-observation'};
  return checkEvidence(pkg,row?.evidence,ecosystem,now,hours);
}

function evaluate(pkg, prior, row, context) {
  const evidence = verify(pkg,row,context);
  if (row) evidence.evidence_source = row.provider;
  const changed = prior === null || (prior && !sameArtifact(pkg, prior));
  if (!pkg.sensitive && !changed) return evidence;
  return {decision: 'block', rule: changed ? 'artifact-changed' : 'install-code-review',
    evidence_rule: evidence.rule, evidence_decision: evidence.decision, evidence_source: evidence.evidence_source};
}

function prepare(input) {
  const {before, after, catalog, privatePackages = {}, now = Date.now(), hours = 72} = input;
  if (input.subject !== undefined && !validChange(input.subject)) return incomplete('invalid-subject',input);
  if (!validPolicy(now, hours)) return incomplete('invalid-policy',input);
  if (!record(catalog)) return incomplete('invalid-catalog',input);
  if ((input.exceptions !== undefined && !Array.isArray(input.exceptions)) ||
      (input.advisories !== undefined && (!record(input.advisories) ||
        Object.values(input.advisories).some(s => !['low','moderate','high','critical'].includes(s))))) {
    return incomplete('invalid-policy',input);
  }
  if (!sourcesValid(privatePackages)) return incomplete('invalid-private-policy',input);
  let base, candidate;
  try {
    base = parseLock(before);
    candidate = parseLock(after);
  } catch {
    return incomplete('unsupported-lockfile',input);
  }
  const {ecosystem} = candidate;
  if (ecosystem !== base.ecosystem) return incomplete('lockfile-type-changed',input);
  const routeFor = pkg => privatePackages[ecosystem+':'+pkg.name];
  // Two consecutive Git dependencies can have the same manifest version.
  // A new commit needs its own observation, even if the package version did not change.
  const identity = pkg => gitRoute(routeFor(pkg))
    ? pkg.component+'#'+(pkg.directGit ? pkg.gitRef : pkg.source?.reference) : pkg.component;
  const locations = new Map(base.entries.map(pkg => [pkg.location, pkg]));
  // A null marker denotes conflicting identities, regardless of iteration order.
  const known = new Map();
  for (const pkg of base.entries) {
    const key = identity(pkg);
    const prior = known.get(key);
    if (prior === undefined) known.set(key, pkg);
    else if (prior && !sameArtifact(pkg, prior)) known.set(key, null);
  }
  const changes = [];
  for (const pkg of candidate.entries) {
    const prev = locations.get(pkg.location);
    if (prev && prev.component === pkg.component && sameArtifact(prev, pkg) &&
        prev.sensitive === pkg.sensitive && prev.scope === pkg.scope) continue;
    changes.push({pkg, prior:known.get(identity(pkg)),route:routeFor(pkg)});
  }
  return {ecosystem, changes, catalog, now, hours, input};
}

function ageException(pkg, {now,input}) {
  if (!input.subject) return;
  return input.exceptions?.find(e => record(e) && e.rule === 'minimum-release-age' &&
    e.sha === input.subject.head && e.component === pkg.component && e.artifact === pkg.integrity &&
    [e.owner,e.reason].every(x => typeof x === 'string' && x.trim()) &&
    typeof e.expires_at === 'string' && Date.parse(e.expires_at) > now &&
    new Date(e.expires_at).toISOString() === e.expires_at.replace(/(:\d\d)Z$/, '$1.000Z'));
}

function decide(context, remote = new Map()) {
  const {ecosystem, changes, catalog, now} = context;
  const applied = [];
  const findings = changes.map(({pkg, prior, route}) => {
    const {component, location, scope, chain} = pkg;
    const row = route ? {provider:'private-'+route.kind,...privateRecord(pkg,ecosystem,route,now)}
      : Object.hasOwn(catalog, component)
      ? {provider:'catalog', evidence:catalog[component]} : remote.get(component);
    const finding = {component, location, scope, chain, ...evaluate(pkg, prior, row, context)};
    const severity = context.input.advisories?.[component];
    if (severity) finding.severity = severity;
    if (['high','critical'].includes(severity)) {
      return {...finding,rule:'severity-threshold',decision:'block',underlying_rule:finding.rule,
        evidence_decision:finding.evidence_decision ?? finding.decision};
    }
    if (finding.rule === 'minimum-release-age' && finding.decision === 'block') {
      const waiver = ageException(pkg,context);
      if (waiver) {
        applied.push(waiver);
        return {...finding,decision:'pass',rule:'age-exception',underlying_rule:finding.rule};
      }
    }
    return finding;
  });
  return {...reviewReport({...context.input,now},findings,findings.length,applied),ecosystem};
}

// Keep the synchronous, offline API available for consumers with their own catalog.
export function review(input) {
  const context = prepare(input);
  return context.changes ? decide(context) : context;
}

export async function reviewWithRegistries(input) {
  if (input.publicPackages === undefined) return review(input);
  const context = prepare(input);
  if (!context.changes) return context;
  const endpoints = publicEndpoints(input.publicPackages, context.ecosystem);
  if (!endpoints) return incomplete('invalid-public-policy',input);
  for (const name of endpoints.keys()) {
    if (Object.hasOwn(input.privatePackages ?? {},context.ecosystem+':'+name)) return incomplete('conflicting-sources',input);
  }
  return decide(context, await resolvePublic(context, endpoints, input.fetchImpl));
}
