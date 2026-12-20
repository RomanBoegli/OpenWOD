# Security policy

## Supported versions

Only the latest release receives fixes.
The static site at [romanboegli.ch/OpenWOD](https://romanboegli.ch/OpenWOD/) always serves it, and a self-hosted container is fixed by upgrading to it, as [docs/deploy.md](docs/deploy.md) describes.

## Reporting a vulnerability

Report it privately under [Security → Report a vulnerability](https://github.com/RomanBoegli/OpenWOD/security/advisories/new), not in a public issue.
Name the version, the shape (static site or container), and the steps that show the problem.
The fix and the advisory are prepared in that private thread and published with the release that carries the fix.

## Verifying a release

From 1.9.0 on, the image, the static site's zip and the GitHub Release are signed by the release workflow through GitHub, and releases cannot be changed once published.
[Verify a release](docs/deploy.md#verify-a-release) in the deploy guide shows the commands.

## Known limits

The household server has no login yet ([#21](https://github.com/RomanBoegli/OpenWOD/issues/21)).
Anyone who can reach it can read and change its library and logbook, which is why the README and the deploy guide keep it on a home network or behind an authenticating proxy.
That is known and needs no report.

The static site has no server side: what it stores stays in that browser.

## Scanning

- CodeQL analyses the app, the server, the workflows and the voice script on every push to `main`, every pull request and once a week.
- zizmor audits the workflows, and every action they use is pinned to a commit.
- Dependabot proposes dependency updates weekly and security updates as soon as an advisory lands.
- Trivy scans the published image once a week.
