<!-- Generated from backend .agents/shared/rules/50-verification.md; do not edit this copy. -->
# Verification and evidence

- Choose checks from acceptance criteria and affected risk. Cosmetic edits need focused validation; auth, contracts, persistence, imports and tax logic need relevant negative/boundary tests.
- Run typecheck independently from tests and build. Frontend Node tests and backend Jest may pass despite type errors.
- Run new tooling's Node tests using `npm run agents:test`; check guidance with `npm run agents:check` and `npm run agents:sync -- --check`.
- `npm run agents:verify -- --check typecheck --check tests` executes allowlisted local tools and records status. `--check lint --files <path> ...` is read-only and requires explicit files. Missing tools are unverified and return failure.
- Builds must not share an output directory with an active dev server; check first. Prisma validation/build/browser checks run when relevant, not on every edit.
- Never auto-fix the whole repository as a check. Preserve baseline failures and concurrent changes. Broaden/repeat tests only after new changes, failures or uncertainty.
- Record what actually ran and passed, failed or was skipped. Browser interaction and screenshots prove different things; do not claim visual QA from static tests.
- Reports live under `.agents/reports/{bugs,reviews,qa}/`; use local synthetic data and exact-ID cleanup when API/browser testing requires records.
- Authorized backend review-and-fix work uses `.agents/skills/filings-qa-review`: trace routes through DTO validation, guards, resource ownership/assignment, services, database writes, response/error handling and tests. Fix confirmed defects with regression coverage; report inspected scope and all checks actually run. Never use destructive SQL or real customer data.
