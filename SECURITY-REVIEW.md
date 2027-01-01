# Security and Quality Review

Review date: 2027-01-01

## Security Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | server/app.py | 977-1005, 136-143, 1135-1142 | Unauthenticated push registration accepts attacker-controlled endpoints and later causes the server to POST to them, enabling SSRF. | 9/10 |

## Recommended Remediation

1. Require authentication before registering or removing push subscriptions.
2. Validate endpoint URLs as public HTTPS URLs.
3. Reject localhost, loopback, private, link-local, reserved, and other non-public addresses.
4. Disable or strictly validate HTTP redirects before web-push delivery.
5. Revalidate persisted endpoints before every delivery and prune invalid subscriptions.

## Quality and Test Findings

| # | Severity | Area | Finding | Confidence |
|---|----------|------|---------|------------|
| 1 | 🟡 MEDIUM | E2E smoke test | `tests/e2e/smoke.spec.ts:23` expects an outdated accessible name (“generated tracks”), while the app exposes “real songs” in `src/components/Views.tsx:186`. | 10/10 |
| 2 | 🟡 MEDIUM | E2E mobile playback test | `tests/e2e/mobile-player.spec.ts:58` waits for an HTML `<audio>` element, but demo tracks are YouTube-backed and use the YouTube host. | 9/10 |
| 3 | 🟡 MEDIUM | E2E analytics/YouTube host test | The analytics and smoke specs intermittently cannot observe the mocked `yt-fake-player` as visible even though the YouTube host and pause state are present. The mock may not produce an observable visible child for the host layout. | 7/10 |

## Validation Results

- Production build: passed.
- Frontend unit tests: 110 passed across 13 test files.
- API tests: 310 passed.
- E2E suite: 18 passed and 3 failed.
- Production npm audit: 0 known vulnerabilities.
- Two of the failing E2E specs reproduced individually, confirming they are not merely suite-order flakes.
