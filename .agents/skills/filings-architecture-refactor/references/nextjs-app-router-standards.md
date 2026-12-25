# Next.js 16 App Router Official Standards (DoorstepFilings)

Follow official Next.js App Router conventions while preserving DoorstepFilings's `lib/api/client.ts` (Axios + NextAuth), `next.config.ts` `/api/*` rewrites, and Tailwind 4 theme tokens.

The implemented frontend layout is documented in its `docs/architecture/folder-structure.md`. Public services directory/detail and contact client implementations are colocated in route `_components` folders behind thin server page components. Shared domain UI remains in `components/<domain>` and the existing actor-bound Redux store remains `lib/store`; do not add a second feature/store hierarchy merely to match a generic template.

## 1. Directory & Route Organization
- **Route Groups `(group)`**: Group routes by portal/layout (`(public)`, `(auth)`, `(customer)`, `(accountant)`, `(rm)`, `(admin)`) without affecting URL paths.
- **Private Folders `_folder`**: Use `_components/` and `_lib/` inside route segments for route-specific UI and helpers so the router ignores them.
- **Segment Boundaries**: Provide `loading.tsx` (matching real layout skeletons) and `error.tsx` (preserving user input / retry) per domain group.

## 2. Server vs. Client Component Boundaries
- **Server Components by Default**: Keep `page.tsx` and `layout.tsx` as Server Components whenever possible (0 KB client JS).
- **Leaf `'use client'`**: Only mark interactive leaves (forms, modals, Redux/hook consumers, event handlers) with `'use client'`.
- **Server-Only Isolation**: Add `import 'server-only'` to server-only auth/config/data utilities to prevent accidental client bundle inclusion.

## 3. Data Fetching & Performance
- **Eliminate Waterfalls**: Replace sequential independent `await` calls with `Promise.all([...])`.
- **Images (`next/image`)**: Use `<Image />` with explicit dimensions/sizes to prevent CLS; apply `priority` strictly to above-the-fold hero images.
- **Fonts & Scripts**: Use `next/font` for self-hosted fonts and `next/script` (`afterInteractive` / `lazyOnload`) for third-party scripts.
- **Navigation (`next/link`)**: Use `<Link>` for internal navigation to leverage automatic viewport prefetching.
