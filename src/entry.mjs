import {snapshot} from './snapshot.mjs';
import {readFileSync} from 'node:fs';
import {reviewWithRegistries, incomplete} from './review.mjs';
import {finish, hoursInput} from './io.mjs';
import {readPlan,reviewChange} from './change.mjs';

async function run() {
  const kind = process.env.GITHUB_EVENT_NAME;
  if (!['pull_request','merge_group'].includes(kind)) return incomplete('expected-pull-request');
  const {pull_request:pr, merge_group:group} = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const {INPUT_LOCKFILE: path, INPUT_CATALOG: catalog} = process.env;
  const base = kind === 'merge_group' ? group.base_sha : pr.base.sha;
  const head = kind === 'merge_group' ? group.head_sha : pr.head.sha;
  const lookup = process.env['INPUT_PUBLIC-LOOKUP'] ?? 'false';
  if (!['true','false'].includes(lookup)) return incomplete('invalid-public-policy');
  const repository = process.env.GITHUB_REPOSITORY ?? pr?.base.repo?.full_name;
  if (readPlan(base) !== undefined) {
    return reviewChange({repository,base,head,kind,lockfile:path,lookup:lookup === 'true',hours:hoursInput(),catalogPath:catalog,
      fork:kind === 'pull_request' && pr.head.repo?.fork === true});
  }
  return reviewWithRegistries({before: snapshot(base, path), after: snapshot(head, path),
    subject:repository ? {kind,repository,base,head,path} : undefined,
    privatePackages: snapshot(base, '.guardcycle/private.json', true),
    publicPackages: lookup === 'true' ? snapshot(base, '.guardcycle/public-packages.json') : undefined,
    catalog: snapshot(base, catalog), hours: hoursInput()});
}

let report;
try { report = await run(); } catch { report = incomplete('unreadable-git-input'); }
finish(report);
