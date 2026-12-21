import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {reviewWithRegistries, incomplete} from './review.mjs';
import {finish, hoursInput} from './io.mjs';

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024,
  });
}

function snapshot(sha, path) {
  if (typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new Error('Expected commit');
  if (typeof path !== 'string' || !/^[a-zA-Z0-9._/-]+$/.test(path) ||
      path.split('/').some(part => ['', '.', '..'].includes(part))) throw new Error('Expected relative path');
  const line = git('ls-tree', '-z', sha, '--', path);
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(line);
  if (!match || match[2] !== path) throw new Error('Expected regular file');
  return JSON.parse(git('cat-file', 'blob', match[1]));
}

async function run() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return incomplete('expected-pull-request');
  const {pull_request: pr} = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const {INPUT_LOCKFILE: path, INPUT_CATALOG: catalog} = process.env;
  const base = pr.base.sha, head = pr.head.sha;
  const lookup = process.env['INPUT_PUBLIC-LOOKUP'] ?? 'false';
  if (!['true','false'].includes(lookup)) return incomplete('invalid-public-policy');
  const result = await reviewWithRegistries({before: snapshot(base, path), after: snapshot(head, path),
    publicPackages: lookup === 'true' ? snapshot(base, '.guardcycle/public-packages.json') : undefined,
    catalog: snapshot(base, catalog), hours: hoursInput()});
  return {...result, subject: {base, head, path}};
}

let report;
try { report = await run(); } catch { report = incomplete('unreadable-git-input'); }
finish(report);
