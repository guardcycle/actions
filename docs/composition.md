# Actions and reusable workflows

[Review](../.github/workflows/review.yml) checks one npm or Composer lock and can run [cooldown](../.github/workflows/cooldown.yml) in parallel for a separate release. The lock review already checks age. Use the extra job for a tool outside the lock.

## JavaScript actions in this tree

All action inputs and outputs are strings. The [two-job example](adoption.md#move-the-check-into-a-pull-request) shows both entry points at the same engine commit.

| Action | Input | Required or default | Meaning |
| --- | --- | --- | --- |
| [Root](../action.yml) | `lockfile` | Required | Relative path to an npm or Composer lock in both commits. With a [base plan](reports.md#review-a-git-change-offline), select a member of its lock list. The review covers the whole list. |
| Root | `catalog` | `.guardcycle/releases.json` | Trusted base path. Use an empty object when no local records are needed. |
| Root | `public-lookup` | `false` | Only `true` enables [approved public requests](../README.md#automatic-dates-for-public-packages). The allowlist must exist in the base. |
| [Standalone cooldown](../dependency-cooldown/action.yml) | `published-at` | Required | Trusted UTC instant with seconds and optional three fractional digits, ending in `Z`. Missing, invalid or future dates give `incomplete`. |
| Both | `minimum-hours` | `72` | Whole hours from 1 through 8760. The exact boundary passes. A base plan may increase the minimum. |

- The root action returns `decision`, `coverage` and `checked` (changed lock entries). Its job needs `contents: read` for checkout. Use full history and disable persisted checkout credentials. It reads regular Git blobs at the `pull_request` base/head or `merge_group` base/head revisions. Missing history, unsupported events and symlinks fail closed.
- Standalone cooldown returns `decision` and, for valid evidence and policy, `eligible-at` in UTC. Give its job `permissions: {}`. It needs no checkout and makes no registry calls. The caller must establish artifact identity.
- Both write a job summary and fail the process for `block` or `incomplete`. Neither requires secrets. GitHub still needs access to retrieve actions and any checkout. Keep private producer jobs separate. The optional collector in a full checkout has no action inputs and returns a temporary `path`. It stays disabled in these examples.

## Workflow interfaces

Both use `workflow_call` with string inputs. They declare no secrets. The review workflow requires `lockfile`, defaults `minimum-hours` to `'72'` and `published-at` to `''`. It uses the default catalog with public lookup disabled. Its lock job requests only `contents: read`. Its optional cooldown job requests no permissions. The cooldown workflow alone requires `published-at`, defaults `minimum-hours` to `'72'` and needs no repository permissions. Keep checkout, action and workflow revisions under separate review.

## Try the caller

Review the workflow at `a1b6fa4b5ec06ba6d6ddb3c5dce31f9811de980f702e8df0620216cc99a0fe29` and the engine it references at `a74c80df6cb83fb9edf6f4f75b641dbd32266cad7d3e0fc34799bdcacb0f79cc`. Protect the caller against unreviewed changes. To use local workflow files instead, copy both reviewed files to the consumer's `.github/workflows/` and use `./.github/workflows/review.yml`. The nested call uses the same commit as the review workflow.

Use a consumer with a supported lock in both revisions and a trusted [release catalog](../README.md) at `.guardcycle/releases.json` in the base. The following caller uses a synthetic timestamp. Replace it with trusted evidence or omit the input.

```yaml
name: Review dependencies
on: pull_request
permissions: {}
jobs:
  dependencies:
    permissions:
      contents: read
    uses: guardcycle/actions/.github/workflows/review.yml@a1b6fa4b5ec06ba6d6ddb3c5dce31f9811de980f702e8df0620216cc99a0fe29
    with:
      lockfile: package-lock.json
      minimum-hours: '72'
      published-at: '2020-01-01T00:00:00Z'
  verify:
    needs: dependencies
    runs-on: ubuntu-24.04
    timeout-minutes: 1
    env:
      REVIEW: ${{ needs.dependencies.outputs.decision }}
      COVERAGE: ${{ needs.dependencies.outputs.coverage }}
      AGE: ${{ needs.dependencies.outputs.cooldown-decision }}
    steps:
      - run: test "$REVIEW" = pass && test "$COVERAGE" = complete && test "$AGE" = pass
```

Omitting `published-at` or passing an empty string disables the extra job. Remove the corresponding age assertion in that case. If the extra check is mandatory, retain the assertion so a missing timestamp fails verification. Never source evidence from a PR description or author. The review reads Git blobs at the event base and head. Registry lookups are disabled. Neither workflow accepts secrets or runs consumer code.

## Interpret the result

- `decision`, `coverage` and `checked` describe only the lock review. A block can coexist with incomplete coverage.
- `cooldown-decision` and `eligible-at` describe the extra release. The example becomes eligible at `2020-01-04T00:00:00.000Z`. Skipped checks provide no evidence.
- Require the workflow to succeed. Both `block` and `incomplete` fail the relevant job. Consult the job summary on failure. Missing outputs or a cancelled run cannot establish a pass.

Calling `./.github/workflows/cooldown.yml` alone yields `decision` and `eligible-at`. The caller's `needs` dependency orders jobs within a run. It cannot require a check for merge. Before [admission](incidents.md#admission-or-signature-failure), verify the actual provider requirement, issuing app and successful conclusion on the effective revision independently.
