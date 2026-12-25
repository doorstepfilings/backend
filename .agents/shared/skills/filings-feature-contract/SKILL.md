---
name: filings-feature-contract
description: Implement a DoorstepFilings feature or API contract across the real NestJS backend and Next.js frontend.
---

Use only in a Filings checkout. Read `.agents/rules/00-shared.md` and relevant frontend/backend/security rules.

- Trace the existing request path and consumers before choosing files. Record DTOs, response envelope, auth/ownership, versioning, errors and storage impact.
- For multi-file work, create a reviewable backend-root plan unless the current task already approves its concrete scope. Do not infer a new approval gate for necessary reversible steps inside approved work.
- Change backend contracts/validation first when needed, then align frontend types and existing API consumers. No fabricated endpoints, government/provider integration or fallback success data.
- Use existing patterns: frontend Axios/NextAuth, backend NestJS/Prisma/DTO validation. Additive migrations need explicit review and appropriate synthetic fixtures.
- Re-read files before edits; keep focused changes. Conditional UI changes preserve entered data. Cross-repository schemas/domain copies must remain compatible.
- Verify accepted behavior, negative authorization/validation cases and persistence/version boundaries where affected. Update architecture facts and check guidance drift. Do not claim completeness beyond evidence.
