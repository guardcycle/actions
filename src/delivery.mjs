import {record} from './locks.mjs';
import {validChange} from './review.mjs';
import {commitId} from './sources.mjs';
import {createReport, digest, matchesReport, policyFor} from './report.mjs';

const inventoryPolicy = policyFor({require_components:true});
const isDigest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][\w./:@+-]{0,255}$/.test(value);

function artifact(build) {
  return {kind:'artifact',repository:build.repository,revision:build.revision,
    digest:build.digest,platform:build.platform};
}

function validBuild(value) {
  return record(value) && identifier(value.repository) && typeof value.revision === 'string' &&
    commitId.test(value.revision) && isDigest(value.digest) && identifier(value.platform);
}

function validComponents(components) {
  return Array.isArray(components) && components.length > 0 &&
    components.every(c => record(c) && [c.name,c.type,c.version].every(identifier));
}

export function inventoryReport({build,components,source,now}) {
  const valid = validBuild(build) && validComponents(components) && identifier(source);
  const items = valid ? components.map(({type,name,version}) => ({type,name,version})) : [];
  const report = createReport({control:'inventory',subject:validBuild(build) ? artifact(build) : {kind:'unknown'},
    policy:inventoryPolicy, evidence:{sources:[identifier(source) ? source : 'unavailable'],components_digest:digest(items)},
    now,checked:items.length,findings:[valid ? {rule:'inventory-present',decision:'pass'}
      : {rule:'inventory-unavailable',decision:'incomplete'}]});
  return {...report,components:items};
}

// A fleet observation identifies a platform digest. Delivery also knows the
// repository and revision from the independently admitted build.
export function matchesInventory(report, {digest:expectedDigest,platform,repository,revision}) {
  const subject = report?.subject;
  return validBuild(subject) && subject.digest === expectedDigest && subject.platform === platform &&
    (repository === undefined || subject.repository === repository) &&
    (revision === undefined || subject.revision === revision) &&
    validComponents(report.components) && report.checked === report.components.length &&
    digest(report.components) === report.evidence?.components_digest &&
    matchesReport(report,{control:'inventory',subject:artifact(subject),
      policyDigest:inventoryPolicy.digest});
}

function upstream(report) {
  return {rule:report.control,decision:report.decision,
    ...(report.coverage === 'incomplete' && {evidence_decision:'incomplete'})};
}

// This is a reconciliation check. Provenance and authorization must be verified
// separately before promotion. An absent reading cannot close a discrepancy.
export function verifyDelivery({expected,review,build,inventory,observation,now}) {
  const {target,subject,policyDigest} = expected;
  const findings = [];
  if (validChange(subject) && review?.checked === review?.findings?.length) {
    findings.push(matchesReport(review,{control:'dependency-review',subject,policyDigest}) ?
      upstream(review) : {rule:'dependency-review-invalid',decision:'incomplete'});
  } else findings.push({rule:'change-unavailable',decision:'incomplete'});

  const valid = validBuild(build);
  if (!valid || !validChange(subject)) findings.push({rule:'build-unavailable',decision:'incomplete'});
  else {
    const linked = build.repository === subject.repository && build.revision === subject.head;
    findings.push({rule:'build-revision',decision:linked ? 'pass':'block'});
  }
  if (valid && matchesInventory(inventory,build)) {
    findings.push(upstream(inventory));
  } else findings.push({rule:'inventory-unavailable',decision:'incomplete'});

  const keys = ['service','role','replica','platform'];
  const hasTarget = record(target) && keys.every(k => identifier(target[k]));
  if (!valid || !hasTarget || !isDigest(observation?.digest) || target.platform !== build.platform ||
      !keys.every(k => target[k] === observation[k])) {
    findings.push({rule:'reading-unavailable',decision:'incomplete'});
  } else if (build.digest !== observation.digest) {
    findings.push({rule:'running-digest-mismatch',decision:'block',observed_digest:observation.digest});
  } else findings.push({rule:'running-digest',decision:'pass'});

  const report = createReport({control:'delivery',now,findings,
    subject:hasTarget && valid ? {...target,kind:'service',digest:build.digest} : {kind:'unknown'},
    evidence:{sources:['dependency-review','build','inventory','runtime'],revision:valid ? build.revision : null},
    policy:policyFor({review_policy:policyDigest,require_matching_digest:true})});
  return {...report,status:report.decision === 'pass' ? 'verified':'open'};
}
