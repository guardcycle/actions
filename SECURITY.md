# Security reports and revoked versions

This project is a development preview. We review reports against the current development code. There is no supported release series yet. Include the exact affected commit or image digest.

## Report privately

Sign in to GitHub and open **Security → Advisories → Report a vulnerability** in [guardcycle/actions](https://github.com/guardcycle/actions/security/advisories). Private vulnerability reporting is enabled here. Check the repository and the private reporting form before submitting. If the form is unavailable, stop and request a private contact without disclosing details. Keep vulnerability details out of issues, discussions and pull requests.

Describe the affected control, observed impact, smallest synthetic reproduction and expected behavior. Omit tokens, real lockfiles, private names and raw logs.

## Respond to a compromised pin

1. Stop promotion and deny the affected commit or digest in protected policy. Check direct and nested workflow references.
2. Identify affected runs, artifacts and granted permissions. Quarantine their outputs and revoke exposed credentials through the appropriate owner.
3. Review an independent known-good revision, verify its provenance and pin it explicitly. Recheck the affected inputs in isolation and rebuild affected artifacts.
4. Resume only after verification. Record the affected range, replacement pin, remaining unknowns and evidence for reopening promotion. Keep the compromised version denied.

A rollback needs its own review. A mutable tag cannot identify the exact code that ran.
