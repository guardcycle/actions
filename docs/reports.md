# CLI and JSON reference

## Compare two files

Run Node.js 24 from an isolated consumer directory beside the reviewed `actions` checkout. The following lines show syntax. Brackets mean optional arguments.

```text
node ../actions/src/cli.mjs BEFORE AFTER CATALOG [--private-policy SNAPSHOT] [--public-policy ALLOWLIST]
node ../actions/src/cli.mjs --change OWNER/REPO BASE_SHA HEAD_SHA
```

In file mode, supply two parsed-as-JSON locks of the same ecosystem and a [trusted catalog](../README.md#trusted-release-catalog). Each input must be a regular file up to 8 MiB. Keep evidence and policies outside the proposed changes. Each flag takes one path and can occur once. Only `--public-policy` opts into [network requests](../README.md#automatic-dates-for-public-packages). `--private-policy` consumes a trusted snapshot offline. File mode always uses 72 hours and the current clock. [Try a complete example](adoption.md#1-library-without-containers).

Both modes write a single JSON object to stdout. Exit 0 means `pass`, 1 means `block` and 2 means `incomplete`. Preserve the exit code while saving or parsing stdout. A missing process result, partial write or unparsable document cannot authorize the next step.

## Review a Git change offline

Save a plan like this in the protected base at `.guardcycle/review.json`. Both locks must exist in both commits. The plan selects the manifest to compare for each lock. The default trusted catalog is `.guardcycle/releases.json`. Only paths listed under `sources` are checked for code findings.

```json
{
  "hours": 72,
  "locks": ["web/package-lock.json", "api/composer.lock"],
  "manifests": {"web/package-lock.json": "web/package.json", "api/composer.lock": "api/composer.json"},
  "sources": {"paths": ["web/app.js", "web/.npmrc"], "required": ["secrets", "config", "sast"]},
  "ci": {"required": [".github/workflows/test.yml"], "external": {}},
  "requires_private_build": true
}
```

Run inside the consumer's Git checkout. Set `BASE` and `HEAD` to the full lowercase 40- or 64-digit commit IDs from a trusted event. Replace the synthetic repository name with its actual owner and repository. No optional CLI flags apply to this mode.

```sh
node ../actions/src/cli.mjs --change demo/service "$BASE" "$HEAD"
```

The [root action](composition.md) in this tree requires a lock from the plan and keeps its usual outputs. A plan accepts 1–32 unique lock paths and up to 128 selected source paths. It uses the greater of the caller minimum (72 hours for the CLI) and the configured hours. The review rechecks the delta for each lock. Omitted controls appear in `exclusions`. The CLI runs offline as a pull request in this mode. A fork that requires a private build receives partial coverage on the action. The CLI cannot establish fork status or whether GitHub enforces a check. Re-evaluate the exact revision in a trusted process before promotion.

- [CI review](ci-review.md) reads workflow and action files as data. Supply reviewed external metadata keyed by the exact reference to resolve transitive uses. Missing metadata is incomplete.
- [Source checks](source-checks.md) redact sensitive values and identify the applicable path and rule. Use [manifest comparison](manifest.md) for npm and Composer. Check [resolved artifacts](resolved.md) separately for Java and Python.
- The optional `advisories` map uses component IDs such as `npm:demo@1.0.0` and severities `low`, `moderate`, `high` or `critical`. High and critical entries block. A protected `exceptions` array may waive only `minimum-release-age`. Each entry must bind `rule`, exact versioned `component`, `artifact` integrity value, full head `sha`, `owner`, `reason` and UTC `expires_at`. An age waiver leaves other risks active. Proposed policy edits do not authorize a change.
- A private route with `maxAgeHours` requires a snapshot with UTC `capturedAt` in millisecond precision. At expiry the route is incomplete. Renew from an independent source while preserving the original observation for the same identity. The review requires no credentials.

## Consume the result

| JSON fields | Contract |
| --- | --- |
| `schema_version`, `control` | String `"1.1"` and the specific control. The strict consumer rejects other versions. |
| `subject` | File review uses `kind: lock` and `base_digest` / `digest` of the parsed snapshots, each wrapped in an array. Git uses `kind` (`pull_request` or `merge_group`), `repository`, `base`, `head` and `path`. Artifact reports include a digest and platform where available. |
| `producer`, `policy` | The producer has a name and a revision derived from the sorted JavaScript source modules. Policy includes settings or their hashes and a digest over the settings. Object digests use SHA-256 over JSON in current key order with a `sha256:` prefix. Preserve the original encoding and key order. |
| `evidence`, `evaluated_at` | Source labels and control-specific digests or dates. The evaluation time is UTC. Check evidence age independently. |
| `decision`, `coverage` | A confirmed `block` wins over `incomplete`, then `pass`. Coverage is `incomplete` if a finding or its underlying evidence is incomplete, otherwise `complete` for the supported scope. |
| `checked`, `findings` | Changed lock entries for lock and change reviews. Other controls count the items examined. Each finding has a rule and decision. Look for component, path, scope, chain, `evidence_rule`, `evidence_decision`, `eligible_at` and `remaining_seconds` where present. |
| `exclusions`, `exceptions_applied` | Arrays of skipped scope and applied exceptions. Confirm scope and exception authority before proceeding. |
| `next_action`, `summary` | Human guidance and Markdown with at most 30 findings. Use JSON for processing. Restrict access to both representations. |

`dependency-review` handles a single lock. `change-review` adds per-lock `reviews` and selected `controls` for manifests, CI and source checks. [Installed metadata](manifest.md) and [resolved artifacts](resolved.md) return their own reports. GitHub step outputs are a subset of the report, with hyphenated `eligible-at` for the independent cooldown. A file digest alone cannot establish Git revision evidence.

Use [matchesReport](../src/report.mjs) with an independent subject and policy. Use [checkAdmission](../src/promotion.mjs) with a protected provider's required check, app identity and conclusion for the exact revision. An arbitrary JSON receipt is untrusted. Keep attestations, keys, build inputs and the authority to publish outside the PR. Treat any missing evidence or revoked tool as a failed prerequisite.

## Verify the artifact and follow up

1. Build once from admitted inputs. Bind repository, revision, platform, parent, final digest and provenance. [inventoryReport](../src/delivery.mjs) accepts normalized components with type, name and version.
2. [scanReport](../src/scan.mjs) compares Trivy native results and a replay of the matching CycloneDX export. Set the required severity threshold and data lifetime for your environment. The demonstration uses a critical threshold and 24 hours. Review all findings even below the threshold.
3. In the trusted producer, sign the exact release statement with [signRelease](../src/promotion.mjs). Verify it against an independently provisioned Ed25519 public key and recomputed inputs before publishing by digest. Verify the bytes again after retrieval and repeat admission before rollback. No key distribution or registry access is provided by this module.
4. [verifyDelivery](../src/delivery.mjs) links a Git-bound single-lock `dependency-review`, build, inventory and observation. Keep the composed `change-review` for admission. [evaluateFleet](../src/fleet.mjs) groups observations by platform digest, profile and advisory data, then tracks each service independently. Keep the prior result for deduplication. Use [monitoring](monitor.md) to detect missed checks and revoked tools.

All examples are local prototypes. The controls do not establish branch protection, cloud roles, a release or a production deployment. See [the response guide](incidents.md) for missing evidence, discrepancies and rollback.
