# Compare manifests, locks and production inventories

Run the offline examples in the full source checkout with `node --test test/manifest.test.mjs` on Node.js 24. The checks accept parsed JSON objects. They never install packages or read from registries.

```js
import { checkManifest, checkInstalled } from './src/manifest.mjs';

const review = checkManifest({
  ecosystem: 'npm',
  before: { lockfileVersion: 3, packages: { '': {} } },
  beforeManifest: {},
  after: {
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { demo: '^1.0.0' } },
      'node_modules/demo': { version: '1.1.0' },
    },
  },
  afterManifest: { dependencies: { demo: '^1.0.0' } },
});

const output = checkInstalled({
  ecosystem: 'composer',
  lock: { packages: [{ name: 'demo/lib', version: '1.0.0' }], 'packages-dev': [] },
  installed: { dev: false, packages: [{ name: 'demo/lib', version: '1.0.0' }] },
});
```

## Before the build

Supply matching base and proposed revisions of the lock and manifest. Use `npm` for lock v2/v3 with `package.json`, or `composer` for `composer.lock` with `composer.json`.

- The direct declarations come from `dependencies` and `devDependencies` or `require` and `require-dev`. Other locked packages are classified as transitive. The check does not prove reachability. It omits PHP, extension and library platform requirements and does not check npm peer or optional constraints.
- Direct constraints support stable three-part exact versions and caret ranges starting at major version 1 or later. Unsupported ranges give incomplete coverage. Missing, incompatible or misplaced resolutions block. For npm the proposed root lock declarations must also match the manifest.
- Findings show the component, physical location, direct or transitive scope and runtime or dev phase. The `changes` list records additions, removals and changes in version, origin URL, artifact identity, installation code, declaration or scope. A new install hook, Composer plugin or same-version artifact replacement blocks. Run the separate dependency review for age, source policy and trusted artifact evidence.

## After a trusted build

Read metadata independently from the final output. With npm, pass an array of observed `{name, version, location}` records. Use paths such as `node_modules/demo` and preserve nested copies. With Composer, pass the `installed.json` object containing `packages`. Compare exact observed versions against the corresponding production lock entries.

An absent runtime package, a different version, an unexpected package or a development package in production blocks. Development entries absent as expected are listed under `exclusions`. Empty or missing metadata, including a stripped bundle, produces `installed-unavailable` with incomplete coverage. This check compares package metadata only. It cannot verify that bundled code matches those labels.

`checkManifest` returns `findings`, `checked` and `exclusions`. The Git review wraps these as `manifest-review`. `checkInstalled` directly returns a [version 1.1 report](reports.md#consume-the-result) with control `installed-review`. The `installed-metadata` subject hashes the parsed inventory in a one-element array. The policy binds the ecosystem, runtime phase and lock digest. The count covers completed findings. Keep reports within the review audience because names and locations can identify private components.
