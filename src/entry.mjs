import {snapshot} from './snapshot.mjs';
import {readFileSync} from 'node:fs';
import {reviewWithRegistries, incomplete} from './review.mjs';
import {finish, hoursInput} from './io.mjs';

async function run() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return incomplete('expected-pull-request');
  const {pull_request: pr} = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const {INPUT_LOCKFILE: path, INPUT_CATALOG: catalog} = process.env;
  const base = pr.base.sha, head = pr.head.sha;
  const lookup = process.env['INPUT_PUBLIC-LOOKUP'] ?? 'false';
  if (!['true','false'].includes(lookup)) return incomplete('invalid-public-policy');
  const result = await reviewWithRegistries({before: snapshot(base, path), after: snapshot(head, path),
    privatePackages: snapshot(base, '.guardcycle/private.json', true),
    publicPackages: lookup === 'true' ? snapshot(base, '.guardcycle/public-packages.json') : undefined,
    catalog: snapshot(base, catalog), hours: hoursInput()});
  return {...result, subject: {base, head, path}};
}

let report;
try { report = await run(); } catch { report = incomplete('unreadable-git-input'); }
finish(report);
