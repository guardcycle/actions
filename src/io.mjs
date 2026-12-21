import {appendFileSync} from 'node:fs';
import {exitCode} from './review.mjs';

export function hoursInput() {
  const raw = process.env['INPUT_MINIMUM-HOURS'] ?? '72';
  return /^[1-9]\d{0,3}$/.test(raw) ? Number(raw) : NaN;
}

export function finish(report) {
  const {GITHUB_OUTPUT, GITHUB_STEP_SUMMARY} = process.env;
  const {decision, checked, findings, coverage, eligible_at} = report;
  const outputs = ['decision=' + decision];
  if (eligible_at) outputs.push('eligible-at=' + eligible_at);
  if (coverage) outputs.push('coverage=' + coverage, 'checked=' + checked);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, outputs.join('\n') + '\n');

  const items = findings ?? [report];
  const lines = ['## Guardcycle · ' + decision, ''];
  if (coverage) lines.push(`Checked ${checked} changed entries. Coverage: ${coverage}.`, '');
  for (const item of items.slice(0, 30)) {
    const name = item.evidence_source?.startsWith('private-') ? 'Private dependency '
      : item.component ? '`' + item.component.replace(/[^\w@./:+-]/g, '_') + '` ' : '';
    const when = item.eligible_at ? ' · eligible at ' + item.eligible_at : '';
    const evidence = item.evidence_rule ? ' · ' + item.evidence_rule : '';
    const source = item.evidence_source ? ' · ' + item.evidence_source : '';
    lines.push('- ' + name + item.decision + ' · ' + item.rule + evidence + source + when);
  }
  if (items.length > 30) lines.push('- ' + (items.length - 30) + ' more entries. Use the CLI for the full report.');
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  console.log('Guardcycle: ' + decision + ' · ' + (checked ?? 1) + ' evaluated');
  process.exitCode = exitCode[decision];
}
