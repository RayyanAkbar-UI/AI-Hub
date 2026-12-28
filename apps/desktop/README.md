# AI Hub for Windows

A window around the [web demo](../web-demo/README.md), built with Tauri 2. It adds no features and gives the page no extra rights. [ADR-011](../../docs/decisions/ADR-011-desktop-shell.md) has the reasons. [INSTALL.md](INSTALL.md) is the guide for people who use the app, in Bahasa Indonesia and English.

**Status:** not distributed. The installer is unsigned and only for internal tests. Installing it on a computer and giving it to anyone each need Rayyan's approval.

## Build

The [Windows workflow](../../.github/workflows/windows.yml) builds and tests every commit of a pull request. Its only download is `windows-installer.cms`, which is encrypted. The holder of the private key opens it with:

```sh
openssl cms -decrypt -binary -inform DER -inkey recipient.key -in windows-installer.cms -out evidence.tar
```

A build on another Windows computer needs Node, pnpm, Rust 1.97.0 and the Microsoft C++ build tools. See ADR-001 for their license.

```sh
pnpm install --frozen-lockfile
pnpm --filter @ai-hub/desktop build:windows
```

## Update

The version is in `tauri.conf.json`, `Cargo.toml`, `Cargo.lock` and `package.json`. The workflow also builds the app of Phase 1 (0.1.0, commit `e083119e2056f0937445bd5f3388a179973e8fe3`) and tests the update over it, also while it is open, and the way back. That installer stays on GitHub's machine and is never uploaded. The tests install without questions (`/S`). The windows of the installer that ask a person are not tested.

## Check

| Command, with `pnpm --filter @ai-hub/desktop` | Purpose                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `check:rust-licenses`                         | Compare the Rust packages, their licenses and the notices with the committed files                                     |
| `rust-licenses:write`                         | Update those files after a change of `Cargo.lock`                                                                      |
| `check:rust-advisories`                       | Compare `Cargo.lock` with known vulnerabilities. Needs the internet.                                                   |
| `test:installed`                              | Install, use and remove the real app. It changes the computer and its firewall, so run it only on a throwaway machine. |
