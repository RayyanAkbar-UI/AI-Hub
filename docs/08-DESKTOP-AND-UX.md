# Desktop Demo and UX Specification
Goal: a trustworthy, downloadable interactive demo that introduces AI Hub without requiring API configuration. Windows 11 x64 primary test target, web fallback. No guarantee of other systems until actual tests.

## Design
Original visual identity: follow the AI Hub Design System v1.1 — Void/Ivory monochrome with Orbit Lime accent, restrained borders and clear labels. Use AI Hub wordmark; never imitate provider UI pixel-for-pixel or imply affiliation. One workspace with:
- Rail: New task, conversations, projects, tools (Chat, Research, Documents, Studio, Developer, Agent, Voice, Automation), settings.
- Main canvas: model picker and clearly labeled mode; chat/result/workflow preview. Context and artifact panels only when relevant.
- Header: user/project, remaining simulated or live credits (distinct labels), network/mode status.
- Composer: attach, model selection, task mode, submit/stop. Source citations next to supporting claims.
- Job view: estimate, progress, cancel, actual usage; approval dialog for sensitive tool proposals.
- Settings: consent, data export/delete, Bahasa / Language selector (Bahasa Indonesia default; English alternative), local model optional setup, accessibility. Show accessible switch from onboarding and main workspace, and persist explicit selection without clearing data.
- Avoid ornamental badges, redundant descriptions and unexplained technical terms. Use keyboard and focus states; responsive layout down to 1024px width, accessible contrast and screen-reader names.
- Mock labels persist across model menus, responses, generated artifacts, usage and media. Label simulated examples, not true frontier brands. Demo experiences must not masquerade as actual model performance.

## P1 demo scripted journeys
1. Chat: choose Mock Model A, stream response, cancel, regenerate, switch Mock Model B and maintain context. Show clear distinction between simulated and real AI.
2. Documents: choose generate report/spreadsheet/slides/PDF, show progress and download an actual usable sample fixture, not a file renamed to an unsupported format. Preview; label sample.
3. Arena/Council: compare example responses, show draft/critique/synthesis, estimated mock credit breakdown.
4. Research: sample source links labeled fixture, report preview and editable prompt.
5. Studio: show image and short video samples with provenance; generate mock progress and cancel.
6. Agent: watch bounded simulated browser flow, pause for approval; no real site actions. Voice/automation: clearly marked concept interaction with sample outputs.
7. Projects/memory: create project, add sample note; opt-in consent, delete/reset local state.
8. Explicit feedback button opens questionnaire only with consent; no raw conversation analytics.
9. First launch Indonesian; navigate and run a mock task, switch to English, verify task/history/theme unchanged, switch back, restart offline and verify persistence. Show Indonesian and English errors, credits and permissions; no raw keys or English-only fallback UI.

## Packaging
Tauri v2 shell using Vite build. Build/test on actual Windows or approved Windows CI with appropriate Rust, WebView2 and dependencies. Record OS, arch, exact version, build hash, installer type (MSI or EXE), artifact SHA-256, build provenance, clean install, offline mock launch, uninstall/reinstall, local data persistence/reset. Provide installation instructions, supported OS, signing status, privacy note, troubleshooting, known issues and web fallback. No API key or local model setup required for P1.

Unsigned binaries may trigger SmartScreen or be blocked by Windows security settings; do not tell testers to disable protection. A checksum verifies file integrity, not publisher identity. Do not distribute unsupported installer; use web demo or seek founder approval for signing later. Do not claim signing/notarization/macOS/Linux support unless tested.

## Acceptance
At minimum test two supported clean Windows configurations where feasible; record which actually available. If native build cannot be run, mark packaging blocked, demo web-only and gate conditional, never silently pass. Demo installs/uninstalls cleanly, has no paid connections or server keys, handles all sample journeys, keyboard, cancellation, error states, and network-disabled mode. Distribution only after founder authorization.

## Localization
Follow docs/13-LOCALIZATION-SPEC.md and the bilingual design system. All UI and accessible names translated via shared catalogs, not hardcoded. Indonesian-first install/support guidance, English alternative. Both languages are G1 acceptance criteria; test label wrapping and responsiveness without changing brand/logo, data, billing or consent.
