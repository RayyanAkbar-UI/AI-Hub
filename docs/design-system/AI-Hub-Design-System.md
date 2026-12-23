# AI Hub — Design System v1.1
Design direction: **Connected Intelligence**. Dark-first, warm monochrome, precise and quietly futuristic. The logo, rather than a competing gradient or a generic AI sparkle, is the hero.

## 1. Brand identity
- Logo wordmark: preserve the creator's exact artwork and casing (aiHub in the asset). In normal prose and product labels use "AI Hub".
- Source: supplied 1472 × 798 WebP. Its two dominant sampled pixel values are Void #0A0A0A and Ivory #E7E4DE. The slight edge-color variation comes from the raster source.
- Use original artwork on Void. Do not recolor, stretch, rotate, add shadow, outline, or replace the orbit with a generic neural-network icon. Maintain aspect ratio 1472:798; minimum recommended display width 120px for the full lockup. Keep at least 0.5× the visual height of the lower-case letter i (including its dot) of clear space on each side when placed near other elements.
- Artwork has a built-in opaque dark background. Use the original in a matching Void panel even in light mode until the founder supplies an approved transparent/vector or inverted master. Do not pretend this raster is an editable vector. For favicon/taskbar icons, request a separately approved standalone mark with legible 16/32/48/256px exports; don't use a squashed wordmark or invent an official icon.
- Visual vocabulary: joined circles, partial orbit arcs, dot indicators, low-contrast fine rules. Use near-black/ivory first, lime sparingly for action/selected state. Avoid gradient-heavy AI aesthetics, glass effects, saturated backgrounds, and brand-colored provider UI.
- Tone: capable, direct, transparent, approachable. Helpful verbs in Indonesian: Tanya, Bandingkan, Buat, Jalankan, Tinjau (English equivalents: Ask, Compare, Create, Run, Review). Never suggest fictional limitless use.

## 2. Core and semantic colors
| Brand role | Hex | Use |
|---|---|---|
| Void | #0A0A0A | logo ground, dark canvas |
| Ivory | #E7E4DE | logo/text, brand contrast |
| Orbit Lime | #C8E88D | added accent for primary actions and selected state |
| Dark surface | #151614 | raised workspace blocks |
| Graphite | #1D201B | nested panels |
| Light canvas | #F5F3EE | warm light theme |
| Deep Orbit | #365414 | light-theme interactive accent |

Orbit Lime is a proposed addition, not a color extracted from the logo. Keep ~85–90% of the overall visual area neutral, using accent for key control/status highlights. Semantic status colors are distinct from the accent. Do not rely on color alone (text + icon/state required). Tokens.json and tokens.css are authoritative for semantic values and layout. Dark is default; follow OS preference if desired, persist user choice. Logo remains on its original dark background in light mode.

### Accessibility
Use 4.5:1 or better for standard text and 3:1 for visible focus/control boundaries; tested pairings in CONTRAST-CHECKS.md. Decorative borders may be low contrast; use control-border when border is the only form/control boundary. Disabled controls have disabled attributes and explanatory tooltip/text where necessary; not color only. Keyboard focus: 2px focus outline with 3px offset, always visible. Focus isn't conveyed by a glow alone.

## 3. Typography
| Role | Family | Weight | Size / line height |
|---|---|---:|---|
| Hero / brand headline | Space Grotesk | 700 | 48/52 px |
| Page title | Space Grotesk | 700 | 32/38 px |
| Section | Space Grotesk | 700 | 24/30 px |
| Card title | Space Grotesk | 700 | 20/26 px |
| Body/assistant message | Inter | 400 | 15/24 px |
| UI control / nav | Inter | 500–600 | 14/20 px |
| Metadata/helper | Inter | 400–500 | 13/19 px |
| Compact label | Inter | 600 | 12/16 px |
| Code/token counts/model IDs | JetBrains Mono or Cascadia Code | 400 | 13/20 px |

Display tracking -0.035em, body neutral; avoid all caps except compact technical labels. Use tabular numerals for credits/usage. Long-form responses can use 16px and 1.65 line height. Body text max 72ch. Never use text less than 12px for essential labels. Offline app: bundle fonts only after verifying redistributable licenses and attribution; no runtime font CDN or new paid font. CSS uses local/system fallback; this kit does not redistribute fonts.

