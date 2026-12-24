import type { Job } from '@ai-hub/contracts';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../../apps/api/src/engine.ts';
import {
  createTestServer,
  redeemBody,
  start,
  taskRequest,
  type TestServer,
} from '../../apps/api/test/support.ts';
import type { Pool } from '../../packages/storage/src/index.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { openAsOwner } from './ledger-audit.ts';

/** Status and code, so that a refusal for another reason does not count. */
const refusalOf = async (response: Response): Promise<readonly [status: number, code: string]> => {
  const { code } = (await response.json()) as { code: string };
  return [response.status, code];
};

/** G2-6 and G2-7 by the QA role (P2-04). */
describe.skipIf(!canRunPostgres)('accounts and modes', { timeout: 60_000 }, () => {
  let server: TestServer;
  let owner: Pool;

  beforeAll(async () => {
    server = await createTestServer({ engine: createEngine({ pauseMs: 1 }) });
    owner = openAsOwner(server.cluster.ownerUrl);
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** Every table with the rows that mention one of the values, as text. */
  const rowsWith = async (values: readonly string[]): Promise<Record<string, string[]>> => {
    const { rows: tables } = await owner.query<{ name: string }>(
      `SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.tables
       WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
    );
    const found: Record<string, string[]> = {};
    for (const { name } of tables) {
      const { rows } = await owner.query<{ line: string }>(
        `SELECT to_jsonb(t)::text AS line FROM ${name} t`,
      );
      const lines = rows
        .map(({ line }) => line)
        .filter((line) => values.some((value) => line.includes(value)));
      if (lines.length > 0) found[name] = lines;
    }
    return found;
  };

  it('keeps after a deletion only what ADR-013 and the page name', async () => {
    const person = await server.addPerson(100);
    const { rows } = await owner.query<{ id: string }>(
      'SELECT id FROM auth."user" WHERE email = $1',
      [person.email],
    );
    const id = rows[0]?.id ?? '';
    const run = await start(person, taskRequest('Halo', { modelId: 'mock-model-a' }));
    await person.events(run.id);
    const { cookie, email, password } = person;
    const signIn = () => server.browser().send('POST', '/auth/sign-in', { email, password });
    // Control: the password opens the account as long as it exists.
    expect((await signIn()).ok).toBe(true);
    const before = await rowsWith([id, person.email]);
    expect(JSON.stringify(before)).toContain(person.account.displayName);
    // Control: the search does find the rows that must go.
    expect(Object.keys(before)).toEqual(
      expect.arrayContaining(['public.runs', 'auth."user"', 'auth.session']),
    );

    expect((await person.send('DELETE', '/me/data')).ok).toBe(true);
    const after = await rowsWith([id, person.email, run.id, person.account.epoch]);
    expect(Object.keys(after).sort()).toEqual([
      'public.accounts',
      'public.allowances',
      'public.audit_events',
      'public.consents',
      'public.invites',
      'public.ledger_entries',
      'public.reservations',
    ]);
    const kept = JSON.stringify(after);
    expect(kept).not.toContain(person.email);
    expect(kept).not.toContain(person.account.epoch);
    expect(kept).not.toContain(person.account.displayName);
    // The old cookie and the old password open nothing.
    person.cookie = cookie;
    expect(await refusalOf(await person.send('GET', '/me'))).toEqual([401, 'NOT_SIGNED_IN']);
    expect(await refusalOf(await signIn())).toEqual([400, 'INVALID_INPUT']);
  });

  it('accepts an invite once, and never after its end', async () => {
    const { invite } = await server.invite(10);
    const expired = await server.invite(10);
    await owner.query(
      "UPDATE invites SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1",
      [expired.id],
    );
    const redeem = (code: string) =>
      server.browser().send('POST', '/auth/invite/redeem', redeemBody(code));
    expect((await redeem(invite)).ok).toBe(true);
    // One who guesses cannot tell a used invite from an expired one.
    expect(await refusalOf(await redeem(invite))).toEqual([400, 'INVALID_INPUT']);
    expect(await refusalOf(await redeem(expired.invite))).toEqual([400, 'INVALID_INPUT']);
  });

  it('refuses the modes local and live in a request, and never replaces a model', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const ask = (changes: object) =>
      person.send('POST', '/estimates', {
        request: { ...taskRequest('Halo', { modelId: 'mock-model-a' }), ...changes },
        epoch,
      });
    expect((await ask({})).ok).toBe(true);
    for (const mode of ['local', 'live']) {
      expect(await refusalOf(await ask({ mode })), mode).toEqual([403, 'MODE_DISABLED']);
    }
    const unknown = await ask({ modelId: 'model-that-does-not-exist' });
    expect(await refusalOf(unknown)).toEqual([422, 'CAPABILITY_UNAVAILABLE']);
    const run: Job = await start(person, taskRequest('Halo', { modelId: 'mock-model-b' }));
    const events = JSON.stringify(await person.events(run.id));
    expect(events).toContain('mock-model-b');
    expect(events).not.toContain('mock-model-a');
  });

  it.each([
    { AI_HUB_MODE: 'local' },
    { AI_HUB_MODE: 'live' },
    { AI_HUB_LIVE_ENABLED: 'true' },
    { AI_HUB_API_HOST: '0.0.0.0' },
    { BETTER_AUTH_TELEMETRY: '1' },
  ])('does not start with %o', (setting) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(import.meta.dirname, '../../apps/api/src/commands/start.ts')],
      {
        env: { PATH: process.env.PATH, ...server.env, ...setting },
        timeout: 20_000,
        encoding: 'utf8',
      },
    );
    expect(status).toBe(1);
    const output = stdout + stderr;
    // Another reason, such as a port that is in use, would prove nothing.
    expect(output).toMatch(
      new RegExp(`MODE_NOT_AVAILABLE|LIVE_NOT_AUTHORIZED|${Object.keys(setting).join()}`),
    );
    for (const secret of Object.values(server.env)) {
      if (secret.length >= 16) expect(output).not.toContain(secret);
    }
  });
});
