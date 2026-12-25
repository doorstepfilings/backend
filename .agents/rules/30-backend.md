<!-- Generated from backend .agents/shared/rules/30-backend.md; do not edit this copy. -->
# Filings backend

- Follow NestJS modules, DTOs, services and existing HTTP helpers. Trace controller -> validation -> authorization/ownership -> service -> Prisma -> response -> frontend consumer.
- Strict DTO validation and frontend request/response types evolve together. Preserve existing error/status semantics and structured field paths.
- Enforce owner/assigned-accountant/RM access on the backend. Document intentionally public routes; unauthenticated access is not automatically appropriate for media writes.
- Use reviewed additive Prisma migrations. Never alter an applied migration to change production history or run reset/seed/migration commands as tooling side effects.
- Keep multi-record state transitions transactional and reject stale versions. No silent last-write-wins for versioned review decisions.
- SWC build does not typecheck. `npm run lint` rewrites files; use read-only ESLint on affected files. Test lint needs an appropriate TS project strategy because the main tsconfig excludes specs.
- Tests use Jest and synthetic fixtures. Avoid network calls, emails, payments, filings and real customer records in automated checks.
