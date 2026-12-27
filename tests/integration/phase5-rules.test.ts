import {
  CitationSchema,
  simulatedCredits,
  WORKFLOW_LIMITS,
  type Schedule,
  type Workflow,
  type WorkflowRun,
} from '@ai-hub/contracts';
import { practiceLibrary, type PageReply } from '@ai-hub/fixtures';
import { createIndexedDbStateStore, createMockClient, type StateStore } from '@ai-hub/mock-client';
import { nextTimes } from '@ai-hub/workflow';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createResearch } from '../../packages/orchestrator/src/research/index.ts';

/* Rules of Phase 5 under random use, by the QA role (P5-04). The same seed gives the same test. */

const randomOf = (seed: number) => {
  let state = seed;
  return (limit: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * limit);
  };
};
/** Only the package of the demo has it, and a test of QA adds no package. */
const { IDBFactory: MemoryFactory } = createRequire(
  new URL('../../packages/mock-client/package.json', import.meta.url),
)('fake-indexeddb') as { readonly IDBFactory: new () => IDBFactory };

const AT = '2026-12-26T12:00:00.000Z';
const STEP = '00000000-0000-4000-8000-000000000001';
const HOUR = 3_600_000;

describe('many tabs with clocks that disagree', { timeout: 60_000 }, () => {
  it.each([11, 12, 13, 14, 15, 16])(
    'start each planned time once at most (seed %i)',
    async (seed) => {
      const random = randomOf(seed);
      const factory = new MemoryFactory();
      const clock = { now: Date.parse(AT) };
      const open = (skew: number) => {
        const store: StateStore = createIndexedDbStateStore(factory);
        const now = () => new Date(clock.now + skew);
        const client = createMockClient({ store, now });
        const { schedules, workflows } = client;
        if (!schedules || !workflows) throw new Error('Nothing to test');
        return { client, schedules, workflows, now };
      };
      const tabs = [0, 0, 5 * 60_000, -7 * 60_000, 2 * HOUR].map(open);
      const [first] = tabs;
      if (!first) throw new Error('No tab');
      const { epoch } = await first.client.loadState();
      const workflow: Workflow = {
        id: crypto.randomUUID(),
        title: 'Uji',
        steps: [{ id: STEP, kind: 'approval', title: 'Lanjut?', dependsOn: [] }],
        createdAt: AT,
        updatedAt: AT,
      };
      await first.workflows.save({ workflow, epoch });
      const schedule: Schedule = {
        id: crypto.randomUUID(),
        workflowId: workflow.id,
        input: 'x',
        recurrence: { type: 'daily' },
        time: '07:00',
        timeZone: 'America/New_York',
        isActive: true,
        openAfter: AT,
        createdAt: AT,
        updatedAt: AT,
      };
      await first.schedules.save({ schedule, epoch });
      const stored = async () => (await first.client.loadState()).schedules[0] ?? schedule;

      const started: string[] = [];
      let runs = 0;
      let last = Date.parse(AT);
      for (let round = 0; round < 60; round += 1) {
        // Mostly forwards, sometimes back.
        clock.now += (random(5) === 0 ? -1 : 1) * random(40) * HOUR;
        const seen = await stored();
        await Promise.allSettled(
          tabs.map(async ({ schedules, now }) => {
            const at = now().toISOString();
            const kind = random(30);
            if (kind === 0) {
              const time = `${String(random(24)).padStart(2, '0')}:00`;
              await schedules.save({ schedule: { ...seen, time, updatedAt: at }, epoch });
              return;
            }
            if (kind === 1) {
              await schedules.setActive({ id: seen.id, isActive: random(3) > 0, epoch });
              return;
            }
            // Any time that this tab still believes in, not only the right one.
            const from = new Date(now().getTime() - (24 + random(48)) * HOUR).toISOString();
            const dueAt = nextTimes(seen, from, 3)
              .filter((time) => random(4) === 0 || Date.parse(time) <= now().getTime())
              .at(-1);
            if (dueAt === undefined) return;
            const isStart = kind > 8;
            const run: WorkflowRun = {
              id: crypto.randomUUID(),
              workflow,
              input: 'x',
              conversationId: null,
              status: 'running',
              steps: [
                {
                  stepId: STEP,
                  status: 'pending',
                  request: null,
                  runId: null,
                  messageId: null,
                  charge: null,
                  errorCode: null,
                },
              ],
              maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(0) },
              revision: 1,
              createdAt: at,
              updatedAt: at,
              finishedAt: null,
            };
            const occurrence = {
              scheduleId: seen.id,
              dueAt,
              outcome: isStart ? ('started' as const) : ('skipped' as const),
              workflowRunId: isStart ? run.id : null,
              maxCharge: isStart ? run.maxCharge : null,
              decidedAt: at,
            };
            await schedules.decide({ occurrence, ...(isStart && { run }), epoch });
            if (isStart) {
              started.push(dueAt);
              runs += 1;
            }
          }),
        );
        const state = await first.client.loadState();
        const openAfter = Date.parse((await stored()).openAfter);
        expect(openAfter).toBeGreaterThanOrEqual(last);
        last = openAfter;
        expect(state.workflowRuns).toHaveLength(runs);
        const decided = state.occurrences.filter(({ outcome }) => outcome === 'started');
        expect(decided.map(({ dueAt }) => dueAt).toSorted()).toEqual(started.toSorted());
        if (runs >= WORKFLOW_LIMITS.runs) break;
      }
      expect(new Set(started).size).toBe(started.length);
      // Without any start, the test would say nothing.
      expect(started.length).toBeGreaterThan(3);
    },
  );
});

