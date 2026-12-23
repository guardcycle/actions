import {execFileSync} from 'node:child_process';

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024,
  });
}

function requireCommit(sha) {
  if (typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new Error('Expected commit');
}

export function readText(sha, path, optional = false) {
  requireCommit(sha);
  if (typeof path !== 'string' || !/^[a-zA-Z0-9._/-]+$/.test(path) ||
      path.split('/').some(part => ['', '.', '..'].includes(part))) throw new Error('Expected relative path');
  const line = git('ls-tree', '-z', sha, '--', path);
  if (!line && optional) return undefined;
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(line);
  if (!match || match[2] !== path) throw new Error('Expected regular file');
  return git('cat-file', 'blob', match[1]);
}

export function snapshot(sha, path, optional = false) {
  const text = readText(sha,path,optional);
  return text === undefined ? {} : JSON.parse(text);
}

export function ciFiles(sha) {
  requireCommit(sha);
  const paths = git('ls-tree','-r','--name-only','-z',sha).split('\0')
    .filter(p => /^(?:\.github\/workflows\/[^/]+|(?:.*\/)?action)\.ya?ml$/.test(p));
  if (paths.length > 128) throw new Error('Too many CI files');
  let bytes = 0;
  return Object.fromEntries(paths.map(path => {
    const text = readText(sha,path);
    bytes += Buffer.byteLength(text);
    if (bytes > 8 * 1024 * 1024) throw new Error('CI input too large');
    return [path,text];
  }));
}
