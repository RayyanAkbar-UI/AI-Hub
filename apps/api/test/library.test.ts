import {
  AccountExportSchema,
  ArtifactPreviewSchema,
  ErrorSchema,
  LibrarySchema,
  MAX_FILES_PER_PROJECT,
  MAX_STORED_BYTES,
  MAX_UPLOAD_BYTES,
  type Artifact,
  type ErrorCode,
  type Estimate,
  type Job,
  type Library,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createPool, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { createHash, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestServer,
  previewOf,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from './support.ts';

const refusalOf = async (response: Response): Promise<[number, ErrorCode]> => {
  const { code } = ErrorSchema.parse(await response.json());
  return [response.status, code];
};
const INVALID = [400, 'INVALID_INPUT'];
const NOT_FOUND = [404, 'INVALID_INPUT'];
const OTHER_CONTENT = [409, 'INVALID_INPUT'];
const FORBIDDEN = [403, 'FORBIDDEN'];
const RESET = [409, 'STATE_RESET'];
const FULL = [409, 'QUOTA_EXCEEDED'];

const FILE_TEXT = 'isi laporan';
/** What a created file takes of the space: its bytes and its preview. */
const spaceOf = ({ sizeBytes }: Artifact, text: string): number =>
  sizeBytes + Buffer.byteLength(JSON.stringify(previewOf(text)));

const base64 = (content: string | Buffer): string => Buffer.from(content).toString('base64');

describe.skipIf(!canRunPostgres)('projects, notes, files and memory', { timeout: 30_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  beforeAll(async () => {
    server = await createTestServer();
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** What the page of a person does. Each call answers with the response, whatever it is. */
  const actions = (person: Person) => {
    const { epoch } = person.account;
    return {
      project: (id: Uuid = randomUUID(), title = 'Proyek') =>
        person.send('POST', '/projects', { id, title, epoch }),
      note: (projectId: Uuid, id: Uuid, text: string, memoryRevision = 1) =>
        person.send('PUT', `/projects/${projectId}/notes/${id}`, { text, memoryRevision, epoch }),
      upload: (
        projectId: Uuid,
        id: Uuid,
        content: string | Buffer,
        { name = 'data.txt', memoryRevision = 1 } = {},
      ) =>
        person.send('POST', `/projects/${projectId}/files`, {
          id,
          name,
          contentBase64: base64(content),
          memoryRevision,
          epoch,
        }),
      consent: (granted: boolean, memoryRevision: number, changes = {}) =>
        person.send('PUT', '/consents/project-memory', {
          granted,
          consentVersion: 'memory-1',
          displayedLocale: 'id',
          memoryRevision,
          epoch,
          ...changes,
        }),
      remove: (path: string) => person.send('DELETE', path, { epoch }),
      library: async (): Promise<Library> =>
        LibrarySchema.parse(await person.json('GET', '/library')),
    };
  };
  const ok = async (response: Promise<Response>): Promise<Library> => {
    const answer = await response;
    expect(answer.status, await answer.clone().text()).toBe(200);
    return LibrarySchema.parse(await answer.json());
  };

  /** A person with consent and one project, which has a note and a file. */
  const prepare = async (note = 'Harga kopi naik', file = 'Stok kopi menipis') => {
    const person = await server.addPerson(1_000);
    const act = actions(person);
    const [projectId, noteId, fileId]: [Uuid, Uuid, Uuid] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    await ok(act.consent(true, 0));
    await ok(act.project(projectId));
    await ok(act.note(projectId, noteId, note));
    await ok(act.upload(projectId, fileId, file));
    return { person, act, projectId, noteId, fileId };
  };
  type Prepared = Awaited<ReturnType<typeof prepare>>;

  const withProject = (
    { projectId }: Pick<Prepared, 'projectId'>,
    prompt: string,
    changes: Partial<TaskRequest> = {},
  ): TaskRequest =>
    taskRequest(prompt, { projectId, memoryScope: 'project', memoryRevision: 1, ...changes });
  const usedIn = (events: readonly RunEvent[]) =>
    events.flatMap((event) => (event.kind === 'context.used' ? [event.payload.items] : []));
  const textIn = (events: readonly RunEvent[]): string =>
    events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');
  const createFile = async (person: Person, content = FILE_TEXT) => {
    const { id: runId } = await start(person, taskRequest(`file ${content}`));
    const events = await person.events(runId);
    const ready = events.find((event) => event.kind === 'artifact.ready');
    if (!ready) throw new Error('No file was created');
    return { runId, events, artifact: ready.payload.artifact };
  };

  describe('a change', () => {
    it('answers with the whole library, and repeating it changes nothing', async () => {
      const { act, projectId, noteId, fileId } = await prepare();
      const library = await act.library();
      expect(library).toMatchObject({
        projects: [{ id: projectId, title: 'Proyek' }],
        notes: [{ id: noteId, projectId, text: 'Harga kopi naik' }],
        files: [
          {
            id: fileId,
            projectId,
            displayName: 'data.txt',
            kind: 'txt',
            sizeBytes: 17,
            sha256: createHash('sha256').update('Stok kopi menipis').digest('hex'),
          },
        ],
        memoryConsents: [
          {
            purpose: 'project_memory',
            consentVersion: 'memory-1',
            displayedLocale: 'id',
            revokedAt: null,
          },
        ],
        memoryRevision: 1,
        storedBytes: 17,
        maxStoredBytes: MAX_STORED_BYTES,
      });
      expect(await ok(act.consent(true, 0))).toEqual(library);
      expect(await ok(act.consent(true, 1))).toEqual(library);
      expect(await ok(act.project(projectId))).toEqual(library);
      expect(await ok(act.note(projectId, noteId, 'Harga kopi naik'))).toEqual(library);
      expect(await ok(act.upload(projectId, fileId, 'Stok kopi menipis'))).toEqual(library);
    });

    it('with a used ID and other content is refused, except for the text of a note', async () => {
      const { act, projectId, noteId, fileId } = await prepare();
      const other: Uuid = randomUUID();
      await ok(act.project(other));
      const changed = await ok(act.note(projectId, noteId, 'Harga teh naik'));
      expect(changed.notes).toMatchObject([{ id: noteId, text: 'Harga teh naik' }]);
      for (const response of [
        act.project(projectId, 'Nama lain'),
        act.note(other, noteId, 'Harga teh naik'),
        act.upload(projectId, fileId, 'Isi lain'),
        act.upload(projectId, fileId, 'Stok kopi menipis', { name: 'lain.txt' }),
        act.upload(other, fileId, 'Stok kopi menipis'),
        // An ID belongs to one thing, whatever its kind.
        act.project(noteId),
        act.note(projectId, fileId, 'x'),
        act.upload(projectId, noteId, 'x'),
      ]) {
        expect(await refusalOf(await response)).toEqual(OTHER_CONTENT);
      }
      expect(await act.library()).toEqual(changed);
    });

    it('needs the right epoch, the origin of the page and a valid body', async () => {
      const { person, act, projectId, noteId, fileId } = await prepare();
      const before = await act.library();
      const memoryRevision = 1;
      const content = { id: randomUUID(), name: 'a.txt', contentBase64: base64('a') };
      const consent = { granted: false, consentVersion: 'memory-1', displayedLocale: 'id' };
      const changes: [method: string, path: string, body: object][] = [
        ['POST', '/projects', { id: randomUUID(), title: 'x' }],
        ['DELETE', `/projects/${projectId}`, {}],
        ['PUT', `/projects/${projectId}/notes/${noteId}`, { text: 'x', memoryRevision }],
        ['DELETE', `/projects/${projectId}/notes/${noteId}`, {}],
        ['POST', `/projects/${projectId}/files`, { ...content, memoryRevision }],
        ['DELETE', `/files/${fileId}`, {}],
        ['DELETE', `/artifacts/${randomUUID()}`, {}],
        ['PUT', '/consents/project-memory', { ...consent, memoryRevision }],
      ];
      for (const [method, path, body] of changes) {
        const { epoch } = person.account;
        const send = (sent: object, headers = {}) => person.send(method, path, sent, headers);
        const answers = [
          await refusalOf(await send({ ...body, epoch: randomUUID() })),
          await refusalOf(await send({ ...body, epoch }, { origin: 'http://127.0.0.1:4173' })),
          await refusalOf(await send(body)),
          await refusalOf(await send({ ...body, epoch, more: 1 })),
        ];
        expect([path, ...answers]).toEqual([path, RESET, FORBIDDEN, INVALID, INVALID]);
      }
      expect(await act.library()).toEqual(before);
    });

    it('with text that cannot be stored is refused', async () => {
      const { act, projectId } = await prepare();
      for (const text of ['a\0b', 'a\ud800b']) {
        expect(await refusalOf(await act.project(randomUUID(), text))).toEqual(INVALID);
        expect(await refusalOf(await act.note(projectId, randomUUID(), text))).toEqual(INVALID);
        expect(await refusalOf(await act.consent(true, 1, { consentVersion: text }))).toEqual(
          INVALID,
        );
      }
    });
  });

  describe('an upload', () => {
    it.each([
      ['a wrong ending', 'laporan.docx', base64('text')],
      ['binary content', 'a.txt', base64(Buffer.from([0xff, 0xfe, 0, 1]))],
      ['an empty file', 'a.txt', ''],
      ['broken Base64', 'a.txt', 'YWF'],
      ['Base64 that is not canonical', 'a.txt', 'YR=='],
      ['control characters', 'a.txt', base64('a\u0007b')],
      ['a path', '../a.txt', base64('text')],
      ['a path of Windows', 'C:\\a.txt', base64('text')],
      ['a hidden name', '.a.txt', base64('text')],
      ['a name that reads backwards', 'a\u202etxt.csv', base64('text')],
    ])('is refused with %s', async (_name, name, contentBase64) => {
      const { person, act, projectId } = await prepare();
      const before = await act.library();
      const response = await person.send('POST', `/projects/${projectId}/files`, {
        id: randomUUID(),
        name,
        contentBase64,
        memoryRevision: 1,
        epoch: person.account.epoch,
      });
      expect(await refusalOf(response)).toEqual(INVALID);
      expect(await act.library()).toEqual(before);
    });

    it('may have the largest size and not one byte more', async () => {
      const { person, act, projectId } = await prepare();
      const id: Uuid = randomUUID();
      const largest = Buffer.alloc(MAX_UPLOAD_BYTES, 'a');
      const { files } = await ok(act.upload(projectId, id, largest, { name: 'besar.csv' }));
      expect(files.at(-1)).toMatchObject({ id, kind: 'csv', sizeBytes: MAX_UPLOAD_BYTES });
      const back = await person.send('GET', `/files/${id}/download`);
      expect(Buffer.from(await back.arrayBuffer()).equals(largest)).toBe(true);
      for (const added of [1, 2, 3, 2_000]) {
        const tooLarge = Buffer.alloc(MAX_UPLOAD_BYTES + added, 'a');
        expect(await refusalOf(await act.upload(projectId, randomUUID(), tooLarge))).toEqual(
          INVALID,
        );
      }
    });

    it('is the only request with a larger limit', async () => {
      const { person, projectId, noteId } = await prepare();
      const { hostname, port } = new URL(person.origin);
      /** Announces a size and sends nothing. Undefined if the server waits for the body. */
      const announce = (method: string, path: string, size: number) =>
        new Promise<number | undefined>((resolve, reject) => {
          const request = httpRequest({
            hostname,
            port,
            method,
            path: `/api/v1${path}`,
            headers: {
              origin: person.origin,
              cookie: person.cookie,
              'content-type': 'application/json',
              'content-length': size,
            },
          });
          const timer = setTimeout(() => {
            resolve(undefined);
            request.destroy();
          }, 300);
          request.on('error', reject).on('response', (response) => {
            clearTimeout(timer);
            resolve(response.statusCode);
            request.destroy();
          });
          request.flushHeaders();
        });
      const upload = `/projects/${projectId}/files`;
      const large = 300 * 1024;
      for (const [method, path] of [
        ['POST', '/projects'],
        ['PUT', `/projects/${projectId}/notes/${noteId}`],
        ['PUT', upload],
        ['DELETE', `/projects/${projectId}`],
        ['POST', `${upload}/more`],
        ['POST', '/estimates'],
      ] as const) {
        expect([method, path, await announce(method, path, large)]).toEqual([method, path, 400]);
      }
      expect(await announce('POST', upload, large)).toBeUndefined();
      expect(await announce('POST', upload, 1_500_000)).toBe(400);
    });

    it('never goes above the files of a project, also not in parallel', async () => {
      const { act, projectId } = await prepare();
      const answers = await Promise.all(
        Array.from({ length: MAX_FILES_PER_PROJECT + 15 }, () =>
          act.upload(projectId, randomUUID(), 'x'),
        ),
      );
      const refused = answers.filter(({ status }) => status !== 200);
      expect(refused).toHaveLength(16);
      for (const answer of refused) expect(await refusalOf(answer)).toEqual(FULL);
      expect((await act.library()).files).toHaveLength(MAX_FILES_PER_PROJECT);
      // Another project still has room.
      const other: Uuid = randomUUID();
      await ok(act.project(other));
      await ok(act.upload(other, randomUUID(), 'x'));
    });

    it('never goes above the space of a person, also not in parallel, with created files', async () => {
      const { person, act, projectId, fileId } = await prepare('x', 'x');
      const { artifact } = await createFile(person);
      const content = Buffer.alloc(MAX_UPLOAD_BYTES, 'a');
      const answers = await Promise.all(
        Array.from({ length: 23 }, () => act.upload(projectId, randomUUID(), content)),
      );
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(19);
      const { storedBytes } = await act.library();
      expect(storedBytes).toBe(19 * MAX_UPLOAD_BYTES + 1 + spaceOf(artifact, FILE_TEXT));
      const rest = Buffer.alloc(MAX_STORED_BYTES - storedBytes, 'a');
      await ok(act.upload(projectId, randomUUID(), rest));
      expect(await refusalOf(await act.upload(projectId, randomUUID(), 'x'))).toEqual(FULL);

      // The same limit counts for a file that a task creates, and costs nothing.
      const { id } = await start(person, taskRequest('file isi'));
      const events = await person.events(id);
      expect(events.some(({ kind }) => kind === 'artifact.ready')).toBe(false);
      expect(await person.json<Job>('GET', `/runs/${id}`)).toMatchObject({
        status: 'failed',
        error: { code: 'QUOTA_EXCEEDED' },
      });
      await ok(act.remove(`/files/${fileId}`));
      await ok(act.upload(projectId, randomUUID(), 'x'));
    });
  });

  describe('other people', () => {
    it('get the same answer for a foreign, missing, deleted and malformed ID', async () => {
      const victim = await prepare();
      const attacker = await prepare();
      const { artifact } = await createFile(victim.person);
      const before = await victim.act.library();
      const { epoch } = attacker.person.account;
      const gone = await prepare();
      expect(gone.projectId).not.toBe(victim.projectId);
      const memoryRevision = 1;
      const note = { text: 'x', memoryRevision, epoch };
      const upload = () => ({
        id: randomUUID(),
        name: 'a.txt',
        contentBase64: base64('a'),
        memoryRevision,
        epoch,
      });
      const { projectId, noteId, fileId } = victim;
      const own = attacker.projectId;
      const newNote: Uuid = randomUUID();
      const tries: [method: string, path: (id: string) => string, id: Uuid, body?: object][] = [
        ['DELETE', (id) => `/projects/${id}`, projectId, { epoch }],
        ['PUT', (id) => `/projects/${id}/notes/${newNote}`, projectId, note],
        ['POST', (id) => `/projects/${id}/files`, projectId, upload()],
        ['DELETE', (id) => `/projects/${id}/notes/${noteId}`, projectId, { epoch }],
        ['DELETE', (id) => `/projects/${own}/notes/${id}`, noteId, { epoch }],
        ['DELETE', (id) => `/files/${id}`, fileId, { epoch }],
        ['DELETE', (id) => `/artifacts/${id}`, artifact.id, { epoch }],
        ['GET', (id) => `/files/${id}/download`, fileId],
        ['GET', (id) => `/artifacts/${id}/download`, artifact.id],
        ['GET', (id) => `/artifacts/${id}/preview`, artifact.id],
      ];
      for (const [method, path, id, body] of tries) {
        for (const tried of [id, randomUUID(), 'not-an-id']) {
          const response = await attacker.person.send(method, path(tried), body);
          expect([method, path('…'), ...(await refusalOf(response))]).toEqual([
            method,
            path('…'),
            ...NOT_FOUND,
          ]);
        }
      }
      // An own ID that was deleted looks the same from outside where it is not a repeated delete.
      await ok(attacker.act.remove(`/files/${attacker.fileId}`));
      await ok(attacker.act.remove(`/projects/${own}/notes/${attacker.noteId}`));
      const deleted = await attacker.person.send('GET', `/files/${attacker.fileId}/download`);
      expect(await refusalOf(deleted)).toEqual(NOT_FOUND);
      expect(await refusalOf(await attacker.act.note(own, attacker.noteId, 'x'))).toEqual(
        NOT_FOUND,
      );
      expect(await victim.act.library()).toEqual(before);
    });

    it('may use the same IDs, and learn nothing from that', async () => {
      const victim = await prepare('rahasia-satu', 'rahasia-dua');
      const attacker = await prepare();
      const { act } = attacker;
      const before = await victim.act.library();
      await ok(act.project(victim.projectId, 'Milik saya'));
      await ok(act.note(victim.projectId, victim.noteId, 'milik saya'));
      const library = await ok(act.upload(victim.projectId, victim.fileId, 'milik saya'));
      expect(JSON.stringify(library)).not.toContain('rahasia');
      const file = await attacker.person.send('GET', `/files/${victim.fileId}/download`);
      expect(await file.text()).toBe('milik saya');
      await ok(act.remove(`/projects/${victim.projectId}`));
      expect(await victim.act.library()).toEqual(before);
      const own = await victim.person.send('GET', `/files/${victim.fileId}/download`);
      expect(await own.text()).toBe('rahasia-dua');
    });

    it('cannot attach a file or name a project of somebody else', async () => {
      const victim = await prepare();
      const attacker = await prepare();
      const { epoch } = attacker.person.account;
      const ask = async (changes: Partial<TaskRequest>) =>
        refusalOf(
          await attacker.person.send('POST', '/estimates', {
            request: withProject(attacker, 'echo kopi', changes),
            epoch,
          }),
        );
      const other: Uuid = randomUUID();
      await ok(attacker.act.project(other));
      for (const changes of [
        { projectId: victim.projectId },
        { projectId: randomUUID() },
        { attachmentIds: [victim.fileId] },
        { attachmentIds: [randomUUID()] },
        // A note is not a file, and a file belongs to one project.
        { attachmentIds: [attacker.noteId] },
        { projectId: other, attachmentIds: [attacker.fileId] },
        { attachmentIds: [attacker.fileId, victim.fileId] },
      ]) {
        expect(await ask(changes)).toEqual(INVALID);
      }
      const { projectId: _, ...without } = withProject(attacker, 'echo kopi');
      const response = await attacker.person.send('POST', '/estimates', {
        request: without,
        epoch,
      });
      expect(await refusalOf(response)).toEqual(INVALID);
    });
  });

  describe('the consent', () => {
    it('is needed for notes, uploads and tasks that use them, but not for projects', async () => {
      const person = await server.addPerson(100);
      const act = actions(person);
      const projectId: Uuid = randomUUID();
      await ok(act.project(projectId));
      for (const revision of [0, 1]) {
        const note = act.note(projectId, randomUUID(), 'x', revision);
        const file = act.upload(projectId, randomUUID(), 'x', { memoryRevision: revision });
        const request = withProject({ projectId }, 'echo x', { memoryRevision: revision });
        const { epoch } = person.account;
        const estimate = person.send('POST', '/estimates', { request, epoch });
        for (const response of [note, file, estimate]) {
          expect(await refusalOf(await response)).toEqual(FORBIDDEN);
        }
      }
      expect(await act.library()).toMatchObject({ notes: [], files: [], memoryRevision: 0 });
      // A task that only names a project uses nothing, so the server need not know the project.
      const plain = taskRequest('echo kopi', { projectId: randomUUID() });
      const events = await person.events((await start(person, plain)).id);
      expect(usedIn(events)).toEqual([]);
      expect(textIn(events)).toBe('nothing');
    });

    it('deletes all notes and uploads when it is withdrawn, and nothing else', async () => {
      const { person, act, projectId, noteId, fileId } = await prepare(
        'tanda-catatan',
        'tanda-berkas',
      );
      const { artifact } = await createFile(person);
      const library = await ok(act.consent(false, 1, { displayedLocale: 'en' }));
      expect(library).toMatchObject({
        projects: [{ id: projectId }],
        notes: [],
        files: [],
        artifacts: [{ id: artifact.id }],
        memoryRevision: 2,
        storedBytes: spaceOf(artifact, FILE_TEXT),
      });
      // The language of the consent stays the one that was on the screen when it was given.
      expect(library.memoryConsents).toMatchObject([{ displayedLocale: 'id' }]);
      expect(library.memoryConsents[0]?.revokedAt).not.toBeNull();
      const dump = await server.dump();
      for (const planted of ['tanda-catatan', 'tanda-berkas']) {
        expect(dump).not.toContain(planted);
        expect(dump).not.toContain(Buffer.from(planted).toString('hex'));
      }
      const again = await ok(act.consent(true, 2, { consentVersion: 'memory-2' }));
      expect(again).toMatchObject({ notes: [], files: [], memoryRevision: 3 });
      expect(again.memoryConsents.map(({ consentVersion }) => consentVersion)).toEqual([
        'memory-1',
        'memory-2',
      ]);
      // The IDs are never accepted again, also after the new consent.
      const note = act.note(projectId, noteId, 'tanda-catatan', 3);
      expect(await refusalOf(await note)).toEqual(NOT_FOUND);
      const upload = act.upload(projectId, fileId, 'tanda-berkas', { memoryRevision: 3 });
      expect(await refusalOf(await upload)).toEqual(INVALID);
    });

    it('that another tab changed stops every older request, also after a new consent', async () => {
      const { person, act, projectId, noteId } = await prepare();
      const { epoch } = person.account;
      // The first tab has prepared everything with revision 1.
      const request = withProject({ projectId }, 'echo kopi');
      const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
      const late = () => [
        act.note(projectId, randomUUID(), 'terlambat'),
        act.note(projectId, noteId, 'terlambat'),
        act.upload(projectId, randomUUID(), 'terlambat'),
        act.consent(true, 0),
        act.consent(false, 0),
        person.send('POST', '/estimates', { request, epoch }),
        person.send('POST', '/runs', { request, estimateId, epoch }),
      ];
      const expectRefused = async () => {
        for (const response of late()) {
          expect(await refusalOf(await response)).toEqual(FORBIDDEN);
        }
      };
      // The second tab withdraws, and later consents again.
      const withdrawn = await ok(act.consent(false, 1));
      await expectRefused();
      expect(await act.library()).toEqual(withdrawn);
      const consented = await ok(act.consent(true, 2));
      await expectRefused();
      expect(await refusalOf(await act.consent(false, 1))).toEqual(FORBIDDEN);
      expect(await act.library()).toEqual(consented);
      expect(await server.count('runs', person)).toBe(0);
      const { memoryRevision: _, ...missing } = request;
      const response = await person.send('POST', '/estimates', { request: missing, epoch });
      expect(await refusalOf(response)).toEqual(FORBIDDEN);
    });

    describe('to a new text', () => {
      const NEW = { consentVersion: 'memory-2' };
      const versionsIn = ({ memoryConsents }: Library) =>
        memoryConsents.map(({ consentVersion, revokedAt }) => [consentVersion, revokedAt === null]);
      const REPLACED = [
        ['memory-1', false],
        ['memory-2', true],
      ];

      it('ends the one before, keeps what is stored and is the same when repeated', async () => {
        const { act } = await prepare();
        const before = await act.library();
        const after = await ok(act.consent(true, 1, NEW));
        expect(versionsIn(after)).toEqual(REPLACED);
        const { memoryConsents: _old, ...stored } = before;
        const { memoryConsents, ...kept } = after;
        expect(kept).toEqual({ ...stored, memoryRevision: 2 });
        // The same moment, so there is none without a consent.
        expect(memoryConsents[1]?.grantedAt).toBe(memoryConsents[0]?.revokedAt);
        // The answer may have been lost, or the person has pressed twice.
        expect(await ok(act.consent(true, 1, NEW))).toEqual(after);
        expect(await ok(act.consent(true, 2, NEW))).toEqual(after);
      });

      it('is refused with an old revision, whichever text it names', async () => {
        const { person, act, projectId } = await prepare();
        const request = withProject({ projectId }, 'echo kopi');
        const { epoch } = person.account;
        const { estimateId } = await person.json<Estimate>('POST', '/estimates', {
          request,
          epoch,
        });
        const after = await ok(act.consent(true, 1, NEW));
        for (const response of [
          act.consent(true, 0),
          act.consent(true, 1),
          act.consent(true, 0, NEW),
          act.consent(true, 1, { consentVersion: 'memory-3' }),
          act.consent(false, 1),
          act.note(projectId, randomUUID(), 'terlambat'),
          // Estimated under the old text. The page asks again.
          person.send('POST', '/runs', { request, estimateId, epoch }),
        ]) {
          expect(await refusalOf(await response)).toEqual(FORBIDDEN);
        }
        expect(await act.library()).toEqual(after);
        expect(await server.count('runs', person)).toBe(0);
        // A tab with the page of before can agree to its own text, if it knows the newest state.
        const back = await ok(act.consent(true, 2));
        expect(back).toMatchObject({ notes: after.notes, files: after.files, memoryRevision: 3 });
      });

      it('lets a running task go on', async () => {
        const prepared = await prepare();
        const { person, act } = prepared;
        const { id: runId } = await start(person, withProject(prepared, 'echo-twice kopi'));
        await expect.poll(() => server.executor.given.has(runId)).toBe(true);
        await ok(act.consent(true, 1, NEW));
        server.executor.releaseAll();
        const events = await person.events(runId);
        expect(usedIn(events)[0]).toHaveLength(2);
        expect(events.at(-1)?.kind).toBe('run.completed');
      });

      it('is stored once if two tabs agree at the same time', async () => {
        const { act } = await prepare();
        const answers = await Promise.all(
          Array.from({ length: 8 }, () => ok(act.consent(true, 1, NEW))),
        );
        for (const answer of answers) expect(versionsIn(answer)).toEqual(REPLACED);
        expect(await act.library()).toMatchObject({ memoryRevision: 2 });
      });

      it('or a withdrawal wins if both arrive at once, and a late one is refused', async () => {
        const { act, projectId } = await prepare();
        let { memoryRevision } = await act.library();
        // The first two rounds send one after the other, the rest together.
        for (let round = 0; round < 12; round += 1) {
          const agree = () =>
            act.consent(true, memoryRevision, { consentVersion: `text-${round}` });
          const withdraw = () => act.consent(false, memoryRevision);
          const [first, second] = round % 2 ? [agree, withdraw] : [withdraw, agree];
          const early = round < 2 ? await first() : first();
          const statuses = (await Promise.all([early, second()])).map(({ status }) => status);
          expect(statuses.toSorted()).toEqual([200, 403]);
          if (round < 2) expect(statuses).toEqual([200, 403]);

          const library = await act.library();
          memoryRevision += 1;
          expect(library.memoryRevision).toBe(memoryRevision);
          const active = library.memoryConsents.filter(({ revokedAt }) => revokedAt === null);
          if (active.length > 0) {
            expect(active).toMatchObject([{ consentVersion: `text-${round}` }]);
            expect(library.notes).toHaveLength(1);
            expect(library.files).toHaveLength(1);
            continue;
          }
          expect(library).toMatchObject({ notes: [], files: [] });
          const late = act.note(projectId, randomUUID(), 'terlambat', memoryRevision);
          expect(await refusalOf(await late)).toEqual(FORBIDDEN);
          await ok(act.consent(true, memoryRevision));
          memoryRevision += 1;
          await ok(act.note(projectId, randomUUID(), 'baru', memoryRevision));
          await ok(act.upload(projectId, randomUUID(), 'baru', { memoryRevision }));
        }
      });

      it('during uploads keeps every one that was accepted', async () => {
        const { act, projectId } = await prepare();
        const ids = Array.from({ length: 30 }, (): Uuid => randomUUID());
        const uploads = ids.map((id) => act.upload(projectId, id, Buffer.alloc(200_000, 'a')));
        await uploads[4];
        await ok(act.consent(true, 1, NEW));
        const statuses = (await Promise.all(uploads)).map(({ status }) => status);
        expect(statuses.every((status) => status === 200 || status === 403)).toBe(true);
        const stored = new Set((await act.library()).files.map(({ id }) => id));
        ids.forEach((id, index) => expect(stored.has(id)).toBe(statuses[index] === 200));
        // The rest is accepted with the new revision, under the same IDs.
        for (const id of ids.filter((one) => !stored.has(one))) {
          await ok(act.upload(projectId, id, Buffer.alloc(200_000, 'a'), { memoryRevision: 2 }));
        }
        expect((await act.library()).files).toHaveLength(ids.length + 1);
      });
    });

    it('that is withdrawn during uploads leaves none of them', async () => {
      const { person, act, projectId } = await prepare();
      const uploads = Array.from({ length: 30 }, (_, index) =>
        index % 2
          ? act.upload(projectId, randomUUID(), Buffer.alloc(200_000, 'a'))
          : act.note(projectId, randomUUID(), 'x'),
      );
      // Not at the start, so that some of them are stored already and others are not.
      await uploads[4];
      await ok(act.consent(false, 1));
      const statuses = (await Promise.all(uploads)).map(({ status }) => status);
      expect(statuses.every((status) => status === 200 || status === 403)).toBe(true);
      expect(statuses).toContain(200);
      expect(await act.library()).toMatchObject({ notes: [], files: [], storedBytes: 0 });
      for (const table of ['notes', 'files']) {
        const { rowCount } = await owner.query(`SELECT FROM ${table} WHERE owner_id = $1`, [
          person.account.id,
        ]);
        expect(rowCount).toBe(0);
      }
    });
  });

  describe('a task', () => {
    it('gets what fits from its project and says so once, before the first answer', async () => {
      const prepared = await prepare('Harga kopi naik', 'Stok kopi menipis');
      const { person, act, projectId, noteId, fileId } = prepared;
      await ok(act.note(projectId, randomUUID(), 'Rapat hari Senin'));
      const { id } = await start(person, withProject(prepared, 'echo harga kopi'));
      const events = await person.events(id);
      expect(events.map(({ seq, kind }) => [seq, kind])).toEqual([
        [1, 'run.started'],
        [2, 'context.used'],
        [3, 'text.delta'],
        [4, 'usage.reported'],
        [5, 'run.completed'],
      ]);
      expect(usedIn(events)).toEqual([
        [
          { source: 'note', sourceId: noteId, usedChars: 15, isPartial: false },
          { source: 'file', sourceId: fileId, usedChars: 17, isPartial: false },
        ],
      ]);
      // Apart from the question, and marked as data.
      expect(server.executor.given.get(id)).toEqual([
        {
          role: 'data',
          source: 'note',
          sourceId: noteId,
          text: 'Harga kopi naik',
          isPartial: false,
        },
        {
          role: 'data',
          source: 'file',
          sourceId: fileId,
          text: 'Stok kopi menipis',
          isPartial: false,
        },
      ]);
      const again = await start(person, withProject(prepared, 'echo harga kopi'));
      expect(usedIn(await person.events(again.id))).toEqual(usedIn(events));
      const none = await start(person, withProject(prepared, 'echo cuaca'));
      expect(usedIn(await person.events(none.id))).toEqual([[]]);
    });

    it('gets attached files only, unless it also asks for the project', async () => {
      const prepared = await prepare('Harga kopi naik', 'Tanpa kata yang cocok');
      const { person, noteId, fileId } = prepared;
      const attachmentIds = [fileId, fileId];
      const used = async (changes: Partial<TaskRequest>) => {
        const request = withProject(prepared, 'echo harga kopi', { attachmentIds, ...changes });
        const events = await person.events((await start(person, request)).id);
        return usedIn(events).map((items) => items.map(({ sourceId }) => sourceId));
      };
      expect(await used({ memoryScope: 'none' })).toEqual([[fileId]]);
      expect(await used({})).toEqual([[fileId, noteId]]);
    });

    it('never gets anything of another project or another person', async () => {
      const [mine, other] = [
        await prepare(),
        await prepare('kopi tanda-orang-lain', 'kopi tanda-orang-lain'),
      ];
      const second: Uuid = randomUUID();
      await ok(mine.act.project(second));
      await ok(mine.act.note(second, randomUUID(), 'kopi tanda-proyek-lain'));
      await ok(mine.act.upload(second, randomUUID(), 'kopi tanda-proyek-lain'));
      for (const prompt of ['echo kopi', 'echo tanda orang proyek lain kopi']) {
        const { id } = await start(mine.person, withProject(mine, prompt));
        const events = await mine.person.events(id);
        expect(usedIn(events)[0]).toHaveLength(2);
        expect(JSON.stringify([events, server.executor.given.get(id)])).not.toContain('tanda-');
      }
      expect((await other.act.library()).notes).toHaveLength(1);
    });

    it('stays within 8 sources and 12,000 characters', async () => {
      const prepared = await prepare('kopi '.repeat(700), 'kopi '.repeat(100_000));
      const { person, act, projectId } = prepared;
      for (let index = 0; index < 12; index += 1) {
        await ok(act.note(projectId, randomUUID(), `kopi ${'isi '.repeat(index * 60)}`));
      }
      const { id } = await start(person, withProject(prepared, 'echo kopi'));
      const [items = []] = usedIn(await person.events(id));
      expect(items.length).toBeLessThanOrEqual(8);
      const chars = items.reduce((sum, { usedChars }) => sum + usedChars, 0);
      expect(chars).toBeLessThanOrEqual(12_000);
      expect(chars).toBeGreaterThan(6_000);
    });

    it('whose file is deleted between the estimate and the start does not start', async () => {
      const prepared = await prepare();
      const { person, act, fileId } = prepared;
      const { epoch } = person.account;
      const request = withProject(prepared, 'echo x', { attachmentIds: [fileId] });
      const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
      await ok(act.remove(`/files/${fileId}`));
      const response = await person.send('POST', '/runs', { request, estimateId, epoch });
      expect(await refusalOf(response)).toEqual(INVALID);
      expect(await server.count('reservations', person)).toBe(0);
    });

    it('that is repeated after a withdrawal gives the stored run and uses nothing again', async () => {
      const prepared = await prepare();
      const { person, act } = prepared;
      const { epoch } = person.account;
      const request = withProject(prepared, 'echo kopi');
      const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
      const body = { request, estimateId, epoch };
      const { id } = await person.json<Job>('POST', '/runs', body);
      const events = await person.events(id);
      await ok(act.consent(false, 1));
      expect((await person.json<Job>('POST', '/runs', body)).id).toBe(id);
      expect(await person.events(id)).toEqual(events);
    });
  });

  describe('a deletion during a task', () => {
    const cases: [name: string, remove: (prepared: Prepared) => Promise<Response>][] = [
      [
        'the note',
        ({ act, projectId, noteId }) => act.remove(`/projects/${projectId}/notes/${noteId}`),
      ],
      ['the file', ({ act, fileId }) => act.remove(`/files/${fileId}`)],
      ['the project', ({ act, projectId }) => act.remove(`/projects/${projectId}`)],
      ['the consent', ({ act }) => act.consent(false, 1)],
    ];

    it.each(cases)('of %s stops it, and nothing more is stored', async (_name, remove) => {
      const prepared = await prepare('kopi tanda-sumber', 'kopi tanda-sumber');
      const { person } = prepared;
      const { id } = await start(person, withProject(prepared, 'echo-twice kopi'));
      const kinds = async () =>
        (
          await owner.query<{ event: RunEvent }>(
            'SELECT event FROM run_events WHERE run_id = $1 ORDER BY seq',
            [id],
          )
        ).rows.map(({ event }) => event.kind);
      await expect.poll(kinds).toEqual(['run.started', 'context.used', 'text.delta']);
      await ok(remove(prepared));
      // This one ignores the stop and says everything once more.
      server.executor.releaseAll();
      const events = await person.events(id);
      expect(events.map(({ kind }) => kind)).toEqual([
        'run.started',
        'context.used',
        'text.delta',
        'run.cancelled',
      ]);
      expect(await person.json<Job>('GET', `/runs/${id}`)).toMatchObject({
        status: 'cancelled',
        cancelRequested: true,
      });
      // Charged like any other stop: what was complete by then.
      const { balance } = await person.json<{ balance: object }>('GET', '/credits');
      expect(balance).toMatchObject({ reserved: 0, settled: 4 });
    });

    const expectStopped = async (person: Person, id: Uuid) => {
      const events = await person.events(id);
      expect(events.map(({ kind }) => kind)).toEqual([
        'run.started',
        'context.used',
        'text.delta',
        'run.cancelled',
      ]);
      expect(await person.json<Job>('GET', `/runs/${id}`)).toMatchObject({
        status: 'cancelled',
        resultRefs: [],
      });
      const { balance } = await person.json<{ balance: object }>('GET', '/credits');
      expect(balance).toMatchObject({ reserved: 0, settled: 4 });
    };
    const startAndSpeak = async (prepared: Prepared) => {
      const { id } = await start(prepared.person, withProject(prepared, 'echo-end kopi'));
      const spoken = async () =>
        (await owner.query('SELECT FROM run_events WHERE run_id = $1', [id])).rowCount;
      await expect.poll(spoken).toBe(3);
      return id;
    };

    it('stops a task that completes without another word', async () => {
      const prepared = await prepare();
      const { person, act, projectId, noteId } = prepared;
      const id = await startAndSpeak(prepared);
      await ok(act.remove(`/projects/${projectId}/notes/${noteId}`));
      server.executor.releaseAll();
      await expectStopped(person, id);
    });

    it('stops a task whose completion is already on its way to the database', async () => {
      const prepared = await prepare();
      const { person, act, projectId, noteId } = prepared;
      const id = await startAndSpeak(prepared);
      const held = await server.holdRun(id);
      try {
        const removal = act.remove(`/projects/${projectId}/notes/${noteId}`);
        await expect.poll(held.countWaiting).toBe(1);
        // The task ends now, and its completion waits behind the deletion.
        server.executor.releaseAll();
        await expect.poll(held.countWaiting).toBe(2);
        await held.release();
        await ok(removal);
      } finally {
        await held.release();
      }
      await expectStopped(person, id);
    });

    it('leaves a task completed that was stored as completed first', async () => {
      const prepared = await prepare();
      const { person, act, projectId, noteId } = prepared;
      const id = await startAndSpeak(prepared);
      const held = await server.holdRun(id);
      try {
        server.executor.releaseAll();
        await expect.poll(held.countWaiting).toBe(1);
        const removal = act.remove(`/projects/${projectId}/notes/${noteId}`);
        await expect.poll(held.countWaiting).toBe(2);
        await held.release();
        await ok(removal);
      } finally {
        await held.release();
      }
      expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
      expect(await person.json<Job>('GET', `/runs/${id}`)).toMatchObject({
        status: 'completed',
        cancelRequested: false,
      });
    });

    it('ends the work at once, also if the task has nothing more to say', async () => {
      const prepared = await prepare();
      const { person, act, projectId, noteId } = prepared;
      const { id } = await start(person, withProject(prepared, 'wait kopi'));
      await expect.poll(() => server.executor.given.has(id)).toBe(true);
      await ok(act.remove(`/projects/${projectId}/notes/${noteId}`));
      expect((await person.events(id)).at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'user' },
      });
    });

    it('of something that it was not given does not stop it', async () => {
      const prepared = await prepare('kopi', 'teh');
      const { person, act, fileId } = prepared;
      const { id } = await start(person, withProject(prepared, 'echo-twice kopi'));
      await expect.poll(() => server.executor.given.has(id)).toBe(true);
      await ok(act.remove(`/files/${fileId}`));
      server.executor.releaseAll();
      expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
    });

    it('keeps a file from being stored', async () => {
      const prepared = await prepare();
      const { person, act } = prepared;
      const { id } = await start(person, withProject(prepared, 'late-file tanda kopi'));
      await expect.poll(() => server.executor.given.has(id)).toBe(true);
      await ok(act.consent(false, 1));
      server.executor.releaseAll();
      expect((await person.events(id)).map(({ kind }) => kind)).toEqual([
        'run.started',
        'context.used',
        'run.cancelled',
      ]);
      expect((await act.library()).artifacts).toEqual([]);
    });

    // A person has at most three unfinished tasks, so this needs several people.
    it.each([0, 1, 2, 0, 1, 2])(
      'at the same moment as three starts leaves every task stopped or without the note (%d first)',
      async (first) => {
        const prepared = await prepare('kopi tanda-sumber', 'teh');
        const { person, act, projectId, noteId } = prepared;
        const { epoch } = person.account;
        const bodies = await Promise.all(
          Array.from({ length: 3 }, async () => {
            const request = withProject(prepared, 'echo-twice kopi');
            const { estimateId } = await person.json<Estimate>('POST', '/estimates', {
              request,
              epoch,
            });
            return { request, estimateId, epoch };
          }),
        );
        const starts = bodies.map((body) => person.json<Job>('POST', '/runs', body));
        await starts[first];
        await ok(act.remove(`/projects/${projectId}/notes/${noteId}`));
        const jobs = await Promise.all(starts);
        await expect.poll(() => jobs.every(({ id }) => server.executor.given.has(id))).toBe(true);
        const deletedAt = await Promise.all(
          jobs.map(async ({ id }) => {
            const { rows } = await owner.query<{ context_revoked: boolean }>(
              'SELECT context_revoked FROM runs WHERE id = $1',
              [id],
            );
            return rows[0]?.context_revoked;
          }),
        );
        server.executor.releaseAll();
        for (const [index, { id }] of jobs.entries()) {
          const events = await person.events(id);
          const [items = []] = usedIn(events);
          expect(deletedAt[index]).toBe(items.length > 0);
          expect(events.at(-1)?.kind).toBe(items.length > 0 ? 'run.cancelled' : 'run.completed');
          expect(events.filter(({ kind }) => kind === 'text.delta').length).toBeLessThanOrEqual(
            items.length > 0 ? 1 : 2,
          );
        }
      },
    );
  });

  describe('a deletion', () => {
    it('is final for every ID, also inside a deleted project, and can be repeated', async () => {
      const { person, act, projectId, noteId, fileId } = await prepare();
      const { artifact } = await createFile(person);
      const other: Uuid = randomUUID();
      await ok(act.project(other));
      const paths = [
        `/projects/${projectId}`,
        `/projects/${projectId}/notes/${noteId}`,
        `/files/${fileId}`,
        `/artifacts/${artifact.id}`,
      ];
      for (const path of paths) await ok(act.remove(path));
      const after = await act.library();
      expect(after).toMatchObject({
        projects: [{ id: other }],
        notes: [],
        files: [],
        artifacts: [],
        storedBytes: 0,
      });
      for (const path of paths) expect(await ok(act.remove(path))).toEqual(after);
      expect(await refusalOf(await act.project(projectId))).toEqual(INVALID);
      expect(await refusalOf(await act.note(other, noteId, 'x'))).toEqual(NOT_FOUND);
      expect(await refusalOf(await act.upload(other, fileId, 'x'))).toEqual(INVALID);
      expect(await act.library()).toEqual(after);
    });

    it('leaves only IDs in the export and the replay of a task', async () => {
      const prepared = await prepare('kopi tanda-sumber', 'teh');
      const { person, act, projectId, noteId } = prepared;
      const { id } = await start(person, withProject(prepared, 'answer kopi'));
      await person.events(id);
      await ok(act.remove(`/projects/${projectId}`));
      const [replay, data] = [
        await person.events(id),
        AccountExportSchema.parse(await person.json('GET', '/me/data')),
      ];
      expect(usedIn(replay)).toMatchObject([[{ source: 'note', sourceId: noteId }]]);
      expect(data.runs[0]?.events).toEqual(replay);
      expect(JSON.stringify([replay, data])).not.toContain('tanda-sumber');
    });
  });

  describe('a created file', () => {
    it('is stored with its owner, run and hash, once', async () => {
      const { person, act } = await prepare();
      const { runId, events, artifact } = await createFile(person, 'isi laporan');
      expect(events.map(({ kind }) => kind)).toEqual([
        'run.started',
        'artifact.ready',
        'text.delta',
        'usage.reported',
        'run.completed',
      ]);
      expect(artifact).toMatchObject({
        ownerId: person.account.id,
        jobId: runId,
        displayName: 'laporan (uji).pdf',
        sha256: createHash('sha256').update('isi laporan').digest('hex'),
        sizeBytes: 11,
        sourceMode: 'mock',
      });
      expect((await act.library()).artifacts).toEqual([artifact]);
      const { resultRefs } = await person.json<Job>('GET', `/runs/${runId}`);
      expect(resultRefs).toContainEqual({ type: 'artifact', artifactId: artifact.id });
    });

    it('has a preview for its owner, which counts and is deleted with it', async () => {
      const { person, act } = await prepare('x', 'x');
      const before = (await act.library()).storedBytes;
      const { artifact } = await createFile(person);
      expect((await act.library()).storedBytes).toBe(before + spaceOf(artifact, FILE_TEXT));
      const path = `/artifacts/${artifact.id}/preview`;
      const response = await person.send('GET', path);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(ArtifactPreviewSchema.parse(await response.json())).toEqual(previewOf(FILE_TEXT));
      await ok(act.remove(`/artifacts/${artifact.id}`));
      expect((await act.library()).storedBytes).toBe(before);
      expect(await refusalOf(await person.send('GET', path))).toEqual(NOT_FOUND);
    });

    it('is found again if the answer of the database was lost', async () => {
      const { person, act } = await prepare();
      server.breakNextCommit('artifact.ready', 'after');
      const { events, artifact } = await createFile(person);
      expect(events.map(({ kind }) => kind)).toEqual([
        'run.started',
        'artifact.ready',
        'text.delta',
        'usage.reported',
        'run.completed',
      ]);
      expect((await act.library()).artifacts).toEqual([artifact]);
    });

    it('is not stored if its event is not, and the other way round', async () => {
      const { person, act } = await prepare();
      server.breakNextCommit('artifact.ready', 'before');
      const { id } = await start(person, taskRequest('file isi'));
      const events = await person.events(id);
      expect(events.some(({ kind }) => kind === 'artifact.ready')).toBe(false);
      expect((await act.library()).artifacts).toEqual([]);
    });
  });

  it('sends every download as a file that no page shows and nothing keeps', async () => {
    const { person, fileId, act, projectId } = await prepare();
    const html: Uuid = randomUUID();
    const content = '<script>alert(1)</script>';
    await ok(act.upload(projectId, html, content, { name: "halaman'é.txt" }));
    const { artifact } = await createFile(person, 'isi');
    for (const [path, name, body] of [
      [`/files/${fileId}`, 'data.txt', 'Stok kopi menipis'],
      [`/files/${html}`, "halaman'é.txt", content],
      [`/artifacts/${artifact.id}`, 'laporan (uji).pdf', 'isi'],
    ] as const) {
      const response = await person.send('GET', `${path}/download`);
      const header = (key: string) => response.headers.get(key);
      const disposition = header('content-disposition') ?? '';
      expect(disposition.startsWith('attachment; ')).toBe(true);
      expect(decodeURIComponent(disposition.split("UTF-8''")[1] ?? '')).toBe(name);
      expect(header('x-content-type-options')).toBe('nosniff');
      expect(header('cache-control')).toBe('no-store');
      expect(header('content-type')).toBe('application/octet-stream');
      expect(header('content-security-policy')).toContain('sandbox');
      expect(await response.text()).toBe(body);
    }
  });

  it('exports everything with its content and leaves nothing after the account', async () => {
    const prepared = await prepare('tanda-catatan-ekspor', 'tanda-berkas-ekspor');
    const { person, act, projectId } = prepared;
    const { artifact } = await createFile(person, 'tanda-hasil-ekspor');
    const removed: Uuid = randomUUID();
    await ok(act.project(removed));
    await ok(act.remove(`/projects/${removed}`));
    await ok(act.consent(true, 1, { consentVersion: 'memory-2' }));
    const { projects, notes, memoryConsents, files, artifacts } = await act.library();
    const data = AccountExportSchema.parse(await person.json('GET', '/me/data'));
    expect(data).toMatchObject({ projects, notes, memoryConsents });
    expect(data.memoryConsents.map(({ consentVersion }) => consentVersion)).toEqual([
      'memory-1',
      'memory-2',
    ]);
    expect(data.files).toEqual([{ file: files[0], contentBase64: base64('tanda-berkas-ekspor') }]);
    expect(data.artifacts).toEqual([{ artifact, contentBase64: base64('tanda-hasil-ekspor') }]);
    expect(artifacts).toEqual([artifact]);

    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    const tables = ['projects', 'notes', 'files', 'artifacts', 'deleted_items', 'memory_consents'];
    for (const table of tables) {
      const { rowCount } = await owner.query(`SELECT FROM ${table} WHERE owner_id = $1`, [
        person.account.id,
      ]);
      expect([table, rowCount]).toEqual([table, 0]);
    }
    const dump = await server.dump();
    for (const planted of ['tanda-catatan-ekspor', 'tanda-berkas-ekspor', 'tanda-hasil-ekspor']) {
      expect(dump).not.toContain(planted);
      expect(dump).not.toContain(Buffer.from(planted).toString('hex'));
    }
    expect(dump).not.toContain(projectId);
    const { rows } = await owner.query('SELECT memory_revision FROM accounts WHERE id = $1', [
      person.account.id,
    ]);
    expect(rows).toEqual([{ memory_revision: 0 }]);
  });

  it('writes no name, text or content into the log', async () => {
    const planted = 'tanda-untuk-log';
    const prepared = await prepare(`kopi ${planted}`, `kopi ${planted}`);
    const { person, act, projectId } = prepared;
    await ok(act.project(randomUUID(), planted));
    await ok(act.upload(projectId, randomUUID(), planted, { name: `${planted}.csv` }));
    await act.upload(projectId, randomUUID(), planted, { name: `${planted}.exe` });
    await act.note(projectId, prepared.fileId, planted);
    await act.note(projectId, randomUUID(), planted, 7);
    await act.consent(true, 1, { consentVersion: planted });
    await person.send('GET', `/files/${planted}/download`);
    const { id } = await start(
      person,
      withProject(prepared, `echo kopi ${planted}`, { memoryRevision: 2 }),
    );
    await person.events(id);
    await createFile(person, planted);
    const log = server.log.join('\n');
    expect(log).toContain('/api/v1/projects/:id/files');
    expect(log).not.toContain(planted);
    expect(log).not.toContain(base64(planted));
    expect(log).not.toContain(projectId);
  });
});
