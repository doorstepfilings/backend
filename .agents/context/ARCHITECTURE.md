# DoorstepFilings backend architecture

## Folder structure implementation (25 December 2026)

- The repository remains a NestJS modular monolith. See `docs/architecture/folder-structure.md` for the implemented layout; the optional monorepo/worker/service stages in the design proposal are not deployed by this refactor.
- `src/modules/payments/` owns the existing payment, webhook and user-order controllers, PaymentService, pure payment helpers and invoice template. `OperationsModule` imports and re-exports `PaymentsModule`; old operation payment import paths re-export the same classes/functions.
- Canonical shared infrastructure now lives in `src/shared/database/`, `shared/pdf/`, `shared/storage/` and `shared/observability/`. Existing services/http entry points remain compatibility exports. Prisma/SharedModule global behavior is unchanged.
- Self ITR canonical contract/metadata is `src/modules/self-itr/domain/itr-domain.ts`; the former root is a compatibility barrel. Synchronize the frontend contract from the canonical implementation, not the barrel. Parsers live in `infrastructure/imports/`, private storage in `infrastructure/storage/`, and the schema adapter plus unchanged pinned JSON in `infrastructure/schemas/`.
- Nest asset copying preserves the schema JSON and `modules/payments/templates/invoice.hbs` in build output. All four compiled schemas were exercised from a working directory without source assets, and the invoice template matched the baseline bytes.
- Existing data ownership, transactions, expectedVersion, endpoint decorators, provider tokens and API responses are retained. The structure does not add a broker, outbox, separate payment database or worker deployment.

## Python MCP adapter foundation (22 December 2026)

- `mcp-server-python/` is an isolated uv package using Python 3.15 and MCP SDK 2.4.0. It defines seven tools, typed input/output boundaries, bounded backend HTTP calls and token introspection.
- This is incomplete integration: `/mcp-access/internal/*` and self-hosted OAuth issuance/consent/approval endpoints are specified but not implemented. Customer operations, frontend approval, external-client compatibility and deployment are unverified. Do not describe it as a working customer integration or enable public production traffic.
- Local foundation verification: 23 synthetic Python tests, Ruff lint/format, mypy and source/wheel builds passed. This evidence does not verify backend approval or OAuth behavior.

## Application and agent tooling

- `src/modules/`: identity, catalog, operations, customer, backoffice, communication, media, platform and self-itr domains.
- `src/main.ts` / `src/app.module.ts`: application bootstrap, validation, HTTP filtering, raw webhook body and module registration. Check actual configuration for runtime ports/prefixes without reading secrets.
- `prisma/schema.prisma` / `prisma/migrations/`: data model and reviewed migration history.
- `AGENTS.md`, `.agents/project.json`, `.agents/context/PROJECT_OVERVIEW.md`: project entry point and local identity/facts.
- `.agents/shared/`: canonical common role/tag registry, rules and six skills; generated outputs are tracked by `.agents/generated.json`. Frontend transfers are one-way and conflict-checked.
- `.codex/agents/` / `.codex/hooks.json`: supported role definitions and project hooks. Review/trust through Codex; scripts do not modify trust.
- `scripts/agents/{core,cli,hook}.mjs`: deterministic synchronization, safe structured-path checks, task routing and evidence commands. `workflow.test.mjs` exercises fixtures without customer data.
- `.agents/context/INVENTORY.json`: generated command/dependency/module/model inventory. `.agents/local/` stores ignored per-session task/evidence records.
- `.agents/context/WORKFLOW.md`: task tags, global setup, trust, maintenance and rollback. `.agents/CHATGPT_PROJECT_INSTRUCTIONS.md` is a portable manual-use snapshot for ChatGPT web.
- Workflow v2: `scripts/agents/lifecycle.mjs` owns scoped requirements/evidence, reuse discovery, feature-index maintenance and completion evaluation. Task updates use atomic writes and per-session locks; `lifecycle.test.mjs` covers missing/stale/scope-specific evidence and onboarding.
- `scripts/agents/onboard.mjs` is a separate stack-neutral read-only preview/authorized-install adapter. Global `project-task-workflow` uses it for future projects, without weakening Filings identity validation or installing hooks.
- `.agents/context/FEATURE_INDEX.json` is a locally generated path/export/hash candidate map, not a semantic duplicate detector. Per-task original indexes live under ignored `.agents/local/reuse/`; authored architecture/skill updates remain reviewed.

