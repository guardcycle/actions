# Guardcycle Actions

Find the dependency that makes a pull request wait, the artifact that changed under the same version, or the evidence still missing. Guardcycle reads lockfiles as data before installation. It runs offline by default.

**Development preview.** These guides describe this source tree. The [pinned GitHub example](docs/adoption.md#move-the-check-into-a-pull-request) pins the engine separately from the reusable workflows. There is no stable release.

[Try it offline](docs/adoption.md) · [Actions and workflows](docs/composition.md) · [CLI and JSON](docs/reports.md) · [Troubleshooting](docs/incidents.md) · [Private reporting](SECURITY.md)

## Try it locally

From a reviewed checkout, use Node.js 24 without installing packages. The first example injects a clock and checks the same synthetic release twice.

```sh
node docs/try.mjs library
```

```text
2h block 2026-01-04T00:00:00.000Z
72h pass 2026-01-04T00:00:00.000Z
```

The first check has 70 hours left. The second passes at the exact boundary. [Create a lock and run the CLI](docs/adoption.md#1-library-without-containers), bring a [service artifact](docs/adoption.md#2-bring-an-artifact-from-ci), or [plan a base image update](docs/adoption.md#3-plan-a-shared-base-update). All three examples work without Docker, registry access or credentials.

## Choose a check

| Input | Supported here | Limit |
| --- | --- | --- |
| JavaScript | npm lock v2/v3 with a `packages` map, [manifest and bundle metadata](docs/manifest.md) | No workspace links or aliases. The first chain stops at 32 hops. Every physical entry is considered, even if unreachable. |
| PHP | Composer `packages` and `packages-dev`, [manifest and installed metadata](docs/manifest.md) | A lock alone cannot establish the complete dependency graph. Production and development are separate. |
| Java | [Maven resolved JSON tree and shaded JAR, Gradle runtime lock and verification XML](docs/resolved.md) | Separate offline library calls. A POM alone is insufficient. |
| Python | [pip exact requirements with hashes and a platform wheel](docs/resolved.md) | One approved index and tag. No dependency resolution. |
| Mixed project | [Base plan](docs/reports.md#review-a-git-change-offline) for npm and Composer locks, [CI](docs/ci-review.md) and [selected sources](docs/source-checks.md) | Git required. Narrow YAML and text profiles. Other artifact formats need separate checks. |
| Build and runtime | [Inventory, scan comparison, admission and delivery](docs/reports.md#verify-the-artifact-and-follow-up), [monitoring](docs/monitor.md) | Library functions consume evidence supplied by your trusted systems. You own the build, scanner, registry, scheduler and deployment. |

Node.js 24 and Git run the core. The Java and Python checks and the full test suite also need Linux Python 3 at `/usr/bin/python3`. Use regular JSON files up to 8 MiB each for lock review. Keep native audits, lock consistency checks, sandboxing and vulnerability scanning. The lock delta alone omits removals and unchanged history. Install-code checks see only npm `hasInstallScript` and Composer plugin or installer types.

## Read the decision

| CLI exit | Decision | Next step |
| --- | --- | --- |
| 0 | `pass` | Check scope, exclusions and expected entry count before continuing. A zero-change review can pass. |
| 1 | `block` | Resolve each confirmed risk. For age alone, repeat at or after the last eligibility time. |
| 2 | `incomplete` | Restore evidence or tooling and rerun. Keep the required check closed. |

A confirmed block takes precedence over missing evidence. Always read `coverage` separately. The CLI writes one JSON report. The root action writes a bounded summary and three outputs. Neither a passing report nor a successful optional job authorizes promotion.

## Protect the inputs

For Git review, put the catalog and policies on the protected base **before** enabling the check. Protect the caller and any reusable workflows independently. Give PR jobs no secrets or write permissions. Read the actual event commits, including bot submissions, and keep proposed code inert. See [the interface reference](docs/composition.md) for permissions, events and outputs.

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

In [file mode](docs/reports.md), supply a **trusted** policy and catalog from outside the proposed changes. An untrusted policy could disclose names.

| Source | Request and evidence |
| --- | --- |
| [npm](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md) | One full metadata GET at `registry.npmjs.org/<name>`. Scoped names use `@scope%2Fname`. Match `time[version]` and the exact version's tarball URL and SHA-512 integrity. Only standard public npm tarball paths qualify. |
| [Packagist](https://packagist.org/apidoc) | One GET at `repo.packagist.org/p2/<vendor>/<package>.json`. Expand Composer 2.0 deltas. Match the exact tag including any `v` prefix, distribution, source and registry `published-time`. The author-controlled `time` is ignored. |
| Private or unlisted | Zero requests for these names. Use the local catalog from a trusted private source. Without evidence the check is incomplete. |

### Privacy and limits

- Approval is per name, across versions. A new name needs a separate reviewed base change. Only lowercase exact names are supported. Wildcards and unknown policy keys invalidate the whole policy before any request. Use the local catalog for mirrored or ambiguous names, including a private fork sharing a public name.
- The action requests only the approved name from its fixed registry. It never follows redirects or URLs in lockfiles and ignores registry configuration files. Requests contain no version, lock, credentials or project identifier. The registry still sees the approved name, request time and runner IP. The CLI report and job summary contain component names and should stay in a trusted environment.
- An enabled action requires a regular policy file in the PR base. Neither proposed edits nor checkout files can authorize new names. Protect the workflow, catalog and policy with review rules. Treat a registry as a source of metadata, with its own compromise risk.
- Up to 32 distinct lookups per lock review, four at once, 10 seconds and 8 MiB per response. Multiple versions of the same name in one lock share a request. Each path in a plan has a separate budget. No persistent cache or retry against another host. Failures produce incomplete coverage (`registry-limit`, `registry-unavailable`, `registry-release-unavailable` or missing evidence). A missing or invalid date cannot pass. An artifact mismatch blocks.
- `node --test` uses simulated transport. The separate public CI probe `node scripts/check-public.mjs` contacts only npm for `is-number` and Packagist for `psr/log`. It checks known dates and artifact identity without reading any consumer lock.

## Private registries and Git

Keep the private evidence collector (`collect-evidence/README.md` in the full source checkout) disabled during adoption. The PR action reads an approved `.guardcycle/private.json` snapshot from its base when present. No registry secrets belong in PR jobs. Explicit private sources take priority over catalog entries. Overlap with a public authorization fails closed for that ecosystem.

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

[Contribute](CONTRIBUTING.md) · [MIT license](LICENSE) · [Report a vulnerability or revoke a compromised pin](SECURITY.md)
