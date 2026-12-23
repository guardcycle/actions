# Respond to a failed check or an exposed service

Keep the original report, UTC times, trusted policy revision, expected repository and commit, artifact digest and platform together. Restrict access to reports, summaries and logs. Preserve the last known-good inventory and rollback artifacts. A missing reading leaves the case open.

The commands below are read-only diagnostics. Use Node.js 24 and a reviewed copy of this tree in a sibling directory named `actions`. Run from an isolated evidence directory with no credentials or network. Supply JSON as ordinary files from trusted systems. Never import evidence as executable code. Your release and operations teams control actual changes to CI, registries and services.

## Blocked or incomplete review

**Owner:** PR reviewer with the dependency or CI maintainer. Obtain both lock snapshots and the approved catalog. For [Git mode](reports.md#review-a-git-change-offline), use the exact event commits and base plan in the consumer checkout.

```sh
node ../actions/src/cli.mjs base.json candidate.json releases.json
```

- **Exit 1.** Read every blocking rule and the separate coverage field. If only age blocks, wait until the latest UTC eligibility and rerun the same revision. For artifact changes or install code, verify the origin and bytes independently or replace the dependency. Pin mutable CI references and review new permissions. Recheck all controls after each change.
- **Exit 2 or missing output.** Restore missing Git history, regular files, supported formats, required analyzers and evidence. A fork that cannot access a private base needs a separate trusted build. Never supply its PR job with credentials. Escalate unresolved omissions to the policy owner.
- **Exit 0.** Check the subject, expected count, coverage and exclusions. Rerun after any head change or new merge-group revision. Keep native audits mandatory. A suspicious origin or exposed credential needs immediate security review, even on a bot update.

## Expired or missing evidence

**Owner:** Evidence producer. For `stale-private-snapshot`, `missing-git-observation` or `conflicting-sources`, inspect the approved route, repository, full commit, capture time, age limit and last successful refresh. Keep public lookup off. Resolve overlapping routes in protected policy before any request.

```sh
node ../actions/src/cli.mjs base.json candidate.json releases.json --private-policy snapshot.json
```

At the age limit the snapshot is stale. Ask the authorized producer for a newly verified snapshot for the same identity. Preserve first observation only for unchanged evidence. A different source or commit starts a new clock. Never edit timestamps to pass. Repeat offline and confirm freshness and eligibility independently. Escalate repeated failures to the provider owner. Keep promotion closed while evidence is missing.

## Inventory or scanner data

**Owner:** Build and scanner maintainers. Collect the admitted build record, direct Trivy JSON, CycloneDX export, native replay JSON and scanner metadata. Supply these as `build`, `direct`, `sbom`, `replay` and `metadata` in `scan.json` for [scanReport](../src/scan.mjs). Set the threshold and maximum data age in trusted policy. This example uses HIGH and 24 hours.

```sh
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs';
import {scanReport} from '../actions/src/scan.mjs';
const {build, direct, sbom, replay, metadata} = JSON.parse(readFileSync('scan.json','utf8'));
const r = scanReport({build, direct, sbom, replay, metadata, threshold:'HIGH', maxAgeHours:24});
console.log(r.decision, r.coverage, r.checked, [...new Set(r.findings.map(f => f.rule))]);
JS
```

1. For `scan-data-unavailable`, check scanner version, database digest, update and scan times against UTC. At 24 hours this example requires new data. Have the authorized scanner operator retrieve a reviewed database from its approved source, verify the digest and integrity records, then repeat both scans on the same artifact with that data. Retain the old evidence.
2. For empty inventory, incompatible SBOM or replay mismatch, compare the platform, config and layer digests and full package names, types and versions. Re-export from the trusted artifact. Check for stripped metadata and development dependencies in production. Never fill missing observations from the lock.
3. Expect the intended count, matching inventories, fresh data, complete coverage and no blocking finding. The diagnostic only prints results. Escalate persistent discrepancies or unexpected bytes to build security and quarantine the artifact.

## Admission or signature failure

**Owner:** Release engineer. Hold publication and deployment. Use the independent provider requirement and actual check receipt, signed statement, verification key, build record, policy, SBOM, review and scan digests.

- Confirm the reviewed revision is still current. Check the provider's required check name, app, repository, revision and successful conclusion. [Admission](../src/promotion.mjs) rejects an optional successful check. A workflow dependency alone cannot prove enforcement. Escalate unavailable protection evidence to the repository administrator.
- Recompute the expected statement from trusted evidence and verify the Ed25519 signature with the separately provisioned public key. Reject PR-produced artifacts, unauthorized producers and changed inputs. Retrieve the artifact by digest through the authorized registry client and verify its bytes again. A mismatch goes to release security.
- Resume only after fresh admission and successful verification for that exact build. Do not retry with a weaker policy or a key supplied by the artifact.

## Digest drift or unexpected behavior

**Owner:** Runtime operator. Obtain a fresh independent reading and the desired service, role, replica, platform and digest. Prepare `runtime.json` with that `target`, an `observation` including `events`, and the protected `allowed` event list.

```sh
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs';
import {runtimeReport} from '../actions/src/monitor.mjs';
const {target, observation, allowed} = JSON.parse(readFileSync('runtime.json','utf8'));
const r = runtimeReport({target, observation, allowed});
console.log(r.decision, r.coverage, r.findings.map(f => f.rule));
JS
```

Stop the rollout on drift, missing telemetry or unexpected behavior. Compare the registry manifest and runtime identity for the same platform. Preserve evidence and escalate unexplained changes to incident response. Reconcile through an approved redeployment or rollback. Expect `running-digest`, complete coverage, approved events and a separate successful health check. An empty event list requires confirmed observation.

## New advisory, partial coverage and retirement

**Owner:** Service owner with the incident lead. Use [fleet evaluation](../src/fleet.mjs) with the full desired replica set, current readings, verified inventories, fresh advisory, protected exceptions and prior result.

1. Reevaluate existing digests even without a code change. Group identical platform digest, profile and advisory data for analysis. Track disposition per service. Record owner, affected and fixed versions, exposure, unknowns, drift and detection time. Route changed notifications once through the team's incident system.
2. Restore missing or duplicate readings and unhealthy replicas. For stopped tasks, verify the next definition. A stale advisory, missing inventory or lost reading needs a fresh independent observation. Ask operations to investigate missing [scheduled receipts](monitor.md). A manual run can restore data while the missed schedule remains a separate issue.
3. Use `planUpdate` with a verified parent graph. For a Supervisor-only fix, expect worker proposals and unchanged web and cron roles. Validate the graph offline with `node ../actions/docs/try.mjs bases`. Build the patch from a newly admitted commit. Recheck the new inventory, signature, digest and health before expanding rollout. Stop on any unexpected role, failed health check or drift.
4. **Rollback.** Reassess the retained prior digest against current data and policy, verify its signature and check availability before restoring it through the authorized deployer. If disallowed, halt and escalate for a forward fix. Confirm the runtime reading after rollback. Any reintroduced exposure stays open. Repeat admission and deployment of the correction when ready.
5. **Close only after retirement.** Require healthy matching readings for every intended replica, no unexpected replicas, no exposure, no unknowns, no drift and verified next definitions. An exception is a separate disposition. Record final readings and retirement time. Retain active and rollback inventories. Treat cleanup suggestions as a dry run.

## Compromised tool or action

**Owner:** Security lead. Follow [revocation and private reporting](../SECURITY.md). Deny the exact pin in protected policy, stop dependent runs and quarantine outputs. Inspect direct and nested references. For tool digests, use [toolReport](monitor.md#observe-and-revoke) with approved and revoked digests and the trusted run history. Expect `tool-revoked` even for a previously approved digest. Review affected permissions, rotate exposed credentials through their owners and reassess with an independent verified tool and data source. Keep gaps open. Restart only after replacement evidence passes and the compromised pin remains denied.
