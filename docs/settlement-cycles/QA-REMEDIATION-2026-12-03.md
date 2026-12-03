# QA remediation — settlement release

Scope: Staging only. Base 6551b38. Source: Muse QA report 2026-12-03. Production unchanged; no database migration or historical-data rewrite in this PR.

## Release gates and staged plan

| Item | Plan / acceptance | Stage |
|---|---|---|
| B1 | Remove misleading 65000 placeholder; block empty price; fresh new form after success, preserve within unfinished form and on server error; browser check actual input.value and back/navigation. No persistent draft store exists in the inspected form. | PR 1 |
| B2 | Rejected/cancelled requests terminal (409); counterpart may start a genuinely new claim, with new ID and required second acknowledgement. Explain that the start button creates a new request. | PR 1 |
| B3 | One shared read-only pending transfer projection (ordinary scoped allocation plus pending paired residual, no double counting). Preserve gross reservation and available ledger metrics separately. | PR 1 |
| B4 | Durable automatic-zero notices to both participants even when one triggers system reconciliation. Normal confirm notices target initiator, not confirmer. Verify existing QA rows; no retroactive backfill. | PR 1 |
| B5 | Owner/delegated manager can choose Toàn nhóm on Bù nợ; all pair totals read-only; members cannot gain manager view via query string. Preserve personal action endpoints. | PR 1 |
| B6 | Accessible success feedback after successful server response. Verify final cycle closure and errors in browser. | PR 1 |
| B7 | Reproduce intermittent link click; collect trace and network before fixing. | PR 2 |
| B8 | Review preview detail and source-level snapshot verification; no exposure of internal fingerprint on default UI. | PR 2 |
| B9 | Distinguish requested settings, engine access and period status. | PR 2 |
| B10 | Verify invitation token lifecycle before changes; no longer-lived token by default. | Separate invite PR |
| B11 | Design reset password with email and secure token flow. | Separate auth PR |
| B12 | Measure action timings, TTFB, DB queries and cold start; do not optimize blind. | Separate perf PR |

## Tests and guardrails
- Preserve QA TEST group and both existing cycles; read-only audit only.
- CI (lint/typecheck/unit/build and signed four-actor HTTP smoke). Browser RR002 checks input value, placeholder, fresh form after save.
- After CI passes: merge into develop; verify Vercel Preview/develop SHA and READY, runtime smoke, then signed E2E retest.
- Retest B1 actual value (not placeholder), both one-way directions, rejected ID 409 and new request, paired-cash pending amount, both recipients, scope permissions, final auto-close, repeat refresh, mobile/WebKit.
- Full remaining acceptance tests including 4-member UI E2E, concurrency, API authorization, disputes, no cross-cycle/group, and financial ledger checks. Do not equate CI with staging UI pass.
- Production release requires separate approval, production-data rehearsal and before/after integrity checks.
