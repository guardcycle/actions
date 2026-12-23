import {appendFileSync} from 'node:fs';
import {exitCode} from './review.mjs';

export function hoursInput() {
  const raw = process.env['INPUT_MINIMUM-HOURS'] ?? '72';
  return /^[1-9]\d{0,3}$/.test(raw) ? Number(raw) : NaN;
}

export function finish(report) {
  const {GITHUB_OUTPUT, GITHUB_STEP_SUMMARY} = process.env;
  const {decision, checked, coverage, eligible_at} = report;
  const outputs = ['decision=' + decision];
  if (eligible_at) outputs.push('eligible-at=' + eligible_at);
  if (report.control !== 'dependency-cooldown') outputs.push('coverage=' + coverage, 'checked=' + checked);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, outputs.join('\n') + '\n');

  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, report.summary + '\n');
  console.log('Guardcycle: ' + decision + ' · ' + (checked ?? 1) + ' evaluated');
  process.exitCode = exitCode[decision];
}
