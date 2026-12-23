# Offline operations checks

Run `node --test test/monitor.test.mjs` with Node 24. The functions in
[`src/monitor.mjs`](../src/monitor.mjs) accept trusted caller inputs. They
neither install a timer nor collect events. Keep receipts, permission lists
and affected runs private. All times below are UTC milliseconds.

## Dispatch and watch

Call `operationsDue({trigger, now, critical})` once per scheduled minute,
using the planned slot even on a delayed start. A `manual` trigger selects
all four jobs. Use the same handlers for both triggers.

| Job | Scheduled time in UTC | Work |
| --- | --- | --- |
| lock-audit | Daily 03:17 | Review all lock entries against an empty base of the same format |
| rescan | Daily 03:17, or 00:17, 06:17, 12:17 and 18:17 for critical services | Reevaluate active inventories with updated data |
| full-compare | Monday 05:23 | Compare full scan and SBOM replay for every active artifact |
| monthly-review | First day 06:41 | Call `monthlyReport({scope, permissions, allowed, costCents, budgetCents})` with observed grants, approved grants and costs in the same currency |

Use `trigger: 'scheduled'` for the table. Record a receipt only after a job
finishes, including jobs that report a risk. A receipt records execution,
not coverage or approval. Run a separate watcher after the chosen deadline.
Give it its own schedule and clock. A missing receipt produces `incomplete`.

```js
import {checkReceipts} from './src/monitor.mjs';

const slot = Date.parse('2026-06-01T03:17:00Z');
const result = checkReceipts({scope:'web', slot, now:slot + 3600000,
  expected:['lock-audit','rescan'],
  receipts:[{scope:'web', slot, trigger:'scheduled', job:'lock-audit', completed:slot+500}]});
// result.findings identifies the missing rescan.
```

## Observe and revoke

- Pass the expected service, role, replica, platform and digest in `target`
  to `runtimeReport({target, observation, allowed})`. An observation carries
  the same fields and an array of event labels in `events`. An empty array
  means the source confirmed no events. Omit it for unavailable telemetry.
  A changed digest or event outside the allowlist blocks.
- Before any scanner use, call `toolReport({tool, approved, revoked, runs})`
  with its immutable SHA-256 digest and two lists of digests from trusted
  policy. Only `pass` admits a tool. A revoked digest blocks even when
  approved. Supply the trusted execution history as rows of
  `{id, tool, artifact, permissions}` with both digests and permission names.
  An empty history means there were no executions.
- For each entry in `affected_runs`, review the exposed permissions and
  reevaluate the original artifact with a separate approved tool and data
  source. Verify the artifact digest independently. Keep missing evidence
  open. A replacement assessment does not restore tool approval.

The caller supplies scheduling, trustworthy logs, data freshness, enforcement
and independent reassessment. Report digests alone do not authenticate inputs.
