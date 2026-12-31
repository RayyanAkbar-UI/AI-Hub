import {
  LIVE_BOUNDS,
  microIdr,
  type Estimate,
  type Message,
  type TaskRequest,
} from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createPretendedProvider,
  REAL_MODEL,
  REAL_PER_CALL,
  REAL_USED,
  type PretendedProvider,
  type RealScript,
} from '../../../apps/api/test/pretended-adapter.ts';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { createPool, writeRealApproval } from '../../storage/src/index.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import type { ServerClient } from '../src/client.ts';
import { collect, createProfile, newPerson, task, type Profile, type Tab } from './support.ts';

/* The real server with a provider inside of this process. Nothing leaves the computer. */

const question = (script: RealScript, changes: Partial<TaskRequest> = {}): TaskRequest =>
  task(`${script} Halo`, {
    mode: 'live',
    modelId: REAL_MODEL,
    maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: REAL_PER_CALL },
    maxOutputTokens: LIVE_BOUNDS.outputTokens,
    ...changes,
  });

describe.skipIf(!canRunPostgres)('real answers on the page', { timeout: 60_000 }, () => {
  let server: TestServer;
  let provider: PretendedProvider;
  const profiles: Profile[] = [];

  beforeEach(async () => {
    provider = createPretendedProvider();
    server = await createTestServer({ real: provider.connection, maintenanceMs: 50 });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
    await server.stop();
  });

  const enter = async () => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server));
    return { profile, tab, client: tab.client() };
  };
  const approve = async ({ account }: ServerClient): Promise<void> => {
    const owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
    try {
      await writeRealApproval(
        owner,
        {
          id: randomUUID(),
          ownerId: account.id,
          provider: 'openai',
          modelId: REAL_MODEL,
          limitMicroIdr: microIdr(REAL_PER_CALL * 5),
          maxCalls: 20,
          startsAt: new Date(Date.now() - 1_000).toISOString(),
          endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
        REAL_PER_CALL,
      );
    } finally {
      await owner.end();
    }
  };
  const enterApproved = async () => {
    const entered = await enter();
    await approve(entered.client);
    await entered.client.real.refresh();
    return entered;
  };
  const ask = async (client: ServerClient, request: TaskRequest) => {
    const { epoch, draft } = await client.loadState();
    const { estimateId }: Estimate = await client.real.estimate({ request, epoch });
    return client.real.start({ request, estimateId, epoch, draftEditId: draft.editId });
  };
  const answerOf = async (client: ServerClient): Promise<Message | undefined> =>
    (await client.loadState()).messages.find(({ role }) => role === 'assistant');
  const reload = async (profile: Profile, tab: Tab): Promise<Tab> => {
    await profile.closeTab(tab);
    profile.repair();
    return profile.openTab();
  };

  it('keep mode, cost and an early end of the answer', async () => {
    const { client } = await enterApproved();
    const { id } = await ask(client, question('cut-off'));
    await collect(client, id);
    await expect
      .poll(() => answerOf(client))
      .toMatchObject({
        mode: 'live',
        cutOff: 'output_limit',
        charge: { kind: 'real', currency: 'IDR', amountMicroIdr: REAL_USED },
      });
    const { conversations, messages } = await client.loadState();
    expect(conversations.map(({ mode }) => mode)).toEqual(['live']);
    expect(messages.map(({ mode }) => mode)).toEqual(['live', 'live']);
    await expect.poll(() => client.real.status.get()?.settledMicroIdr).toBe(REAL_USED);
  });

  it('have no cost if nobody knows it', async () => {
    const { client } = await enterApproved();
    const { id } = await ask(client, question('no-report'));
    await collect(client, id);
    await expect.poll(async () => (await answerOf(client))?.ending).toBe('failed');
    expect((await answerOf(client))?.charge).toBeUndefined();
    await expect
      .poll(() => client.real.status.get()?.held)
      .toEqual({
        count: 1,
        amountMicroIdr: REAL_PER_CALL,
      });
  });

  it.each([
    ['refused', REAL_USED, 1],
    ['nothing-sent', 0, 0],
    ['throw', null, 0],
  ] as const)('say after a reload what is known (%s)', async (script, cost, parts) => {
    const { profile, tab, client } = await enterApproved();
    const { id } = await ask(client, question(script));
    await collect(client, id);
    await expect.poll(async () => (await answerOf(client))?.ending).toBe('failed');
    const stored = await answerOf(client);
    expect(stored?.contentParts).toHaveLength(parts);
    expect(stored?.charge).toEqual(
      cost === null ? undefined : { kind: 'real', currency: 'IDR', amountMicroIdr: cost },
    );
    // The books of the server say the same.
    await expect
      .poll(async () => {
        await client.real.refresh();
        return client.real.status.get();
      })
      .toMatchObject({ settledMicroIdr: cost ?? 0, held: { count: cost === null ? 1 : 0 } });
    const next = (await reload(profile, tab)).client();
    expect(await answerOf(next)).toEqual(stored);
  });

  it('cannot start as a simulated task, nor the other way round', async () => {
    const { client } = await enterApproved();
    const { epoch } = await client.loadState();
    await expect(client.estimate({ request: question('answer'), epoch })).rejects.toMatchObject({
      data: { code: 'MODE_DISABLED' },
    });
    await expect(client.real.estimate({ request: task('Halo'), epoch })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    expect(provider.arrived).toEqual([]);
  });

  it('never belong to an earlier conversation', async () => {
    const { client } = await enterApproved();
    const { id } = await ask(client, question('answer'));
    await collect(client, id);
    await expect.poll(() => answerOf(client)).toBeDefined();
    const { epoch, conversations } = await client.loadState();
    const conversationId = conversations[0]?.id ?? '';
    await expect(
      client.real.estimate({ request: question('answer', { conversationId }), epoch }),
    ).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
  });

  it('are found after a reload, and sent and paid only once', async () => {
    const { profile, tab, client } = await enterApproved();
    profile.fail(/^POST \/real\/runs$/, 'unanswered', 4);
    await expect(ask(client, question('answer'))).rejects.toThrow();
    const next = (await reload(profile, tab)).client();
    const { run, hasLostReal } = await next.restore();
    expect(hasLostReal).toBe(false);
    expect(run).toMatchObject({ job: { mode: 'live' }, highest: REAL_PER_CALL });
    await collect(next, run?.job.id ?? '');
    await expect.poll(() => answerOf(next)).toMatchObject({ mode: 'live' });
    expect(provider.arrived).toHaveLength(1);
  });

  it('start nothing after a reload if the server never got the question', async () => {
    const { profile, tab, client } = await enterApproved();
    profile.fail(/^POST \/real\/runs$/, 'lost', 4);
    await expect(ask(client, question('answer'))).rejects.toThrow();
    const next = (await reload(profile, tab)).client();
    expect(await next.restore()).toEqual({ run: null, hasLostStart: false, hasLostReal: true });
    expect(provider.arrived).toEqual([]);
  });

  it('are in the export of the account, with their cost', async () => {
    const { tab, client } = await enterApproved();
    const { id } = await ask(client, question('answer'));
    await collect(client, id);
    const { server: exported } = await tab.session.exportData();
    expect(exported.runs.map(({ job }) => [job.id, job.mode])).toEqual([[id, 'live']]);
    expect(JSON.stringify(exported.runs)).toContain(String(REAL_USED));
  });

  it('are told to the other tabs, and to nobody else', async () => {
    const { profile, client } = await enterApproved();
    const second = await profile.openTab();
    await expect.poll(() => second.client().real.status.get()?.calls).toBe(0);
    await collect(client, (await ask(client, question('answer'))).id);
    await expect.poll(() => second.client().real.status.get()?.calls).toBe(1);
    const stranger = await enter();
    await stranger.client.real.refresh();
    expect(stranger.client.real.status.get()).toBeNull();
    const { epoch } = await stranger.client.loadState();
    await expect(
      stranger.client.real.estimate({ request: question('answer'), epoch }),
    ).rejects.toMatchObject({ data: { code: 'FORBIDDEN', details: { reason: 'other_account' } } });
  });
});