## Self ITR

Draft JSON preview uses authenticated `POST /self-itr/payload-preview`.
The service maps guided identity/address fields and source salary components,
salary TDS, basic interest, domestic dividends and advance/self-assessment payments.
`application/itr-prefill.ts` also maps source property/co-owner/tenant particulars,
deduction claims, VDA transfer gains, ITR4 presumptive 44AD/44ADA/44AE income and
the ten detailed Schedule FA categories. Missing source particulars remain schema issues.
Official arithmetic checks compare salary components/employer totals, VDA transfer/head
totals and presumptive receipt components. Guided validation rejects repeated bank
accounts/challans and invalid vehicle ownership months or payment identifiers.
It preserves imported schedule values and reports conflicts. Complete guided
validation and the pinned official envelope schema identify missing details.
Calendar validation rejects impossible official dates in partial and complete checks.
Other schedules and computed totals require reconciliation. The response never indicates filing readiness.
State helpers translate imported codes to guided choices and preserve ambiguous codes.
Preview and schema checks use the calculated form when no explicit form is selected.
Form promotion uses the selected tax regime. Shared field validation checks input formats,
identifier checksums and residency day bounds before draft storage.

Bank field metadata supports six labelled account types (Saving, Cash Credit, CGAS, Current, Non Resident, Other). Refund nomination, overseas country and SWIFT/IBAN remain recognized hidden legacy fields. Submission requires at least one bank account rather than a value from the hidden nomination control; account-type, account-number and domestic IFSC validation remain active.

Incremental notes for the NestJS/Prisma individual-return feature.

- `src/modules/self-itr/self-itr.controller.ts`: JWT-protected customer draft/configuration/document/import/validation/computation/review/confirmation routes.
- `self-itr-accountant.controller.ts`: assigned-accountant reads and decisions; static list route `/self-itr/accountant/cases` avoids the customer dynamic route.
- `self-itr.service.ts`: owner/assignment scoping, transactions, expectedVersion checks, immutable revisions and computation snapshots. Material edits revoke approval and confirmation.
- `itr-domain.ts`: shared v2 wire types, guided module metadata, form recommendation and legacy adaptation. Synchronize the frontend copy after changes. Original legacy drafts require explicit review and remain preserved.
- Contact Aadhaar is required for complete/final submissions via shared field metadata, with the existing 12-digit format check. Partial draft validation still permits omission. This format check does not verify identity with a provider.
- Video-field additions: repeatable `salaryExemptions` keyed by employer TAN replace matching aggregate other allowances; `deemedGains` contributes declared amounts by selected classification with an accountant warning. Business `profitCash`/`profitOther`/`profitDigital` replace the legacy profit aggregate when any is supplied; complete validation rejects mismatches. `fieldApplies`, field groups and deduction categories are shared UI metadata; hiding a field never discards its stored value. Computation version is `AY2026-27.review-2`; section 89A remains explicit reconciliation rather than automatic relief.
- `itr-schema.ts` + `schemas/*.json`: pinned official AY 2026–27 schemas, SHA-256 integrity checks, resolved field registry and partial-draft schema validation. Nest assets copy these JSON files to `dist`.
- `itr-calculation.ts`: Decimal arithmetic, versioned computation and explicit reconciliation warnings. Unsupported adjustments are not silently described as validated.
- `itr-import.ts`, `itr-prefill.ts`, `itr-broker-import.ts`: preview/apply official ITD JSON (expanded `guidedPrefill` for salary, interest, dividends, property, TDS/TCS, deductions and Schedule FA), AIS JSON (`ais-json-v1`), Form 26AS CSV/XLSX (`26as-v1`), domestic broker/CAS CSV/XLSX (`zerodha`, `groww`, `upstox`, `cams-cas`), foreign broker/Schedule FA CSV/XLSX (`vested`, `indmoney`, `schwab`, `ibkr`, `etrade`, `fidelity`), standard CSV/XLSX templates (including `interest` `incomeSource`, `rate`, `accruedInterest`), and recognized text Form 16 PDFs. Optional `sourceFormat` is accepted on import preview routes. Imports require explicit section selection, preserve source hashes and reject stale previews/replays.
- Temporary imports never write database rows. `/self-itr/temporary/import` accepts optional JSON `context` (case ID/expectedVersion), checks owner/editability for saved cases, and signs the actual file hash, parser/rules version, owner, PAN, FY, case/version, exact applied paths and 24-hour expiry. Preview-only receipts cannot be submitted. `/self-itr/submit` verifies receipts and duplicates, then persists the return, import provenance, computation and selected PDFs in the existing transaction. After PAN/version changes or expiry, files need another preview/apply. This does not provide native broker-report parsing or live ERI/broker access.
- `itr-validation.ts`, `itr-validation.filter.ts`: draft vs submission validation; preserve structured field references without altering other API errors.
- `private-storage.service.ts`: existing private local/S3 PDF storage with integrity verification. Categories were added without changing existing object keys.
- Prisma additions: `SelfItrImport`, document category, existing case/revision/computation/decision/authorization relations. Migration `20261206010000_self_itr_imports` is additive.

