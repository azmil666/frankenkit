# Security Policy

FrankenKit is currently **pre-1.0 (`0.1.0`)**. Security fixes are prioritized on the latest `0.1.x` line on `main`.

## Supported Versions

| Version          | Supported                  |
| ---------------- | -------------------------- |
| `0.1.x` (`main`) | Yes (best effort, pre-1.0) |
| `< 0.1.0`        | No                         |

## Reporting a Vulnerability

**Do not report security vulnerabilities in public GitHub issues or pull requests.**

Report suspected vulnerabilities privately using GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab on GitHub:
   `https://github.com/azmil666/frankenkit/security/advisories`
2. Select **Report a vulnerability** to open a private security advisory draft.

If private vulnerability reporting is not yet enabled on the repository, maintainers should enable it under **Settings → Security → Code security and analysis → Private vulnerability reporting**.

## What to Include

To help reproduce and assess the issue quickly, include:

- Affected package(s) and version (or commit SHA).
- Affected runtime mode (`ssr: false`, `ssr: true`, dev server, production Node server, or build plugin).
- Clear reproduction steps or a minimal proof of concept.
- Expected vs. actual behavior and the potential security impact (for example, CSRF bypass, header/cookie leakage, path traversal, source-map exposure, or client/server boundary bypass).

## Response & Fix Policy

- Vulnerabilities are triaged as soon as practicable (no formal SLA is offered while pre-1.0).
- Confirmed issues will be fixed in a follow-up patch on `main` along with a regression test.
- Coordinated disclosure will be agreed upon in the private advisory thread before publishing details.
