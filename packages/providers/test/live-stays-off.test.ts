import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { microIdr, type RunMode } from '@ai-hub/contracts';
import { loadConfigInput, loadLiveSettings } from '@ai-hub/config/env-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createModelRegistry, type ModelProvider } from '../src/index.ts';
import { createAnthropicProvider } from '../src/live/anthropic.ts';
import { createOpenAiProvider } from '../src/live/openai.ts';
import type { LiveTransport } from '../src/live/transport.ts';
import { INVENTED_MODEL } from './invented-answers.ts';
import { pricesOf } from './invented-prices.ts';

/*
 * Nothing can switch a live model on in the registry, the pages, the Windows app and the extension
 * (ADR-026). The local server is off by default. Since P7-06 it can be started for real calls, with
 * its own setting and a file with a key, and then an approval decides about each call (ADR-027).
 */

const root = join(import.meta.dirname, '../../..');
const LIVE_FOLDER = 'packages/providers/src/live/';
const REQUESTS = [
  [{ AI_HUB_MODE: 'live' }, 'MODE_NOT_AVAILABLE'],
  [{ AI_HUB_LIVE_ENABLED: 'true' }, 'LIVE_NOT_AUTHORIZED'],
] as const;

/** Every file of the repository that an entry file reaches, also through its packages. */
const reachedFrom = (entry: string): readonly string[] => {
  const files = new Set<string>();
  const visit = (path: string): void => {
    if (files.has(path)) return;
    files.add(path);
    if (!/\.tsx?$/.test(path)) return;
    for (const [, name = ''] of readFileSync(path, 'utf8').matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g,
    )) {
      if (name.startsWith('.')) visit(join(dirname(path), name));
      const [, folder, rest = ''] = /^@ai-hub\/([^/]+)(.*)$/.exec(name) ?? [];
      if (folder === undefined) continue;
      // The packages of the workers have names of their own.
      const home = ['packages', 'workers', 'apps']
        .map((group) => join(root, group, folder))
        .find((place) => existsSync(join(place, 'package.json')));
      if (!home) throw new Error(`${path} imports ${name}, which is nowhere`);
      const { exports } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as {
        exports: Record<string, string>;
      };
      const target = exports[`.${rest}`];
      if (target === undefined) throw new Error(`${name} is not exported`);
      visit(join(home, target));
    }
  };
  visit(join(root, entry));
  return [...files].map((path) => relative(root, path).replaceAll('\\', '/'));
};