## Commands and safety

`npm run typecheck`, `npm test`, changed-file ESLint (backend whole-repo lint rewrites files), `npm run build`, Prisma validate/generate. `npm run qa:self-itr` uses a local API (default port 3015, override `ITR_QA_API`) and the same DB_* adapter as the app; it creates and removes only synthetic QA IDs. Requires local frontend on 3000 and installed Chrome. No messages or filings are sent.

## Verified security boundaries (19 December 2026)

- Public registration always assigns the `user` role. The registration DTO does not accept a caller-supplied role.
- `RolesGuard` compares role values exactly. Routes that support the explicit `admin` alias list it in their role metadata.
- Media upload and delete routes require JWT authentication and the `super_admin` role. Uploads accept only the supported media folder names before filesystem paths are constructed; media listing and asset metadata routes remain public.
- Razorpay webhooks fail closed when the webhook secret is missing and validate a 64-character HMAC signature against the captured raw request body using a timing-safe comparison.

## Current readiness

The preparation and accountant handoff journeys are implemented. Full statutory tax-engine parity remains incomplete: advanced losses, foreign relief, some deduction/valuation schedules, surcharge relief and actual filing-date interest/fees require further deterministic rules and official reference fixtures. Direct filing remains unavailable.

### December 19 E2E contract changes
- Auto-detected basic bank interest CSVs normalize FD/RD aliases before preview; explicit Doorstep templates reject unknown select options at preview time.
- Imported 26AS/ITD/AIS non-salary TDS now maps to the existing guided `tds` credit category. Reconciliation of overlapping tax credit sources remains required.
- Father-name completeness matches the customer UI on final submission. Partial drafts remain allowed. Losses and foreign disclosures are Income Sources (tab 1); address state/country backend accepts legacy/official codes retained by UI fallback options.
- Disposable QA uses a newly initialized local database and source-only test copies. `scripts/qa-self-itr-isolated.mjs` refuses any DB outside its dedicated test name/port; use only an isolated QA environment and no real filing or payment.


