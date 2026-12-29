---
title: "0176: The dashboard serves the fonts of ADR 0024 as self-hosted variable fonts"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-013, REQ-DASH-006, REQ-NFR-021]
---

# 0176: The dashboard serves the fonts of ADR 0024 as self-hosted variable fonts

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0024](0024-design-system-foundation.md), [ADR 0159](0159-dashboard-foundation-on-workers.md)

## Context

ADR 0024 names Source Sans 3 and Source Serif 4 as the dashboard's fonts. ADR 0159 shipped the foundation without the font files, so the pages fell back to Segoe UI and Georgia. The content security policy allows fonts from the dashboard's own origin only (`font-src 'self'`, REQ-NFR-013 AC3), which rules out a font service on another host, and a build-time download from such a service would make the build depend on the network.

## Options considered

1. **A font service on another host.** Needs a wider `font-src` and sends every visitor's address to that host.
2. **`next/font` with a download at build time.** Self-hosted output, but the build fetches from the network.
3. **The Fontsource variable packages from the npm registry.** The files come with the lockfile, the minimum release age, and the dependency audit like any other package (REQ-NFR-021), and Next.js copies them into the static assets of the Worker.

## Decision

Option 3. `apps/dashboard` depends on `@fontsource-variable/source-sans-3` and `@fontsource-variable/source-serif-4`, pinned to an exact version, and the root layout imports both. One variable file per script covers every weight; the `unicode-range` of each face means a browser downloads only the scripts a page uses, in practice the Latin file of each family. The tokens of ADR 0024 put the variable family first and keep the rest of the stack: `"Source Sans 3 Variable", "Source Sans 3", "Segoe UI", sans-serif` and `"Source Serif 4 Variable", "Source Serif 4", Georgia, serif`. The faces use `font-display: swap`, so text shows in the fallback until the file arrives.

A unit test fails when a token's first family is not the family an imported package declares, when a face loads from anything but a relative file in the package, or when the policy loses `font-src 'self'`.

## Consequences

- The font files are licensed under the SIL Open Font License 1.1, which allows bundling them with the dashboard. The repository's own license stays MIT; the font license applies to the font files only.
- The Worker's static assets grow by thirteen font files of about 12 to 60 KB each; a page loads two of them.
- A font update is a dependency update, reviewed like any other.
