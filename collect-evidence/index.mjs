import {appendFileSync, mkdtempSync, readFileSync, writeFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {snapshot} from '../src/snapshot.mjs';
import {collect} from '../src/collect.mjs';

const env = process.env;
const args = process.argv.slice(2);
const policy = '.guardcycle/private.json';

function fromEvent() {
  if (args.length || !['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)) throw Error();
  const {repository} = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,'utf8'));
  if (repository?.private !== true || repository.fork !== false || !repository.default_branch ||
      env.GITHUB_REF !== 'refs/heads/'+repository.default_branch || !env.GITHUB_OUTPUT ||
      !env.RUNNER_TEMP || /[\r\n]/.test(env.RUNNER_TEMP)) throw Error();
  return snapshot(env.GITHUB_SHA,policy);
}

function local() {
  if (args.length !== 2 || statSync(args[0]).size > 8*1024*1024) throw Error();
  return JSON.parse(readFileSync(args[0],'utf8'));
}

try {
  const action = env.GITHUB_ACTIONS === 'true';
  const output = await collect(action ? fromEvent() : local());
  const file = action ? join(mkdtempSync(join(env.RUNNER_TEMP,'guardcycle-')),'private.json') : args[1];
  writeFileSync(file,JSON.stringify(output,null,2)+'\n',{flag:'wx',mode:0o600});
  if (action) appendFileSync(env.GITHUB_OUTPUT,'path='+file+'\n');
  console.log('Guardcycle evidence ready');
} catch {
  console.error('Guardcycle evidence incomplete. Check the trusted event, policy, output and provider access.');
  process.exitCode = 2;
}
