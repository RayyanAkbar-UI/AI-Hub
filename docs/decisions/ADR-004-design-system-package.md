# ADR-004 — Design System package

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator for tokens and assets, Frontend for components from P1

## Decision

- Add `packages/ui`, which the Design System expects but the architecture layout does not list.
- Copy `tokens.css` and `tokens.json` unchanged. Tests compare them with the approved copies and with each other, and recalculate contrast. The files say version 1.0.0 inside the v1.1 package, and that label is kept.
- Ship the original logo byte for byte. A test checks SHA-256 `9ba090e1d3adbc0a0a6007afd1fa821542392a07c715488a3c9d034324568cc4`.
- The logo appears in About, on its own Void background in both themes. The header uses the text "AI Hub", because the logo at its minimum width is taller than the header.
- Always start in the dark theme and save the user's choice.
- Bundle Inter, Space Grotesk and JetBrains Mono from Fontsource. All three use the SIL Open Font License 1.1, which allows bundling. Their license texts ship in `third-party-notices.txt`. `src/fonts.css` maps the bundled family names onto the font tokens.
- Use Lucide icons (ISC). No sparkle icon and no provider logos.

## Open

No standalone app icon exists, so the page uses an empty icon. The Windows package will need an approved one.
