# Guardcycle Actions

Review npm and Composer lock changes, or check the age of one trusted release. Both actions work offline by default. Dependency review can also fetch publication dates for explicitly approved public names. Node.js 24 and Git are enough for the local suite. No package is installed or executed.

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

Protect workflow changes separately. Someone able to edit the required workflow can otherwise change its inputs, send data independently or skip the check. Do not execute pull request code in a privileged context. No secrets or write permissions are required.

## Automatic dates for public packages

1. Review which **exact names** may be disclosed publicly. Commit `.guardcycle/public-packages.json` on the protected base branch. Omit private names entirely. Do not generate the list from a candidate lock. An empty object authorizes nothing.
2. Keep `.guardcycle/releases.json` in the base as well. Use `{}` when all evidence will come from registries. A local entry always wins, even if invalid.
3. Add `public-lookup: 'true'` to the action's `with` block. The check covers changed entries on each PR, including Dependabot PRs. Re-run the check after the cooldown expires or after a transient failure.

Example policy for two public packages

```json
{
  "npm": ["is-number"],
  "composer": ["psr/log"]
}
```

In the CLI, supply a **trusted** policy and catalog from outside the proposed changes. An untrusted policy could disclose names.

```sh
node src/cli.mjs base.json candidate.json releases.json --public-policy public-packages.json
```

| Source | Request and evidence |
| --- | --- |
| [npm](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md) | One full metadata GET at `registry.npmjs.org/<name>`. Scoped names use `@scope%2Fname`. Match `time[version]` and the exact version's tarball URL and SHA-512 integrity. Only standard public npm tarball paths qualify. |
| [Packagist](https://packagist.org/apidoc) | One GET at `repo.packagist.org/p2/<vendor>/<package>.json`. Expand Composer 2.0 deltas. Match the exact tag including any `v` prefix, distribution, source and registry `published-time`. The author-controlled `time` is ignored. |
| Private or unlisted | Zero requests for these names. Use the local catalog from a trusted private source. Without evidence the check is incomplete. |

### Privacy and limits

- Approval is per name, across versions. A new name needs a separate reviewed base change. Only lowercase exact names are supported. Wildcards and unknown policy keys invalidate the whole policy before any request. Use the local catalog for mirrored or ambiguous names, including a private fork sharing a public name.
- The action requests only the approved name from its fixed registry. It never follows redirects or URLs in lockfiles and ignores registry configuration files. Requests contain no version, lock, credentials or project identifier. The registry still sees the approved name, request time and runner IP. The CLI report and job summary contain component names and should stay in a trusted environment.
- An enabled action requires a regular policy file in the PR base. Neither proposed edits nor checkout files can authorize new names. Protect the workflow, catalog and policy with review rules. Treat a registry as a source of metadata, with its own compromise risk.
- Up to 32 distinct lookups per invocation, four at once, 10 seconds and 8 MiB per response. Multiple versions of the same name share a request. No persistent cache or retry against another host. Failures produce incomplete coverage (`registry-limit`, `registry-unavailable`, `registry-release-unavailable` or missing evidence). A missing or invalid date cannot pass. An artifact mismatch blocks.
- `node --test` uses simulated transport. The separate public CI probe `node scripts/check-public.mjs` contacts only npm for `is-number` and Packagist for `psr/log`. It checks known dates and artifact identity without reading any consumer lock.

## Private registries and Git

Use the [private evidence collector](collect-evidence/README.md) in a protected private workflow. The PR action reads `.guardcycle/private.json` from its base automatically when present. No registry secrets belong in PR jobs. Explicit private sources take priority over catalog entries. Overlap with a public authorization fails closed.

The collector supports private npm and Composer P2 metadata, GitHub commit observations and reviewed Git inventories. Git requires an exact repository and full commit. Its waiting period starts at first trusted observation. Reports distinguish observation from publication. The CLI accepts `--private-policy` alongside `--public-policy`.

## Trusted release catalog

Use the registry’s verified publication instant in UTC. The catalog accepts ISO timestamps with seconds, optionally three fractional digits, and a trailing `Z`. Do not copy a release time from a PR, a package author’s date or the lock itself. Curate the catalog independently of the candidate. Do not put private entries in a public repository.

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
