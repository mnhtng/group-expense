# Database schema release gate

Incident 2026-12-07: Production had migration 032 while application code expected migration 033 (PostgreSQL 42703 in bilateral-proposals). Production and Staging now both have 033.

## Deployment contract

Every Git-integrated Vercel build runs `pnpm db:release-check && pnpm build` via vercel.json. The gate connects using the same pooled DATABASE_URL used by the application. VERCEL_ENV must be production or preview; the database must be group_expense and current_user must match the respective established runtime role. This is deliberate defense against deploying to the wrong environment. Vercel currently scopes runtime credentials to develop/main. Only a Git feature preview with a known non-develop ref and no DATABASE_URL may compile without live DB verification (logs COMPILE ONLY, never PASS); it is not a release candidate. Production and develop always require DATABASE_URL, and an unknown ref with missing credentials also fails closed. Do not promote an unverified feature preview. Update the reviewed role mapping if rotating database roles. Do not add the migration owner URL to Vercel.

The gate verifies every migration filename and SHA-256, rejects missing, modified, duplicate or unexpected ledger entries, and checks SC033's physical column, enabled trigger, function and proposal constraint. It uses a repeatable-read read-only transaction, a bounded connection/query timeout and redacted errors. Any failure exits nonzero before Next.js builds. No migrations, DDL or ledger writes are performed by the gate.

## Release sequence

1. Review migration compatibility and rehearse on an isolated copy of Production; verify original data and ledger invariants.
2. Apply approved migrations to Development via the existing separate migration role/runner.
3. Deploy develop and test the preview. Keep the previous live deployment.
4. With explicit approval, apply the reviewed migration to Production using the established migration owner procedure, verifying originals before commit. Do not point preview at Production.
5. Merge the approved release to main. The gate must PASS against Production before Vercel can mark the build READY.
6. Check build logs and authenticated application functionality; investigate failures without bypassing the gate.

If a build is blocked, inspect the missing or mismatched migration names. Never manually insert a migration ledger entry to silence the check. Fix the database with reviewed migrations; do not edit existing migration files. A database ahead of the source also blocks a fresh build: older deployed builds may remain rollback candidates only if independently verified compatible. Vercel instant promotion/rollback of existing artifacts does not rerun the build gate, so it requires a separate compatibility review. This gate is a release-time check, not a continuous health monitor; future migrations should add targeted physical proofs as warranted.

Local verification: run pnpm test:unit (mock-client regression tests); for an explicit target with the runtime URL already securely configured, run VERCEL_ENV=preview pnpm db:release-check or VERCEL_ENV=production pnpm db:release-check. Do not print credentials. No database URL is required for ordinary CI pnpm build.
