# Product Requirements — AI Hub
Version 1.1 | Scope baseline | Product name: AI Hub

## Product vision
One subscription, a unified workspace with frontier intelligence and tools. Aggregate authorized commercial APIs, not provider account credentials or consumer subscriptions. Make cross-model workflows and transparent costs the differentiator. Design a visually distinct interface.

## Primary users
- Students and researchers: synthesize sources, analyze documents, generate reports/slides/spreadsheets.
- Developers: debug, compare models, review code and generate isolated artifacts.
- Professionals and creators: document workflows, images/video, research and safe browser assistance.
- Later: small teams with explicitly scoped shared workspaces.

## Priorities
P0/P1 validates experience before expensive integrations. P2–P6 builds functional foundations; P7 validates live frontier value under strict cost controls. Full-feature commercial parity is a direction, not a promise. All mock/local/live states must be visible, and feature availability depends on capabilities, platform and approval.

| ID | User requirement | Acceptance scenario | Target gate |
|---|---|---|---|
| R01 | Select model with actual capability and mode labels | Select Mock Frontier A/B, stream scripted content, switch with preserved authorized context; never show mock as genuine provider. | G1 |
| R02 | Explore every major module in downloadable demo | Navigate chat, projects, research, documents, Studio, Agent, Dev, voice and automation; simulate and cancel jobs; working sample download. | G1 |
| R03 | Install without API setup | Windows install/launch on supported configuration; mock mode works offline after setup; web fallback for blocked installer. | G1 |
| R04 | Chat history and context continuity | New/edit/regenerate/branch; restart retains local messages; delete removes local state; optional local model returns genuine response or clear unavailable state. | G2 |
| R05 | Understand usage before task | Estimate, simulate reservation and show actual vs estimated usage, low quota rejection; no network required. | G2 |
| R06 | Get usable files | Generate DOCX, XLSX, PPTX and PDF from bounded instructions; file opens; user can inspect/download; files not written outside output directory. | G3 |
| R07 | Project memory under user control | Add files/note, scope retrieval to project, explain used context, opt in, export/delete; no implicit cross-project access. | G3 |
| R08 | Execute safe code | Run bounded fixture code in isolated runtime; timeout, resource quota, no external network by default; output files only. | G3 |
| R09 | Compare/collaborate across models | Arena same prompt/selected context, independently labeled results; Council draft/review/synthesis with per-model costs and dissent. | G4 |
| R10 | Smart routing and QA | Choose Manual/Economy/Balanced/Frontier; deterministic cost/capability routing, no silent downgrade; model review not a truth guarantee. | G4 |
| R11 | Reusable workflow and extension | Save typed DAG and replay on mock/local; extension explicit selected text opt-in with least permission, no auto-send. | G4 |
| R12 | Research report | Bounded search/fetch mock + local safe source fixtures; citations tied to retrieved URLs/content, failure visible; no fabricated sources. | G5 |
| R13 | Computer/browser use | In isolated fixture browser, show action plan/screenshot/log, pause/cancel, deny sensitive actions without user approval; no host desktop control. | G5 |
| R14 | Create media and use voice | Labeled mock jobs with progress, cancellation and preview; optional tested local adapter if hardware supports it. Live per provider gate. | G5 |
| R15 | Automation | Dry-run schedule/workflow, timezone and approval; idempotent execution, timeout, no paid scheduled calls by default. | G5 |
| R16 | Secure invite-based live beta | Individual access, 30-day expiry, server-side allowance, kill switch, provider-specific true capability labels; no keys in installer. | G6/G7 |
| R17 | Privacy & feedback | User consent for opt-in event counts; no raw chat/file content in analytics; account/data deletion request and feedback access. | G3/G6 |
| R18 | Commercial subscription and top-up | Payments sandbox only until approved commercial gate; server verified webhooks and reconciled ledger, refunds and cancellation. | G8 |
| R19 | Indonesian-first bilingual interface | First launch defaults to Bahasa Indonesia; visible English option; instant switch without reload, offline support, persisted selection, complete localized labels/ARIA/errors/consent/credits; history and content remain unchanged. | G1 |

## Nonfunctional requirements
- Accessibility: keyboard navigation, visible focus, screen-reader labels, contrast, no color-only state, reduced motion.
- Usability: first mock chat in <=3 actions after onboarding; no API keys required; target 80% onboarding completion.
- Performance local targets: cold start <=5s on tested reference laptop, mock first token <=1s, responsive UI during jobs; record hardware and actual measurements.
- Reliability: persistent cancellation/error state, resumable job status, no duplicate credit charges; idle mock mode makes zero provider calls.
- Privacy: minimum context to provider; explicit consent before sending content outside device; no secrets or raw sensitive payloads in logs.
- Compatibility: Windows 11 x64 test target first; other versions/OS unverified. Browser demo fallback. Local models depend on hardware.
- Cost controls: no additional spend until founder authorizes; live hard budget guard before dispatch. No unlimited premium promise.
- Localization is a launch requirement, not deferred: Bahasa Indonesia (id-ID) is default; English is selectable and persisted. Use typed complete locale catalogs; Indonesian-first onboarding/consent/support and IDR/locale formatting. UI language does not change the ledger, user-authored content or model identifiers. Follow docs/13-LOCALIZATION-SPEC.md.

## Not in first release
Native proprietary surfaces, proprietary provider subscriptions, exact UI clones, long-running unrestricted autonomous computer use, implicit storage sync, real purchase automation, arbitrary third-party credential storage, production team collaboration, unverified video/live voice promises. These remain future evaluated requirements rather than hidden claims.

## Success
G1 confirms usability and interest. Later gates use measured evidence to decide scope.
