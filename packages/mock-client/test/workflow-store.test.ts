import {
  simulatedCredits,
  WORKFLOW_LIMITS,
  type AiHubClient,
  type Uuid,
  type Workflow,
  type WorkflowRun,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryStateStore, createMockClient } from '../src/index.ts';

const AT = '2026-12-25T12:00:00.000Z';

const workflowOf = (id: Uuid, title = 'Report'): Workflow => ({
  id,
  title,
  steps: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'approval',
      title: 'Go on?',
      dependsOn: [],
    },
  ],
  createdAt: AT,
  updatedAt: AT,
});

const runOf = (id: Uuid = crypto.randomUUID()): WorkflowRun => ({
  id,
  workflow: workflowOf(crypto.randomUUID()),
  input: '',
  conversationId: null,
  status: 'running',
  steps: [
    {
      stepId: '00000000-0000-4000-8000-000000000001',
      status: 'pending',
      request: null,
      runId: null,
      messageId: null,
      charge: null,
      errorCode: null,
    },
  ],
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(10) },
  revision: 1,
  createdAt: AT,
  updatedAt: AT,
  finishedAt: null,
});

const next = (
  run: WorkflowRun,
  status: 'waiting_approval' | 'completed' | 'cancelled',
  finishedAt: string | null = null,
): WorkflowRun => ({
  ...run,
  status,
  steps: run.steps.map((step) => ({
    ...step,
    status: status === 'cancelled' ? 'skipped' : status,
  })),
  revision: run.revision + 1,
  finishedAt,
});

const open = async (store = createMemoryStateStore()) => {
  const client: AiHubClient = createMockClient({ store });
  const { workflows } = client;
  if (!workflows) throw new Error('The demo stores workflows');
  const { epoch } = await client.loadState();
  return { client, workflows, epoch, store };
};
const changed = { data: { code: 'INVALID_INPUT', details: { reason: 'revision_changed' } } };
const tooMany = { data: { code: 'INVALID_INPUT', details: { reason: 'too_many' } } };

describe('the storage of workflows', () => {
  it('adds, changes and deletes a workflow', async () => {
    const { client, workflows, epoch } = await open();
    const workflow = workflowOf(crypto.randomUUID());
    await workflows.save({ workflow, epoch });
    const updatedAt = '2027-01-01T00:00:00.000Z';
    const later = { ...workflow, title: ' New ', createdAt: updatedAt, updatedAt };
    await workflows.save({ workflow: later, epoch });
    // The time at which it was made does not change.
    expect((await client.loadState()).workflows).toEqual([
      { ...workflow, title: 'New', updatedAt },
    ]);
    await workflows.delete({ id: workflow.id, epoch });
    await workflows.delete({ id: workflow.id, epoch });
    expect((await client.loadState()).workflows).toEqual([]);
  });

  it('refuses one that is not valid or one too many, and still changes an old one', async () => {
    const { client, workflows, epoch } = await open();
    await expect(
      workflows.save({ workflow: { ...workflowOf(crypto.randomUUID()), steps: [] }, epoch }),
    ).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
    const saved = Array.from({ length: WORKFLOW_LIMITS.workflows }, () =>
      workflowOf(crypto.randomUUID()),
    );
    for (const workflow of saved) await workflows.save({ workflow, epoch });
    await expect(
      workflows.save({ workflow: workflowOf(crypto.randomUUID()), epoch }),
    ).rejects.toMatchObject(tooMany);
    const [first] = saved;
    if (first) await workflows.save({ workflow: { ...first, title: 'Changed' }, epoch });
    const state = await client.loadState();
    expect(state.workflows).toHaveLength(WORKFLOW_LIMITS.workflows);
    expect(state.workflows[0]?.title).toBe('Changed');
  });

  it('is not replaced by an editor that has not seen the change', async () => {
    const client = createMockClient({ store: createMemoryStateStore() });
    const { epoch } = await client.loadState();
    const id = crypto.randomUUID();
    const save = (title: string, updatedAt: string, replaces?: string | null) =>
      client.workflows?.save({
        workflow: { ...workflowOf(id, title), updatedAt },
        ...(replaces !== undefined && { replaces }),
        epoch,
      });
    const titles = async () => (await client.loadState()).workflows.map(({ title }) => title);
    const changed = { data: { code: 'INVALID_INPUT', details: { reason: 'workflow_changed' } } };
    const [first, theirs, mine] = [AT, '2026-12-25T12:01:00.000Z', '2026-12-25T12:02:00.000Z'];
    await save('First', first, null);
    await save('Theirs', theirs, first);
    await expect(save('Mine', mine, first)).rejects.toMatchObject(changed);
    expect(await titles()).toEqual(['Theirs']);
    await save('Mine', mine, theirs);
    expect(await titles()).toEqual(['Mine']);
    await client.workflows?.delete({ id, epoch });
    await expect(save('Again', mine, mine)).rejects.toMatchObject(changed);
    expect(await titles()).toEqual([]);
  });

  it.each([
    ['within one tick of the clock', AT],
    ['after the clock was set back', '2026-12-24T12:00:00.000Z'],
  ])('is another version, also if it was changed %s', async (_, now) => {
    const client = createMockClient({ store: createMemoryStateStore() });
    const { epoch } = await client.loadState();
    const workflow = workflowOf(crypto.randomUUID(), 'First');
    const stored = async () => (await client.loadState()).workflows[0];
    await client.workflows?.save({ workflow, replaces: null, epoch });
    const theirs = { ...workflow, title: 'Theirs', updatedAt: now };
    await client.workflows?.save({ workflow: theirs, replaces: workflow.updatedAt, epoch });
    const mine = { ...workflow, title: 'Mine', updatedAt: now };
    await expect(
      client.workflows?.save({ workflow: mine, replaces: workflow.updatedAt, epoch }),
    ).rejects.toMatchObject({ data: { details: { reason: 'workflow_changed' } } });
    const current = await stored();
    expect(current).toMatchObject({ title: 'Theirs' });
    await client.workflows?.save({ workflow: mine, replaces: String(current?.updatedAt), epoch });
    expect(await stored()).toMatchObject({ title: 'Mine' });
  });

  it('writes nothing in another epoch, and forgets everything with a reset', async () => {
    const { client, workflows, epoch } = await open();
    const run = runOf();
    await workflows.save({ workflow: workflowOf(crypto.randomUUID()), epoch });
    await workflows.saveRun({ run, epoch });
    await client.resetState();
    const reset = { data: { code: 'STATE_RESET' } };
    await expect(
      workflows.saveRun({ run: next(run, 'waiting_approval'), epoch }),
    ).rejects.toMatchObject(reset);
    await expect(
      workflows.save({ workflow: workflowOf(crypto.randomUUID()), epoch }),
    ).rejects.toMatchObject(reset);
    await expect(workflows.delete({ id: run.id, epoch })).rejects.toMatchObject(reset);
    await expect(workflows.deleteRun({ id: run.id, epoch })).rejects.toMatchObject(reset);
    expect(await client.loadState()).toMatchObject({ workflows: [], workflowRuns: [] });
  });
});

