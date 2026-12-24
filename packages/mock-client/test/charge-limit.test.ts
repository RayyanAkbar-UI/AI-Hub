import { simulatedCredits, type TaskRequest } from '@ai-hub/contracts';
import { expect, it, vi } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
} from '../src/index.ts';

/* The engine refuses wrong amounts itself. Here it is replaced by one that does not. */

const amounts = vi.hoisted(() => ({ each: 0 }));
vi.mock('@ai-hub/orchestrator', async (original) => ({
  ...(await original<object>()),
  runTask: async function* ({ answerIds }: { readonly answerIds: readonly string[] }) {
    for (const messageId of answerIds) {
      yield { kind: 'text.delta', payload: { messageId, text: 'Teks' } };
      const charge = { kind: 'simulated', simulatedCredits: simulatedCredits(amounts.each) };
      yield { kind: 'answer.completed', payload: { messageId, charge } };
    }
  },
}));

it.each([
  [5, 'run.completed', 10],
  [6, 'run.failed', 0],
])('with %i credits for each of two answers, ends as %s', async (each, end, charged) => {
  amounts.each = each;
  const client = createMockClient({ store: createMemoryStateStore() });
  const { epoch, draft } = await client.loadState();
  const request: TaskRequest = {
    clientRequestId: crypto.randomUUID(),
    modelId: 'mock-model-a',
    additionalModelIds: ['mock-model-b'],
    mode: 'mock',
    taskType: 'compare',
    prompt: 'Halo',
    attachmentIds: [],
    memoryScope: 'none',
    maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
    maxOutputTokens: 100,
    toolPolicy: { allowedCapabilities: [], requireApproval: true },
    language: { uiLocale: 'id', responseLanguage: 'id' },
  };
  const { estimateId } = await client.estimate({ request, epoch });
  const job = await client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
  const events = await Array.fromAsync(client.subscribe(job.id));
  expect(events.at(-1)?.kind).toBe(end);
  if (!charged) {
    const error = { code: 'PROVIDER_INVALID_RESPONSE', retryable: true };
    expect(events.at(-1)).toMatchObject({ payload: { error } });
    expect(await client.getJob(job.id)).toMatchObject({ status: 'failed', error });
  }
  const state = await client.loadState();
  expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - charged);
  expect(state.messages.filter(({ role }) => role === 'assistant')).toHaveLength(charged ? 2 : 0);
});
