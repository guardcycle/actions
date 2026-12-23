import {createReport,digest,policyFor} from './report.mjs';

const pin = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const label = value => typeof value === 'string' && /^[\w./:@+-]{1,256}$/.test(value);
const list = (items,valid) => Array.isArray(items) && items.every(valid);
const jobs = ['lock-audit','rescan','full-compare','monthly-review'];

export function operationsDue({trigger,now=Date.now(),critical=false}) {
  if (trigger === 'manual') return [...jobs];
  const date = new Date(now);
  if (trigger !== 'scheduled' || !Number.isFinite(date.getTime())) throw Error('Invalid schedule');
  const hour = date.getUTCHours(), minute = date.getUTCMinutes();
  const daily = hour === 3 && minute === 17;
  const due = [];
  if (daily) due.push('lock-audit');
  if (critical ? hour % 6 === 0 && minute === 17 : daily) due.push('rescan');
  if (date.getUTCDay() === 1 && hour === 5 && minute === 23) due.push('full-compare');
  if (date.getUTCDate() === 1 && hour === 6 && minute === 41) due.push('monthly-review');
  return due;
}

// Called after the deadline from a separate clock and trusted completion log.
export function checkReceipts({scope,slot,expected,receipts,now=Date.now()}) {
  const valid = label(scope) && Number.isSafeInteger(slot) && slot <= now &&
    list(expected,job => jobs.includes(job)) && expected.length;
  const findings = valid ? expected.map(component => {
    const found = Array.isArray(receipts) && receipts.some(r => r?.trigger === 'scheduled' &&
      r.scope === scope && r.job === component && r.slot === slot &&
      Number.isSafeInteger(r.completed) && slot <= r.completed && r.completed <= now);
    return {component,rule:found ? 'completed':'missing-execution',decision:found ? 'pass':'incomplete'};
  }) : [{rule:'schedule-unavailable',decision:'incomplete'}];
  return createReport({control:'schedule-watch',subject:{kind:'schedule',scope,slot},
    policy:policyFor({expected}),evidence:{sources:['completion-log'],digest:digest([receipts])},findings,now});
}

function checkAllowed(items,allowed,rule) {
  const findings = [];
  if (!list(items,label) || !list(allowed,label)) findings.push({rule:rule+'-unavailable',decision:'incomplete'});
  if (Array.isArray(items) && list(allowed,label)) {
    for (const component of new Set(items)) {
      if (label(component) && !allowed.includes(component)) findings.push({component,rule,decision:'block'});
    }
  }
  return findings;
}

export function monthlyReport({scope,permissions,allowed,costCents,budgetCents,now=Date.now()}) {
  const findings = checkAllowed(permissions,allowed,'excess-permission');
  if (!label(scope)) findings.push({rule:'scope-unavailable',decision:'incomplete'});
  const valid = [costCents,budgetCents].every(v => Number.isSafeInteger(v) && v >= 0);
  findings.push({rule:'monthly-budget',decision:!valid ? 'incomplete':costCents > budgetCents ? 'block':'pass'});
  return createReport({control:'monthly-review',subject:{kind:'scope',scope},
    policy:policyFor({allowed,budgetCents}),evidence:{sources:['permissions','billing'],costCents,
      digest:digest([permissions])},findings,now});
}

export function runtimeReport({target,observation,allowed,now=Date.now()}) {
  const matched = ['service','role','replica','platform'].every(key =>
    label(target?.[key]) && target[key] === observation?.[key]);
  const findings = [];
  if (!matched || !pin(target.digest) || !pin(observation.digest)) {
    findings.push({rule:'reading-unavailable',decision:'incomplete'});
  } else if (target.digest !== observation.digest) {
    findings.push({rule:'running-digest-mismatch',decision:'block',observed_digest:observation.digest});
  } else findings.push({rule:'running-digest',decision:'pass'});

  if (matched) findings.push(...checkAllowed(observation.events,allowed,'unexpected-behavior'));
  return createReport({control:'runtime-monitor',subject:{...target,kind:'service'},
    policy:policyFor({allowed}),evidence:{sources:['runtime','process-events'],digest:digest([observation])},
    findings,now});
}

export function toolReport({tool,approved,revoked,runs,now=Date.now()}) {
  const findings = [], affected_runs = [];
  if (!pin(tool) || !list(approved,pin) || !list(revoked,pin)) {
    findings.push({rule:'tool-policy-unavailable',decision:'incomplete'});
  }
  const denied = pin(tool) && Array.isArray(revoked) && revoked.includes(tool);
  if (denied) {
    findings.push({rule:'tool-revoked',decision:'block'});
  } else if (pin(tool) && list(approved,pin) && !approved.includes(tool)) {
    findings.push({rule:'tool-unapproved',decision:'block'});
  } else if (!findings.length) findings.push({rule:'tool-approved',decision:'pass'});

  const valid = run => label(run?.id) && pin(run.tool) && pin(run.artifact) && list(run.permissions,label);
  if (!list(runs,valid)) findings.push({rule:'history-unavailable',decision:'incomplete'});
  for (const run of Array.isArray(runs) ? runs : []) {
    if (denied && run?.tool === tool && label(run.id)) {
      const {id,artifact,permissions} = run;
      affected_runs.push({id,tool,artifact:pin(artifact) ? artifact:null,
        permissions:list(permissions,label) ? permissions:null});
    }
  }
  const report = createReport({control:'tool-admission',subject:{kind:'tool',digest:tool},
    policy:policyFor({approved,revoked}),evidence:{sources:['tool-policy','run-log'],digest:digest([runs])},
    findings,now});
  return {...report,affected_runs};
}
