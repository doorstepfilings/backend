# Using the Filings workflow

This repository's AGENTS.md routes new tasks to local rules, six focused skills and seven engineering role definitions. Start with `filings-task-workflow`; load other skills by intent/affected area. Roles can be followed sequentially. Delegation is not automatic.

## Task records and tags

`npm run agents:task:start -- --tags backend,api --criteria "Reject stale review versions"` starts or resumes local metadata. Use `--new` for a separate objective; `--session <id>` selects the same session as a hook when needed. Default session uses `CODEX_THREAD_ID` or `manual`. Store only short, non-sensitive criteria; never raw prompts or tax data. `--dependency-change` records already-authorized dependency scope; it is not itself permission to change dependencies. `--with-sibling` records an approved fullstack scope so structured-file hooks can permit the verified Filings peer while continuing to block secrets and unrelated projects.

Tags: `ui`, `frontend`, `backend`, `api`, `auth`, `uploads`, `data`, `tax`, `imports`, `payments`, `bug`, `qa`, `review`, `docs`, `agent-rules`. Unknown tags are reported, not turned into invented policies. Hooks infer a few tags ephemerally and preserve active context; task intake should confirm intent. No chat is created automatically.

`npm run agents:verify -- --check typecheck --check tests` executes local allowlisted tools with their real exit codes. `--check lint --files <paths>` requires explicit paths and never auto-fixes. Tooling tasks can select `guidance`, `agent-tests` and `agent-lint`. Results stay under ignored `.agents/local/`; failures remain visible. `agents:task:complete -- --criteria-verified` requires reviewed criteria, latest passing checks and unchanged source fingerprints; earlier failures remain in history. Browser/build/Prisma checks run explicitly when relevant.

## Maintenance

Backend `.agents/shared/` is canonical. Run backend `npm run agents:sync` after reviewed shared changes, then `npm run agents:sync -- --target ../doorstepfilings-frontend`. The frontend snapshot works independently; it cannot publish canonical policy. Both sides support `agents:sync -- --check` and `agents:check`. Generated destination edits cause a conflict, never forced replacement. Shared snapshots and tool copies have ownership hashes.

`INVENTORY.json` captures deterministic manifest commands/dependency declarations, route/module areas and backend model names. Semantic architecture updates require code review; inventory generation does not prove architecture correctness. New tasks do not automatically create skills. Update an existing skill when it becomes inaccurate, and add a new one only for a distinct recurring responsibility.

## Hooks and trust

Project `.codex/hooks.json` registers bounded session/prompt guidance, supported structured-file checks, edit reminders and a non-blocking completion reminder. It makes no network calls and runs no full test suite. Hook output never grants approval. Arbitrary shell/MCP operations are not fully intercepted; this is not a security sandbox.

Review the exact definitions and offline tests, then use Codex `/hooks` to review/trust them. New or changed definitions are skipped until trusted. Trust is not modified by these scripts. Matching hooks from different scopes can run concurrently or twice; inspect registrations before activation. See [official hooks documentation](https://learn.chatgpt.com/docs/hooks).

`agents:doctor` reports local tool availability and guidance drift, but does not certify hook trust or enumerate secret config. Stop reminders never auto-continue a turn, preventing hook loops. Local task records retain at most 200 verification entries per task; the project owns `.agents/local/` and can archive its own old records deliberately.

## Global and other surfaces

When requested, `npm run agents:install-global` installs a path-scoped Codex AGENTS block, a user-level `filings-workflow` router and seven scoped agent definitions. It preserves unrelated content and refuses conflicting owned-file edits. It does not install global hooks, override models/permissions or connect external accounts. `--check` reports drift without writes.

For ChatGPT web use `../CHATGPT_PROJECT_INSTRUCTIONS.md` from this document's directory (file is `.agents/CHATGPT_PROJECT_INSTRUCTIONS.md`) in that project's instructions and provide current repository guidance as project files. Local filesystem files cannot set ChatGPT account-wide instructions. Uploaded snapshots do not auto-sync from your machine.

Plugins are optional: use built-in tools when sufficient, then confirmed connected providers. GitHub and Figma were discovered as unconnected during setup; current status must be checked each time. No extra plugin besides the shared workflow was named by the user. Account connection and external writes are separate actions.

## Rollback

Disable these project hooks through supported Codex controls. Review `.agents/generated.json`, `.agents/transferred.json` and the global `filings-workflow-install.json` for owned files before reverting only this setup's changes. Preserve later edits and generated Next.js blocks. Do not reset repositories, remove unrelated skills or edit trust databases.

## Workflow v2 — required task lifecycle

The following strengthens earlier completion behavior. Start a task with `--mode implement|plan|review`, accepted tags/criteria and explicit lint `--files`. `task:start` builds a preflight candidate index and required-check matrix; `agents:preflight -- --static --files <paths>` records relevant static baseline checks before implementation. Final checks must run again after affected changes.

Read the task skill's `references/reuse-and-checks.md` and, when relevant, `references/research-tools.md`. Inspect definitions/consumers, then record reuse/extend/create evidence with `agents:reuse`. New files are allowed for justified distinct behavior; repeated framework filenames are valid.

After implementation/test fixes, update authored architecture/skill facts and run `agents:maintain -- --files <guidance paths> --reason "Verified feature impact"`. It refreshes `FEATURE_INDEX.json`, records changed/added code and syncs generated outputs. New source requires an actual guidance change. Add `--sync-peer` only within approved sibling scope. Re-run final guidance/tooling checks after maintenance, then `task:complete --criteria-verified`.

Every required check is keyed by repository, kind and normalized file scope. Missing/stale/failed results, baseline-only checks, missing reuse or stale guidance block verified completion. Actual browser/integration/reference/build/Prisma observations use `agents:evidence` with a real non-sensitive report artifact and observed tool/command; they remain explicitly attested. Machine checks cannot be manually replaced. Unchanged unrelated failures can be recorded with `agents:baseline`; completion needs explicit `--with-baseline-limitations` and never calls those failures passed.

Fullstack API tasks use matching `--work-id` values and `--with-sibling` on each peer record. The completion gate checks both sides' current evidence. Concurrent task writes use locks/revisions and preserve histories.

Global installation now also adds stack-neutral `project-task-workflow`. Its `scripts/onboard.mjs --root <path>` previews another project without writes; authorized apply requires `--apply --expected <preview fingerprint>`. Onboarding preserves existing AGENTS content/package manager, detects conflicts and installs no hooks. Existing Filings adapters stay specialized. Do not silently update global templates from an arbitrary feature; factual project maintenance stays local until reviewed promotion.