describe('the storage of runs', () => {
  it('takes only the next version of a run', async () => {
    const { client, workflows, epoch } = await open();
    const run = runOf();
    const save = (one: WorkflowRun): Promise<void> => workflows.saveRun({ run: one, epoch });
    const waiting = next(run, 'waiting_approval');
    await expect(save(waiting)).rejects.toMatchObject(changed);
    await save(run);
    await expect(save(run)).rejects.toMatchObject(changed);
    await save(waiting);
    await expect(save(waiting)).rejects.toMatchObject(changed);
    await expect(save({ ...waiting, revision: 4 })).rejects.toMatchObject(changed);
    // The right number, but another input than the person has accepted.
    const done = next(waiting, 'completed', AT);
    await expect(save({ ...done, input: 'Other' })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT', details: {} },
    });
    await expect(save({ ...done, finishedAt: null })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT', details: {} },
    });
    await save(done);
    await expect(save({ ...done, revision: 4 })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    expect((await client.loadState()).workflowRuns).toEqual([done]);
  });

  it('lets only one of two tabs write the same version', async () => {
    const first = await open();
    const second = await open(first.store);
    const run = runOf();
    const { epoch } = first;
    await first.workflows.saveRun({ run, epoch });
    const results = await Promise.allSettled([
      first.workflows.saveRun({ run: next(run, 'waiting_approval'), epoch }),
      second.workflows.saveRun({ run: next(run, 'cancelled', AT), epoch }),
    ]);
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: changed });
  });

  it('deletes only a finished run', async () => {
    const { client, workflows, epoch } = await open();
    const run = runOf();
    await workflows.saveRun({ run, epoch });
    await expect(workflows.deleteRun({ id: run.id, epoch })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    await workflows.saveRun({ run: next(run, 'cancelled', AT), epoch });
    await workflows.deleteRun({ id: run.id, epoch });
    await workflows.deleteRun({ id: run.id, epoch });
    expect((await client.loadState()).workflowRuns).toEqual([]);
    // A late write of a deleted run does not bring it back.
    await expect(
      workflows.saveRun({ run: { ...next(run, 'waiting_approval'), revision: 3 }, epoch }),
    ).rejects.toMatchObject(changed);
  });

  it('makes room by the oldest finished run, and never by an open one', async () => {
    const { client, workflows, epoch } = await open();
    const runs = Array.from({ length: WORKFLOW_LIMITS.runs }, () => runOf());
    for (const run of runs) await workflows.saveRun({ run, epoch });
    await expect(workflows.saveRun({ run: runOf(), epoch })).rejects.toMatchObject(tooMany);

    const [, second, third] = runs;
    if (!second || !third) throw new Error('No runs');
    await workflows.saveRun({ run: next(second, 'cancelled', '2026-12-25T14:00:00.000Z'), epoch });
    await workflows.saveRun({ run: next(third, 'cancelled', '2026-12-25T13:00:00.000Z'), epoch });
    const added = runOf();
    await workflows.saveRun({ run: added, epoch });
    const kept = (await client.loadState()).workflowRuns.map(({ id }) => id);
    expect(kept).toHaveLength(WORKFLOW_LIMITS.runs);
    expect(kept).not.toContain(third.id);
    expect(kept).toContain(second.id);
    expect(kept.at(-1)).toBe(added.id);
  });
});
