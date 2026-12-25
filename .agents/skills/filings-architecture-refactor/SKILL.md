---
name: filings-architecture-refactor
description: Audit, optimize, and refactor DoorstepFilings across Next.js 16 App Router and NestJS 12 domain-driven architecture without breaking existing contracts.
---

Use only in DoorstepFilings repositories (`.agents/project.json`). Read `AGENTS.md`, `.agents/context/PROJECT_OVERVIEW.md`, `.agents/context/ARCHITECTURE.md`, and `.agents/rules/15-reuse-workflow.md` before starting.

## 1. Baseline & Non-Breaking Discipline
1. Start with `npm run agents:task:start -- --mode implement --tags review,architecture,refactor --criteria "<non-sensitive goal>"` (add `--with-sibling` for cross-repo work) and run `npm run agents:preflight -- --static`.
2. Record baseline `typecheck`, `test`, `lint`, and `build` status before refactoring.
3. Never break existing URLs, API envelopes, HTTP status codes, Prisma schema history, or `lib/api/client.ts` contracts.
4. When splitting or moving files, keep backward-compatible barrel re-exports (`export * from ...`) during transition and verify all consumers before removing shims.

## 2. Backend Domain-Wise Standards (NestJS 12 Modular Monolith)
Read [nestjs-ddd-standards](references/nestjs-ddd-standards.md).
- Structure complex bounded contexts (`self-itr`, `operations`, `identity`, `customer`, `backoffice`) into `presentation/`, `application/`, `domain/`, and `infrastructure/`.
- Keep `domain/` pure TypeScript (zero `@nestjs/*` or `@prisma/client` imports) for tax calculations (`Decimal`), schema rules, value objects, and domain invariants.
- Keep `presentation/` thin: DTO validation, `RolesGuard`, and HTTP filters only. Keep ownership/assignment checks, transactions, and `expectedVersion` concurrency in `application/`.
- Optimize Prisma queries with explicit `select` projections (never return password hashes/raw auth columns) and eliminate N+1 loops.
- Keep simple CRUD modules (`catalog`, `platform/health`) proportional—do not force unnecessary CQRS or repository boilerplate.

## 3. Frontend Official Standards (Next.js 16 App Router)
Read [nextjs-app-router-standards](references/nextjs-app-router-standards.md).
- Organize `app/` using Route Groups (`(public)`, `(auth)`, `(customer)`, `(accountant)`, `(rm)`, `(admin)`) so each portal has isolated `layout.tsx`, `loading.tsx`, and `error.tsx` without changing any URL path.
- Co-locate route-specific UI/helpers in private `_components/` and `_lib/` folders inside `app/`. Keep shared domain UI in `components/<domain>/` and primitives in `components/ui/`.
- Default to React Server Components; push `'use client'` as far down to leaf interactive components as possible.
- Guard server-only helpers with `import 'server-only'`, parallelize independent fetches with `Promise.all()`, and use `next/image` (`priority` only on above-the-fold hero), `next/font`, `next/script`, and `next/link`.

## 4. Verification & Guidance Maintenance
- Run `typecheck`, `test`, read-only `lint`, and `build` after each phase; run real browser checks for UI/route changes.
- Update `.agents/context/ARCHITECTURE.md` and run `npm run agents:maintain` + `npm run agents:sync -- --check` (and `--target ../doorstepfilings-frontend` when shared guidance changed).
