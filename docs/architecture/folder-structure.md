# Backend folder structure

The existing repository remains the API deployment root. It is a NestJS modular monolith; directories do not imply independently deployed microservices.

```text
src/
|-- main.ts
|-- app.module.ts
|-- config/
|-- modules/
|   |-- identity/
|   |-- catalog/
|   |-- customer/
|   |-- operations/                  # cart, service requests, documents, slots
|   |-- payments/                    # payment HTTP routes, orders and invoices
|   |   |-- payments.module.ts
|   |   |-- public-api.ts
|   |   |-- application/             # PaymentService
|   |   |-- domain/                  # pure payment status and ID helpers
|   |   |-- presentation/http/       # existing controllers and DTOs
|   |   `-- templates/invoice.hbs
|   |-- self-itr/
|   |   |-- self-itr.module.ts
|   |   |-- application/             # workflow service and guided prefill
|   |   |-- domain/                  # contract, validation and calculation
|   |   |-- presentation/            # HTTP controllers and filters
|   |   `-- infrastructure/
|   |       |-- imports/             # file parsers
|   |       |-- schemas/             # official schema adapter and pinned JSON
|   |       `-- storage/             # private document adapter
|   |-- backoffice/
|   |-- communication/
|   |-- media/
|   |-- mcp-access/
|   `-- platform/health/
`-- shared/
    |-- shared.module.ts
    |-- database/                    # existing singleton Prisma providers
    |-- pdf/                         # PDF rendering adapter
    |-- storage/                     # private path and legacy file resolution
    |-- observability/               # safe request logging
    |-- http/                        # response envelope and exception filter
    |-- validators/
    `-- utils/
prisma/
|-- schema.prisma
`-- migrations/
test/
scripts/
docs/architecture/
```

## Dependencies and compatibility

- `OperationsModule` imports and re-exports `PaymentsModule`. Payment controllers are registered by PaymentsModule exactly once. Existing consumers of the payment provider continue to resolve the same class/token.
- Complex modules use presentation -> application -> domain. Domain code must stay independent of NestJS/Prisma/HTTP/filesystem APIs. Simple CRUD remains proportional.
- Old payment, Prisma/PDF, logging/storage and Self ITR entry points remain re-export shims. Existing maintenance scripts can keep their old imports. New implementation imports should use canonical folders; avoid creating duplicate providers behind the shims.
- `src/modules/self-itr/domain/itr-domain.ts` is the canonical backend browser-safe contract/metadata source. The former root `itr-domain.ts` is a compatibility export. The frontend copy remains `lib/self-itr/itr-domain.ts`; synchronize implementation content, not the shim.
- Nest copies `**/*.hbs` and `**/schemas/*.json`. The schema adapter resolves JSON beside its implementation in source/build output. PDF rendering resolves `modules/payments/templates/invoice.hbs` relative to the compiled tree.
- `SharedModule` and Prisma remain global for compatibility. Moving files does not introduce strict per-module database ownership, separate credentials, a queue or a distributed transaction.

## Verification

Use `npm run typecheck`, `npm test`, scoped `eslint --no-fix`, `npm run agents:check`, and the Nest production build. Do not rebuild into `dist` while the running service uses it. Verify official schemas and invoice templates inside isolated build output, including from a working directory without source assets.
