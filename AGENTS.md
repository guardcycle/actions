# Guardcycle action development

- Keep runtime code dependency-free unless an addition has a documented reason. Use Node.js 24 built-ins and run `node --test`. No install or build step is required.
- The root action reads immutable Git blobs. Keep the candidate, base evidence and wall clock separate. Never import code from a consumer or interpolate its data into workflow commands.
- Public lookups must stay opt-in. Only exact names from the base policy may reach fixed endpoints. Keep unit tests offline and assert every outgoing request in mixed private/public cases. Never turn candidate URLs into requests.
- Keep authenticated collection outside PR jobs. Preserve the distinction between publication and trusted first observation. Never derive Git age from repository timestamps. Test both commit identity and source binding.
- The CLI and both actions share policy semantics. Reproduce policy changes in `test/review.test.mjs` and event or exit-code changes in `test/process.test.mjs`.
- Keep external actions pinned to reviewed full commits. Keep public examples synthetic and free of private repository names, tokens and logs.
- For a rule change, see `.agents/skills/guardcycle-rule/SKILL.md`. Do not create releases or move tags as part of tests.
