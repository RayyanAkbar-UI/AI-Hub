# AI Hub — Localization Specification
Revision 1.1 | Product direction: Indonesian-first, English optional | Engineering language: English

## 1. Language policy
- All first launches and new installs default to **Bahasa Indonesia** (locale id-ID, canonical language key id), regardless of device/browser language. English (en, format locale en-US) is offered as a user-selected alternative.
- Provide a visible language selector on first-run/onboarding and in Settings (Pengaturan → Bahasa), labeled with language autonyms: Bahasa Indonesia and English. Make the selector accessible and easy to find from the main workspace. Language selection changes interface text immediately without a reload, logout, lost task, or change to selected theme. Persist choice on-device in mock/local mode; follow persisted account preference when authenticated if available. An explicit user choice wins over OS detection. Recovery/reset must restore a usable Indonesian default.
- Product-facing default: Indonesian navigation, actions, onboarding, tool labels, notices, validation/errors, statuses, usage/credit information, privacy/consent, permissions/approvals, empty states, help, settings, install guidance, marketing, waitlist, survey and feedback. Offer complete English equivalents. AI Hub, model/provider names, file names, user content and technical identifiers remain unchanged.
- English remains the language for team communication, docs, PRs, identifiers, code comments, tests, engineering logs and Claude Thread handoffs. Indonesian user-facing samples embedded in English documents are intentional.
- UI language is independent of the response/content language: assistant defaults to the language of the latest user prompt or explicit requested language (if ambiguous, use interface locale). Provide an optional response-language preference when supported; explicit content-language instruction wins. Language switching must not translate, rewrite or delete existing messages, saved documents, original source titles, model output, or user-supplied data. Mock fixtures must be localized, visibly simulated, and use current UI language for reference examples without pretending to be translated actual content.

## 2. Internationalization architecture (P0/G0)
Create a shared packages/i18n (or approved equivalent shared module) with typed stable locale keys, Indonesian and English message dictionaries, interpolation and plural formatting, resource validation and fallback. Use a no-cost maintained i18n library or small typed local adapter after ADR; no paid translation service. Stable keys e.g. nav.newTask, settings.language, mode.mock, run.cancel, error.quotaExceeded, approval.destination, billing.remaining, privacy.consentTitle. No concatenated natural-language strings; use complete sentences with named parameters, locale-aware formatting and ICU-style pluralization if needed. Do not store user-facing English messages in API/DB as keys; typed error/status codes plus safe parameters map to locale-specific UI messages. Preserve schema compatibility.

- Browser, Tauri desktop, extension and approved emails/notifications share keys/resources as appropriate. Never send locale preference externally unless necessary/authorized. Do not route provider security errors or confidential data raw to the client.
- Localized app shell, language setting and catalogs must work offline in mock/local mode. Avoid hardcoded text in JSX, ARIA labels, placeholder text, toast, dialog, table labels and validation. Maintain all keys in both dictionaries; missing key fails CI, not silently shipped. Indonesian is fallback if a preference is invalid/missing; fallback must not obscure required security disclosures.
- Format dates, times, numbers and credits with Intl locale APIs. Show IDR prices as localized Indonesian currency by default (e.g. Rp12.500; locale may include nonbreaking space), English using IDR localized formatting. UI locale never changes currency or ledger denominators; server uses integer IDR and UTC timestamps; display user timezone explicitly where necessary, Asia/Jakarta as suggested default for initial Indonesian audience if no timezone is chosen. 
- Localize ARIA accessible names, page lang, modal focus, control announcements and alt text where appropriate. Use semantic status, never color alone. No translation of the actual AI Hub logo or provider/model trademarks.
- Store locale choice safely without collecting unnecessary personal data. Keep per-account preference scoped to account and do not alter privacy consent on language switch; preserve consent version and the language displayed at time of acceptance. Locale is not proof of location, citizenship or legal jurisdiction.

## 3. UX and translation reference
| Key / role | Indonesian (default) | English |
|---|---|---|
| nav.newTask | Tugas baru | New task |
| nav.ask | Tanya AI | Ask AI |
| nav.compare | Bandingkan model | Compare models |
| nav.create | Buat dokumen | Create document |
| nav.research | Riset | Research |
| nav.projects | Proyek | Projects |
| nav.studio | Studio | Studio |
| nav.agent | Agen AI | AI agent |
| nav.settings | Pengaturan | Settings |
| settings.language | Bahasa | Language |
| home.title | Apa yang ingin Anda kerjakan? | What would you like to work on? |
| composer.placeholder | Tanya, bandingkan, atau buat sesuatu… | Ask, compare, or create anything… |
| mode.mock | Demo · simulasi | Demo · simulated |
| mode.local | AI lokal | Local AI |
| mode.live | AI langsung (Live) | Live AI |
| billing.demoCredit | Kredit demo | Demo credits |
| run.start | Jalankan tugas | Run task |
| run.stop | Hentikan | Stop |
| result.download | Unduh | Download |
| error.quotaExceeded | Kredit tidak mencukupi. | Insufficient credits. |
| error.unavailable | Fitur ini belum tersedia. | This feature is not available yet. |
| approval.title | Tinjau tindakan | Review action |
| approval.deny | Tolak | Deny |
| approval.approve | Setujui tindakan | Approve action |
| consent.title | Persetujuan penggunaan data | Data usage consent |
| empty.history | Belum ada percakapan. | No conversations yet. |

Use natural Indonesian, concise and professional, with consistent polite "Anda". Keep familiar English technical names where preferable (AI Hub, AI Council, AI Arena, PDF, model names); clarify meaning in Indonesian. Copy above is a reference, not a complete catalog. UX/MARKET must review actual screens and safety copy in both languages.

## 4. Gates and thread ownership
- COORD P0-01 establishes typed i18n contracts, language default, shared paths and catalog completeness check; CORE and UX use agreed keys. Do not add a paid translation dependency.
- UX P1-02 owns interface copy/catalog integration; CORE P1-01 supplies localized deterministic fixture outputs and stable result metadata. Coordinate message submissions via COORD to avoid multiple writers. MARKET P0-02/P1-03 owns Indonesian-first survey, interview, onboarding, consent, invitation, and waitlist copy with English equivalents. QA P1-05 independently checks language functionality and evidence.
- G0: Indonesian-first ADR, shared catalog scaffold, both language keys and automated parity check, default-locale smoke test.
- G1: clean install defaults to Bahasa Indonesia; English selector accessible; both complete UI languages with no raw keys, mixed untranslated interface strings or clipped labels; state/theme/history survive switch/restart; offline language switching; Indonesian mock labels and localized artifact/approval/errors; user-authored content untouched.
- Later phases: every new/changed feature ships both locale keys and tests in the same PR (including extension, media/agent approvals, credit display, consent, beta and commercial billing). No English-only feature meets gate by claiming translation later. Verify both language versions of any safety/legal/billing message independently before distribution.
- Record actual tests and screenshots in both locales at desktop 1440/1280/1024, small 768/390, keyboard and 200% zoom. Validate missing key failure, default/persist/reset, runtime language change, offline, plural/interpolation, UTF-8/non-Latin content, provider errors, actual prices unchanged and existing conversation not rewritten.
