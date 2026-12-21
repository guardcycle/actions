---
name: guardcycle-rule
description: Use when adding or debugging a Guardcycle lockfile adapter, release-age rule or action output in this repository.
---

# Review a rule change

Start with the exact input that distinguishes a pass from an incomplete result. Use synthetic URLs ending in `.invalid`. Reproduce the issue with `node --test test/review.test.mjs` before changing `src/locks.mjs` or `src/review.mjs`.

| Concern | Check |
| --- | --- |
| Time | Assert one millisecond before eligibility and equality. Inject `now` only into the library test. |
| Evidence | Tie origin and integrity to the exact component. Missing data must stay visible alongside a confirmed block. |
| Event | Exercise `test/process.test.mjs` against a real Git base and head. Check the summary, outputs and process exit. |
| Registry privacy | Record every request in `test/registries.test.mjs`. Unapproved, unchanged and locally covered entries must cause zero lookups. Test both a proposed policy change and a registry failure. |

For a release published at 10:00 UTC and evaluated at noon, a 72-hour minimum leaves 252000 seconds. A passing test that checks only a nonzero exit can hide a parse failure. Assert the rule and component too. Run `node --test` from the repository root before reporting results.
