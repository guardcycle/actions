import {execFileSync} from 'node:child_process';

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024,
  });
}

export function snapshot(sha, path, optional = false) {
  if (typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new Error('Expected commit');
  if (typeof path !== 'string' || !/^[a-zA-Z0-9._/-]+$/.test(path) ||
      path.split('/').some(part => ['', '.', '..'].includes(part))) throw new Error('Expected relative path');
  const line = git('ls-tree', '-z', sha, '--', path);
  if (!line && optional) return {};
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(line);
  if (!match || match[2] !== path) throw new Error('Expected regular file');
  return JSON.parse(git('cat-file', 'blob', match[1]));
}
