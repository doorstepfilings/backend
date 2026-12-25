<!-- Generated from backend .agents/shared/rules/20-frontend.md; do not edit this copy. -->
# Filings frontend

- Next.js 16, React 19, Tailwind 4, NextAuth, Axios, Base UI/Headless UI and existing controlled-form patterns. Inspect installed Next.js docs before relying on changed APIs. Do not copy Books' `http`, RHF or CRUD-slice conventions into Filings.
- Route backend requests through `lib/api/client.ts` and existing API services. Keep session/token handling and API errors centralized. Never add tokens to localStorage.
- Reuse actual theme tokens, primitives, notifications and icon conventions after checking consumers. Use one clear accordion action with accessible label and `aria-expanded`; avoid duplicate plus/chevron/add icons.
- Verify labels, validation, error focus, keyboard controls, contrast, mobile layout and reduced motion. Loading skeletons should match real layout. Empty/error/retry states must preserve user input.
- Distinguish temporary browser drafts from server persistence. Imports, draft revisions and final submission have separate contracts; report success only for the operation that succeeded.
- Use browser interaction for meaningful changes; static render tests do not prove focus, async errors or navigation. If browser tooling is unavailable, record that limit.
- Read current routes/components before adding a second implementation. Matching framework filenames across route folders are valid.