## Fullstack standards hardening (19 December 2026)
- JSON HTTP request logging is installed globally before request parsing, with server-generated request IDs, method, route template, status, duration and aborted flag. No raw URLs/query/body/header/token or user tax identity should be logged. Production 5xx messages are generic; external ingestion/retention and alerting remain deployment obligations.
- General service documents use server-generated filenames, content/size checks, per-request authorization, bounded multipart metadata and new writes under `var/private/service-uploads/service_documents` outside public static serving. The `/api/service/documents/download` endpoint resolves only one exact DB document record and role/owner visibility; the known legacy namespace is denied anonymous direct access. Legacy records may be read via the authorized controller; inventory/migration of other production storage roots, persistent private volume and reverse proxy rules are release gates.
- Media uploads require super admin plus filename extension/MIME/content agreement; active SVG uploads are not allowed. Existing public assets are not automatically deleted. New UUID names avoid collisions.
- Registration proof is a purpose-bound, signed and expiring email OTP proof consumed once in a DB transaction; reset OTP consumption is atomic. Local bounded auth attempt limiting is not a distributed production rate limiter. Payment IDs and selected RM/payment inputs are typed and validated; broader DTO migration remains work.
- `scripts/qa-fullstack-security-isolated.mjs` and `scripts/qa-fake-s3-local.mjs` are synthetic test helpers, restricted to the dedicated disposable DB and loopback. The latter exercises the production-mode storage protocol without contacting real cloud storage; actual staging bucket IAM/encryption, backup and retrieval must still be tested. Do not use production files, credentials or endpoints for QA.
### Remaining issue remediation (19 December 2026)
- General service document customer deletion is scoped to document ID, uploader and selected user service ID. Cross-request deletion cannot bypass the separate locked request check. Upload/replace/delete metadata uses serializable transaction; new file cleanup occurs on DB failure, old private file cleanup after commit and only when exact key variants have no remaining references. Legacy files are retained for reviewed migration, never silently removed.
- Prettier normalization was validated against TypeScript parsed structures, including equivalent static quoted property keys in seed data. No seed was executed. Remaining unsafe type boundaries and actual staging verification remain open.
## Type safety and payment/backoffice boundaries (20 December 2026)
- API mappers use Prisma-generated scalar/relationship types. Backoffice user responses and nested uploader/assignment records are serialized without password hashes; raw authentication columns stay server-side. Payment hydration, related service updates, and invoice/order lookups are owner-scoped, even with inconsistent historic notes. Unsupported legacy refund requests fail closed (501), never label an unexecuted gateway refund as completed.
- Nest SWC decorator metadata requires a normal imported type identifier instead of an inline import() type on a decorated parameter. Confirm with `npm run build` in addition to typecheck.

## NestJS 12, RolesGuard & Opt-in Observe (25 December 2026)
- `src/modules/identity/infrastructure/auth/roles.guard.ts`: resolves handler and class-level `@Roles(...)` metadata via `reflector.getAllAndOverride`, allowing method-level overrides while enforcing controller-level role guards.
- `src/config/observe.config.ts`, `src/main.ts`, `src/app.module.ts`: opt-in `@nestjs/observe` instrumentation (`OBSERVE_ENABLED=true` with `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET`), disabled by default, with `http.capture: false` and redaction for tax/auth keys and PAN/Aadhaar patterns.
- `test/nestjs-esm-transformer.cjs`: CommonJS Jest transformer for NestJS 12 ESM packages in unit and E2E test suites.

## Domain-Wise Layering & Architecture Skill (25 December 2026)
- `.agents/shared/skills/filings-architecture-refactor/` and role `filings-architect` in `.agents/shared/workflow.json` (synced to `doorstepfilings-frontend`): standardizes full-project code review, Next.js 16 App Router conventions, and NestJS 12 domain-driven layering (`presentation/`, `application/`, `domain/`, `infrastructure/`).
- `src/modules/media/`, `src/modules/communication/`, `src/modules/mcp-access/`, and `src/modules/self-itr/` are organized into `presentation/`, `application/`, `domain/`, and `infrastructure/` layers, with backward-compatible barrel re-exports at `communication/notification.service.ts` and `self-itr/self-itr.service.ts`.
- Frontend `doorstepfilings-frontend/app/` is organized into Next.js Route Groups `(public)`, `(auth)`, `(customer)`, `(accountant)`, `(rm)`, `(admin)` with per-portal `loading.tsx`/`error.tsx` boundaries and Server Component public pages (`/`, `/about`, `/confidentiality`, `/disclaimer`, `/privacy`, `/refund`, `/terms`).
