import {createReport,digest,policyFor} from './report.mjs';
import {matchesInventory} from './delivery.mjs';

const validDigest = d => typeof d === 'string' && /^sha256:[a-f0-9]{64}$/.test(d);
const seconds = ms => Math.floor(ms/1000);

// Only the advisory and inventory are shared. Dispositions and owners belong to
// services and are applied after the per-digest evaluation.
export function evaluateFleet({services,observations,inventories,advisory,exceptions=[],previous,
  now=Date.now(),maxAgeHours=24,pr_seconds=null,cost=null}) {
  const cache = new Map(), findings = [], notifications = [], rows = [];
  const updated = Date.parse(advisory.updated_at), published = Date.parse(advisory.published_at);
  const fresh = published <= updated && updated <= now && now-updated < maxAgeHours*3600000;
  const data = digest(advisory);
  function analyze(value,svc) {
    if (!fresh || !validDigest(value)) return 'unknown';
    const key = JSON.stringify([value,svc.platform,svc.profile,data]);
    if (cache.has(key)) return cache.get(key);
    const matches = inventories.filter(r => r?.subject?.digest === value && r.subject.platform === svc.platform);
    const [report] = matches;
    if (matches.length !== 1 || !matchesInventory(report,{digest:value,platform:svc.platform}) ||
        report.decision !== 'pass' || report.coverage !== 'complete') return 'unknown';
    const exposed = report.components.some(c => c.type === advisory.type && c.name === advisory.name &&
      advisory.affected.includes(c.version));
    const state = exposed ? 'exposed':'clear';
    cache.set(key,state);
    return state;
  }

  for (const svc of services) {
    const {name,role,owner,platform} = svc;
    const prior = previous?.services?.find(row => row.service === name && row.role === role && row.id === advisory.id);
    let unknown = 0, exposed = 0, waived = 0, drift = 0;
    const replicas = svc.stopped ? ['next'] : svc.replicas;
    const desired = svc.stopped ? svc.next_digest : svc.desired;
    if (!replicas.length || new Set(replicas).size !== replicas.length || !validDigest(desired)) unknown++;
    const observed = observations.filter(o => o.service === name && o.role === role && o.platform === platform);
    const actual = new Set([...replicas,...observed.map(o => o.replica)]);
    for (const replica of actual) {
      if (!replicas.includes(replica)) drift++;
      const readings = observed.filter(o => o.replica === replica);
      const [reading] = readings;
      if (readings.length !== 1 || (svc.stopped ? reading.definition !== true : reading.healthy !== true)) {
        unknown++;
        continue;
      }
      const state = analyze(reading.digest,svc);
      if (state === 'unknown') unknown++;
      if (replicas.includes(replica) && validDigest(reading.digest) && reading.digest !== desired) drift++;
      if (state !== 'exposed') continue;
      exposed++;
      if (exceptions.some(e => e.service === name && e.advisory === advisory.id && e.digest === reading.digest &&
          e.owner && e.reason && Date.parse(e.expires_at) > now)) waived++;
    }
    const blocked = exposed > waived || drift > 0;
    const status = blocked || unknown ? 'open' : exposed ? 'excepted' : prior?.opened_at ? 'resolved':'clear';
    const incident = prior && prior.status !== 'clear' && (prior.status !== 'resolved' || status === 'resolved');
    const since = incident ? prior.opened_at : status === 'clear' ? null : new Date(now).toISOString();
    const row = {service:name,role,owner,id:advisory.id,status,exposed,unknown,drift,total:actual.size,
      fixed_version:advisory.fixed_version,opened_at:since,coverage:unknown ? 'incomplete':'complete',
      data_age_seconds:fresh ? seconds(now-updated):null,
      detection_seconds:since && published <= now ? seconds(Date.parse(since)-published):null,
      retirement_seconds:status === 'resolved' ? prior.retirement_seconds ?? seconds(now-Date.parse(since)) : null};
    rows.push(row);
    const changed = !prior || ['status','owner','exposed','unknown','drift','total','fixed_version'].some(k => row[k] !== prior[k]);
    if (changed && status !== 'clear') notifications.push(row);
    findings.push({rule:'service-exposure',service:name,role,decision:blocked ? 'block':unknown ? 'incomplete':'pass',
      ...(unknown && blocked ? {evidence_decision:'incomplete'} : {})});
  }
  if (!rows.length) findings.push({rule:'deployment-unavailable',decision:'incomplete'});
  const report = createReport({control:'fleet',subject:{kind:'advisory',digest:data},now,findings,
    policy:policyFor({maxAgeHours,exceptions_digest:digest(exceptions)}),evidence:{sources:['inventory','runtime','advisory']}});
  return {...report,services:rows,analyses:cache.size,notifications,pr_seconds,cost};
}

// Compute proposals and a dry-run retention plan. Nothing is deleted or deployed.
export function planUpdate({changed,parents,services,available}) {
  const impacted = new Set([changed]);
  for (const base of impacted) {
    for (const [image,deps] of Object.entries(parents)) if (deps.includes(base)) impacted.add(image);
  }
  const proposals = services.filter(s => impacted.has(s.base)).map(s => ({service:s.name,role:s.role,base:s.base}));
  const keep = new Set(services.flatMap(s => [s.desired,s.rollback,s.next_digest,...s.active ?? []]).filter(Boolean));
  const unknown = services.some(s => !validDigest(s.stopped ? s.next_digest : s.desired));
  return {proposals,keep:[...keep],removable:unknown ? [] : available.filter(d => !keep.has(d))};
}
