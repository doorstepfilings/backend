---
name: filings-design-quality
description: Build or review DoorstepFilings UI using its theme, accessible controls, clear states and real responsive browser checks.
---

Use only for Filings UI. Read `.agents/rules/20-frontend.md` and inspect the current screen, theme tokens and reusable primitives.

- Start from the requested task and current layout. Use reference products for interaction patterns while retaining DoorstepFilings branding and honest capabilities.
- Match hierarchy, spacing, density and field labels to user tasks. Prefer a single clear action; accordion headers use one plus/minus affordance with `aria-expanded` and keyboard support.
- Keep validation near fields and preserve entries after errors. Distinguish temporary state, server saves, extraction and verified government data.
- Include matching skeletons, empty states, retry/loading/success states and disabled actions where needed. Avoid layout shift and repeated decorative icons.
- Verify desktop and mobile, keyboard tab order/focus, labels, contrast and reduced motion. Use actual browser interactions for async/navigation behavior; record missing browser evidence explicitly.
- Reuse available tools: browser QA for interactions, image generation for genuinely needed raster assets, and a connected Figma plugin only for actual Figma references. Do not add external services or duplicate the app in Sites as a side effect.

Review mode stays read-only unless implementation is requested. Return concrete screen/state findings rather than generic design advice.

For v2 UI implementation record inspected component/consumer reuse, select the UI required-check matrix and preserve real browser evidence for accepted interactions. Research examples through authoritative/current tools when useful; do not replace the actual project theme or introduce a second implementation. Review-only requests retain review mode.
