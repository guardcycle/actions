import {sign,verify} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {commitId} from './sources.mjs';
import {createReport,policyFor,matchesReport} from './report.mjs';
import {validChange} from './review.mjs';

// The trusted caller obtains both the requirement and its run from the provider.
// Neither the checkout nor the report is allowed to supply this receipt.
export function checkAdmission(report,expected,receipt) {
  const {subject,check,app,policyDigest} = expected;
  const consistent = validChange(subject) && matchesReport(report,{...expected,control:'change-review'});
  const verified = check && app && receipt?.repository === subject?.repository &&
    receipt?.revision === subject?.head && receipt?.check === check && receipt?.app === app &&
    receipt?.required === true && receipt?.conclusion === 'success';
  return createReport({control:'admission',subject,policy:policyFor({policyDigest,check,app}),
    evidence:{sources:['change-review','external-requirement']},
    findings:[{rule:'effective-review',decision:consistent ? report.decision:'incomplete',
      ...(report?.coverage === 'incomplete' && {evidence_decision:'incomplete'})},
    {rule:'required-check',decision:!receipt ? 'incomplete':verified ? 'pass':'block'}]});
}

function valid(statement) {
  const build = statement?.build;
  return statement?.origin === 'trusted-build' && typeof statement.producer === 'string' &&
    statement.producer.length > 0 && typeof build?.repository === 'string' && build.repository &&
    typeof build.platform === 'string' && build.platform && typeof build.revision === 'string' &&
    commitId.test(build.revision) && [build.digest,statement.policy_digest,statement.sbom_digest,
      statement.review_digest,statement.scan_digest].every(d => typeof d === 'string' && /^sha256:[a-f0-9]{64}$/.test(d));
}

const payload = statement => Buffer.from(JSON.stringify(['guardcycle-release-v1',statement]));

// Use only in an authorized producer, after checking admission and the build.
// The verifier takes an independent public key and recomputes expected evidence.
export function signRelease(statement,privateKey) {
  if (!valid(statement) || privateKey?.asymmetricKeyType !== 'ed25519') throw Error('Invalid release input');
  return {statement,signature:sign(null,payload(statement),privateKey).toString('base64')};
}

export function verifyRelease(envelope,expected,publicKey) {
  let accepted = false;
  try {
    accepted = valid(expected) && isDeepStrictEqual(envelope.statement,expected) &&
      publicKey.asymmetricKeyType === 'ed25519' && typeof envelope.signature === 'string' &&
      verify(null,payload(envelope.statement),publicKey,Buffer.from(envelope.signature,'base64'));
  } catch { /* Missing or malformed signatures are not usable. */ }
  const subject = valid(expected) ? {kind:'artifact',digest:expected.build.digest,
    revision:expected.build.revision,platform:expected.build.platform} : {kind:'unknown'};
  return createReport({control:'artifact-verify',subject,
    policy:policyFor({release_policy:expected?.policy_digest,authorized_producer:expected?.producer}),
    evidence:{sources:['signed-release','trusted-build']},findings:[
      {rule:'release-identity-and-evidence',decision:accepted ? 'pass':'block'}]});
}