describe('a claim', () => {
  it('is shown only with a passage that is in its page, whatever a model invents', async () => {
    const random = randomOf(5);
    const { signal } = new AbortController();
    const texts = new Map<string, string>();
    const library = {
      ...practiceLibrary,
      open: async (url: string, ends: AbortSignal): Promise<PageReply> => {
        const reply = await practiceLibrary.open(url, ends);
        if (reply.kind === 'document') texts.set(url, reply.text);
        return reply;
      },
    };
    const work = createResearch({
      library,
      locale: 'id',
      signal,
      now: () => new Date(AT),
      wait: (_ms, ends) =>
        new Promise((resolve) => ends.addEventListener('abort', () => resolve())),
    });
    expect(work.plan(JSON.stringify({ queries: ['kopi', 'sepeda', 'arsip'] }))).toBe(true);
    await work.read();
    const sources = work.sources();
    expect(sources.length).toBeGreaterThan(1);
    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    let shown = 0;
    let dropped = 0;
    for (let round = 0; round < 3_000; round += 1) {
      const page = sources[random(sources.length)];
      const other = sources[random(sources.length)];
      if (!page || !other) throw new Error('No page');
      const begin = random(Math.max(1, page.text.length - 30));
      const piece = page.text.slice(begin, begin + 10 + random(120));
      const cut = random(piece.length);
      const excerpt = [
        piece,
        piece.toUpperCase(),
        piece.replace(/\s+/g, ' '),
        `${piece.slice(0, cut)}\u200b${piece.slice(cut)}`,
        piece.replace(/\d/, '7'),
        piece.normalize('NFD'),
        `${piece} dan seterusnya`,
      ][random(7)];
      const url = [page.url, other.url, `${page.url}?x`, 'https://dibuat.example/'][random(4)];
      const proposal = JSON.stringify({ claims: [{ claim: 'Klaim', url, excerpt }] });
      const report = await work.report(proposal, crypto.randomUUID());
      for (const citation of report?.citations ?? []) {
        shown += 1;
        expect(CitationSchema.safeParse(citation).success).toBe(true);
        expect(citation.sourceUrl).toBe(url);
        expect(texts.get(citation.sourceUrl)?.includes(citation.excerpt ?? '?')).toBe(true);
        expect(citation.excerptSha256).toBe(sha(citation.excerpt ?? ''));
      }
      if (report?.citations.length === 0) dropped += 1;
    }
    expect(shown).toBeGreaterThan(200);
    expect(dropped).toBeGreaterThan(200);
  });
});
