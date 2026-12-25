---
name: filings-qa-review
description: Run risk-based DoorstepFilings tests or read-only code review with explicit pass, fail and unverified evidence.
---

Read `.agents/rules/50-verification.md`; add security and money rules only when relevant. Clarify mode from the request: review reports findings without edits; QA executes permitted checks; fixing findings requires authorized scope.

- Derive tests from acceptance criteria, changed boundaries and confirmed risk. Auth/data changes need wrong-owner/role and stale-version cases; imports need identity/year/hash/duplicate/error cases; tax changes need authoritative boundary/reference fixtures.
- Use the actual commands in `.agents/context/PROJECT_OVERVIEW.md`. Backend lint is read-only on selected files; SWC build is separate from typechecking. Frontend static tests do not replace browser interaction.
- Synthetic data only; no live charges, filings, emails or third-party messages. Check active output-directory use before builds. Avoid destructive cleanup and real user data.
- Record command, exit status and observed result. Missing tools, timeouts or unavailable browser access are unverified, never success. Use `agents:verify` for an auditable local result record when applicable.
- Review findings include severity, location, impact and evidence. Distinguish potential issues from reproduced defects. Do not present representative review as a full security/tax certification.
- For an authorized backend review-and-fix task, inspect controller routes with DTOs, global and route guards, authorization/ownership/assignment checks, service and Prisma operations, import/upload/payment flows, error mapping and relevant tests. Record reuse decisions before edits. Fix only confirmed bugs, add regression tests for behavior changes, and preserve unrelated work; never delete code based only on apparent duplication.
- Write the review report under `.agents/reports/reviews/` with scope, severity/location/evidence for findings, fixes, regression coverage and per-check actual results. Avoid destructive SQL, migrations/resets/seeds and real customer data. A repository-wide review is complete only for the paths actually inspected; state remaining unverified areas plainly.
- Run changed tooling tests and guidance checks. Stop broad retesting once meaningful checks pass unless further edits/failures justify it.

V2 completion requires every scoped check ID in the task matrix, current source/config fingerprints and verified guidance impact. Preflight-only results are not final evidence. File A's lint pass cannot replace file B's failure. Record actual non-machine observations as attested artifacts; introduced defects must be fixed, while unchanged unrelated baseline limitations stay explicitly labelled.
