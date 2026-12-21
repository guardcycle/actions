# Guardcycle Actions

Two offline proofs of concept for GitHub Actions. Review npm and Composer lock changes, or check the age of one trusted release. Node.js 24 and Git are enough for the local suite. Nothing installs, executes or contacts the packages under review.

## Try it locally

```sh
node --test
node src/cli.mjs base.json candidate.json releases.json
```

The CLI takes two lock snapshots and a trusted release catalog. It prints one JSON report. Use `node --test` for a self-contained demonstration, including a real temporary Git history with an attempted catalog substitution.

| Exit | Decision | Meaning |
| --- | --- | --- |
| 0 | `pass` | All supported changes met the policy, or there were no relevant changes |
| 1 | `block` | At least one release is too recent, its artifact changed or it needs installation code review |
| 2 | `incomplete` | Evidence is missing, invalid or unsupported. Treat this as a failed required check |

A confirmed block takes precedence over missing evidence. `coverage` remains `incomplete` if another entry could not be evaluated. The CLI includes per-entry findings, UTC eligibility, remaining seconds and a best-effort npm dependency chain. The action exposes `decision`, `checked` and `coverage` and writes a limited job summary.

## Pull request action

Place a reviewed catalog on the protected base branch **before** enabling the check. Replace `<FULL_COMMIT_SHA>` with a reviewed commit from this repository. This example is for GitHub-hosted Linux runners.

```yaml
name: Review dependency changes
on: pull_request
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: guardcycle/actions@<FULL_COMMIT_SHA>
        with:
          lockfile: package-lock.json
          catalog: .guardcycle/releases.json
          minimum-hours: '72'
```

For PHP, set `lockfile` to `composer.lock`. Run once per lock path. Both revisions must contain a supported file. The action uses the pull request event’s base and head commit IDs and reads regular Git blobs directly. It ignores local file contents and proposed changes to the catalog. Missing history, symlinks, unsupported events and unreadable inputs fail closed.

Protect workflow changes separately. Someone able to edit the required workflow can otherwise change its inputs or skip the check. Do not execute pull request code in a privileged context. No secrets, registry access or write permissions are required.

## Trusted release catalog

Use the registry’s verified publication instant in UTC. The action accepts ISO timestamps with seconds, optionally three fractional digits, and a trailing `Z`. Do not copy a release time from a PR, a package author’s date or the lock itself. In this prototype a maintainer curates the catalog separately. It must come from a trusted source independent of the candidate. A missing entry requires review.

```json
{
  "npm:demo@2.0.0": {
    "url": "https://registry.example.invalid/demo-2.0.0.tgz",
    "integrity": "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    "publishedAt": "2026-03-10T10:00:00Z"
  },
  "composer:demo/tool@v1.0.0": {
    "url": "https://dist.example.invalid/demo.zip",
    "integrity": "1111111111111111111111111111111111111111",
    "publishedAt": "2026-03-10T10:00:00Z"
  }
}
```

For npm, match `resolved` and SHA-512 SRI `integrity`. For Composer ZIP archives, match `dist.url` and `dist.reference`, a 40- or 64-digit lowercase hex revision. Include `shasum` if the distribution declares one. For a package with a source fallback, also provide a reviewed `source` object containing the Git `type`, HTTPS `url` and exact `reference`. A Git revision identifies source code. The action compares metadata only and never downloads or verifies package bytes. Use synthetic values only for tests.

## Standalone cooldown

```yaml
- uses: guardcycle/actions/dependency-cooldown@<FULL_COMMIT_SHA>
  with:
    published-at: '2026-03-10T10:00:00Z'
    minimum-hours: '72'
```

Supply a timestamp from a trusted producer. The action returns `decision` and, for a valid timestamp, `eligible-at`. Both actions default to 72 hours and allow 1–8760 whole hours. At the exact boundary the release passes. A future date is incomplete. Only the test API accepts an injected clock.

## Scope of this prototype

- npm lockfile versions 2 and 3 with a `packages` map. Workspace links and aliases are unsupported. The first dependency chain is explanatory, with a 32-hop traversal limit. Unreachable entries are still checked.
- Composer locks with `packages` and `packages-dev` lists. Runtime and dev are separate scopes. A lock alone cannot establish the complete direct/transitive graph.
- This is a delta check. Removals, unrelated manifest changes, registry configuration and unchanged historical dependencies are outside its scope. It does not replace native audit, lock consistency checks, sandboxing or vulnerability scanning.
- Installation review covers the npm `hasInstallScript` flag and Composer plugin types visible in the lock. Other install hooks may exist.
- Use ordinary JSON files up to 8 MiB each. Treat reports as potentially sensitive. There is no stable release yet.
