# Guardcycle Actions

This repository ships the review engine, CLI and JavaScript actions. Keep the runtime dependency-free unless a documented requirement justifies a dependency. Use Node 24 and Git in a reviewed, digest-pinned container. Unit tests run offline with a read-only checkout and writable temporary storage.

## Choose the smallest test

| Change | Read first | Run from this checkout |
| --- | --- | --- |
| Lock format, identity, age or decision | [parser](src/locks.mjs) → [policy](src/review.mjs) | `node --test test/review.test.mjs` |
| Registry, disclosure or request budget | [public metadata](src/registries.mjs) | `node --test test/registries.test.mjs` |
| Git, events, CLI, summary or exit | [snapshots](src/snapshot.mjs), [entry](src/entry.mjs), [outputs](src/io.mjs) | `node --test test/process.test.mjs` |
| Authenticated producer | [collector boundaries](collect-evidence/README.md), [sources](src/sources.mjs) | Use synthetic evidence only |

For behavior changes follow [guardcycle-rule](.agents/skills/guardcycle-rule/SKILL.md). Run `node --test` before handoff.

## Preserve the contract

- Candidate blobs are data. Use the event base for policy and evidence. Never install packages, import consumer code or interpolate untrusted values into commands.
- Public access is opt-in. Assert the exact requests against fixed hosts. Candidate URLs and unapproved names must never drive requests.
- Keep the producer outside PRs. Bind Git observations to repository and full commit. Author time cannot establish publication.
- Check [root](action.yml) and [standalone](dependency-cooldown/action.yml) metadata against their entry points and [README](README.md). Keep examples synthetic, pin external actions to reviewed commits and leave releases and tags untouched.