## 4. Shape, spacing and elevation
4px base unit; common spaces 4, 8, 12, 16, 20, 24, 32, 40, 48, 64. Page margin 24–32 desktop, 16 narrow. Panel gap 16–24. Components: 6px compact radius, 10px buttons/inputs, 16px panels, 24px prominent composer; pill for status only. Prefer flat layered surfaces + 1px border over shadows. Use subtle neutral shadow only for overlay/dialog. Avoid rounding every block into a pill.
Layout: desktop app top utility bar ~64px, navigation rail 224px, central canvas up to ~1040px, optional task context 280px. Below 1160px compact the rail, below 980px move context into an expandable drawer, below 720px switch to stacked canvas/drawer and sticky composer; do not hide critical controls. Minimum input/click area 44px where feasible. Use consistent 16–20px stroke icons (Lucide or another verified permissive icon set), with accessible label for icon-only controls. Don't use provider icons without permission/guidelines.

## 5. Component system
| Component | Anatomy / variants | Behavior and states |
|---|---|---|
| Primary button | accent background, on-accent text, 44px min, 14px label | idle, hover (small color shift), pressed, focus-visible, disabled, loading; loading keeps label/width and announces state |
| Secondary / tertiary | neutral surface, control-border or text-only | destructive uses danger semantic color and confirmation |
| Mode badge | dot + explicit Demo (simulated) / Local / Live; accent reserved for live selection not claim of quality | mock always visibly marked throughout; disabled reason |
| Model selector | model display name, capability, availability and mode | accessible listbox, keyboard, unavailable reason; never label mocks as real providers |
| Credit indicator | numerical balance + unit, estimated vs charged | show pending reservation and low quota warning; mock credits never authorize paid calls |
| Composer | input area, attach, model/mode, run/stop; 24px radius and clear affordance | Enter send vs Shift+Enter, Escape/Stop, keyboard-accessible attachment removal; don't submit automatically due to tool result |
| Response | model/mode header, readable content, citations adjacent, actions | loading/streaming/cancel/error partial content; retry preserves idempotency; no hidden reasoning display |
| Results & Arena | equal-width comparative columns, labeled model, actual usage/latency and response | partial results independently; do not imply winner by default; stacked on narrow screens |
| Council timeline | explicit stages draft/critique/synthesis, model/mode, cost | bounded progress; pending/approved/failed, dissent shown |
| Document/media tile | file type/name, size, source mode, preview/downloading | actual downloadable fixture, failed/unsupported, accessible preview/fallback |
| Job progress | stage and time/step limit, progress only if meaningful, cancel | don't fake a precise percentage if provider can't report; unknown as indeterminate |
| Approval dialog | exact action, destination, expected cost, relevant data, allow/deny | default deny on ambiguous/sensitive; trap focus and restore; no auto approval |
| Notifications | concise action-oriented information | status text + icon, aria-live only meaningful updates; persistent errors until resolved |
| Empty/error states | plain problem + next action | no dead-end message, no decorative filler |
| Settings/privacy | consent labels, toggles, export/delete | explicit permission, no implicit telemetry, confirmation for deletion |

## 6. Experience and page-specific patterns
- Welcome: "Apa yang ingin Anda kerjakan?" (English: "What would you like to work on?") task-oriented navigation; no redundant headings. Default mock demo clearly labeled; optional guided sample.
- Workspace: left rail conversations/projects, top global mode and credit status, canvas for task, right task context for actual selected model/tools/sources/estimated costs. Preserve user's selected project. Right rail collapsible. Distinct visual identity from provider-native chat screens.
- Ask: chat messages on neutral canvas, model selection and mode visible at run time. Output is the primary evidence.
- Compare: side-by-side, same user prompt, model identity, actual usage, citations; no ranking unless evaluation method explained.
- Create: artifact-focused preview and download/result metadata; sample vs genuine clearly identified.
- Research: sources list and verified claims, bounded stage progress and source links.
- Studio: media grid, prompt and quality/duration config, real estimate before running, preview.
- Agent: action log, safety approval, bounded time/step/cost, emergency stop and actual outcome; no visual suggestion of uncontrolled autonomous authority.
- Memory/projects: scope context, explicit opt-in and delete/export controls.
- Settings: dark/light, accessibility, data permissions, language, notifications. Default to Bahasa Indonesia (id-ID), with English selectable via a persistent Bahasa / Language control. All UI labels use shared i18n keys; docs remain English. Marketing public claims must match verified capabilities.

