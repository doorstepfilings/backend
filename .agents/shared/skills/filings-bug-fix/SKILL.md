---
name: filings-bug-fix
description: Reproduce and fix a DoorstepFilings failure by tracing UI, request, validation, authorization, service and storage.
---

Use only in a Filings checkout. Read shared rules and those relevant to the failing area.

1. Identify the triggering action, expected/actual result and exact screen/request. Inspect safe error status and structured issues without secrets.
2. Trace frontend caller -> API client -> controller/DTO -> guard/owner -> service/database -> response mapping. Separate confirmed causes from hypotheses.
3. Capture the smallest reproducible case. Add a meaningful regression test when logic/contracts/persistence change; avoid tests that mirror trivial cosmetic implementation.
4. If the user asked investigation only, report findings without edits. If a fix is authorized, implement the smallest root-cause correction. Never bypass auth, weaken validation or swallow errors to hide the symptom.
5. Re-run relevant checks, record baseline failures separately and update stale architecture facts. Verify real UI interaction for affected navigation/error flows when tooling is available.

Generic error text is a symptom; retain unsaved entries while diagnosing the failed operation. Output evidence, changed files, actual checks and remaining uncertainty.
