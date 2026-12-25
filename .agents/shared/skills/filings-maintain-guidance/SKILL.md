---
name: filings-maintain-guidance
description: Keep Filings project facts, role/skill routing and generated guidance current after verified code changes.
---

Use only in Filings repositories. Canonical common source is backend `.agents/shared/`; frontend contains a standalone snapshot. Local context and project configuration remain repository-owned.

1. Read the current diff and actual code. Identify changed routes, modules, models, commands, contracts and reusable patterns. Do not infer facts from the task prompt alone.
2. Update local `.agents/context/ARCHITECTURE.md` and relevant references with verified behavior. Use `agents:sync -- --check` to detect generated drift; never edit generated skills/rules/roles directly.
3. For shared changes, edit canonical backend source, run `agents:sync`, then `agents:sync -- --target ../doorstepfilings-frontend`. Conflicting destination edits must be reviewed; there is no force overwrite.
4. Existing reusable skill first; new skill only for a distinct recurring responsibility. Tags route existing guidance rather than creating skills for every task.
5. Run `agents:check`, `agents:test` and relevant task checks. Update task evidence and complete its record only when accepted criteria are verified.
6. Policy/security/approval changes require review; automatic maintenance may refresh deterministic inventories, not grant permissions or weaken gates. Renew platform hook trust through its supported UI after reviewing changed definitions.

Use `agents:install-global` only when global setup is requested. It installs scoped Filings guidance and agents, not account connections or ChatGPT web settings. Do not claim that local files configure every ChatGPT chat.

For v2 run `agents:maintain` after authoring verified facts, supplying changed guidance paths and a concrete reason. It compares the task's preflight index, updates `FEATURE_INDEX.json`, and records guidance/runtime fingerprints. New feature source requires a guidance reference; existing domain skills should be updated before adding new roles/skills. Run final guidance/tooling checks after maintenance. Use peer sync only within accepted sibling scope; re-run global installation only for reviewed global-template/role changes.
