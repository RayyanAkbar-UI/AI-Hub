# Version 1 client

`mock-client-v1.bundle.txt` is the real version 1 client, used by `upgrade.spec.ts` to run old code next to the current app. It is built from the accepted source and must not be edited by hand.

- Source: `packages/mock-client` at commit `cf7a8e3f1f29c9e8e0706c00c42a09b0901befa0` (G0 closure)
- SHA-256: `320431d1b8258ed7c37c131c5f0a74ee5d101582b0ff75f13f900b63c2d1747f`
- Licenses: it contains parts of `zod` and, through `@ai-hub/i18n`, of `intl-messageformat`. Their notices are in `apps/web-demo/public/third-party-notices.txt`.

It has the extension `.txt` because it is test data, not source code of this repository.

To build it again, check out that commit in a separate worktree, run `pnpm install --frozen-lockfile`, and save this as `build-v1.mjs` in its root. Then run `node build-v1.mjs`, which writes `v1/mock-client-v1.bundle.txt`.

```js
import { build } from './apps/web-demo/node_modules/vite/dist/node/index.js';

await build({
  configFile: false,
  envDir: false,
  build: {
    target: 'es2023',
    minify: true,
    outDir: 'v1',
    lib: {
      entry: 'packages/mock-client/src/index.ts',
      formats: ['iife'],
      name: 'AiHubV1',
      fileName: () => 'mock-client-v1.bundle.txt',
    },
  },
});
```
