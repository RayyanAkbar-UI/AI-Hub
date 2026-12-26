import {
  ArtifactPreviewSchema,
  CreditStatementSchema,
  ErrorSchema,
  JobSchema,
  LibrarySchema,
  MAX_STORED_BYTES,
  MAX_UPLOAD_BYTES,
  RunEventSchema,
  type Job,
  type MediaOptions,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { loadSampleBytes, sampleFileFor } from '@ai-hub/fixtures';
import { createMockProvider } from '@ai-hub/providers';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readPng, readWav } from '../../../workers/media/test/read.ts';
import { createEngine } from '../src/engine.ts';
import { createMediaWork } from '../src/media.ts';
import { createTestServer, start, taskRequest, type Person, type TestServer } from './support.ts';

/** What happens before the image with this number is drawn. */
const before = vi.hoisted(() => new Map<number, () => Promise<void> | void>());

vi.mock('@ai-hub/media', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ai-hub/media')>();
  return {
    ...original,
    renderImage: async (...args: Parameters<typeof original.renderImage>) => {
      await before.get(args[0].number)?.();
      return original.renderImage(...args);
    },
  };
});

type Format = 'image' | 'video' | 'audio';
const studio = (
  outputFormat: Format,
  media?: MediaOptions,
  changes: Partial<TaskRequest> = {},
): TaskRequest =>
  taskRequest('Topik pribadi saya', {
    modelId: 'mock-model-a',
    taskType: 'studio',
    outputFormat,
    ...(media && { media }),
    toolPolicy: {
      allowedCapabilities: ['image_output', 'video_output', 'audio_out'],
      requireApproval: true,
    },
    ...changes,
  });

it.each(['image', 'video', 'audio'] as const)(
  'makes no %s in any other mode than mock',
  async (outputFormat) => {
    const work = createMediaWork({
      runId: randomUUID(),
      request: { mode: 'live', outputFormat },
      locale: 'id',
      signal: new AbortController().signal,
      checkRoom: async () => undefined,
      storeFiles: () => Promise.reject(new Error('Not expected')),
    });
    await expect(work.build()).rejects.toMatchObject({ data: { code: 'MODE_DISABLED' } });
    expect(() => work.store()).toThrow(TypeError);
  },
);

