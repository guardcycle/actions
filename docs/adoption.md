# Try Guardcycle from another project

Start with Node.js 24 and a reviewed copy of this tree in a sibling folder named `actions`. Run the examples from an empty directory beside it. They use synthetic inputs, work offline and require no Docker daemon, credentials or package installation. Read [the example](try.mjs) before running it.

## Choose a starting point

| Your project | First check | What it covers | What you still need |
| --- | --- | --- | --- |
| Library | [Lock review](../README.md) | npm lock v2/v3 or Composer lock changes, publication age and artifact metadata | Native audits, protected base evidence and workflow review |
| Service with its own build | [Inventory](../src/delivery.mjs) | A JSON bundle with a component list, bound to the hash of its bytes | Trusted producer, independent inventory and vulnerability checks |
| Shared base images | [Update planning](../src/fleet.mjs) | Transitive impact in a supplied base graph | Verified base digests, rebuild, rollout and observation |
| One release outside a lock | [Cooldown](../dependency-cooldown/action.yml) | Age from a trusted UTC timestamp | Independent version and artifact identity |

### 1. Library without containers

```sh
node ../actions/docs/try.mjs library
```

At two hours the change blocks. The same package passes exactly at 72 hours on January 4, 2026 UTC. This demo injects a clock. To try the CLI with its real clock, create three synthetic files in that empty directory.

```sh
printf '%s\n' '{"lockfileVersion":3,"packages":{"":{}}}' > base.json
node --input-type=module <<'JS'
import {writeFileSync} from 'node:fs';
const url = 'https://registry.example.invalid/demo.tgz';
const integrity = 'sha512-' + 'A'.repeat(86) + '==';
const packages = {'':{dependencies:{demo:'1.0.0'}},
  'node_modules/demo':{version:'1.0.0', resolved:url, integrity}};
writeFileSync('candidate.json', JSON.stringify({lockfileVersion:3, packages}));
writeFileSync('releases.json', JSON.stringify({
  'npm:demo@1.0.0':{url, integrity, publishedAt:'2020-01-01T00:00:00Z'}
}));
JS
node ../actions/src/cli.mjs base.json candidate.json releases.json
```

Expect one JSON report with `decision=pass`, `coverage=complete` and `checked=1`. For an omission, substitute a separate catalog containing only `{}`. Expect exit 2 and `missing-evidence`. For a mismatch, use a copy of the candidate with a different tarball URL. Expect exit 1 and `artifact-mismatch`. Read coverage even on exit 1. For a real comparison, obtain the catalog independently of the proposed lock. See [the CLI reference](reports.md) for trusted Git inputs and policies.

### 2. Bring an artifact from CI

Here the build emits a JSON bundle. Create a sample in the empty directory or use a matching file from a trusted build.

```sh
printf '%s' '{"components":[{"type":"npm","name":"demo","version":"1.0.0"}]}' > bundle.json
node ../actions/docs/try.mjs service bundle.json
```

Expect a SHA-256 digest followed by `pass 1`. Replacing the list with `[]` yields `incomplete 0` and exit 2. The example uses a synthetic revision and platform. Bind those fields to your actual build before comparing digests. The bundle declares its own inventory, so this check alone cannot establish completeness or authorize promotion. Use the [inventory runbook](incidents.md#inventory-or-scanner-data) for discrepancies.

### 3. Plan a shared base update

```sh
node ../actions/docs/try.mjs bases
```

A Supervisor change proposes only the worker. A PHP change proposes the worker, web and cron roles. Adapt the parent graph and role mapping to your builds. Nothing is deployed or removed.

## Move the check into a pull request

Use this source tree for the examples above. The two jobs below pin the engine, which includes base plans. The example program and [reusable workflows](composition.md) are separate from that commit. Verify repository access and review each pin before enabling a caller.

```yaml
name: Review dependencies
on: pull_request
permissions: {}
jobs:
  lock:
    permissions:
      contents: read
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: guardcycle/actions@a74c80df6cb83fb9edf6f4f75b641dbd32266cad7d3e0fc34799bdcacb0f79cc
        with:
          lockfile: package-lock.json
  age:
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - uses: guardcycle/actions/dependency-cooldown@a74c80df6cb83fb9edf6f4f75b641dbd32266cad7d3e0fc34799bdcacb0f79cc
        with:
          published-at: '2020-01-01T00:00:00Z'
```

Keep either job independently. For the lock job, commit the [catalog](../README.md#trusted-release-catalog) at `.guardcycle/releases.json` on the protected base first. Both commits must contain the lock. Check for `pass`, complete coverage and the expected count of changes. For the age job, replace the demonstration date with trusted evidence for an additional release. The sample becomes eligible at `2020-01-04T00:00:00.000Z`.

For a single caller, follow [the composition guide](composition.md) using reviewed local workflow copies. External invocation needs a reviewed commit containing both workflow files. Require successful jobs and protect the workflow independently. Never install proposed dependencies in this job or supply PR secrets.

[MIT license](../LICENSE) · [Contributing](../CONTRIBUTING.md) · [Private reporting and revocation](../SECURITY.md)
