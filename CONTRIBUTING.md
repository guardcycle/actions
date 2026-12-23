# Contributing to Guardcycle

For a security concern, follow [private reporting](SECURITY.md). For other changes, describe the input, expected decision and actual result using a small synthetic example. Keep private package names, credentials, logs and real lockfiles out of submissions.

1. Read the [action contract](README.md) and review the code before running it.
2. Add a focused test with a passing example and a failing or incomplete one. Use simulated registry responses. Never install fixture packages or execute PR scripts.
3. Use an isolated offline environment with Node.js 24, Git, Linux Python 3 at `/usr/bin/python3`, a read-only checkout and writable temporary storage. Run `node --test` from the repository root. Report the command, outcome and any skipped checks.
4. Update the relevant guide and action metadata when changing behavior. Pin executable references by full commit or image digest and explain any new permissions.

For a focused check, start with `node --test test/review.test.mjs` for policy, `node --test test/process.test.mjs` for CLI and action parity or `node --test test/change.test.mjs` for composed Git review. Check [the examples](docs/adoption.md) from an empty consumer directory. Keep public requests disabled in tests. A passing test run grants no authority to publish or change protections.

Keep submissions small enough to review. The [MIT license](LICENSE) includes the copyright and permission notice.
