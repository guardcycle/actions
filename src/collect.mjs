import {Buffer} from 'node:buffer';
import {metadata, npmRelease, packagistRelease} from './registries.mjs';
import {cooldown, sameArtifact, supportedArtifact} from './review.mjs';
import {binding, commitId, gitRoute, sourcesValid} from './sources.mjs';

function requireValid(value) {
  if (!value) throw Error('Invalid source or unavailable evidence');
}

function request(key, route, env) {
  if (route.kind === 'git') return null;
  const token = env['GUARDCYCLE_TOKEN_'+route.token];
  requireValid(typeof token === 'string' && /^[!-~]+$/.test(token));
  const authorization = route.username
    ? 'Basic '+Buffer.from(route.username+':'+token).toString('base64') : 'Bearer '+token;
  const name = key.split(':')[1];
  let endpoint;
  switch (route.kind) {
    case 'github': endpoint = 'https://api.github.com/repos/'+route.repo+'/commits?per_page=100'; break;
    case 'npm': endpoint = route.registry+name.replace('/','%2F'); break;
    case 'composer': endpoint = route.registry+'p2/'+name+'.json'; break;
  }
  return {endpoint,authorization};
}

function gitEntries(route, doc, scope, now) {
  const prior = route.snapshot?.binding === scope ? route.snapshot.entries : {};
  const ids = route.kind === 'git' ? route.commits : doc.map(item=>item.sha);
  requireValid(ids.length > 0 && ids.length <= 100);
  const entries = {};
  for (const id of ids) {
    requireValid(typeof id === 'string' && commitId.test(id));
    // Keep an observation only while the same trusted source still lists it.
    entries[id] = cooldown(prior[id],now).published_at ?? new Date(now).toISOString();
  }
  return entries;
}

function safeUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.search && !url.hash && !url.username && !url.password;
  } catch { return false; }
}

function registryEntries(route, name, doc, now, scope) {
  const {kind,snapshot} = route;
  const prior = snapshot?.binding === scope ? snapshot.entries : {};
  const npm = kind === 'npm';
  const versions = new Set(npm ? Object.keys(doc.versions) : doc.packages[name].map(row=>row.version));
  const lookup = npm ? npmRelease(doc,name) : packagistRelease(doc,name,versions);
  const entries = Object.create(null);
  for (const version of versions) {
    if (typeof version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,127}$/.test(version)) continue;
    const item = lookup(version);
    if (!item || !safeUrl(item.url)) continue;
    const entry = {url:item.url,integrity:item.integrity};
    if (!npm) {
      entry.shasum = item.shasum ?? '';
      entry.distType = item.distType;
      if (item.source) {
        const {url,type,reference} = item.source;
        if (!safeUrl(url)) continue;
        entry.source = {url,type,reference};
      }
    }
    if (!supportedArtifact(entry,kind)) continue;
    if (route.clock === 'observed') {
      const last = prior[version];
      entry.observedAt = last && sameArtifact(last,entry) && cooldown(last.observedAt,now).published_at
        ? last.observedAt : new Date(now).toISOString();
    } else {
      if (!cooldown(item.publishedAt,now).published_at) continue;
      entry.publishedAt = item.publishedAt;
    }
    entries[version] = entry;
  }
  requireValid(Object.keys(entries).length);
  return entries;
}

// Run only in a trusted, isolated producer. No candidate lock or PR input.
export async function collect(routes, {now,env=process.env,fetchImpl=globalThis.fetch}={}) {
  requireValid(sourcesValid(routes) && Object.keys(routes).length);
  const jobs = Object.entries(routes).map(([key,route])=>({key,route,req:request(key,route,env)}));
  const output = {};
  for (const {key,route,req} of jobs) {
    const doc = req && await metadata(req.endpoint,fetchImpl,req.authorization);
    const observed = now ?? Date.now();
    const scope = binding(key,route);
    const entries = gitRoute(route) ? gitEntries(route,doc,scope,observed)
      : registryEntries(route,key.split(':')[1],doc,observed,scope);
    output[key] = {...route,snapshot:{binding:scope,entries,capturedAt:new Date(observed).toISOString()}};
  }
  requireValid(Buffer.byteLength(JSON.stringify(output,null,2)+'\n') <= 8*1024*1024);
  return output;
}
