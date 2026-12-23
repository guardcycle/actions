import {record} from './locks.mjs';

const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const action = /(?:^|\/)action\.ya?ml$/;
const commit = /^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*@(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const image = /^(?:docker:\/\/)?[\w./:-]+@sha256:[a-f0-9]{64}$/;

// Small block syntax only. Never interpret expressions, commands or YAML tags.
function inspect(text, path) {
  const refs = [], permissions = new Map(), parents = [], keys = new Set(), triggers = new Set();
  let unsupported = false, skip = Infinity, runtime;
  const lines = typeof text === 'string' ? text.split(/\r?\n/) : [];
  for (const [index, raw] of lines.entries()) {
    if (raw.length > 8192 || index >= 10000 || parents.length > 32) { unsupported = true; break; }
    const line = index + 1;
    const source = raw.replace(/(?:^|\s)#.*$/, '').trimEnd();
    if (!source) continue;
    const indent = source.length - source.trimStart().length;
    if (indent > skip) continue;
    skip = Infinity;
    const match = /^( *)(- +)?([\w-]+):(?: +(.*))?$/.exec(source);
    if (!match) { unsupported = true; continue; }
    const [, , bullet, key, scalar = ''] = match;
    while (parents.length && parents.at(-1).indent >= indent) parents.pop();
    if (bullet) parents.push({indent,key:'#' + line});
    const scope = parents.map(p => p.key).join('/');
    const name = scope ? scope + '/' + key : key;
    if (keys.has(name)) unsupported = true;
    keys.add(name);
    if (!scalar) parents.push({indent:indent + (bullet?.length ?? 0),key});
    if (/^[>|]/.test(scalar)) { unsupported = true; skip = indent; continue; }
    const value = scalar.replace(/^(['"])([^'"\\]*)\1$/, '$2');
    if (name === 'on' && value) triggers.add(value);
    if (scope === 'on') triggers.add(key);
    if (name === 'runs/using') runtime = value;
    if ((/^[&*!'"[\]{}]/.test(value) && key !== 'permissions') ||
        /^(if|continue-on-error)$/i.test(key) ||
        (key !== key.toLowerCase() && /^(uses|permissions|image|container)$/i.test(key))) unsupported = true;
    if (key === 'permissions') {
      const grants = new Map();
      if (value.startsWith('{') && value.endsWith('}')) {
        const inner = value.slice(1,-1).trim();
        for (const pair of inner ? inner.split(',') : []) {
          const entry = /^([a-z-]+):\s+(none|read|write)$/.exec(pair.trim());
          if (!entry || grants.has(entry[1])) unsupported = true;
          else grants.set(entry[1],entry[2]);
        }
      } else if (['read-all','write-all'].includes(value)) grants.set('*',value.slice(0,-4));
      else if (value) unsupported = true;
      permissions.set(name,{line,grants});
    } else if (permissions.has(scope)) {
      if (!['none','read','write'].includes(value)) unsupported = true;
      permissions.get(scope).grants.set(key,value);
    }
    if (['image','container','uses'].includes(key) && (key !== 'container' || value)) {
      const call = /^(jobs\/[\w-]+(\/steps\/#\d+)?|runs\/steps\/#\d+)$/.test(scope);
      if (key === 'uses' && !call || !value || !/^[\w@./:-]+$/.test(value)) unsupported = true;
      else refs.push({reference:value,line,kind:key === 'uses' && !value.startsWith('docker://') ? 'action':'image',
        site:scope.replace(/#\d+$/, '#') + '/' + key});
    }
  }
  if (workflow.test(path) || path.includes('/.github/workflows/')) {
    if (![...keys].some(key => /^jobs\/[\w-]+\/(?:uses|steps\/#\d+\/(?:uses|run))$/.test(key))) unsupported = true;
  } else if (runtime === 'composite') {
    if (![...keys].some(key => /^runs\/steps\/#\d+\/(uses|run)$/.test(key))) unsupported = true;
  } else if (runtime === 'docker') {
    if (!keys.has('runs/image')) unsupported = true;
  } else if (!/^node\d+$/.test(runtime) || !keys.has('runs/main')) unsupported = true;
  return {refs,permissions,unsupported,triggers};
}

function increases(prior, grants) {
  const rank = {none:0, read:1, write:2};
  for (const [scope,level] of grants) {
    if (rank[level] > (rank[prior?.get(scope) ?? prior?.get('*')] ?? 0)) return true;
  }
  return false;
}

export function checkCI({before,after,external = {},required = []} = {}) {
  const findings = [], exclusions = [];
  const add = (path,rule,decision,detail) => findings.push({path,rule,decision,...detail});
  if (!record(before) || !record(after) || !record(external) || !Array.isArray(required)) {
    add(null,'ci-input-unavailable','incomplete');
    return {findings,checked:0,exclusions};
  }
  const local = Object.keys(after).filter(path => workflow.test(path) || action.test(path));
  const pending = new Set(local), present = new Set(local.filter(path => workflow.test(path)));
  if (!local.length) add(null,'ci-input-unavailable','incomplete');
  let checked = 0;
  for (const path of pending) {
    const remote = Object.hasOwn(external,path) && commit.test(path);
    const current = inspect(remote ? external[path] : after[path],path);
    const old = remote ? current : inspect(before[path],path);
    if (workflow.test(path)) {
      for (const trigger of ['pull_request','merge_group']) {
        if (old.triggers.has(trigger) && !current.triggers.has(trigger)) {
          add(path,'ci-trigger-removed','block',{trigger});
        }
      }
    }
    checked++;
    if (current.unsupported || !remote && Object.hasOwn(before,path) && old.unsupported) {
      add(path,'ci-unsupported-yaml','incomplete');
    }
    for (const [name,{grants,line}] of current.permissions) {
      const prior = old.permissions.get(name) ?? old.permissions.get('permissions');
      if (increases(prior?.grants,grants)) add(path,'ci-permission-increase','block',{line,scope:name});
    }
    for (const name of old.permissions.keys()) {
      if (!current.permissions.has(name)) add(path,'ci-permissions-removed','incomplete',{scope:name});
    }
    const sites = new Map();
    for (const ref of old.refs) {
      if (!sites.has(ref.site)) sites.set(ref.site,[]);
      sites.get(ref.site).push(ref.reference);
    }
    for (const {reference,line,kind,site} of current.refs) {
      const previous = sites.get(site)?.shift();
      const detail = {reference,line};
      if (workflow.test(path) && site.endsWith('/uses')) present.add(reference);
      if (reference.startsWith('./') && kind === 'action') {
        const name = reference.slice(2);
        if (remote || ![name,name+'/action.yml',name+'/action.yaml'].some(key => pending.has(key))) {
          add(path,'ci-local-unavailable','incomplete',detail);
        }
        continue;
      }
      if (!(kind === 'image' ? image : commit).test(reference)) {
        add(path,'ci-mutable-reference','block',detail);
        continue;
      }
      if (previous && previous !== reference) add(path,'ci-pin-changed','pass',{...detail,previous});
      else add(path,'ci-pinned','pass',detail);
      if (kind === 'action') {
        if (Object.hasOwn(external,reference)) pending.add(reference);
        else add(path,'ci-external-unavailable','incomplete',detail);
      }
    }
  }
  for (const control of required) {
    if (typeof control !== 'string' || !control) add(null,'ci-required-invalid','incomplete');
    else if (!present.has(control)) add(workflow.test(control) ? control : null,'ci-required-removed','block',{control});
  }
  return {findings,checked,exclusions};
}
