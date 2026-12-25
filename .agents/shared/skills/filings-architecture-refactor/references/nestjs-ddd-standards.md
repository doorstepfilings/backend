# NestJS 12 Domain-Driven Modular Monolith Standards (DoorstepFilings)

Apply clean, proportional domain boundaries across `src/modules/` without breaking existing HTTP contracts or Prisma history.

Current canonical folders are documented in `docs/architecture/folder-structure.md`. Payments live in `src/modules/payments/` and are imported/re-exported by OperationsModule. Shared infrastructure is under `shared/database`, `shared/pdf`, `shared/storage` and `shared/observability`; old paths are compatibility exports. Self ITR's browser-safe contract implementation is `self-itr/domain/itr-domain.ts`; its root file is a barrel. Synchronize the frontend copy from the implementation. Pinned schema assets and their adapter are colocated in `self-itr/infrastructure/schemas`, file parsers in `infrastructure/imports`, and private storage in `infrastructure/storage`.

## 1. Bounded Context Layering
For complex domains (`self-itr`, `operations`, `identity`, `customer`, `backoffice`, `media`, `mcp-access`):
```text
src/modules/<context>/
├── <context>.module.ts
├── presentation/       # Controllers, DTOs, HTTP Exception Filters, Guards
├── application/        # Application Services, Use-Cases, Transactions, expectedVersion checks
├── domain/             # Pure TS: Entities, Value Objects, Decimal Calculations, Validation, Ports
└── infrastructure/     # Prisma persistence adapters, Private S3/Local storage, Mail/External clients
```

## 2. Inward Dependency Rule
- `domain/` must have **zero** imports from `@nestjs/*`, `@prisma/client`, or Express.
- `application/` orchestrates `domain/` rules, DB transactions, and `infrastructure/` adapters.
- `presentation/` validates inputs via strict DTOs, enforces `RolesGuard` + route policies, and delegates to `application/`.

## 3. Performance, Security & Safe Refactoring
- **Prisma Projections**: Always use explicit `select` / `include` to avoid over-fetching and never select/return password hashes or raw auth tokens.
- **Avoid N+1 Queries**: Batch lookups with `in` queries or Prisma relations instead of querying inside loops.
- **Non-Breaking Splits**: When decomposing large files (e.g., `itr-domain.ts`), move internals into `domain/` sub-modules and retain the original file as a barrel re-export until all consumers and sibling repos are synced.
- **Proportionality**: Keep simple modules (`catalog`, `platform/health`) lightweight without forced CQRS/repository boilerplate.
