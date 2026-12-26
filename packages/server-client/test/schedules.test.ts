import type { LocalState, Schedule } from '@ai-hub/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { watchSchedules } from '../../workflow/src/index.ts';
import { approvalStep, ids, workflowOf } from '../../workflow/test/support.ts';
import { createProfile, newPerson, type Profile } from './support.ts';

const workflow = workflowOf(approvalStep(ids.stop));
const START = '2026-12-01T00:00:00.000Z';
const schedule: Schedule = {
  id: ids.first,
  workflowId: workflow.id,
  input: 'Hanya di peramban',
  recurrence: { type: 'daily' },
  time: '07:00',
  timeZone: 'Asia/Jakarta',
  isActive: true,
  openAfter: START,
  createdAt: START,
  updatedAt: START,
};

describe.skipIf(!canRunPostgres)('schedules on the page of the local server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  beforeAll(async () => {
    server = await createTestServer();
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  const enter = async () => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    const person = await newPerson(server);
    await tab.session.redeem(person);
    const client = tab.client();
    const { epoch } = await client.loadState();
    const account = client.account.epoch;
    const { schedules, workflows } = client;
    if (!schedules || !workflows) throw new Error('The page stores schedules');
    await workflows.save({ workflow, epoch });
    await schedules.save({ schedule, epoch });
    return { profile, tab, client, epoch, account, schedules, workflows };
  };

  it('stay in the browser and are part of the export', async () => {
    const { tab, client } = await enter();
    const state = await client.loadState();
    expect(state.schedules).toMatchObject([{ id: schedule.id, input: schedule.input }]);
    // Only from the moment at which it was saved.
    expect(Date.parse(state.schedules[0]?.openAfter ?? '')).toBeGreaterThan(Date.parse(START));
    const data = await tab.session.exportData();
    expect(data.browser).toMatchObject({ schedules: state.schedules, occurrences: [] });
    expect(JSON.stringify(data.server)).not.toContain(schedule.input);
  });

  it('are deleted with the workflow, the local data and the account', async () => {
    const { profile, tab, client, epoch, account, schedules, workflows } = await enter();
    await workflows.delete({ id: workflow.id, epoch });
    expect((await client.loadState()).schedules).toEqual([]);
    await workflows.save({ workflow, epoch });
    await schedules.save({ schedule, epoch });
    await tab.session.deleteAccount();
    expect(profile.stores.has(account)).toBe(false);
  });

  it('record what was missed while the page was closed, and send nothing about it', async () => {
    const { profile, client, account } = await enter();
    const openAfter = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await profile.stores.get(account)?.update((value) => ({
      ...(value as LocalState),
      schedules: [{ ...schedule, openAfter }],
    }));
    await client.loadState();
    const sent = profile.requests.length;
    const watch = watchSchedules({
      client,
      locks: navigator.locks,
      now: () => new Date(),
      onOpen: () => undefined,
    });
    const occurrences = async () => (await client.loadState()).occurrences;
    await expect.poll(async () => (await occurrences()).length).toBe(3);
    expect(new Set((await occurrences()).map(({ outcome }) => outcome))).toEqual(
      new Set(['missed']),
    );
    expect(profile.requests.slice(sent).filter(({ method }) => method !== 'GET')).toEqual([]);
    watch.close();
  });
});
