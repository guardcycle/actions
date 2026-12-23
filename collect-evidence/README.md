# Private registry and Git evidence

A protected producer retrieves metadata. Dependency review consumes the approved snapshot offline. Keep the producer, its workflow, credentials and generated file in a **private** repository. Do not run it on PRs, forks or untrusted checkouts. Protect changes to the workflow and policy independently.

## Choose a source

Start with `.guardcycle/private.json` on the default branch. Each key identifies one exact dependency. The collector adds a `snapshot` under each entry. Keep this data on later runs so the observation clock survives. The root PR action automatically reads this file from the event base when present. Keep the ordinary `.guardcycle/releases.json` catalog as well, even if it is `{}`.

```json
{
  "npm:@example/widget": {
    "kind": "npm",
    "registry": "https://npm.example.invalid/team/",
    "token": "JS"
  },
  "composer:example/library": {
    "kind": "composer",
    "registry": "https://composer.example.invalid/team/",
    "token": "PHP",
    "username": "token"
  },
  "composer:example/adapter": {
    "kind": "github",
    "repo": "example/adapter",
    "token": "VCS"
  },
  "npm:example-helper": {
    "kind": "git",
    "repo": "code.example.invalid/team/helper",
    "commits": ["1111111111111111111111111111111111111111"]
  }
}
```

| Kind | Source and clock |
| --- | --- |
| `npm` | Full npm metadata at the approved registry base plus the encoded name. Matches `time[version]`, HTTPS tarball and SHA-512. Use an npm-compatible endpoint such as CodeArtifact or GitHub Packages if it supplies these fields. |
| `composer` | Composer P2 at `p2/vendor/name.json`. Requires exact tag, HTTPS ZIP metadata, source identity when present and `published-time`. Private Packagist and Satis installations vary. Author `time` is ignored. |
| `github` | Query only the configured GitHub.com repository for the most recent 100 commits on the default branch. The first successful observation of a SHA starts its clock. A commit outside this window has no evidence. |
| `git` | Offline inventory for other Git servers. A trusted operator or upstream mirror must verify and approve each full commit ID before collection. Collection records its first observation in the inventory. It does not contact the server or prove repository membership. |

For a registry without reliable publication dates, explicitly add `"clock": "observed"` to its entry. This measures the age of an observed artifact. The result uses `minimum-observed-age` and `first_observed_at`. A replacement starts a new clock. No path treats an author date, committer date or tag as a publication date.

The default 72-hour minimum applies to both clocks. Changing the source, losing the snapshot or losing and later rediscovering a revision starts a new observation. Keep a single serialized producer. A failed refresh leaves the previous approved file in use. Monitor that job independently.

In this development tree each snapshot has a UTC `capturedAt` with milliseconds. Set `"maxAgeHours": 24` on a route to expire the evidence after 24 hours (allowed range 1–8760 whole hours). At the boundary, or with a future or malformed capture time, the result is `stale-private-snapshot` and coverage is incomplete. Omitting the limit disables expiry. [Renew independently](../docs/incidents.md#expired-or-missing-evidence) and preserve the original observation for an unchanged identity.

## Run locally

Use an isolated, trusted environment with Node.js 24. Inject credentials as `GUARDCYCLE_TOKEN_JS`, `GUARDCYCLE_TOKEN_PHP` and `GUARDCYCLE_TOKEN_VCS` for the example. Values of `token` are variable suffixes. Use read-only, narrowly scoped tokens. The default is bearer authentication. With `username` the collector sends HTTP Basic using the token as password. Supply any short-lived CodeArtifact token externally. Never put tokens in the JSON file.

```sh
node collect-evidence/index.mjs .guardcycle/private.json private.next.json
node src/cli.mjs base.json candidate.json .guardcycle/releases.json --private-policy private.next.json
```

The output path must be new. Review the generated file privately and promote it to `.guardcycle/private.json` via the protected base. In CLI reviews, pass both trusted policies when also using `--public-policy`. An exact private route takes priority over local catalog records. A simultaneous public authorization for the same package fails before any public request.

## GitHub Actions

Use the full reviewed action commit. The collector accepts only scheduled and manually dispatched events on the private repository's default branch. It reads the regular Git blob at the event SHA. Keep tokens local to the collection step.

```yaml
name: Refresh private evidence
on:
  schedule:
    - cron: '17 3 * * *'
  workflow_dispatch:
permissions:
  contents: read
concurrency: private-evidence
jobs:
  collect:
    if: github.event.repository.private && !github.event.repository.fork && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - uses: guardcycle/actions/collect-evidence@<FULL_COMMIT_SHA>
        id: evidence
        env:
          GUARDCYCLE_TOKEN_JS: ${{ secrets.JS_READ }}
          GUARDCYCLE_TOKEN_PHP: ${{ secrets.PHP_READ }}
          GUARDCYCLE_TOKEN_VCS: ${{ secrets.VCS_READ }}
      - name: Stage the snapshot for a trusted private review step
        env:
          SNAPSHOT: ${{ steps.evidence.outputs.path }}
        run: install -m 600 "$SNAPSHOT" .guardcycle/private.json
```

This example stages the update on the ephemeral runner. Append your private promotion step to persist changes for subsequent runs and PRs. The collector has no write token, creates no PR and publishes no artifact. Do not print the file, cache it publicly or expose it to untrusted jobs. Restrict reports and job summaries. Private-source findings mask the dependency label, but other controls can still display names or paths.

## Boundaries

- Each registry URL must be a canonical HTTPS base with a trailing slash. Only explicitly configured endpoints receive requests. Disable public upstream proxies in the registry itself where private names must stay local. The collector cannot enforce a provider's onward routing.
- At most 32 sources, 10 seconds per request, 8 MiB per response and per resulting file. No redirects, package downloads or Git clones. A token identifier can target only one base. Transport errors or a completely unusable source abort the refresh. Unsupported versions are omitted and remain incomplete at review.
- Git pins use the full 40 or 64 lowercase hex characters. Supported examples include npm `git+https://host/team/repo.git#<sha>` and `git+ssh://git@host/team/repo.git#<sha>`, and Composer `source.type=git` with the locked `reference`. The repository must match the configured path exactly. A GitHub Composer ZIP must also match the canonical API zipball URL and commit. Other Git archives and VCS types remain unsupported.
- Lock review checks resolved revisions. It cannot prove the original manifest pinned the same revision, inspect installation hooks hidden from the lock or verify Git signatures. Continue reviewing dependency and workflow changes.
