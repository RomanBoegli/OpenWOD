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

The household server asks for a sign-in only when its two admin variables are set ([Login](docs/deploy.md#login)).
Without them anyone who can reach it can read and change its library and logbook, which is why the README and the deploy guide keep such a server on a home network.
That is known and needs no report.

With the login on, the members of a household are not kept apart from each other: every member reads everything, and the permissions decide who may change what.
A way around the sign-in, around a permission, or to another member's password or sign-in is worth a report.

The static site has no server side: what it stores stays in that browser.

## Scanning

- CodeQL analyses the app, the server, the workflows and the voice script on every push to `main`, every pull request and once a week.
- zizmor audits the workflows, and every action they use is pinned to a commit.
- Dependabot proposes dependency updates weekly and security updates as soon as an advisory lands.
- Trivy scans the published image once a week.
