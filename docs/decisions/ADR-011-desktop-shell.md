# ADR-011 — Windows app

Date: 2026-12-23
Status: accepted by Rayyan on 2026-12-23, before the P1-04 merge, with the licenses Unicode-3.0 and MPL-2.0 (only for `option-ext`)
Owner: Frontend (P1-04), reviewed by the Coordinator and QA

## Problem

The demo must also run as a downloadable Windows app, without a second interface, without new rights for the page, and without giving an unsigned installer to anyone who finds it.

## Decisions already made by Rayyan on 2026-12-23

- The app is built on GitHub's free standard Windows machines. No build tools go on a laptop.
- The app icon is the round symbol cut from the original logo (ADR-004).

## Decision

**One interface.** Tauri 2.13.1 shows the same Vite build as the web demo. `apps/desktop/scripts/frontend.ts` copies it with two differences: the license texts of the Rust packages are added, and the offline worker is left out. The program has all files on disk, and a worker could keep showing an old version after an update. The page knows the app by its address, `http://tauri.localhost`, and then registers no worker and opens the license texts in a second window.

**No extra rights.**

| Control | Behavior |
| --- | --- |
| Commands | The app defines none. No capability is granted, and the build removes every built-in Tauri command from the program. |
| Questions to the page | On close, the program reads one mark of the page, `data-unsaved`, and can tell the page to show the warning. The page cannot call the program. |
| Plugins | None. There is no shell, file system, network or updater access. |
| Page policy | The policy of the web build stays, with `connect-src 'none'`. |
| Navigation | The windows show only the app's own files. A new window opens only for the license texts. It closes with the main window. Every other address is refused. |
| Debugging | The program opens no debugging port and has no developer tools. The test sets a port from outside, through a WebView2 setting of the test computer that needs administrator rights. |

**Data.** Preferences, conversations and projects are in `%LOCALAPPDATA%\aihub.desktop.demo`, separate from the program and from any browser. The app identifier and the address `http://tauri.localhost` decide where the data is found. Changing either one makes existing data invisible, so it needs a migration. Several windows follow ADR-009, because they share one WebView2 profile.

| Action | Data |
| --- | --- |
| Close the window | Waits until the last edit or deletion is stored. If that takes longer than 3 seconds, the window stays open with a warning, and a second close ends the app. If a tool has closed the hidden helper window of the program, the app cannot ask the page. It then ends itself after the 3 seconds, without a warning. A text that is not stored by then is lost, and a deletion that is not finished by then can leave its data behind. If a tool closes the helper window while the app is already closing, the app also ends itself, at most about 0.1 seconds after it can no longer reach its windows. |
| Install over an existing version | Kept. Tested with 0.2.0 over the app of Phase 1 (0.1.0), also while that one is open: without questions, the installer then ends it. |
| Install an old version over a new one | Kept. Windows allows it. The app of Phase 1 can't read data of 0.2.0, says so and deletes nothing unless the person chooses "Delete demo data". After installing the new version again, everything is there. |
| Uninstall | Kept, unless the person selects "Delete the application data" (silent: `/DELETEAPPDATA`) |
| Install again | The kept data appears again |
| "Delete demo data" in the app | Deleted, as in the web demo |

**Installer.** NSIS, for the current user, without administrator rights, in Bahasa Indonesia and English. It asks for the language first. Indonesian texts for Tauri's own messages are in `src-tauri/installer/Indonesian.nsh`, because Tauri has none. The installer is **unsigned**.

**WebView2.** The app needs the Microsoft Edge WebView2 Runtime, which is part of Windows 11. If it is missing, the installer downloads it from Microsoft and needs the internet for that. Without internet, the installation stops with a message. The runtime is Microsoft software with its own updates. It can contact Microsoft by itself, for example for updates. AI Hub sends nothing, but cannot rule that out for the runtime.

**Public builds.** Anyone signed in to GitHub can download the files of a workflow run in a public repository. The workflow therefore uploads only one file, encrypted with AES-256-GCM to the RSA-4096 key in `apps/desktop/installer-recipient.crt` (OpenSSL CMS, RSA-OAEP). It holds the installer, the build record and screenshots.

- The private key is outside the repository, GitHub, logs and chats. It is on the disk of the cloud workspace that built P1-04, readable only by its own user.
- That disk is temporary. **If the key is lost**, older encrypted files cannot be opened. Nothing else is lost: create a new key pair, commit the new certificate and run the workflow again.
- If the key leaks, replace it the same way. Builds that were encrypted to it must then be treated as public.
- The certificate only carries the public key. It signs nothing and proves nothing about the publisher.

**Supply chain.** All versions are exact, `Cargo.lock` is committed, and builds use `--locked`. No locked package was younger than seven days on 2026-12-23. Cargo has no setting for that rule, so check it again at each update. Cargo also cannot block code that packages run during the build. [RUST-DEPENDENCIES.md](../../apps/desktop/RUST-DEPENDENCIES.md) names those packages. The workflow has no secrets and a read-only token. It compares `Cargo.lock` with the RustSec advisories in the public OSV database, and fails on a known vulnerability or an incomplete database.

**The app of Phase 1 in the workflow (P6-04).** The same job builds commit `e083119e2056f0937445bd5f3388a179973e8fe3` in a folder of its own, to test the update from it. That installer is never uploaded, also not encrypted.

## License additions, accepted with this record

ADR-001 says that a new license needs a review. These are new for shipped code:

| License | Packages | Why, and what it asks |
| --- | --- | --- |
| Unicode-3.0 | 15 packages with Unicode data, used to read web addresses | Permissive. The notice must be included. |
| MPL-2.0 | Only `option-ext` 0.2.0, unchanged. Tauri needs it to find folders. | The source of that package must stay available. The notices contain its license and its exact address. It does not affect AI Hub's own code. |

For the build only, Zlib is new. Any other license or MPL-2.0 package makes the check fail.

Not Rust packages, and also in the notices: the Rust standard library (MIT or Apache-2.0), the Microsoft WebView2 loader (BSD-style), the Microsoft Visual C++ runtime that is linked into the program (distributable code under the Visual Studio license terms), and NSIS (zlib/libpng). The installer uses zlib compression, so that it contains no LZMA code under the Common Public License. This is an engineering review, not legal advice.

## Changes to earlier records

- ADR-001 lists Tauri as "license only, not built". It is now built on GitHub's machines.
- ADR-004 says that no app icon exists. It now records the approved one.
- ADR-006 limits: the desktop page has the same `<meta>` policy. No other page can embed it, because it is not on a server.

## Limits

- The test runs on Windows Server 2025. It is **not** a Windows 11 test, and it does not show how SmartScreen reacts to an unsigned file.
- The build is not reproducible byte for byte. The build record names the commit, versions and checksum.
- Demo data is not encrypted on disk. The app says so.
- Some notices still say "tab" where the app has windows.

## Rejected

- Tauri's single-instance plugin: ADR-009 already makes a second window safe.
- Offline installer with WebView2 inside: about 130 MB more, for computers that Windows 11 does not have.
- A private file host or GitHub release: a new service, or a public installer.

## Rollback

Remove `apps/desktop` and `.github/workflows/windows.yml`. The web demo does not depend on them. Installed copies keep working and can be uninstalled in Windows settings.
