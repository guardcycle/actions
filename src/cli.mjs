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
  const lookup = args.length === 5 && args[3] === '--public-policy';
  if (args.length !== 3 && !lookup) throw new Error('Expected base, candidate, catalog');
  result = await reviewWithRegistries({before: read(args[0]), after: read(args[1]), catalog: read(args[2]),
    publicPackages: lookup ? read(args[4]) : undefined});
} catch {
  result = incomplete('unreadable-input');
}
console.log(JSON.stringify(result));
process.exitCode = exitCode[result.decision];
