# DoorstepFilings backend — agent entry point

This is the Filings NestJS API, not Doorstep Books. Use the current repository's conventions.

At task start:

1. Read `.agents/context/PROJECT_OVERVIEW.md` and `.agents/context/ARCHITECTURE.md`.
2. Read `.agents/rules/00-shared.md`, then rules for the affected area: backend `30-backend.md`, security/API `40-security-contract.md`, money/imports `45-money-imports.md`, verification `50-verification.md`.
3. Use `.agents/skills/filings-task-workflow/SKILL.md` to select focused skills and roles from `.agents/shared/workflow.json`. Follow-ups resume the task; do not create a new skill or chat for each message.

Roles are in `.codex/agents/`; definitions do not authorize delegation. Read `.agents/context/WORKFLOW.md` for task tags, check commands, synchronization and hook trust. Reuse existing services and preserve unrelated/concurrent edits. Never read `.env*` or secrets; no destructive Git/database actions, commits, pushes or external messages without explicit instructions.

Multi-file feature plans belong in this repository root as `implementation_plan_<topic>.md`; stop for review when requested, then implement the approved scope without repeated approval questions. Reports belong under `.agents/reports/`.

Run `npm run agents:doctor`, `npm run agents:check`, and applicable real typecheck/test/lint checks. Backend whole-repo lint auto-fixes; SWC build is not a typecheck. Missing tools or skipped checks are unverified.

Shared guidance source: `.agents/shared/`. Update verified facts after changes; generated skills/rules/roles must be synchronized, not hand-edited. Do not change hook trust, global policies or application roles as automatic maintenance.

Workflow v2: read `.agents/rules/15-reuse-workflow.md`. Before implementation run task intake/preflight and inspect existing definitions/consumers, then record reuse decisions. Completion requires all scoped final checks and verified guidance impact. New features refresh the local feature index and applicable authored architecture/skill references; sync generated copies within approved scope. Use relevant authoritative research and real UI/browser evidence rather than assuming capabilities.
