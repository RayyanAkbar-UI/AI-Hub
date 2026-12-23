# Validation and limitations
- Original logo file and embedded preview image: exact byte comparison passed.
- HTML structural checks: unique IDs, existing tab target/label and section anchors, embedded stylesheet/script, no external font or script dependency: passed.
- v1.1 JavaScript syntax: Node --check passed. Isolated DOM-stub smoke verified fresh Indonesian default, localized UI/ARIA, English switch, saved preference on next instance, invalid locale fallback, theme/draft/task/result/credit preservation, locale formatting and localized artifact actions. Catalog completeness: 66 paired keys in preview; static key and attribute coverage passed. DOM stubs do not simulate browser layout or actual storage restrictions.
- Semantic color contrast: all listed text/status pairings satisfy the 4.5:1 target; named focus/control pairs satisfy 3:1. See CONTRAST-CHECKS.md.
- Real browser screenshot/layout/interaction QA: NOT RUN. Chromium executable remains unavailable. Actual visual rendering, real browser storage, downloads and responsive behavior in both locales must be verified by UX/QA. Static and DOM-stub checks are not substitutes. Reference gallery stays English; product workspace has language switch. Browser-local storage may be unavailable for file URLs; actual application must provide reliable persistence.
- Logo raster only: no standalone vector/symbol or inverted master provided.
- Font selection and Orbit Lime are proposed; no font binaries redistributed; fallback available. No paid tooling or API calls.
- Preview is a design gallery using deterministic simulation, not a full application or functional AI provider.
