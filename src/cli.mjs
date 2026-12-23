import {readFileSync, statSync} from 'node:fs';
import {reviewWithRegistries, incomplete, exitCode} from './review.mjs';
import {reviewChange} from './change.mjs';

function read(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('Invalid input');
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function run(args) {
  if (args[0] === '--change') {
    if (args.length !== 4) return incomplete('invalid-arguments');
    return reviewChange({repository:args[1],base:args[2],head:args[3]});
  }
  const options = new Map();
  for (let i=3;i<args.length;i+=2) {
    const key = args[i];
    if (!['--public-policy','--private-policy'].includes(key) || options.has(key)) throw Error();
    options.set(key,read(args[i+1]));
  }
  return reviewWithRegistries({before: read(args[0]), after: read(args[1]), catalog: read(args[2]),
    publicPackages: options.get('--public-policy'), privatePackages: options.get('--private-policy')});
}
const result = await run(process.argv.slice(2)).catch(() => incomplete('unreadable-input'));
console.log(JSON.stringify(result));
process.exitCode = exitCode[result.decision];
