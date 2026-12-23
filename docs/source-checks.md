# Check source files before a build

Use [checkSources](../src/source-checks.mjs) with reviewed paths and analyzer names from the protected base. Read each candidate regular file as text at the proposed revision. Keep a missing file in the input with a `null` value so the report records the gap. The function reads no files itself. It never imports, executes or sends candidate content anywhere.

```js
import { checkSources } from './src/source-checks.mjs';

const required = ['secrets', 'config', 'sast'];
const files = {
  'app/.env': 'API_TOKEN=${CI_TOKEN}',
  'app/.npmrc': 'strict-ssl=true',
  'app/main.js': 'JSON.parse(input)',
};
const clean = checkSources({ files, required });
const risk = checkSources({
  files: { ...files, 'app/.npmrc': 'strict-ssl=false', 'app/main.js': 'eval(input)' },
  required: [...required, 'unavailable'],
});
```

The clean example checks five file and rule pairs. The second keeps both blocks and adds an incomplete finding for the unavailable analyzer. Pass the returned `findings`, `checked` and `exclusions` to [createReport](../src/report.mjs) with trusted control, subject, policy and evidence metadata. The combined decision is `block` with `incomplete` coverage.

| Analyzer | Files | Blocking rule | Suggested fix |
| --- | --- | --- | --- |
| `secrets` | All supplied text | `literal-credential` matches common literal assignments to API key, API token and npm `_authToken` fields | Remove the literal, rotate exposed credentials and reference an environment variable |
| `config` | Files named `.npmrc` | `npm-strict-ssl` matches a line setting `strict-ssl=false` | Restore certificate verification |
| `sast` | JS and TS files including JSX, TSX, CommonJS and ES module extensions | `javascript-eval` matches direct `eval(` calls | Parse data with a suitable parser or use an explicit operation allowlist |

## Coverage and privacy

- Omitting `required` enables all three analyzers. Duplicate names run once. An empty or invalid list, unavailable analyzer, absent file set, unsafe relative path, missing text, NUL or Unicode replacement character yields an incomplete finding. Unknown names and unsafe paths are omitted from the output.
- Only applicable pairs count toward `checked`. For example, a text file named `notes.txt` gets only the secrets check. If no readable file matches a selected analyzer, the result records `<analyzer>:no-applicable-file` when other readable inputs exist. A run with zero applicable checks is incomplete.
- A finding identifies the file and rule, with the first matching line numbered from one. The result never copies snippets or credential values from the body. The secrets check also masks paths containing detected values. Use non-sensitive paths and keep reports within the review audience.
- These are narrow text patterns. They can flag comments or strings and miss indirect calls, other credential formats or settings supplied elsewhere. A pass covers the supplied inputs and enabled rules only. The caller must enforce which paths and analyzers are required.

Run `node --test test/source-checks.test.mjs` with Node.js 24 from the repository root for offline examples.
