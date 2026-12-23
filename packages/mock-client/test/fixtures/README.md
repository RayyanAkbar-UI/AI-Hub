# Client with contract 2.0.0

`mock-client-v2.0.0.bundle.txt` is the real mock client before contract 2.1.0. `older-client.test.ts` runs it on data that newer code has written. It is built from the accepted source and must not be edited by hand.

- Source: `packages/mock-client` at commit `c686266c733fcdbe21811db55235943bce3af989` (P1-R3 merged)
- SHA-256: `2d19f1e3a9237fe79f8f6b4fb9f161b35cabc63e369e9d26f46af5f719929dda`
- Licenses: it contains parts of `zod` and, through `@ai-hub/i18n`, of `intl-messageformat`. Their notices are in `apps/web-demo/public/third-party-notices.txt`.

To build it again, use the steps in `tests/e2e/fixtures/README.md` with the commit above, the output folder `v2`, the global name `AiHubV200` and the file name of this bundle.
