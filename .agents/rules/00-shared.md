<!-- Generated from backend .agents/shared/rules/00-shared.md; do not edit this copy. -->
# Shared DoorstepFilings boundaries

Applies to Filings, not the sibling Books application. Read the local project overview, architecture and relevant rule files before edits.

- Follow the user's actual scope. Approved implementation includes necessary reversible work; do not repeatedly ask approval for the same scope. If the user asks for a plan first, stop after the concrete plan for review.
- Search before creating, read before editing and preserve concurrent/unrelated changes. No reset, stash, clean, commit, push, PR or deployment without explicit authorization.
- Never read, print, edit or commit `.env*`, credentials or real customer/tax data. Do not log PAN, Aadhaar, bank accounts, tokens, raw uploads or prompts.
- Keep application permissions separate from development roles. Role instructions do not grant data access. Agent delegation requires authorization; definitions alone do not spawn agents. Reviewers are read-only unless assigned edits.
- Before multi-file feature implementation, write a scoped `implementation_plan_<topic>.md` in the Filings backend and obtain approval unless the current request already approves that concrete work. Continue using that approval for its implementation.
- Use task tags and affected paths to select relevant guidance, not every skill. Follow-ups resume the active task unless the user changes it. Unknown tags do not invent policies.
- Finish with changed files, observed verification, remaining limitations and any user action. Never turn a failed/skipped check into a pass.
- Update verified architecture facts and relevant existing skills when behavior changes. Shared generated files are derived from backend `.agents/shared`; sync conflicts require review. Security/approval policy cannot auto-weaken.
- Plugins: prefer an available purpose-built tool. Read the provider skill when required. Check actual connection state; never claim suggestions connect an account. External writes need explicit authorization for the action, independent of plugin availability.

New tasks: read `AGENTS.md`, run `npm run agents:task:start -- --tags <tags> --criteria "<non-sensitive criterion>"` when a task record is useful, then implement and verify the accepted scope. No raw prompt storage. Use `--new` only for a genuinely new task.
