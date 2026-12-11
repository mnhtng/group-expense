# UX-06 — Release regression and acceptance

Baseline develop: 98822298f0ebdd935329cfca29457c972b64b642; Production main: 2f9aaac449039d97079f55b447dc16268f936bfe.
As of 2026-12-11: PRs #81–#85 merged. Staging deployment READY for baseline. Direct Git tree comparison: 58 changed files, no database migration, package/lock, workflow, auth or navbar changes. Main history diverged (reverse comparison has no file changes); preserve main and use a normal PR, never force-push.

## Evidence already verified on baseline
- CI push #48765607458: success (lint, typecheck, unit, build).
- Integration push #48765607296, job #149916412429: success; 19 integration tests and 2 HTTP tests, finance audit twice (AUDIT_PASS), disposable PG17 restore checksum and ledger verification passed.
- Staging: https://group-expense-2q4beycuo-mnhtngs-projects.vercel.app (READY is deployment evidence, not an authenticated UI signoff).

## Release gate
| Area | Acceptance |
|---|---|
| UX-01 | Consistent copy; pending vs confirmed vs setoff vs locked vs completed |
| UX-02 | Owner/admin/member/delegate/outsider, direct ID/URL, revocation; no confirming for others |
| UX-03 | Member progress, hidden diagnostics, exact residual/one-way/zero, pending, completed cycle |
| UX-04 | Separate directions, same-person aggregation, different IDs with same name, 550+ debts, pagination and original expenses, history |
| UX-05 | Independent allocated share and group total, >500 expenses, creator-only actions, notification menu and unread sync, recurring and settings |
| UX-06 | Real Chromium/WebKit authenticated E2E on isolated PostgreSQL, mobile viewports 320/375/390/430, no horizontal overflow; signed-in physical-device Staging verification |

Run existing RR-002 workflow once via run-rr002-e2e PR label. Its DB guard refuses non-disposable URL. New E2E covers personal spending totals, person-first navigation and admin scope; updates existing checks to open diagnostics explicitly. No hosted test writes. Existing browser suite covers signed auth, offline/idempotency, recurring cycle management, and financial controls.

## Status / release decision
- Automated browser run and physical-device Staging acceptance: PENDING, not represented as pass.
- Do not merge release into main before current commit CI, Integration, RR-002 and Staging acceptance are reviewed. Do not run fixture migration/test commands on Neon Production. No production data updates/deletes, no financial mutation changes. Normal application runtime remains able to perform user-authorized writes and existing automatic reconciliation; no claim that normal runtime is read-only.
- Record actual test results and any failures before release. Retain current production deployment for rollback, verify main SHA and Vercel deployment after merge.
