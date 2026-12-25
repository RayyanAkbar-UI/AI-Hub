import {
  CreditStatementSchema,
  ErrorSchema,
  EstimateSchema,
  JobSchema,
  ModelSuggestionSchema,
  simulatedCredits,
  type Estimate,
  type Job,
  type ModelDescriptor,
  type TaskRequest,
} from '@ai-hub/contracts';
import { mockModels } from '@ai-hub/fixtures';
import { createMockProvider } from '@ai-hub/providers';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine.ts';
import { createTestServer, taskRequest, type Person, type TestServer } from './support.ts';

/* The list of models changes between the steps of a task (M4-3). */

const wanted = { preference: 'economy', mode: 'mock', taskType: 'ask', maxOutputTokens: 100 };
const suggested = (changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest('Halo', { modelId: 'mock-model-c', routePreference: 'economy', ...changes });

describe.skipIf(!canRunPostgres)('a suggested model on the server', () => {
  let models: readonly ModelDescriptor[] = mockModels;
  let server: TestServer;
  beforeAll(async () => {
    const provider = {
      ...createMockProvider({ pause: async () => undefined }),
      listModels: async () => models,
    };
    server = await createTestServer({ engine: createEngine({ provider, pauseMs: 1 }) });
  }, 60_000);
  afterEach(() => {
    models = mockModels;
  });
  afterAll(() => server.stop());

  const withoutEconomy = (): void => {
    models = mockModels.map((model) =>
      model.id === 'mock-model-c'
        ? { ...model, enabled: false, unavailableReason: 'not_verified' as const }
        : model,
    );
  };
  const estimate = async (person: Person, request: TaskRequest): Promise<Estimate> =>
    EstimateSchema.parse(
      await person.json('POST', '/estimates', { request, epoch: person.account.epoch }),
    );
  const refusalOf = async (response: Response) => {
    const { code, details } = ErrorSchema.parse(await response.json());
    return [response.status, code, details.reason];
  };
  const creditsOf = async (person: Person) =>
    CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;
  const CHANGED = [400, 'INVALID_INPUT', 'suggestion_changed'];

  it('is named with its cost, and nothing is stored', async () => {
    const person = await server.addPerson();
    const suggestion = ModelSuggestionSchema.parse(
      await person.json('POST', '/models/suggestion', wanted),
    );
    expect(suggestion).toMatchObject({
      modelId: 'mock-model-c',
      answerCharge: { simulatedCredits: 2 },
      capableModels: 4,
    });
    for (const table of ['estimates', 'runs', 'reservations'] as const) {
      expect(await server.count(table, person)).toBe(0);
    }
    withoutEconomy();
    expect(await person.json('POST', '/models/suggestion', wanted)).toMatchObject({
      modelId: 'mock-model-a',
      capableModels: 3,
    });
  });

  it('is refused for another mode, a task that is none, and without a sign-in', async () => {
    const person = await server.addPerson();
    const ask = async (changes: object, from = person) =>
      (
        await refusalOf(await from.send('POST', '/models/suggestion', { ...wanted, ...changes }))
      ).slice(0, 2);
    expect(await ask({ mode: 'live' })).toEqual([403, 'MODE_DISABLED']);
    expect(await ask({ taskType: 'other' })).toEqual([400, 'INVALID_INPUT']);
    const response = await server.browser().send('POST', '/models/suggestion', wanted);
    expect(response.status).toBe(401);
  });

  it('is asked for again for the estimate and for the start, before anything is held', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const other = suggested({ modelId: 'mock-model-a' });
    expect(
      await refusalOf(await person.send('POST', '/estimates', { request: other, epoch })),
    ).toEqual(CHANGED);

    const request = suggested();
    const { estimateId } = await estimate(person, request);
    withoutEconomy();
    const start = () => person.send('POST', '/runs', { request, estimateId, epoch });
    expect(await refusalOf(await start())).toEqual(CHANGED);
    expect(await refusalOf(await person.send('POST', '/estimates', { request, epoch }))).toEqual(
      CHANGED,
    );
    expect(await server.count('runs', person)).toBe(0);
    expect(await server.count('reservations', person)).toBe(0);
    expect(await creditsOf(person)).toMatchObject({ reserved: 0, settled: 0 });

    // The estimate is still there, and good again once the list is as it was.
    models = mockModels;
    const job = JobSchema.parse(await (await start()).json());
    await person.events(job.id);
    withoutEconomy();
    // The same request again finds its run, whatever the list says by now.
    const again = await start();
    expect(again.status).toBe(200);
    expect(((await again.json()) as Job).id).toBe(job.id);
    expect(await creditsOf(person)).toMatchObject({ reserved: 0, settled: 2 });
  });

  it('is never replaced by one that the person can afford', async () => {
    const person = await server.addPerson(11);
    const request = suggested({ modelId: 'mock-model-d', routePreference: 'frontier' });
    const { epoch } = person.account;
    const { estimateId, warnings } = await estimate(person, request);
    expect(warnings).toContain('low_balance');
    const response = await person.send('POST', '/runs', { request, estimateId, epoch });
    expect((await refusalOf(response)).slice(0, 2)).toEqual([402, 'QUOTA_EXCEEDED']);
    const limited = {
      ...request,
      maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(11) },
    };
    expect(
      (await refusalOf(await person.send('POST', '/estimates', { request: limited, epoch }))).slice(
        0,
        2,
      ),
    ).toEqual([402, 'QUOTA_EXCEEDED']);
    expect(await server.count('runs', person)).toBe(0);
  });

  it('holds the highest cost of three models before the first call', async () => {
    const person = await server.addPerson(100);
    const request = taskRequest('Halo', {
      modelId: 'mock-model-d',
      taskType: 'compare',
      additionalModelIds: ['mock-model-a', 'mock-model-c'],
    });
    const { estimateId, worstCaseCharge } = await estimate(person, request);
    expect(worstCaseCharge).toMatchObject({ simulatedCredits: 19 });
    const { epoch } = person.account;
    const { id } = await person.json<Job>('POST', '/runs', { request, estimateId, epoch });
    await person.events(id);
    const { entries, balance } = CreditStatementSchema.parse(await person.json('GET', '/credits'));
    expect(entries.map(({ type, amount }) => [type, amount])).toEqual([
      ['settle', 19],
      ['reserve', 19],
      ['grant', 100],
    ]);
    expect(balance).toMatchObject({ reserved: 0, settled: 19 });
  });
});
