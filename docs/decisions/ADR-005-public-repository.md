# ADR-005 — Public repository without a license

Date: 2026-12-23
Status: proposed. Rayyan chose public visibility and approved the baseline on 2026-12-23.
Owner: Coordinator

## Decision

- The repository stays public. The kit assumed a private one.
- No open-source license is granted. Every `package.json` says `UNLICENSED` and `private`.
- Commercial plans, financial projections, credentials, tester data, research and sensitive reports stay in private project storage. Security findings, cost figures and device details are delivered there too.
- CI uses standard GitHub-hosted Linux runners, which are free for public repositories, with a read-only token and no secrets.

## Consequences

- Anyone can read the code and its history. Removing something later does not make it private again.
- GitHub's terms let other GitHub users view and fork a public repository, even without a license.
- Baseline commit: `683300923cb44361c20e4ede63f67341d33f9468`.
