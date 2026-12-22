import {record} from './locks.mjs';

export const names = {
  npm: /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
  composer: /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/,
};
const maxBytes = 8 * 1024 * 1024;
const maxNames = 32;

// Validate both lists before opening any connection. A scope, host or prefix
// is never an authorization. The only possible request paths come from here.
export function publicEndpoints(policy, ecosystem) {
  if (!record(policy)) return null;
  const endpoints = new Map();
  for (const [manager, list] of Object.entries(policy)) {
    if (!Object.hasOwn(names, manager) || !Array.isArray(list)) return null;
    for (const name of list) {
      if (typeof name !== 'string' || name.length > 214 || !names[manager].test(name)) return null;
      if (manager === ecosystem) {
        endpoints.set(name, manager === 'npm'
          ? 'https://registry.npmjs.org/' + name.replace('/', '%2F')
          : 'https://repo.packagist.org/p2/' + name + '.json');
      }
    }
  }
  return endpoints;
}

export async function metadata(endpoint, fetchImpl, authorization) {
  const headers = {accept:'application/json'};
  if (authorization) headers.authorization = authorization;
  const response = await fetchImpl(endpoint, {
    headers, redirect:'error', credentials:'omit',
    referrerPolicy:'no-referrer', signal:AbortSignal.timeout(10000),
  });
  if (response.status !== 200 || response.redirected || !response.body ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw Error('Registry unavailable');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw Error('Oversize response');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

export function npmRelease(doc, name) {
  if (doc?.name !== name || !record(doc.versions)) return () => null;
  return version => {
    if (!Object.hasOwn(doc.versions, version)) return null;
    const release = doc.versions[version];
    if (release?.name !== name || release.version !== version || !record(release.dist)) return null;
    return {url:release.dist.tarball, integrity:release.dist.integrity,
      publishedAt:record(doc.time) && Object.hasOwn(doc.time, version) ? doc.time[version] : undefined};
  };
}

export function packagistRelease(doc, name, wanted) {
  const rows = doc?.packages?.[name];
  const compact = doc?.minified === 'composer/2.0';
  if (!Array.isArray(rows) || (!compact && doc.minified !== undefined)) return () => null;
  const releases = new Map();
  // Composer 2.0 P2 rows are deltas against the preceding row. Keep only
  // relevant fields and apply removals before indexing exact release tags.
  let current = {};
  for (const row of rows) {
    if (!record(row)) return () => null;
    if (!compact) current = {};
    for (const field of ['name','version','published-time','dist','source']) {
      if (Object.hasOwn(row, field)) {
        if (row[field] === '__unset') delete current[field];
        else current[field] = row[field];
      }
    }
    const {version,dist} = current;
    const source = current.source ?? undefined; // P2 can explicitly clear the source for a dist-only release.
    if (!wanted.has(version)) continue;
    if (current.name !== name || !record(dist) || typeof dist.type !== 'string' ||
        (source !== undefined && !record(source)) || releases.has(version)) {
      releases.set(version, null);
      continue;
    }
    const published = current['published-time'];
    releases.set(version, {url:dist.url, integrity:dist.reference, distType:dist.type,
      shasum:dist.shasum, source,
      publishedAt:typeof published === 'string' ? published.replace(/\+00:00$/, 'Z') : undefined});
  }
  return version => releases.get(version);
}

export async function resolvePublic({changes, catalog, ecosystem}, endpoints, fetchImpl = globalThis.fetch) {
  const groups = new Map();
  const resolved = new Map();
  const provider = ecosystem === 'npm' ? 'npm' : 'packagist';
  for (const {pkg} of changes) {
    if (Object.hasOwn(catalog,pkg.component) || !endpoints.has(pkg.name)) continue;
    if (pkg.directGit || (pkg.source && !pkg.url)) continue;
    if (ecosystem === 'npm' && (typeof pkg.url !== 'string' ||
        !pkg.url.startsWith('https://registry.npmjs.org/' + pkg.name + '/-/'))) continue;
    if (!groups.has(pkg.name)) {
      if (groups.size >= maxNames) {
        resolved.set(pkg.component,{provider,rule:'registry-limit'});
        continue;
      }
      groups.set(pkg.name,new Map());
    }
    groups.get(pkg.name).set(pkg.version,pkg.component);
  }

  const queue = groups.entries();
  async function worker() {
    for (const [name,versions] of queue) {
      try {
        const doc = await metadata(endpoints.get(name), fetchImpl);
        const lookup = ecosystem === 'npm' ? npmRelease(doc,name) : packagistRelease(doc,name,versions);
        for (const [version,component] of versions) {
          const evidence = lookup(version);
          resolved.set(component,evidence ? {provider,evidence} : {provider,rule:'registry-release-unavailable'});
        }
      } catch {
        // Never surface URLs, headers, response text or transport errors.
        for (const component of versions.values()) resolved.set(component,{provider,rule:'registry-unavailable'});
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(groups.size,4)},worker));
  return resolved;
}
