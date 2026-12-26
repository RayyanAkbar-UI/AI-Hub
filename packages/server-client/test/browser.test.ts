import { LocalStateSchema, type RunEvent, type TaskRequest } from '@ai-hub/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { begin, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

const browserTask = (prompt: string): TaskRequest =>
  task(prompt, {
    taskType: 'agent',
    toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
  });

/** The page with the controlled browser of the server, whose browser is a stand-in here. */
describe.skipIf(!canRunPostgres)('a browser task on the page of the server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(50) });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  const enter = async () => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server, 100));
    return tab.client();
  };
  type Client = Awaited<ReturnType<typeof enter>>;

  /** Follows the task to its end and answers its question. */
  const follow = async (
    client: Client,
    id: string,
    decision: 'approve' | 'deny',
    onEvent?: (event: RunEvent) => Promise<void> | undefined,
  ) => {
    const events: RunEvent[] = [];
    for await (const event of client.subscribe(id)) {
      events.push(event);
      await onEvent?.(event);
      if (event.kind === 'tool.approval_required') {
        await client.decideApproval({ runId: id, toolCallId: event.payload.toolCallId, decision });
      }
    }
    const state = LocalStateSchema.parse(await client.loadState());
    return { events, answer: state.messages.find(({ role }) => role === 'assistant') };
  };
  const stepsOf = (answer: Awaited<ReturnType<typeof follow>>['answer']) =>
    answer?.contentParts.flatMap((part) => (part.type === 'browser_step' ? [part.step] : [])) ?? [];

  it.each(['approve', 'deny'] as const)(
    'stores every step and the report after "%s"',
    async (decision) => {
      const client = await enter();
      const { id } = await begin(client, browserTask('Daftarkan saya'));
      const { events, answer } = await follow(client, id, decision);
      expect(events.at(-1)?.kind).toBe('run.completed');
      const told = events.flatMap(({ kind, payload }) =>
        kind === 'browser.step' ? [payload.step] : [],
      );
      expect(told).toHaveLength(9);
      expect(stepsOf(answer)).toEqual(told);
      expect(told[6]?.outcome).toBe(decision === 'approve' ? 'done' : 'denied');
      expect(answer?.contentParts.some(({ type }) => type === 'text')).toBe(true);
      // The steps tell what was done. Only a refusal by the person is noted as well.
      const outcomes = answer?.contentParts.flatMap((part) =>
        part.type === 'tool_call_result' ? [part.outcome] : [],
      );
      expect(outcomes).toEqual(decision === 'approve' ? [] : ['denied']);
    },
  );

  it('can be paused and goes on', async () => {
    const client = await enter();
    const { id } = await begin(client, browserTask('Daftarkan saya'));
    expect((await client.pause?.(id))?.status).toBe('paused');
    // Again has the same effect.
    expect((await client.pause?.(id))?.status).toBe('paused');
    const { events } = await follow(client, id, 'deny', async ({ kind }) => {
      if (kind === 'run.paused') await client.resume?.(id);
    });
    const kinds = events.map(({ kind }) => kind);
    expect(kinds.filter((kind) => kind === 'run.paused')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'run.resumed')).toHaveLength(1);
    expect(kinds.at(-1)).toBe('run.completed');
  });

  it('can be stopped while it is paused, and costs nothing', async () => {
    const client = await enter();
    const { id } = await begin(client, browserTask('Daftarkan saya'));
    await client.pause?.(id);
    await client.cancel(id);
    const { events, answer } = await follow(client, id, 'deny');
    expect(events.at(-1)?.kind).toBe('run.cancelled');
    expect(answer?.charge).toBeUndefined();
    await expect(client.resume?.(id)).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
    await expect.poll(async () => (await client.loadState()).simulatedCreditBalance).toBe(100);
  });
});
