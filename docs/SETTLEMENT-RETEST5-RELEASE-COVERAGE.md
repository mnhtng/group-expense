# Settlement release acceptance — Retest 5 coverage map

Baseline: develop 06e4dba, Retest 5 (2026-12-06), verified Staging deployment 7U9bbFsKRqiF3kbVz3cRgjBStzXy. Retest report: 42 new UI PASS, 9 inherited PASS, 36 NOT RUN, no FAIL, plus PR61-001 PASS. The 36 rows below retain their manual NOT RUN designation. Automated evidence is a separate column: **covered** means an exact relevant assertion at the baseline; **partial** means related assertions only; **unverified** means no matching executed assertion was established in this review; **added** means an assertion in this PR still needs CI evidence. No blanket 87/87 PASS claim.

Baseline automated evidence: signed HTTP integration 47614704038, Browser E2E 47614416080 (Chromium, WebKit, iPhone/Android emulation, disposable PostgreSQL). Files: `tests/settlement-engine.smoke.mjs` (SE), `tests/preview-http.smoke.mjs` (HTTP), `tests/rr002-browser.e2e.mjs` (RR). Line numbers are for the baseline, not the new PR.

| Manual NOT RUN ID | Automated evidence | Status / remaining work |
|---|---|---|
| ZERO-005 | SE 457–503, two independent equal pairs and two application rows | covered |
| ZERO-006 | SE 254–266, concurrent signed POSTs, one application, no cash | covered |
| ZERO-008 | SE 503, 530, replay already processed pairs | partial: distinct initial zero-balance pair without application |
| ZERO-010 | HTTP 2137, stale fingerprint on pending reservation; SE 550–565, reverse direction overlap guard | partial: ordinary pending cash before auto-zero |
| ZERO-011 | HTTP 3917–3925, active dispute prevents cash writes | partial: equal-pair auto-zero with open dispute |
| ZERO-013 | SE 162–169, group opt-out | partial: bilateral flag alone while engine remains active |
| ZERO-014 | New SE matrix OPEN and REVIEW signed POST both 404 (no sealed snapshot); no snapshot/application/completion | added |
| ZERO-016 | Legacy zero intent handling not independently verified in this review | unverified: legacy pending zero intent migration/visit |
| ZERO-017 | SE 256–280, A and B call auto-zero; B/third pair receives application, zero decision events | covered |
| ZERO-018 | SE 256–266, repeated/concurrent POST | partial: simulated lost response and retry |
| ZERO-019 | SE 453–613, separate cycles | partial: equal opposite directions split between cycles |
| ZERO-020 | SE 531–534, wrong group and outsider | partial: equal opposite directions split across groups |
| ZERO-021 | SE 568–576, manual paired reject/cancel | partial: auto-zero after prior reject/revoke |
| ZERO-022 | SE 533–534, non-member signed automatic-zero request rejected | covered |
| ZERO-023 | SE 254, unauthenticated automatic-zero returns 401 | covered |
| ONE-008 | SE 319, initiator cannot confirm own payment | covered |
| ONE-009 | SE 303, third party confirm denied | covered |
| ONE-011 | SE 591–597, same request replay returns same ID | partial: two parties concurrently create one-way requests |
| ONE-012 | HTTP 2137 and 2255, batch source and direction guards | partial: exact multi-invoice allocation |
| ONE-013 | HTTP 2137, changed pending reservation rejects stale fingerprint | covered |
| ONE-018 | HTTP 2255, direction and old cash guards | partial: allocation across two cycles specifically |
| ONE-019 | SE 125, 162, financial writes gated; RR 803–812 disabled controls | partial: signed cycle batch creation while engine off |
| ONE-020 | SE 591–597, same-key repayment replay; RR lost-response expense create is a different flow | partial: lost payment response |
| BI-005 | SE 568–576, paired reject/cancel, unchanged outstanding | covered |
| BI-006 | SE 578–585, concurrent confirms same settlement ID | covered |
| BI-010 | SE 550–565 checks inverse overlap (ordinary cash blocked after paired intent) | partial: ordinary reservation exists first |
| INV-006 | SE 482–488, each pair settles multiple underlying invoices | covered |
| INV-008 | SE 440–450, original obligations immutable; added previous completion history assertion | partial: exact old invoice completion timestamps |
| CYCLE-007 | HTTP 3917–3925, dispute blocks writes | partial: all monetary balances zero but open dispute prevents completion |
| CYCLE-009 | SE 578–613, concurrent paired confirms and one completion; new terminal replay | covered for concurrent confirmation, partial for two independent last obligations |
| CYCLE-012 | RR 478–515, cancelled periods tombstoned | partial: automatic completion attempted on cancelled cycle |
| PROG-002 | SE 280, 440: group remains incomplete until last debt | partial: assert personalDone for a fully settled member while group incomplete |
| PROG-005 | HTTP 2490 sourceCount 122; RR pagination checks | partial: exact complete progress aggregate beyond page limit |
| PROG-009 | RR 824, 857–891 and HTTP 3887–3942, pair detail privacy | partial: specific progress pendingDetails projection |
| PROG-010 | RR 1013–1025, error and retry | partial: progress read failure on overview |
| PROG-012 | Code explicitly displays ready without completion; no matching executed scenario established | unverified |

Manual four-account acceptance still BLOCKED (missing D); SE 504–613 independently passes the 520,000 = 300,000 noncash + 220,000 cash + 0 outstanding matrix using four signed actors, six invoices, two applications and exactly one cycle completion. This is HTTP, not UI. Manual tester's 409 overlap scenario and SE HTTP 409 checks are complementary.

Retest 5 remaining UX: N-R5-1 frozen timestamp/label, N-R5-2 per-kind waiting explanation, N-R3-1 compact management panel, member filter, unknown unread, completed progress. Run targeted UI on exact deployed SHA after this PR; do not reclassify any manual NOT RUN without evidence. Review/create/edit list transitions have signed browser coverage; no additional full manual regression required merely for copy changes.

Production rehearsal remains a release gate. Neon currently has 10 branches; creation failed with limit exceeded. Do not delete/reset a backup or existing rehearsal without explicit identified authorization. Create a fresh isolated branch from current production, verify baseline migration 032 and immutable financial checksums, run migration 033 twice, verify schema_migrations, ledger conservation, snapshots, historical completions, runtime grants and rollback compatibility; never apply migration to production as part of the rehearsal. CI disposable backup/restore is not a production-data rehearsal.
