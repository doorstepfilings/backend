---
name: filings-task-workflow
description: Coordinate a DoorstepFilings coding task, choose scoped rules and roles, and preserve task context across follow-ups.
---

Use only in a DoorstepFilings frontend/backend checkout identified by `.agents/project.json`. Read `AGENTS.md`, project overview and architecture first. Other projects use their own guidance.

1. Restate the intended outcome; inspect relevant code and existing changes. Select tags from `.agents/shared/workflow.json` and load only relevant rules/skills.
2. Define acceptance criteria and affected repositories. Use the coordinator role; additional role definitions are available in `.codex/agents/` but do not authorize delegation.
3. Respect plan-first requests. For implementation already approved, proceed within that scope without repeated permission checks. Follow-ups resume the task; use `agents:task:start -- --new` only for a separate objective.
4. Reuse existing components/contracts. For a bug select `filings-bug-fix`; for features/contracts select `filings-feature-contract`; for UI select `filings-design-quality`.
5. Verify by risk using `filings-qa-review`. Keep failed/skipped checks visible. Update verified project facts using `filings-maintain-guidance` when structure or behavior changes.
6. Report changed files, observed checks and material limitations. No commits, external messages, deployment or real filings without explicit instructions.

Use `npm run agents:doctor` for tooling availability. Task metadata is local, minimal and non-sensitive; never store raw prompts or tax data.

Workflow v2 requires source-linked reuse decisions and task-specific verification, not merely a reminder. For task intake/completion read [reuse-and-checks](references/reuse-and-checks.md). For unstable external facts or design/browser/provider tools read [research-tools](references/research-tools.md). Required checks, reuse and guidance impact are enforced by the local completion CLI; hooks only provide bounded context.