describe('live mode', () => {
  it.each(REQUESTS)('is refused by the configuration of the page with %o', (env, code) => {
    expect(() =>
      loadConfigInput({
        rootDirectory: join(root, 'packages/providers/test'),
        appDirectory: join(root, 'packages/providers/test'),
        processEnv: env,
      }),
    ).toThrow(code);
  });

  it.each([
    ['openai', createOpenAiProvider],
    ['anthropic', createAnthropicProvider],
  ] as const)(
    'is refused by the registry, even with an adapter of %s',
    async (provider, create) => {
      const transport = vi.fn<LiveTransport>();
      const adapter: ModelProvider = create({ transport, ...pricesOf(provider) });
      expect(await adapter.listModels()).toHaveLength(1);
      const forged = ['mock', 'local', 'live'] as readonly RunMode[] as readonly 'mock'[];
      const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(1) } as const;
      for (const mode of ['live', 'mock', 'local'] as const) {
        const registry = createModelRegistry({
          // Also under the name of another mode.
          sources: [{ name: 'Invented', mode, provider: adapter, hasFixedList: true }],
          modes: forged,
          prices: [{ priceVersion: 'invented-1', chargeOf: () => maxCharge }],
        });
        const { models } = await registry.read();
        expect(models.filter(({ enabled }) => enabled)).toEqual([]);
        for (const wanted of ['live', 'mock', 'local'] as const) {
          await expect(
            registry.select({
              mode: wanted,
              modelIds: [INVENTED_MODEL],
              capabilities: ['text'],
              maxOutputTokens: 10,
            }),
          ).rejects.toMatchObject({
            data: { code: wanted === 'live' ? 'MODE_DISABLED' : 'CAPABILITY_UNAVAILABLE' },
          });
        }
      }
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ AI_HUB_MODE: 'live' }, 'MODE_NOT_AVAILABLE'],
    // The setting alone is not enough, and neither is a file that is not there.
    [{ AI_HUB_LIVE_ENABLED: 'true' }, 'INVALID_LIVE_KEY_FILE'],
    [
      { AI_HUB_LIVE_ENABLED: 'true', AI_HUB_LIVE_KEY_FILE: join(tmpdir(), 'ai-hub', 'no-key') },
      'INVALID_LIVE_KEY_FILE',
    ],
    [{ AI_HUB_LIVE_ENABLED: 'yes', AI_HUB_LIVE_KEY_FILE: '/x' }, 'INVALID_LIVE_FLAG'],
    // Off, so the start goes on to the next setting that is missing.
    [{}, 'AI_HUB_SESSION_SECRET is missing'],
    [{ AI_HUB_LIVE_KEY_FILE: '/x' }, 'AI_HUB_SESSION_SECRET is missing'],
  ])('is off in the server unless everything is there, with %o', (env, code) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(root, 'apps/api/src/commands/start.ts')],
      { env: { PATH: process.env['PATH'], ...env }, timeout: 20_000, encoding: 'utf8' },
    );
    expect(status).toBe(1);
    expect(stdout + stderr).toContain(code);
  });

  it('cannot be switched on for the server in the file .env', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ai-hub-env-'));
    try {
      writeFileSync(join(folder, '.env'), 'AI_HUB_LIVE_ENABLED=true\n');
      const processEnv = { AI_HUB_LIVE_ENABLED: 'true', AI_HUB_LIVE_KEY_FILE: '/x' };
      expect(() =>
        loadLiveSettings({
          rootDirectory: folder,
          appDirectory: join(root, 'packages/providers/test'),
          processEnv,
        }),
      ).toThrow('LIVE_NOT_AUTHORIZED');
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe('the adapters', () => {
  it.each([
    ['the demo page', 'apps/web-demo/src/main.tsx', 'packages/providers/src/registry.ts'],
    ['the page of the server', 'apps/web-demo/src/server-main.tsx', 'packages/server-client/'],
    ['the extension, its popup', 'apps/extension/src/popup.ts', 'packages/i18n/'],
    ['the extension, its other page', 'apps/extension/src/access.ts', 'packages/i18n/'],
    ['the extension, in AI Hub', 'apps/extension/src/hub.ts', 'packages/contracts/'],
  ])('are not reached from %s', (_what, entry, known) => {
    const files = reachedFrom(entry);
    // Otherwise the search itself would not work.
    expect(files.some((file) => file.startsWith(known))).toBe(true);
    expect(files.filter((file) => file.startsWith(LIVE_FOLDER))).toEqual([]);
  });

  it('are reached from the server only through its own files for real calls', () => {
    const files = reachedFrom('apps/api/src/live.ts');
    expect(files).toContain('apps/api/src/live-transport.ts');
    // The registry chooses for simulated tasks, also in the server.
    expect(
      reachedFrom('packages/providers/src/index.ts').filter((file) => file.startsWith(LIVE_FOLDER)),
    ).toEqual([]);
  });

  it('are connected only by the command that starts the server', () => {
    const SENDS = 'apps/api/src/live-transport.ts';
    // The server, its routes and its engine get the connection passed in, and cannot make one.
    const server = reachedFrom('apps/api/src/server.ts');
    expect(server).toContain('apps/api/src/real-routes.ts');
    expect(server.filter((file) => file.startsWith(LIVE_FOLDER) || file === SENDS)).toEqual([]);
    expect(reachedFrom('apps/api/src/commands/start.ts')).toContain(SENDS);
    // The command that writes an approval calculates a price, but has no way to send.
    const approval = reachedFrom('apps/api/src/commands/real.ts');
    expect(approval).toContain(`${LIVE_FOLDER}price-inputs.ts`);
    expect(approval).not.toContain(SENDS);
  });

  it('are found by the same search', () => {
    expect(reachedFrom(`${LIVE_FOLDER}openai.ts`)).toContain(`${LIVE_FOLDER}live-provider.ts`);
  });
});

/** Texts that only the adapters and their prices have. */
const MARKS = [
  '/v1/responses',
  '/v1/messages',
  'anthropic-version',
  'standard_only',
  'prompt_cache_options',
  'above_output_limit',
  'claude-haiku-5-5',
  'gpt-6-luna',
] as const;

/**
 * Addresses of the providers and names or beginnings of their keys. The page names the providers
 * themselves, with the reason why none is available.
 */
const TRACES =
  /(?:openai|chatgpt|anthropic|claude|openrouter|googleapis|google|gemini)\.(?:com|ai|dev|org)|\b(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE|OPENROUTER)_[A-Z_]*KEY|x-(?:goog-)?api-key|\bsk-(?:ant|proj|or)-/i;

const contentOf = (folder: string): string =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(js|css|html|json|txt)$/.test(entry.name))
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');

describe('the finished pages', () => {
  const app = join(root, 'apps/web-demo');
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'ai-hub-page-'));
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const build = (name: string, config: string, env: Readonly<Record<string, string>> = {}) => {
    const { AI_HUB_MODE: _mode, AI_HUB_LIVE_ENABLED: _flag, ...inherited } = process.env;
    const outDir = join(folder, name);
    const result = spawnSync(
      process.execPath,
      [
        join(app, 'node_modules/vite/bin/vite.js'),
        ...['build', '--config', config, '--outDir', outDir, '--emptyOutDir'],
      ],
      // A test sets NODE_ENV, and a build must not take it over.
      { cwd: app, env: { ...inherited, NODE_ENV: 'production', ...env }, encoding: 'utf8' },
    );
    return { outDir, status: result.status, output: result.stdout + result.stderr };
  };

  it('know the marks of the adapters', () => {
    const text = contentOfSource();
    expect(MARKS.filter((mark) => !text.includes(mark))).toEqual([]);
  });

  it.each([
    'https://api.openai.com/v1',
    'generativelanguage.googleapis.com',
    'OPENROUTER_API_KEY',
    'x-api-key',
  ])('would be refused with %s', (trace) => {
    expect(trace).toMatch(TRACES);
  });

  // The Windows app shows the first one.
  it.each(['vite.config.ts', 'vite.server.config.ts'])(
    'contain nothing of them, built with %s',
    (config) => {
      const { outDir, status, output } = build(config, config);
      expect(status, output).toBe(0);
      const text = contentOf(outDir);
      expect(text).toContain('AI Hub');
      expect(text.length).toBeGreaterThan(300_000);
      expect(MARKS.filter((mark) => text.includes(mark))).toEqual([]);
      expect(TRACES.exec(text)?.[0]).toBeUndefined();
      expect(text).not.toContain('AI_HUB_LIVE_KEY_FILE');
      expect(text).toContain('OpenRouter');
    },
    60_000,
  );

  it.each(REQUESTS)(
    'are not built for the Windows app with %o',
    (env, code) => {
      const desktop = join(root, 'apps/desktop');
      const script = readFileSync(join(desktop, 'scripts/frontend.ts'), 'utf8');
      const settings = JSON.parse(
        readFileSync(join(desktop, 'src-tauri/tauri.conf.json'), 'utf8'),
      ) as { build: Record<string, unknown> };
      // The app contains the page of the demo, built by the command below, and no other one.
      expect(settings.build).toMatchObject({
        beforeBuildCommand: 'node scripts/frontend.ts',
        frontendDist: '../dist',
      });
      expect(script).toContain("['--filter', '@ai-hub/web-demo', 'build']");
      const { status, output } = build('windows', 'vite.config.ts', env);
      expect(status).not.toBe(0);
      expect(output).toContain(code);
      expect(existsSync(join(folder, 'windows'))).toBe(false);
      // Its own program reads no setting and knows no provider.
      const program = readFileSync(join(desktop, 'src-tauri/src/main.rs'), 'utf8');
      expect(program).not.toMatch(/AI_HUB_|env::var|openai|anthropic|\/v1\//i);
      // The only text that the app adds to the page.
      expect(readFileSync(join(desktop, 'rust-notices.txt'), 'utf8')).not.toMatch(TRACES);
    },
    60_000,
  );
});

const contentOfSource = (): string =>
  readdirSync(join(root, LIVE_FOLDER))
    .map((file) => readFileSync(join(root, LIVE_FOLDER, file), 'utf8'))
    .join('\n');