describe.skipIf(!canRunPostgres)('a task that makes media', { timeout: 30_000 }, () => {
  const engineLog: string[] = [];
  const answering = { gate: undefined as (() => Promise<void>) | undefined };
  let server: TestServer;
  beforeAll(async () => {
    const mock = createMockProvider({ pause: async () => undefined });
    const engine = createEngine({
      provider: {
        ...mock,
        stream: async function* (...args) {
          await answering.gate?.();
          yield* mock.stream(...args);
        },
      },
      pauseMs: 1,
      log: (event, fields) => engineLog.push(JSON.stringify([event, fields])),
    });
    server = await createTestServer({ engine });
  }, 60_000);
  afterAll(() => server.stop());

  const libraryOf = async (person: Person) =>
    LibrarySchema.parse(await person.json('GET', '/library'));
  const outcomeOf = async (person: Person, id: Uuid) => {
    const events = await person.events(id);
    for (const event of events) RunEventSchema.parse(event);
    const { balance } = CreditStatementSchema.parse(await person.json('GET', '/credits'));
    const { status, error } = JobSchema.parse(await person.json('GET', `/runs/${id}`));
    const { artifacts } = await libraryOf(person);
    const last = events.at(-1);
    return {
      events,
      result: {
        status,
        code: error?.code,
        reserved: balance.reserved,
        settled: balance.settled,
        files: artifacts.length,
      },
      details: last?.kind === 'run.failed' ? last.payload.error.details : undefined,
    };
  };
  const play = async (request: TaskRequest) => {
    const person = await server.addPerson(100);
    const { id } = await start(person, request);
    return { person, id, ...(await outcomeOf(person, id)) };
  };
  const download = async (person: Person, id: Uuid): Promise<Buffer> => {
    const response = await person.send('GET', `/artifacts/${id}/download`);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    return Buffer.from(await response.arrayBuffer());
  };
  const textOf = (events: readonly RunEvent[]): string =>
    events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');
  const progressOf = (events: readonly RunEvent[]) =>
    events.flatMap((event) =>
      event.kind === 'tool.progress'
        ? [`${event.payload.completedSteps}/${event.payload.totalSteps}`]
        : [],
    );
  const NOTHING = { reserved: 0, settled: 0, files: 0 };
  const completed = (settled: number, files: number) => ({
    status: 'completed',
    code: undefined,
    reserved: 0,
    settled,
    files,
  });
  const THREE = { count: 3, shape: 'landscape' } as const;

  it('makes the images that were asked for, and charges what it said before', async () => {
    const run = await play(studio('image', THREE));
    expect(run.result).toEqual(completed(35, 3));
    expect(progressOf(run.events)).toEqual(['0/3', '1/3', '2/3', '3/3']);
    expect(run.events.map(({ kind }) => kind).slice(-5)).toEqual([
      'artifact.ready',
      'artifact.ready',
      'artifact.ready',
      'usage.reported',
      'run.completed',
    ]);
    const { artifacts, storedBytes } = await libraryOf(run.person);
    expect(artifacts.map(({ displayName }) => displayName).toSorted()).toEqual([
      'gambar-simulasi-1.png',
      'gambar-simulasi-2.png',
      'gambar-simulasi-3.png',
    ]);
    let size = 0;
    for (const artifact of artifacts) {
      const bytes = await download(run.person, artifact.id);
      expect(readPng(bytes)).toMatchObject({ width: 1536, height: 1024 });
      expect(artifact).toMatchObject({
        mime: 'image/png',
        jobId: run.id,
        sourceMode: 'mock',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      const preview = ArtifactPreviewSchema.parse(
        await run.person.json('GET', `/artifacts/${artifact.id}/preview`),
      );
      size += bytes.length + Buffer.byteLength(JSON.stringify(preview));
      // Nothing that the person wrote gets into a file or its description.
      expect(bytes.includes('pribadi') || JSON.stringify(preview).includes('pribadi')).toBe(false);
    }
    expect(storedBytes).toBe(size);
    const job = JobSchema.parse(await run.person.json('GET', `/runs/${run.id}`));
    expect(job.resultRefs.filter(({ type }) => type === 'artifact')).toHaveLength(3);
  });

  it('makes one square image if nothing was chosen', async () => {
    const run = await play(studio('image'));
    expect(run.result).toEqual(completed(15, 1));
    const [artifact] = (await libraryOf(run.person)).artifacts;
    const picture = readPng(await download(run.person, artifact?.id ?? ''));
    expect(picture).toMatchObject({ width: 1024, height: 1024 });
  });

  it('makes a sound with the length that was asked for, part by part', async () => {
    const language = { uiLocale: 'id', responseLanguage: 'en' } as const;
    const run = await play(studio('audio', { count: 1, seconds: 23 }, { language }));
    expect(run.result).toEqual(completed(20, 1));
    expect(progressOf(run.events)).toEqual(['0/3', '1/3', '2/3', '3/3']);
    const [artifact] = (await libraryOf(run.person)).artifacts;
    expect(artifact).toMatchObject({ displayName: 'simulated-audio.wav', mime: 'audio/wav' });
    const { samples, texts } = readWav(await download(run.person, artifact?.id ?? ''));
    expect(samples.length).toBe(23 * 16_000);
    expect(texts.ICMT).toBe('Simulated result. Not made by an AI model.');
  });

  it('copies the prepared video, and says that its length differs', async () => {
    const run = await play(studio('video', { count: 1, seconds: 15 }));
    expect(run.result).toEqual(completed(45, 1));
    expect(textOf(run.events)).toContain('Anda meminta 15 detik');
    const [artifact] = (await libraryOf(run.person)).artifacts;
    const sample = sampleFileFor('video', 'id');
    expect(artifact).toMatchObject({ displayName: 'video-contoh.webm', sha256: sample?.sha256 });
    expect(artifact?.id).not.toBe(sample?.id);
    const bytes = await download(run.person, artifact?.id ?? '');
    expect(bytes.equals((await loadSampleBytes(sample?.id ?? '')) ?? Buffer.alloc(0))).toBe(true);
  });

  it('gives the files to their owner alone, exports them and deletes them', async () => {
    const { person } = await play(studio('image', { count: 2 }));
    const other = await server.addPerson(100);
    const [first, second] = (await libraryOf(person)).artifacts;
    if (!first || !second) throw new Error('Two files were expected');
    for (const path of ['download', 'preview']) {
      expect((await other.send('GET', `/artifacts/${first.id}/${path}`)).status).toBe(404);
    }
    const exported = await (await person.send('GET', '/me/data')).text();
    for (const { id } of [first, second]) {
      expect(exported).toContain((await download(person, id)).toString('base64'));
    }
    const { epoch } = person.account;
    await person.json('DELETE', `/artifacts/${first.id}`, { epoch });
    const { artifacts } = await libraryOf(person);
    expect(artifacts.map(({ id }) => id)).toEqual([second.id]);
    expect((await person.send('GET', `/artifacts/${first.id}/download`)).status).toBe(404);
  });

  describe('of which a part is missing', () => {
    it('stores and charges nothing if the second of three images fails', async () => {
      before.set(2, () => {
        throw new TypeError('Broken: tanda-rahasia');
      });
      const run = await play(studio('image', THREE)).finally(() => before.clear());
      expect(run.result).toEqual({ status: 'failed', code: 'SERVER_FAILED', ...NOTHING });
      expect(progressOf(run.events)).toEqual(['0/3', '1/3']);
      expect(textOf(run.events)).toBe('');
      expect(engineLog).toContainEqual(
        JSON.stringify(['run.file_failed', { runId: run.id, errorName: 'TypeError' }]),
      );
      expect(engineLog.join()).not.toContain('tanda-rahasia');
    });

    it('stores and charges nothing if it is stopped at the second of three images', async () => {
      const reached = Promise.withResolvers<undefined>();
      const opened = Promise.withResolvers<undefined>();
      before.set(2, async () => {
        reached.resolve(undefined);
        await opened.promise;
      });
      const person = await server.addPerson(100);
      const { id } = await start(person, studio('image', THREE));
      await reached.promise;
      const cancelled = person.json<Job>('POST', `/runs/${id}/cancel`);
      opened.resolve(undefined);
      expect((await cancelled).status).toBe('cancelled');
      before.clear();
      const { result } = await outcomeOf(person, id);
      expect(result).toEqual({ status: 'cancelled', code: undefined, ...NOTHING });
    });

    it('stores and charges nothing if it is stopped during the answer', async () => {
      const reached = Promise.withResolvers<undefined>();
      const opened = Promise.withResolvers<undefined>();
      answering.gate = async () => {
        reached.resolve(undefined);
        await opened.promise;
      };
      const person = await server.addPerson(100);
      const { id } = await start(person, studio('audio'));
      await reached.promise;
      const cancelled = person.json<Job>('POST', `/runs/${id}/cancel`);
      opened.resolve(undefined);
      answering.gate = undefined;
      expect((await cancelled).status).toBe('cancelled');
      const { result } = await outcomeOf(person, id);
      expect(result).toEqual({ status: 'cancelled', code: undefined, ...NOTHING });
    });
  });

  describe('whose database connection breaks while the files are stored', () => {
    it('has all of them if they were stored, and is charged', async () => {
      server.breakNextCommit('artifact.ready', 'after');
      const { result, events } = await play(studio('image', THREE));
      expect(result).toEqual(completed(35, 3));
      expect(events.filter(({ kind }) => kind === 'artifact.ready')).toHaveLength(3);
    });

    it('has none of them if they were not, and is not charged', async () => {
      server.breakNextCommit('artifact.ready', 'before');
      const { result, events } = await play(studio('image', THREE));
      expect(result).toEqual({ status: 'failed', code: 'SERVER_FAILED', ...NOTHING });
      expect(events.some(({ kind }) => kind === 'artifact.ready')).toBe(false);
    });
  });

  describe('with little space left', () => {
    /** Leaves exactly this much for more files with their previews. */
    const fill = async (person: Person, room: number): Promise<void> => {
      const { epoch } = person.account;
      const projectId = randomUUID();
      await person.json('PUT', '/consents/project-memory', {
        granted: true,
        consentVersion: 'memory-1',
        displayedLocale: 'id',
        memoryRevision: 0,
        epoch,
      });
      await person.json('POST', '/projects', { id: projectId, title: 'Proyek', epoch });
      for (;;) {
        const left = MAX_STORED_BYTES - (await libraryOf(person)).storedBytes - room;
        if (left === 0) return;
        const content = Buffer.alloc(Math.min(left, MAX_UPLOAD_BYTES), 'a');
        await person.json('POST', `/projects/${projectId}/files`, {
          id: randomUUID(),
          name: 'data.txt',
          contentBase64: content.toString('base64'),
          memoryRevision: 1,
          epoch,
        });
      }
    };
    const FULL = { status: 'failed', code: 'QUOTA_EXCEEDED', ...NOTHING };

    it('stores none of three images if only two of them fit, before any answer', async () => {
      const first = await play(studio('image', THREE));
      const { artifacts, storedBytes } = await libraryOf(first.person);
      const person = await server.addPerson(100);
      // Files that were stored together have the same time, so their order in the list says nothing.
      const third = artifacts.find(({ displayName }) => displayName === 'gambar-simulasi-3.png');
      await fill(person, storedBytes - (third?.sizeBytes ?? 0));
      const { id } = await start(person, studio('image', THREE));
      const { result, details, events } = await outcomeOf(person, id);
      expect(result).toEqual(FULL);
      expect(details).toEqual({ reason: 'store_full' });
      expect(progressOf(events)).toEqual(['0/3', '1/3', '2/3']);
      expect(textOf(events)).toBe('');
      // The same room is enough for two.
      const two = await start(person, studio('image', { ...THREE, count: 2 }));
      expect((await outcomeOf(person, two.id)).result).toEqual(completed(25, 2));
    });

    it('stores none of them if another task takes the room in between', async () => {
      const first = await play(studio('image', THREE));
      const person = await server.addPerson(100);
      await fill(person, (await libraryOf(first.person)).storedBytes + 1_000);
      const reached = Promise.withResolvers<undefined>();
      const opened = Promise.withResolvers<undefined>();
      answering.gate = async () => {
        reached.resolve(undefined);
        await opened.promise;
      };
      const { id } = await start(person, studio('image', THREE));
      await reached.promise;
      answering.gate = undefined;
      const other = await start(person, studio('image'));
      expect((await outcomeOf(person, other.id)).result).toMatchObject({ files: 1 });
      opened.resolve(undefined);
      const { result, details } = await outcomeOf(person, id);
      expect(result).toEqual({ ...FULL, settled: 15, files: 1 });
      expect(details).toEqual({ reason: 'store_full' });
    });

    it('starts nothing if there is no room at all', async () => {
      const person = await server.addPerson(100);
      await fill(person, 0);
      const { id } = await start(person, studio('video'));
      const { result, events } = await outcomeOf(person, id);
      expect(result).toEqual(FULL);
      expect(events.map(({ kind }) => kind)).toEqual(['run.started', 'run.failed']);
    });
  });

  it('is refused if the person did not allow the tool, or asks for too much', async () => {
    const person = await server.addPerson(100);
    const toolPolicy = { allowedCapabilities: ['image_output' as const], requireApproval: true };
    for (const [request, code] of [
      [studio('audio', undefined, { toolPolicy: toolPolicy as never }), 'CAPABILITY_UNAVAILABLE'],
      [studio('image', { count: 5 }), 'INVALID_INPUT'],
      [studio('audio', { count: 1, seconds: 31 }), 'INVALID_INPUT'],
      [studio('audio', { count: 2 }), 'INVALID_INPUT'],
    ] as const) {
      const { epoch } = person.account;
      const response = await person.send('POST', '/estimates', { request, epoch });
      expect(response.ok).toBe(false);
      expect(ErrorSchema.parse(await response.json()).code).toBe(code);
    }
  });
});
