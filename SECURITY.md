# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately, through GitHub's
[private vulnerability reporting](https://github.com/vivo-us/zeteo/security/advisories/new)
(**Report a vulnerability** on the repository's Security tab). Never report one in a public issue,
pull request or discussion.

Include what you can of:

- the affected package (`zeteo`, the container image or `@zeteo-io/sdk`) and version
- what an attacker can do, and what they need first (a signed-in user, a grant on a table, an
  admin's permissions, network access to Zeteo)
- the steps or a proof of concept that shows it

You will get an acknowledgement within a week. Once the issue is confirmed, a fix is prepared in
a private advisory, released, and then the advisory is published with credit to you, unless you
would rather not be named.

## Supported versions

Zeteo is before 1.0, so only the latest release gets security fixes:

| Package                                              | Supported                |
| ---------------------------------------------------- | ------------------------ |
| `zeteo` (`ghcr.io/vivo-us/zeteo`, with the admin UI) | The latest `0.x` release |
| `@zeteo-io/sdk`                                      | The latest `0.x` release |

## Not vulnerabilities

- **Test hooks.** `TEST_HOOKS` (for the integration tests' server) keeps audit entries in the outbox
  and lets a test make reading reporting lines fail; it is refused in production. A finding that needs
  it turned on is out of scope.
- **A source's own database.** Zeteo reads a source with the login an admin gave it and refuses a
  writable login unless the admin overrides the check; what that login can see is the admin's
  choice, and grants narrow it from there.
