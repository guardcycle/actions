import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {record} from './locks.mjs';

// Hash parsed JSON (including key order). Bind the producer to the shipped source,
// even in a checkout with local edits. Neither digest authenticates its origin.
export function digest(data) {
  return 'sha256:' + createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

const directory = new URL('.',import.meta.url);
const files = readdirSync(directory,{withFileTypes:true})
  .filter(entry => entry.isFile() && /^[a-z0-9-]+\.mjs$/.test(entry.name))
  .map(entry => entry.name).sort();
export const producer = Object.freeze({name:'guardcycle/actions',
  revision:digest(files.map(file => [file,readFileSync(new URL(file,directory),'utf8')]))});

export const exitCode = {pass:0, block:1, incomplete:2};

export function policyFor(settings) {
  return {...settings,digest:digest(settings)};
}

function outcome(findings) {
  const missing = findings.some(f => f.decision === 'incomplete' || f.evidence_decision === 'incomplete');
  const blocked = findings.some(f => f.decision === 'block');
  return {coverage:missing ? 'incomplete':'complete', decision:blocked ? 'block':missing ? 'incomplete':'pass'};
}

function nextAction(decision, findings) {
  if (decision === 'pass') return 'Continue to the next required check.';
  if (decision === 'incomplete') return 'Restore missing evidence and repeat the check.';
  const blocks = findings.filter(f => f.decision === 'block');
  if (blocks.every(f => f.eligible_at && ['minimum-release-age','minimum-observed-age'].includes(f.rule))) {
    return 'Recheck at ' + blocks.map(f => f.eligible_at).sort().at(-1) + '.';
  }
  return 'Resolve the blocking findings and repeat the check.';
}

function describe(item) {
  const label = item.component ?? (item.path && (item.line ? item.path+':'+item.line : item.path));
  const name = item.evidence_source?.startsWith('private-') ? 'Private dependency '
    : label ? '`' + label.replace(/[^\w@./:+-]/g, '_') + '` ' : '';
  const fields = [name + item.decision, item.rule, item.evidence_rule, item.evidence_source,
    item.eligible_at && 'eligible at ' + item.eligible_at];
  return '- ' + fields.filter(Boolean).join(' · ');
}

export function createReport({control, subject, policy, evidence, now = Date.now(), findings,
  checked = findings.length, exclusions = [], exceptions_applied = []}) {
  const {coverage,decision} = outcome(findings);
  const next_action = nextAction(decision, findings);
  const lines = ['## Guardcycle · ' + decision, '', control + ' · Checked ' + checked + ' · Coverage: ' + coverage];
  if (subject.head) lines.push('Revision: ' + subject.head);
  if (subject.digest) lines.push('Digest: ' + subject.digest);
  lines.push('', ...findings.slice(0,30).map(describe));
  if (findings.length > 30) lines.push('- ' + (findings.length - 30) + ' more entries. See the JSON report.');
  lines.push('', 'Next action: ' + next_action);
  return {schema_version:'1.1', control, subject, producer, policy, evidence,
    evaluated_at:new Date(now).toISOString(), checked, findings, exclusions, exceptions_applied,
    coverage, decision, next_action, summary:lines.join('\n')};
}

// Compare with independently supplied expectations, never with fields copied
// from the candidate report. This checks consistency, not authorization.
export function matchesReport(report, {control, subject, policyDigest, expectedProducer = producer}) {
  if (!record(report) || report.schema_version !== '1.1' || report.control !== control ||
      !isDeepStrictEqual(report.subject,subject) || !isDeepStrictEqual(report.producer,expectedProducer) ||
      !/^sha256:[0-9a-f]{64}$/.test(policyDigest) || report.policy?.digest !== policyDigest ||
      !Array.isArray(report.evidence?.sources) || !report.evidence.sources.length ||
      !Number.isFinite(Date.parse(report.evaluated_at)) || !Array.isArray(report.exclusions) ||
      !Array.isArray(report.exceptions_applied) || !Number.isSafeInteger(report.checked) || report.checked < 0 ||
      !Array.isArray(report.findings) || !report.findings.every(f => record(f) &&
        typeof f.rule === 'string' && f.rule && Object.hasOwn(exitCode,f.decision) &&
        (f.evidence_decision === undefined || Object.hasOwn(exitCode,f.evidence_decision)))) return false;
  const {digest:declared,...settings} = report.policy;
  if (digest(settings) !== declared) return false;
  const {decision,coverage} = outcome(report.findings);
  return decision === report.decision && coverage === report.coverage;
}