## 7. Motion and feedback
Transitions fast 120ms, default 180ms, slow 240ms. Fade/translate only on meaningful state changes. Streaming respects scroll position; never jerk user away from reading. Reduced-motion preference sets transition duration to zero. Use skeleton only when layout is known; show cancellable progress for long jobs. Rectangular panel hierarchy over decorative animation.

## 8. Implementation contract for Claude
1. Coordinator reviews and approves this addendum before UX thread works. Supersedes only the old UI/UX visual palette, fonts, radii and layout direction in the existing kit; existing security, mode labeling, accessibility, scope, budget, acceptance criteria and phase gates remain authoritative.
2. Save tokens.json and tokens.css in agreed shared design path (e.g. packages/ui/tokens/), with COORD ownership and explicit versioning. Implement typed id/en catalogs using Development Kit docs/13-LOCALIZATION-SPEC.md. Import CSS at app root. Use semantic var(--ah-...) values, not raw color literals (except approved logo, sample media and chart series). Map Tailwind semantic colors if used. Store data-theme on root; no theme-specific conditional markup for meaning.
3. Design reusable Button, Input, Select/ModelPicker, Badge, CreditsIndicator, Composer, Panel, ArtifactTile, Status, Modal/Drawer. Expose explicit size/variant/state and accessible names. Build Storybook or a local fixture gallery only if no cost and approved; use included HTML as design reference, not a production page to copy verbatim.
4. First P1 only mock behavior; sample media/results labeled. Functional provider, billing and permissions directives unchanged. No new paid UI library, font, icon or branding expense.
5. QA: test responsive widths 1440, 1280, 1024, 768 and 390, keyboard tab/focus, zoom 200%, dark and light contrast, reduced motion, long content, loading/empty/error/disabled, honest mode labels in both locales, default Indonesian, English switch without reload/lost task, persistence/offline, longer Indonesian labels, localized keyboard/ARIA, logo no stretching. Record screenshots of actual app and test results. Never claim full accessibility certification from token checks.

## 9. Handoff checklist
- [ ] Confirm accent direction is approved by founder (proposed Orbit Lime).
- [ ] Preserve original logo and request approved standalone/vector assets later.
- [ ] Add reusable tokens to shared workspace; no scattered color constants.
- [ ] Build P1 desktop shell using this visual system, with explicit simulated outcomes.
- [ ] Provide actual dark/light & small screen evidence and accessibility checks.
- [ ] Do not modify underlying roadmap or enable live providers.

## 10. Bilingual product patterns (v1.1)
- Product default: Bahasa Indonesia (id-ID), even when the OS/browser language is English. Onboarding and Settings show Bahasa Indonesia / English autonyms, plus a discoverable workspace language selector. Switch instantly and retain selected theme, draft prompt, history and credit balance. Persist preference on-device; authenticated preference is scoped to account.
- All user-visible navigation/actions, assistant UI labels, mock/local/live labels, credit estimates, validation/errors, tool approvals, accessibility names, consent/privacy notices, onboarding and help are translated. Keep logo, provider/model names, user content, actual output and file names intact. English remains engineering/documentation language.
- Use full phrase keys, not literal text or concatenation; format IDR, dates, time, numbers and credit totals with locale-aware Intl APIs. Do not alter monetary units or provider data. Provide clear natural Indonesian with polite Anda, and review both safety/consent translations.
- Locale and response/content language are independent: explicit prompt language request wins, otherwise follow user prompt language; if ambiguous, use selected UI language. Switching locale must not translate historical model responses or artifacts. Mock examples may be localized when first shown.
- Reference copy: "Tanya AI" / "Ask AI"; "Bandingkan model" / "Compare models"; "Buat dokumen" / "Create document"; "Jalankan tugas" / "Run task"; "Demo · simulasi" / "Demo · simulated"; "Pengaturan" / "Settings"; "Bahasa" / "Language"; "Kredit demo" / "Demo credits"; "Tinjau tindakan" / "Review action"; "Unduh" / "Download".
- Use the updated standalone preview to inspect both workspace languages. Its English design-guide headings are documentation, not the product UI. The preview is deterministic and does not call live AI. Follow the Development Kit localization spec for actual implementation and gate tests.
