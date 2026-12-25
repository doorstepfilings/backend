<!-- Generated from backend .agents/shared/rules/15-reuse-workflow.md; do not edit this copy. -->
# Reuse-first lifecycle v2

At each new coding task identify the actual project and accepted scope, inspect relevant existing code/consumers, and record preflight, reuse decisions and a required-check matrix before implementation. Follow-ups retain task context rather than restarting the process.

- `agents:task:start` selects mode/tags/criteria and indexes relevant source. Use `--files <changed-code paths>` to scope lint; `--mode plan|review` respects non-implementation requests. Standard behavior work requires typecheck/lint/tests; UI adds browser evidence; risky contracts/domain changes add their applicable checks. Record extra required checks with `--require`.
- Run `agents:preflight -- --static` with the lint `--files` before edits when static checks apply. Preflight results are baseline evidence, not final verification.
- Inspect source definitions and consumers, then use `agents:reuse -- --decision reuse|extend|create --candidate <path> --reason "..."`. New implementations need a concrete responsibility/contract reason; framework filenames are not duplicate evidence. Do not force unsuitable abstractions.
- Implement the complete approved scope using existing standards. Use authoritative current research for unstable/uncertain external facts and actual browser interactions for relevant UI changes. Keep private data out of research queries.
- Run required final checks and fix introduced/affected failures. Distinct lint scopes and repositories retain distinct evidence; changed source/config invalidates applicable results. Manual observations are explicitly attested artifacts, not fabricated executed commands.
- Update verified local architecture/skill references. `agents:maintain -- --reason "..." --files <guidance paths>` refreshes the feature index and syncs generated guidance; `--sync-peer` needs approved sibling scope. New source needs a guidance update. Never create a skill/role merely because a field or page was added.
- `agents:task:complete -- --criteria-verified` rejects missing/stale/failed required checks, missing reuse/maintenance and unresolved guidance drift. An explicit baseline limitation stays labelled; it never becomes a pass. Missing tools/blockers are reported honestly.

Docs/tooling tasks select relevant checks rather than full application suites. Broaden tests only for new edits/failures/uncertainty. No automatic hook trust, permission changes, plugin connections, external writes or unrequested agent spawning.
