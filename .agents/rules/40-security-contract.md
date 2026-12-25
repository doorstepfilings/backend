<!-- Generated from backend .agents/shared/rules/40-security-contract.md; do not edit this copy. -->
# Security and API contracts

- Frontend role gating is UX; backend guards and resource ownership are the authority. Test wrong actor, wrong resource, missing assignment and stale version where relevant.
- Current application roles include user, accountant, rm and super_admin, with aliases normalized by the app. Re-read actual authorization code; do not substitute Books roles.
- Public catalog, authentication endpoints and signed payment webhooks have distinct policies. Verify signatures and replay/idempotency behavior before accepting external events; never bypass a 403 to make a screen work.
- Keep private documents behind authorization; validate file size, content/type, storage key and download access. A browser MIME header or successful upload is not proof of extraction or safe access.
- Retain compatible success/error envelopes and actionable field issues. Trace generic failures to their request and safe underlying error; never display secrets in toast messages.
- Import previews/apply must bind receipt, content hash, identity/year, draft version and selected paths; detect stale previews/replays and preserve provenance.
- Prefer focused evidence over speculative claims: record controller/global guard review and synthetic request results separately. Tool hooks are best-effort guardrails, not a security sandbox.
