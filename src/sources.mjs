import {record} from './locks.mjs';
import {names} from './registries.mjs';

export const commitId = /^(?!0+$)(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const project = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_.-]*)+$/;
const tokenId = /^[A-Z][A-Z0-9_]{0,47}$/;
const publicHost = /(^|\.)(npmjs\.(org|com)|packagist\.org|yarnpkg\.com)$/i;

function registryBase(value) {
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::\d+)?\/(?:[a-zA-Z0-9._-]+\/)*$/.test(value)) return false;
  const url = new URL(value);
  return url.href === value && !url.hostname.endsWith('.') && !publicHost.test(url.hostname);
}

// Scope stored observations to both the package identity and the approved source.
// A change of repository, registry or authentication principal invalidates the snapshot.
export function binding(key, route) {
  const {kind,registry,repo,token,username} = route;
  return JSON.stringify([key,kind,registry,repo,token,username,route.clock]);
}

export function sourcesValid(routes) {
  if (!record(routes) || Object.keys(routes).length > 32) return false;
  const credentials = new Map();
  try {
    for (const [key,route] of Object.entries(routes)) {
      const [manager,name,...extra] = key.split(':');
      if (!record(route) || !Object.hasOwn(names,manager) || extra.length || !name ||
          name.length > 214 || !names[manager].test(name)) return false;
      const {kind,registry,repo,commits,token,username,snapshot} = route;
      const fields = ['kind','snapshot','maxAgeHours'];
      if (route.maxAgeHours !== undefined && (!Number.isInteger(route.maxAgeHours) ||
          route.maxAgeHours < 1 || route.maxAgeHours > 8760)) return false;
      if (snapshot !== undefined && (!record(snapshot) || !record(snapshot.entries))) return false;
      if (kind !== 'git') {
        if (typeof token !== 'string' || !tokenId.test(token)) return false;
        const target = kind === 'github' ? 'https://api.github.com/' : registry;
        if (credentials.has(token) && credentials.get(token) !== target) return false;
        credentials.set(token,target);
        fields.push('token');
      }
      if (kind === manager) {
        if (!registryBase(registry)) return false;
        if (username !== undefined && (typeof username !== 'string' || !/^[\w.@-]{1,128}$/.test(username))) return false;
        if (route.clock !== undefined && route.clock !== 'observed') return false;
        fields.push('registry','username','clock');
      } else {
        if (typeof repo !== 'string' || !project.test(repo) || repo.endsWith('.git')) return false;
        fields.push('repo');
        if (kind === 'github') {
          if (repo.split('/').length !== 2) return false;
        } else if (kind === 'git') {
          if (repo.split('/')[0].endsWith('.') || !Array.isArray(commits) || !commits.length ||
              commits.some(id=>typeof id !== 'string' || !commitId.test(id))) return false;
          fields.push('commits');
        } else return false;
      }
      if (Object.keys(route).some(field=>!fields.includes(field))) return false;
    }
  } catch { return false; }
  return true;
}

export function gitRoute(route) {
  return route?.kind === 'git' || route?.kind === 'github';
}

export function gitRepository(value) {
  if (typeof value !== 'string') return null;
  const match = /^(?:git\+)?(?:https:\/\/|ssh:\/\/git@)([a-zA-Z0-9.-]+)\/(.+)$/.exec(value)
    ?? /^git@([a-zA-Z0-9.-]+):(.+)$/.exec(value);
  if (!match) return null;
  const path = match[1]+'/'+match[2].replace(/\.git$/,'');
  return project.test(path) ? path : null;
}

function gitRecord(pkg, route, entries) {
  const mismatch = {decision:'block',rule:'artifact-mismatch'};
  const ref = pkg.directGit ? pkg.gitRef : pkg.source?.reference;
  if (typeof ref !== 'string' || !commitId.test(ref)) return {decision:'block',rule:'unpinned-git'};
  const expected = route.kind === 'github' ? 'github.com/'+route.repo : route.repo;
  if (pkg.directGit) {
    if (gitRepository(pkg.gitUrl) !== expected ||
        (pkg.integrity !== undefined && pkg.integrity !== ref)) return mismatch;
  } else {
    if (pkg.source?.type !== 'git' || gitRepository(pkg.source.url) !== expected) return mismatch;
    // Composer may use a ZIP in preference to source. Only recognize an
    // independently derived GitHub archive for the very same commit.
    if (pkg.hasDist && (route.kind !== 'github' || pkg.distType !== 'zip' || pkg.shasum !== '' ||
        pkg.integrity !== ref || pkg.url !== 'https://api.github.com/repos/'+route.repo+'/zipball/'+ref)) return mismatch;
  }
  if (route.kind === 'git' && !route.commits.includes(ref)) return mismatch;
  return {observed:true, timestamp:entries[ref]};
}

export function privateRecord(pkg, ecosystem, route, now) {
  const {snapshot} = route;
  if (route.maxAgeHours !== undefined) {
    const captured = Date.parse(snapshot?.capturedAt);
    if (!Number.isFinite(captured) || new Date(captured).toISOString() !== snapshot.capturedAt ||
        captured > now || now - captured >= route.maxAgeHours * 3600000) {
      return {rule:'stale-private-snapshot'};
    }
  }
  const entries = snapshot?.binding === binding(ecosystem+':'+pkg.name,route) ? snapshot.entries : {};
  if (gitRoute(route)) return gitRecord(pkg,route,entries);
  if (pkg.directGit || (pkg.source && !pkg.hasDist)) return {decision:'block',rule:'artifact-mismatch'};
  return {evidence:Object.hasOwn(entries,pkg.version) ? entries[pkg.version] : undefined,
    observedRegistry:route.clock === 'observed'};
}
