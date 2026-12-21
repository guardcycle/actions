import {readFileSync, statSync} from 'node:fs';
import {reviewWithRegistries, incomplete, exitCode} from './review.mjs';

function read(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('Invalid input');
  return JSON.parse(readFileSync(path, 'utf8'));
}

const args = process.argv.slice(2);
let result;
try {
  const options = new Map();
  for (let i=3;i<args.length;i+=2) {
    const key = args[i];
    if (!['--public-policy','--private-policy'].includes(key) || options.has(key)) throw Error();
    options.set(key,read(args[i+1]));
  }
  result = await reviewWithRegistries({before: read(args[0]), after: read(args[1]), catalog: read(args[2]),
    publicPackages: options.get('--public-policy'), privatePackages: options.get('--private-policy')});
} catch {
  result = incomplete('unreadable-input');
}
console.log(JSON.stringify(result));
process.exitCode = exitCode[result.decision];
