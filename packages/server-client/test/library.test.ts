import {
  MAX_STORED_BYTES,
  MAX_UPLOAD_BYTES,
  type Library,
  type LocalState,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import type { ServerClient } from '../src/client.ts';
import { NoAnswerError } from '../src/http.ts';
import { createLibrary } from '../src/library.ts';
import { begin, collect, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

const libraryWith = (memoryRevision: number): Library => ({
  projects: [],
  notes: [],
  instructions: [],
  files: [],
  artifacts: [],
  memoryConsents: [],
  memoryRevision,
  storedBytes: 0,
  maxStoredBytes: MAX_STORED_BYTES,
});

describe('requests for the library', () => {
  const setUp = (answers: (() => Promise<Library>)[], mentioned: Uuid[] = []) => {
    const seen: (number | undefined)[] = [];
    const closing = new AbortController();
    const onError = vi.fn();
    const library = createLibrary({
      fetch: () => (answers.shift() ?? (() => Promise.resolve(libraryWith(99))))(),
      mentioned: () => [...mentioned],
      publish: async () => {
        seen.push(library.get()?.memoryRevision);
      },
      onError,
      wait: async () => undefined,
      signal: closing.signal,
    });
    return { library, seen, closing, onError };
  };

  it('are answered in order, so a slow one never replaces a newer library', async () => {
    const slow = Promise.withResolvers<Library>();
    const { library, seen } = setUp([() => slow.promise]);
    const reading = library.read();
    const send = vi.fn(async () => libraryWith(2));
    const changing = library.change(send);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    slow.resolve(libraryWith(1));
    await Promise.all([reading, changing]);
    expect(seen).toEqual([1, 2]);
    expect(library.get()?.memoryRevision).toBe(2);
  });

  it('ask again if something changed while an answer was on its way', async () => {
    const first = Promise.withResolvers<Library>();
    const { library, seen } = setUp([() => first.promise, async () => libraryWith(2)]);
    void library.refresh();
    await vi.waitFor(() => expect(library.get()).toBeUndefined());
    await Promise.resolve();
    const again = library.refresh();
    first.resolve(libraryWith(1));
    await again;
    expect(seen).toEqual([1, 2]);
  });

  it('tell what was deleted only if it was mentioned before the request was sent', async () => {
    const id = randomUUID();
    const mentioned: Uuid[] = [];
    const early = Promise.withResolvers<Library>();
    const { library } = setUp(
      [
        () => early.promise,
        async () => {
          throw new NoAnswerError('lost');
        },
      ],
      mentioned,
    );
    const reading = library.refresh();
    await Promise.resolve();
    await Promise.resolve();
    mentioned.push(id);
    early.resolve(libraryWith(1));
    await reading;
    expect(library.gone().has(id)).toBe(false);

    library.confirm();
    await expect.poll(() => library.gone().has(id)).toBe(true);
    // Nothing is left to ask.
    const known = library.gone();
    library.confirm();
    await library.refresh();
    expect(library.gone()).toBe(known);
  });

  it('go on after a lost answer, and stop once the account is closed', async () => {
    const lost = async (): Promise<Library> => {
      throw new NoAnswerError('lost');
    };
    const { library, seen, onError } = setUp([lost, lost, async () => libraryWith(3)]);
    await library.refresh();
    expect(seen).toEqual([3]);
    expect(onError).toHaveBeenCalledTimes(2);

    const closed = setUp([]);
    closed.closing.abort();
    await closed.library.refresh();
    await closed.library.ready;
    expect(closed.seen).toEqual([]);
  });
});

const VERSION = 'server-project-memory-1';
const CREATE: Partial<TaskRequest> = {
  taskType: 'create',
  outputFormat: 'docx',
  toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true },
};
const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

describe.skipIf(!canRunPostgres)('projects, notes and files on the server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];

  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(5) });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  const newProfile = (): Profile => {
    const profile = createProfile(server);
    profiles.push(profile);
    return profile;
  };
  const enter = async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    const person = await newPerson(server);
    await tab.session.redeem(person);
    return { profile, tab, person, client: tab.client() };
  };
  const consent = async (client: ServerClient, granted = true): Promise<void> => {
    const { epoch, memoryRevision } = await client.loadState();
    await client.setConsent({
      purpose: 'project_memory',
      granted,
      consentVersion: VERSION,
      displayedLocale: 'id',
      memoryRevision,
      epoch,
    });
  };
  const addProject = async (client: ServerClient, title = 'Kedai'): Promise<Uuid> => {
    const { epoch } = await client.loadState();
    return (await client.createProject({ id: randomUUID(), title, epoch })).id;
  };
  const addNote = async (client: ServerClient, projectId: Uuid, text: string): Promise<Uuid> => {
    const id = randomUUID();
    const { epoch, memoryRevision } = await client.loadState();
    await client.saveNote({ id, projectId, text, memoryRevision, epoch });
    return id;
  };
  const upload = async (client: ServerClient, projectId: Uuid, name: string, text: string) => {
    const { epoch, memoryRevision } = await client.loadState();
    const id = randomUUID();
    return client.files.upload({
      id,
      projectId,
      name,
      bytes: bytesOf(text),
      memoryRevision,
      epoch,
    });
  };
  /** Other requests, for example for the credits, may come before or after it. */
  const isRequested = ({ requests }: Profile): boolean =>
    requests.some(({ path }) => /download$/.test(path));
  const titles = ({ projects }: LocalState): string[] => projects.map(({ title }) => title);
  const onServer = (profile: Profile): Promise<Library> =>
    profile.network.json<Library>('GET', '/library');
  /** A project with a note, a file and a conversation about it. */
  const fill = async (client: ServerClient) => {
    const projectId = await addProject(client);
    await consent(client);
    const noteId = await addNote(client, projectId, 'Kopi susu paling laku');
    const file = await upload(client, projectId, 'harga.csv', 'kopi,18000');
    const { id: runId } = await begin(client, task('Halo', { projectId }));
    await collect(client, runId);
    return { projectId, noteId, file };
  };

  it('are the same in another tab without a reload, and in another browser', async () => {
    const { profile, client, person } = await enter();
    const other = (await profile.openTab()).client();
    const seen: LocalState[] = [];
    other.subscribeState({ onState: (state) => seen.push(state), onError: () => undefined });
    const { projectId, noteId, file } = await fill(client);

    await expect.poll(() => seen.at(-1)?.files.map(({ id }) => id)).toEqual([file.id]);
    const { projects, notes, consents, memoryRevision } = await client.loadState();
    expect(seen.at(-1)).toMatchObject({ projects, notes, consents, memoryRevision: 1 });
    expect(memoryRevision).toBe(1);

    const second = newProfile();
    const tab = await second.openTab();
    await tab.session.signIn(person);
    const state = await tab.client().loadState();
    expect(state).toMatchObject({ projects: [{ id: projectId }], notes: [{ id: noteId }] });
    expect(state.files).toEqual([file]);
    // Conversations stay in the browser in which they were asked.
    expect(state.conversations).toEqual([]);

    await client.deleteNote({ id: noteId, epoch: (await client.loadState()).epoch });
    await client.files.delete({ id: file.id, epoch: (await client.loadState()).epoch });
    await expect.poll(() => seen.at(-1)).toMatchObject({ notes: [], files: [] });
  });

  it('give a file back as it was, and refuse other bytes', async () => {
    const { profile, client } = await enter();
    const projectId = await addProject(client);
    await consent(client);
    const text = 'é'.repeat(MAX_UPLOAD_BYTES / 2);
    const file = await upload(client, projectId, 'besar.txt', text);
    expect(file.sizeBytes).toBe(MAX_UPLOAD_BYTES);
    const { bytes } = await client.files.download(file.id);
    expect(new TextDecoder().decode(bytes)).toBe(text);

    profile.fail(/^GET \/files\/.*\/download$/, 'lost', 2);
    await expect(client.files.download(file.id)).resolves.toMatchObject({ file });
    await expect(client.files.download(randomUUID())).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
  });

  it('are complete before the answer that names a created file is stored', async () => {
    const { profile, client } = await enter();
    const other = (await profile.openTab()).client();
    const unnamed: Uuid[] = [];
    client.subscribeState({
      onState: ({ messages, artifacts }) => {
        for (const { contentParts } of messages) {
          for (const part of contentParts) {
            if (part.type !== 'artifact_ref') continue;
            if (artifacts.every(({ id }) => id !== part.artifactId)) unnamed.push(part.artifactId);
          }
        }
      },
      onError: () => undefined,
    });
    // The first answer with the new file is lost.
    const { id: runId } = await begin(client, task('Laporan', CREATE));
    profile.fail(/^GET \/library$/, 'unanswered', 1);
    const events = await collect(client, runId);
    expect(events.at(-1)?.kind).toBe('run.completed');

    const { artifacts, messages, epoch } = await client.loadState();
    expect(artifacts).toHaveLength(1);
    const id = artifacts[0]?.id ?? '';
    expect(messages.at(-1)?.contentParts).toContainEqual({ type: 'artifact_ref', artifactId: id });
    expect(unnamed).toEqual([]);
    await expect.poll(async () => (await other.loadState()).artifacts).toEqual(artifacts);

    // The previews count as well.
    const { storedBytes, maxStoredBytes } = await onServer(profile);
    expect(storedBytes).toBeGreaterThan(artifacts[0]?.sizeBytes ?? Infinity);
    expect(client.space.get()).toEqual({ usedBytes: storedBytes, limitBytes: maxStoredBytes });

    await client.files.deleteArtifact({ id, epoch });
    expect((await client.loadState()).artifacts).toEqual([]);
    expect(client.space.get()?.usedBytes).toBe(0);
  });

  it('call nothing deleted in another tab that has not heard of it yet', async () => {
    const { profile, client } = await enter();
    const projectId = await addProject(client);
    await consent(client);
    const text = 'Kopi susu';
    const file = await upload(client, projectId, 'harga.csv', 'kopi,18000');

    // The library of the other tab is late first, and then lost.
    let trouble: Promise<void> | 'lost' | undefined;
    let asked = 0;
    const slowTab = await profile.openTab({
      through: (send) => async (url, init) => {
        if (trouble === undefined || typeof url !== 'string' || !url.endsWith('/library'))
          return send(url, init);
        asked += 1;
        if (trouble === 'lost') throw new TypeError('Failed to fetch');
        const answer = await send(url, init);
        const early = new Response(await answer.arrayBuffer(), answer);
        await trouble;
        return early;
      },
    });
    const other = slowTab.client();
    await expect.poll(async () => (await other.loadState()).files).toEqual([file]);
    const called: Uuid[] = [];
    other.subscribeState({
      onState: () => called.push(...other.gone.get()),
      onError: () => undefined,
    });

    const late = Promise.withResolvers<undefined>();
    trouble = late.promise;
    void other.refreshLibrary();
    await expect.poll(() => asked).toBe(1);
    const noteId = await addNote(client, projectId, text);
    const { id: runId } = await begin(
      client,
      task(text, { ...CREATE, projectId, memoryScope: 'project', memoryRevision: 1 }),
    );
    await collect(client, runId);
    const [artifact] = (await client.loadState()).artifacts;
    const artifactId = artifact?.id ?? '';
    const answerIn = async (tab: ServerClient) => (await tab.loadState()).messages.at(-1);
    await expect.poll(async () => (await answerIn(other))?.runId).toBe(runId);
    const answer = await answerIn(other);
    expect(answer?.contentParts).toContainEqual({ type: 'artifact_ref', artifactId });
    expect(answer?.usedContext?.map(({ sourceId }) => sourceId)).toContain(noteId);
    expect(await other.loadState()).toMatchObject({ artifacts: [], notes: [] });

    trouble = 'lost';
    late.resolve(undefined);
    await expect.poll(() => asked).toBeGreaterThan(3);
    expect(await other.loadState()).toMatchObject({ artifacts: [], notes: [] });
    trouble = undefined;
    await expect.poll(async () => (await other.loadState()).artifacts).toEqual([artifact]);
    expect((await other.loadState()).notes).toMatchObject([{ id: noteId }]);
    expect(called).toEqual([]);

    // From here on, both tabs know for certain, and so does one that is opened later.
    const { epoch } = await client.loadState();
    await client.files.deleteArtifact({ id: artifactId, epoch });
    await client.deleteNote({ id: noteId, epoch });
    const later = (await profile.openTab()).client();
    for (const tab of [client, other, later]) {
      await expect.poll(async () => (await tab.loadState()).artifacts).toEqual([]);
      await expect
        .poll(() => [...tab.gone.get()].toSorted())
        .toEqual([artifactId, noteId].toSorted());
    }
    expect((await other.loadState()).files).toEqual([file]);
  });

  it('give a created file and its preview, also after a lost answer', async () => {
    const { profile, client } = await enter();
    const { id: runId } = await begin(
      client,
      task('Laporan', {
        taskType: 'create',
        outputFormat: 'pdf',
        toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true },
      }),
    );
    await collect(client, runId);
    await client.refreshLibrary();
    const [artifact] = (await client.loadState()).artifacts;
    const id = artifact?.id ?? '';
    expect(artifact?.extension).toBe('pdf');
    expect((await client.files.downloadArtifact(id)).artifact).toEqual(artifact);

    profile.fail(/^GET \/artifacts\/.*\/preview$/, 'lost', 2);
    const { sections, isPartial } = await client.files.previewArtifact(id);
    expect([sections[0]?.title, isPartial]).toEqual(['Contoh laporan penjualan bulanan', false]);

    await client.files.deleteArtifact({ id, epoch: (await client.loadState()).epoch });
    for (const unknown of [id, randomUUID(), '../me']) {
      await expect(client.files.previewArtifact(unknown)).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT' },
      });
    }
  });

  it('give no file to a page whose session ended while it was on its way', async () => {
    const { profile, tab, client } = await enter();
    const { file } = await fill(client);
    const release = profile.hold(/^GET \/files/);
    const downloading = client.files.download(file.id);
    const outcome = downloading.then(
      () => 'delivered',
      (error: unknown) => error,
    );
    await expect.poll(() => isRequested(profile)).toBe(true);
    profile.network.cookie = '';
    await client.refreshCredits();
    await expect.poll(tab.view).toMatchObject({ status: 'signed_out', reason: 'ended' });
    release();
    expect(await outcome).toMatchObject({ data: { code: 'NOT_SIGNED_IN' } });
  });

  it('let nobody else sign in before a file has arrived, and none is asked for after', async () => {
    const { profile, tab, client } = await enter();
    const { file } = await fill(client);
    const other = await profile.openTab();
    const release = profile.hold(/^GET \/files/);
    const downloading = client.files.download(file.id);
    await expect.poll(() => isRequested(profile)).toBe(true);
    let hasLeft = false;
    const leaving = other.session.signOut().then(() => {
      hasLeft = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hasLeft).toBe(false);
    expect(tab.view().status).toBe('signed_in');
    release();
    await expect(downloading).resolves.toMatchObject({ file });
    await leaving;

    const second = await newPerson(server);
    // This page has not noticed yet that the browser belongs to somebody else.
    const { profile: later, client: old } = await enter();
    const { file: theirs } = await fill(old);
    const deaf = await later.openTab({ isDeaf: true });
    await deaf.client().loadState();
    await old.settled();
    await later.openTab().then(async ({ session }) => {
      await session.signOut();
      await session.redeem(second);
    });
    const before = later.requests.length;
    await expect(deaf.client().files.download(theirs.id)).rejects.toMatchObject({
      data: { code: 'NOT_SIGNED_IN' },
    });
    expect(later.requests.slice(before).filter(({ path }) => /download/.test(path))).toEqual([]);
  });

  it.each(['lost', 'unanswered'] as const)('change once if a request is %s', async (trouble) => {
    const { profile, client } = await enter();
    for (const path of [/^POST \/projects$/, /^PUT \/consents/, /^PUT \/projects/, /files$/]) {
      profile.fail(path, trouble, 2);
    }
    const projectId = await addProject(client);
    await consent(client);
    await addNote(client, projectId, 'Sekali saja');
    await upload(client, projectId, 'sekali.txt', 'Sekali saja');
    const stored = await onServer(profile);
    expect(stored).toMatchObject({ memoryRevision: 1, memoryConsents: [{ revokedAt: null }] });
    expect([stored.projects, stored.notes, stored.files].map(({ length }) => length)).toEqual([
      1, 1, 1,
    ]);
  });

  it('refuse everything from a tab that still shows an earlier consent', async () => {
    const { profile, client } = await enter();
    const { projectId, file } = await fill(client);
    const old = (await profile.openTab({ isDeaf: true })).client();
    const { epoch, memoryRevision, draft } = await old.loadState();
    const request = task('Halo', { projectId, memoryScope: 'project', memoryRevision });
    const { estimateId } = await old.estimate({ request, epoch });
    await consent(client, false);
    await consent(client);
    await addNote(client, projectId, 'Catatan baru');

    const id = randomUUID();
    const input = { id, projectId, memoryRevision, epoch };
    const decision = {
      purpose: 'project_memory',
      consentVersion: VERSION,
      displayedLocale: 'id',
      memoryRevision,
      epoch,
    } as const;
    const attempts: Readonly<Record<string, () => Promise<unknown>>> = {
      note: () => old.saveNote({ ...input, text: 'Dari tab lama' }),
      upload: () => old.files.upload({ ...input, name: 'lama.txt', bytes: bytesOf('lama') }),
      withdrawal: () => old.setConsent({ ...decision, granted: false }),
      consent: () => old.setConsent({ ...decision, granted: true }),
      estimate: () => old.estimate({ request: { ...request, clientRequestId: id }, epoch }),
      start: () => old.startRun({ request, estimateId, epoch, draftEditId: draft.editId }),
      attachment: () =>
        old.estimate({
          request: task('Halo', { projectId, attachmentIds: [file.id], memoryRevision }),
          epoch,
        }),
    };
    for (const [what, attempt] of Object.entries(attempts)) {
      await expect(attempt(), what).rejects.toMatchObject({ data: { code: 'FORBIDDEN' } });
    }
    // Nothing was stored, and the old tab now shows what is true.
    const stored = await onServer(profile);
    expect(stored.memoryRevision).toBe(3);
    expect(stored.notes.map(({ text }) => text)).toEqual(['Catatan baru']);
    expect(stored.files).toEqual([]);
    const now = await old.loadState();
    expect(now).toMatchObject({ memoryRevision: 3, notes: stored.notes, files: [] });
    expect(await profile.stores.get(client.account.epoch)?.read()).toMatchObject({ runs: [] });
  });

  it('refuse a call that does not say which consent the person saw', async () => {
    const { client } = await enter();
    const { projectId } = await fill(client);
    const { epoch } = await client.loadState();
    await expect(
      client.saveNote({ id: randomUUID(), projectId, text: 'x', epoch }),
    ).rejects.toMatchObject({ data: { code: 'FORBIDDEN' } });
  });

  it('are named in the answer that used them', async () => {
    const { profile, tab, client } = await enter();
    const { projectId, noteId, file } = await fill(client);
    const { memoryRevision } = await client.loadState();
    const ask = async (prompt: string, attachmentIds: Uuid[] = []) => {
      const scope = { memoryScope: 'project', memoryRevision } as const;
      const { id } = await begin(client, task(prompt, { projectId, attachmentIds, ...scope }));
      await collect(client, id);
      return (await client.loadState()).messages.find(({ runId }) => runId === id)?.usedContext;
    };
    const used = { isPartial: false };
    expect(await ask('Apa yang paling laku?', [file.id])).toEqual([
      { ...used, source: 'file', sourceId: file.id, usedChars: 10 },
      { ...used, source: 'note', sourceId: noteId, usedChars: 21 },
    ]);
    // Asked for, but nothing fits.
    expect(await ask('zzzz')).toEqual([]);
    const { messages } = await client.loadState();
    expect(messages.find(({ role }) => role === 'assistant')).not.toHaveProperty('usedContext');
    // A reload does not lose it.
    await profile.closeTab(tab);
    const later = (await profile.openTab()).client();
    expect((await later.loadState()).messages).toEqual(messages);
  });

  it.each(['lost', 'unanswered'] as const)(
    'include instructions, which change once if a request is %s',
    async (trouble) => {
      const { profile, client } = await enter();
      const { instructions } = client;
      await consent(client);
      const { epoch, memoryRevision } = await client.loadState();
      const input = { id: randomUUID(), title: 'Gaya', text: 'Singkat', isDefault: true, epoch };
      await expect(instructions?.save(input)).rejects.toMatchObject({
        data: { code: 'FORBIDDEN' },
      });
      const other = (await profile.openTab()).client();
      profile.fail(/^(PUT|DELETE) \/instructions/, trouble, 2);
      await instructions?.save({ ...input, memoryRevision });
      expect((await client.loadState()).instructions).toMatchObject([
        { id: input.id, title: 'Gaya', text: 'Singkat', isDefault: true },
      ]);
      const inOther = async () => (await other.loadState()).instructions.length;
      await expect.poll(inOther).toBe(1);
      // They stay on the server, as notes do.
      expect(profile.written.join('')).not.toContain('Singkat');

      const request = task('Halo', { instructionId: input.id, memoryRevision });
      const { id: runId } = await begin(client, request);
      await collect(client, runId);
      const used = [{ source: 'instruction', sourceId: input.id, usedChars: 7, isPartial: false }];
      expect((await client.loadState()).messages[1]?.usedContext).toEqual(used);

      profile.fail(/^(PUT|DELETE) \/instructions/, trouble, 2);
      await instructions?.delete({ id: input.id, epoch });
      await instructions?.delete({ id: input.id, epoch });
      expect((await client.loadState()).instructions).toEqual([]);
      await expect.poll(inOther).toBe(0);
      // The answer still names them, and the page can tell that they are gone.
      expect((await client.loadState()).messages[1]?.usedContext).toEqual(used);
      expect(client.gone.get().has(input.id)).toBe(true);
      await expect(
        begin(client, task('Halo', { instructionId: input.id, memoryRevision })),
      ).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
    },
  );

  describe('the deletion of a project', () => {
    const remove = async (client: ServerClient, id: Uuid): Promise<void> =>
      client.deleteProject({ id, epoch: (await client.loadState()).epoch });
    const stored = async (profile: Profile, client: ServerClient) =>
      (await profile.stores.get(client.account.epoch)?.read()) as LocalState & {
        deletions: unknown[];
      };
    const expectGone = async (profile: Profile, client: ServerClient): Promise<void> => {
      await expect
        .poll(() => stored(profile, client))
        .toMatchObject({ deletions: [], conversations: [], messages: [] });
      expect(await onServer(profile)).toMatchObject({ projects: [], notes: [], files: [] });
      expect(await client.loadState()).toMatchObject({ projects: [], conversations: [] });
      await expect.poll(() => client.deletions.get()).toEqual([]);
    };

    it('removes it on the server and its conversations here, and nothing else', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      const other = await addProject(client, 'Lain');
      for (const changes of [{ projectId: other }, {}]) {
        await collect(client, (await begin(client, task('Tetap ada', changes))).id);
      }
      await remove(client, projectId);
      const state = await client.loadState();
      expect(titles(state)).toEqual(['Lain']);
      expect(state.conversations.map((one) => one.projectId)).toEqual([other, null]);
      expect(await stored(profile, client)).toMatchObject({ deletions: [] });
      expect(client.deletions.get()).toEqual([]);
    });

    it('goes on by itself after a lost connection', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      profile.fail(/^(DELETE|GET \/library)/, 'lost', Infinity);
      await expect(remove(client, projectId)).rejects.toMatchObject({
        data: { code: 'SERVER_FAILED' },
      });
      // Hidden, but nothing is deleted before the server has confirmed it.
      expect(client.deletions.get()).toEqual([{ projectId, title: 'Kedai', status: 'waiting' }]);
      expect(await client.loadState()).toMatchObject({
        projects: [],
        conversations: [],
        notes: [],
      });
      expect((await stored(profile, client)).conversations).toHaveLength(1);
      profile.repair();
      await expectGone(profile, client);
    });

    it.each(['lost', 'unanswered'] as const)(
      'is finished after the page was closed while its request was %s',
      async (trouble) => {
        const { profile, tab, client } = await enter();
        const { projectId } = await fill(client);
        profile.fail(/^DELETE/, trouble, Infinity);
        await expect(remove(client, projectId)).rejects.toBeInstanceOf(Error);
        await profile.closeTab(tab);
        expect((await stored(profile, client)).conversations).toHaveLength(1);
        profile.repair();
        await expectGone(profile, (await profile.openTab()).client());
      },
    );

    it('is finished by another tab if the first one is closed', async () => {
      const { profile, tab, client } = await enter();
      const other = (await profile.openTab()).client();
      const { projectId } = await fill(client);
      profile.fail(/^DELETE/, 'lost', Infinity);
      await expect(remove(client, projectId)).rejects.toBeInstanceOf(Error);
      await profile.closeTab(tab);
      profile.repair();
      await expectGone(profile, other);
    });

    it('is not taken back by a reset of this browser', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      profile.fail(/^DELETE/, 'lost', Infinity);
      await expect(remove(client, projectId)).rejects.toBeInstanceOf(Error);
      await client.resetState();
      expect((await client.loadState()).projects).toEqual([]);
      profile.repair();
      await expectGone(profile, client);
    });

    it('is not lost if a tab that has not heard of it resets this browser', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      const { epoch } = client.account;
      // Noted by another tab, whose signal is still on its way.
      await profile.stores.get(epoch)?.update((value) => ({
        ...(value as LocalState),
        deletions: [{ projectId }],
      }));
      expect(titles(await client.resetState())).toEqual([]);
      await expectGone(profile, client);
    });

    it('goes on in every tab after one of them has reset this browser', async () => {
      const { profile, client } = await enter();
      const other = (await profile.openTab()).client();
      const { projectId } = await fill(client);
      await other.loadState();
      profile.fail(/^DELETE/, 'lost', Infinity);
      const [removed, reset] = await Promise.allSettled([
        remove(client, projectId),
        other.resetState(),
      ]);
      expect(reset.status).toBe('fulfilled');
      // Either the reset came first, and this page was told so, or the note has survived it.
      const isNoted = (await stored(profile, client)).deletions.length > 0;
      expect(removed.status).toBe('rejected');
      profile.repair();
      if (isNoted) await expectGone(profile, other);
      else expect(titles(await other.loadState())).toEqual(['Kedai']);
    });

    it('stops a task that still runs in it', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      const { id } = await begin(client, task('hang', { projectId }));
      await remove(client, projectId);
      expect((await collect(client, id)).at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'deleted' },
      });
      await expect
        .poll(async () => (await stored(profile, client)) as unknown)
        .toMatchObject({
          runs: [],
        });
    });

    it('in another browser leaves the conversations here, without a project', async () => {
      const { client, person } = await enter();
      const { projectId } = await fill(client);
      const second = newProfile();
      const tab = await second.openTab();
      await tab.session.signIn(person);
      await remove(tab.client(), projectId);

      await client.refreshLibrary();
      const state = await client.loadState();
      expect(state.projects).toEqual([]);
      expect(state.conversations).toMatchObject([{ projectId: null }]);
      expect(state.messages).toHaveLength(2);
      // It can go on.
      const conversationId = state.conversations[0]?.id ?? '';
      const { id } = await begin(client, task('Lanjut', { conversationId }));
      await collect(client, id);
      expect((await client.loadState()).messages).toHaveLength(4);
    });

    it('brings the project back with a message if the server refuses it', async () => {
      const { profile, client } = await enter();
      const { projectId } = await fill(client);
      profile.refuseNext(/^DELETE \/projects/, 'FORBIDDEN', 403);
      await expect(remove(client, projectId)).rejects.toMatchObject({
        data: { code: 'FORBIDDEN' },
      });
      const state = await client.loadState();
      expect(titles(state)).toEqual(['Kedai']);
      expect(state.conversations).toHaveLength(1);
      await expect
        .poll(() => client.deletions.get())
        .toEqual([{ projectId, title: 'Kedai', status: 'refused' }]);
      await remove(client, projectId);
      await expectGone(profile, client);
    });
  });

  it('do not show or send what an older page kept in this browser', async () => {
    const { profile, tab, client } = await enter();
    const { epoch } = client.account;
    await client.loadState();
    await profile.closeTab(tab);
    const at = '2026-12-01T00:00:00.000Z';
    const projectId = randomUUID();
    await profile.stores.get(epoch)?.update((value) => {
      const { deletions: _none, ...state } = value as LocalState & { deletions: unknown };
      return {
        ...state,
        projects: [{ id: projectId, title: 'Proyek lama', createdAt: at, updatedAt: at }],
        notes: [
          { id: randomUUID(), projectId, text: 'Catatan lama', createdAt: at, updatedAt: at },
        ],
        consents: [
          {
            purpose: 'project_memory',
            consentVersion: 'project-memory-1',
            displayedLocale: 'id',
            grantedAt: at,
            revokedAt: null,
          },
        ],
        conversations: [
          {
            id: randomUUID(),
            projectId,
            title: 'Lama',
            mode: 'mock',
            createdAt: at,
            updatedAt: at,
          },
        ],
      };
    });
    const later = await profile.openTab();
    const state = await later.client().loadState();
    expect(state).toMatchObject({ projects: [], notes: [], consents: [], memoryRevision: 0 });
    expect(state.conversations).toMatchObject([{ title: 'Lama', projectId: null }]);
    const exported = JSON.stringify(await later.session.exportData());
    expect(exported).not.toMatch(/Proyek lama|Catatan lama/);
    expect(await onServer(profile)).toMatchObject({ projects: [], notes: [], memoryConsents: [] });
    await later.session.deleteAccount();
    expect(profile.stores.has(epoch)).toBe(false);
  });

  it('are in the part of the server in the export, once', async () => {
    const { tab, client } = await enter();
    const { file } = await fill(client);
    const { server: ofServer, browser } = await tab.session.exportData();
    expect(ofServer).toMatchObject({
      projects: [{ title: 'Kedai' }],
      notes: [{ text: 'Kopi susu paling laku' }],
      memoryConsents: [{ consentVersion: VERSION }],
      files: [{ file, contentBase64: Buffer.from('kopi,18000').toString('base64') }],
    });
    expect(Object.keys(browser)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(projects|notes|files|artifacts)$/)]),
    );
    expect(JSON.stringify(browser)).not.toContain('Kopi susu');
  });

  it('are shown only when they are there', async () => {
    const { profile, tab, client } = await enter();
    await fill(client);
    await profile.closeTab(tab);
    profile.fail(/^GET \/library/, 'lost', 3);
    const seen: LocalState[] = [];
    const later = await profile.openTab();
    later
      .client()
      .subscribeState({ onState: (state) => seen.push(state), onError: () => undefined });
    await expect.poll(() => seen.length).toBeGreaterThan(0);
    for (const state of seen) expect(titles(state)).toEqual(['Kedai']);
  });
});
