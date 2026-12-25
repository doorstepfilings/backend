# DoorstepFilings backend overview

DoorstepFilings provides service discovery/application, customer workspaces, orders/payments, document exchange and accountant/RM/admin operations. Self ITR prepares individual return information for accountant review; it is not a certified direct government filing engine.

- Stack: NestJS 12, TypeScript, Prisma 7/PostgreSQL, @nestjs/observe (opt-in), DTO validation, Decimal, Jest and SWC. Exact installed/declaration versions and commands are in `INVENTORY.json`; refresh with `agents:sync` after package/structure changes.
- Frontend sibling: `../doorstepfilings-frontend`. Do not use the sibling Books repository as the API contract authority.
- Modules: identity, catalog, operations, customer, backoffice, communication, media, platform and self-itr. Owner and assignment boundaries depend on the actual operation.
- Application roles include user, accountant, regional_manager, super_admin and the explicitly supported admin alias on selected routes. The backend role guard compares exact values. Engineering roles in `.codex/agents` never change application permissions.
- Backend configuration determines prefix/port/storage; do not read `.env` to populate guidance. Inspect safe configuration code and runtime tooling where needed.

Commands:

- `npm run typecheck`: TypeScript separately from SWC.
- `npm test`: Jest in-band; tests are co-located.
- `node node_modules/eslint/bin/eslint.js --no-fix <changed files>`: read-only lint. Main `npm run lint` rewrites files. Check test-file TS project support when linting specs.
- `npm run build`: Nest/SWC; run only when relevant and safe for running services.
- Prisma checks only when affected; do not run migrations/resets/seeds as routine validation.
- `npm run agents:test`, `agents:check`, `agents:doctor`: guidance/tooling checks.

Known baseline from 25 December 2026: backend typecheck, Nest SWC build (117 files), and 28 suites/192 tests passed on NestJS 12.7.6. Media routes require focused authorization verification; see the workflow implementation plan. These observations are a dated baseline, not a permanent readiness claim.
