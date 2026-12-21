export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireField(condition) {
  if (!condition) throw new Error('Unsupported lockfile structure');
}

function names(entry, root) {
  const edges = ['dependencies', 'optionalDependencies', 'peerDependencies'];
  if (root) edges.push('devDependencies');
  return edges.flatMap(key => {
    if (!Object.hasOwn(entry, key)) return [];
    requireField(record(entry[key]));
    return Object.keys(entry[key]);
  });
}

// Walk declared edges, looking first inside each package, then at its ancestors.
// The chain is explanatory. Every physical entry is checked, even if unreachable.
function npmChains(packages) {
  const queue = [''];
  const chains = new Map([['', []]]);
  for (const path of queue) {
    const chain = chains.get(path);
    if (chain.length >= 32) continue;
    for (const name of names(packages[path], path === '')) {
      for (let dir = path; ; dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/node_modules/')))) {
        const child = (dir ? dir + '/' : '') + 'node_modules/' + name;
        if (Object.hasOwn(packages, child)) {
          if (!chains.has(child)) {
            chains.set(child, [...chain, name]);
            queue.push(child);
          }
          break;
        }
        if (!dir) break;
      }
    }
  }
  return chains;
}

function npm(lock) {
  const {packages} = lock;
  requireField([2, 3].includes(lock.lockfileVersion) && record(packages) && record(packages['']));
  const entries = [];
  for (const [path, pkg] of Object.entries(packages)) {
    if (path === '') continue;
    const match = /^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/((?:@[\w.-]+\/)?[\w.-]+)$/.exec(path);
    requireField(path.length <= 2048 && match && record(pkg) && !pkg.link);
    const name = match[1];
    requireField(pkg.name === undefined || name === pkg.name);
    requireField(pkg.hasInstallScript === undefined || typeof pkg.hasInstallScript === 'boolean');
    const url = pkg.resolved;
    const directGit = typeof url === 'string' && /^(?:git[+:@]|ssh:|https:\/\/[^#]+\.git#)/i.test(url);
    const cut = directGit ? url.indexOf('#') : -1;
    const gitRef = cut < 0 ? '' : url.slice(cut+1);
    const version = directGit && pkg.version === undefined ? 'git' : pkg.version;
    entries.push({name, version, location:path, url, directGit, gitRef,
      gitUrl:cut < 0 ? url : url.slice(0,cut), integrity:pkg.integrity, sensitive:pkg.hasInstallScript === true});
  }
  const chains = npmChains(packages);
  for (const pkg of entries) {
    pkg.chain = chains.get(pkg.location) ?? [];
    pkg.scope = pkg.chain.length === 0 ? 'unknown' : pkg.chain.length === 1 ? 'direct' : 'transitive';
  }
  return entries;
}

function composer(lock) {
  requireField(Array.isArray(lock.packages) && Array.isArray(lock['packages-dev']));
  const entries = [];
  const seen = new Set();
  for (const field of ['packages', 'packages-dev']) {
    for (const pkg of lock[field]) {
      requireField(record(pkg) && typeof pkg.name === 'string' && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(pkg.name));
      requireField(!seen.has(pkg.name));
      seen.add(pkg.name);
      if (pkg.source !== undefined) {
        requireField(record(pkg.source) && ['url', 'type', 'reference'].every(
          key => typeof pkg.source[key] === 'string' && pkg.source[key].length > 0));
      }
      entries.push({name: pkg.name, version: pkg.version, location: pkg.name,
        scope: field === 'packages' ? 'runtime' : 'dev',
        hasDist: pkg.dist != null, url: pkg.dist?.url, integrity: pkg.dist?.reference,
        source: pkg.source, distType: pkg.dist?.type ?? 'zip', shasum: pkg.dist?.shasum ?? '',
        sensitive: ['composer-plugin', 'composer-installer'].includes(pkg.type)});
    }
  }
  return entries;
}

export function parseLock(lock) {
  requireField(record(lock));
  const ecosystem = Object.hasOwn(lock, 'lockfileVersion') ? 'npm' : 'composer';
  const entries = ecosystem === 'npm' ? npm(lock) : composer(lock);
  for (const pkg of entries) {
    requireField(typeof pkg.version === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,127}$/.test(pkg.version));
    pkg.component = ecosystem + ':' + pkg.name + '@' + pkg.version;
  }
  return {ecosystem, entries};
}
