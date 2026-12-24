import http from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * A small stand-in for Ollama on this computer. The answers follow its public API description
 * and were written for this project. No model made them, and no Ollama was used.
 */

export const LOCAL_MODEL = 'contoh-lokal:1b';
export const SECOND_MODEL = 'contoh-lokal:2b';
export const ANSWER = ['Ini jawaban ', 'dari server ', 'tiruan. ☕'] as const;

export type FakeBehavior =
  | 'normal'
  | 'slow'
  /** Goes silent after the first text. */
  | 'silent'
  /** Accepts the prompt and never answers. */
  | 'no_answer'
  | 'rate_limited'
  | 'overloaded'
  | 'quota'
  | 'bad_request'
  | 'broken'
  /** The connection ends without a word after the first text. */
  | 'broken_later'
  /** Reports a failure after the first text. */
  | 'error_later'
  | 'not_json'
  | 'not_an_answer'
  | 'no_end'
  | 'no_text'
  | 'cut_off'
  | 'other_model'
  | 'remote_answer'
  | 'missing_usage'
  | 'impossible_usage'
  | 'redirect'
  | 'huge_line'
  | 'endless';

export interface FakeModel {
  readonly name: string;
  readonly tags?: object;
  readonly show?: object | null;
}

export interface FakeOllama {
  readonly baseUrl: string;
  /** Every request in order, with the parsed body. */
  readonly requests: readonly { readonly path: string; readonly body: unknown }[];
  behavior: FakeBehavior;
  models: readonly FakeModel[];
  /** Connections of answers that are not closed yet. */
  readonly openAnswers: number;
  /** Resolves when the client has closed the connection of an unfinished answer. */
  readonly closed: Promise<undefined>;
  close(): Promise<void>;
}

const showOf = ({ show }: FakeModel): object => ({
  capabilities: ['completion'],
  model_info: { 'general.architecture': 'contoh', 'contoh.context_length': 32_768 },
  ...show,
});

const later = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const readBody = async (request: http.IncomingMessage): Promise<unknown> => {
  const text = Buffer.concat(await Array.fromAsync(request as AsyncIterable<Buffer>)).toString();
  return text === '' ? undefined : JSON.parse(text);
};

export const startFakeOllama = async (): Promise<FakeOllama> => {
  const requests: { path: string; body: unknown }[] = [];
  const answers = new Set<http.ServerResponse>();
  const closed = Promise.withResolvers<undefined>();

  const answer = async (response: http.ServerResponse, model: string): Promise<void> => {
    const { behavior } = fake;
    const send = (value: unknown): void => {
      response.write(typeof value === 'string' ? value : `${JSON.stringify(value)}\n`);
    };
    const part = (content: string, extra: object = {}) => ({
      model,
      created_at: '2026-12-24T03:00:00Z',
      message: { role: 'assistant', content },
      done: false,
      ...extra,
    });
    const end = (extra: object = {}) =>
      part('', {
        done: true,
        done_reason: 'stop',
        total_duration: 5_000_000,
        prompt_eval_count: 11,
        eval_count: 7,
        ...extra,
      });
    const refuse = (status: number, headers: http.OutgoingHttpHeaders = {}): void => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify({ error: 'raw text of the server: Halo' }));
    };

    if (behavior === 'no_answer') return;
    if (behavior === 'rate_limited') {
      refuse(429);
      return;
    }
    if (behavior === 'overloaded') {
      refuse(503);
      return;
    }
    if (behavior === 'quota') {
      refuse(402);
      return;
    }
    if (behavior === 'bad_request') {
      refuse(400);
      return;
    }
    if (behavior === 'broken') {
      refuse(500);
      return;
    }
    if (behavior === 'redirect') {
      refuse(307, { location: `${fake.baseUrl}/elsewhere` });
      return;
    }

    response.writeHead(200, { 'content-type': 'application/x-ndjson' });
    if (behavior === 'no_text') {
      send(end());
      response.end();
      return;
    }
    if (behavior === 'huge_line') {
      send('x'.repeat(200_000));
      return;
    }
    while (behavior === 'endless' && !response.destroyed) {
      send(part('kata '.repeat(200)));
      await later(0);
    }
    const [first, ...others] = ANSWER;
    send(part(first, behavior === 'other_model' ? { model: SECOND_MODEL } : {}));
    if (behavior === 'silent') return;
    if (behavior === 'broken_later') {
      await later(20);
      response.destroy();
      return;
    }
    if (behavior === 'error_later') send({ error: 'raw text of the server: Halo' });
    if (behavior === 'not_json') send('{"model": \n');
    if (behavior === 'not_an_answer') send({ model, message: 'text', done: false });
    if (behavior === 'remote_answer') send(part('x', { remote_host: 'https://ollama.com:443' }));
    for (const text of others) {
      if (behavior === 'slow') await later(40);
      // Cut in the middle of a character, as a network may do.
      const line = Buffer.from(`${JSON.stringify(part(text))}\n`);
      response.write(line.subarray(0, -30));
      await later(1);
      response.write(line.subarray(-30));
    }
    if (behavior === 'missing_usage') {
      send(end({ prompt_eval_count: undefined, eval_count: undefined }));
    } else if (behavior === 'impossible_usage') send(end({ eval_count: -1 }));
    else if (behavior === 'cut_off') send(end({ done_reason: 'length' }));
    else if (behavior !== 'no_end') send(end());
    response.end();
  };

  const server = http.createServer((request, response) => {
    void (async () => {
      const path = request.url ?? '';
      const body = await readBody(request);
      requests.push({ path, body });
      const json = (value: unknown, status = 200): void => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      const name = String((body as { model?: unknown } | undefined)?.model);
      const model = fake.models.find((item) => item.name === name);
      if (path === '/api/tags') {
        json({
          models: fake.models.map((item) => ({ name: item.name, model: item.name, ...item.tags })),
        });
      } else if (path === '/api/show' && model && model.show !== null) json(showOf(model));
      else if (path === '/api/chat' && model) {
        answers.add(response);
        response.on('close', () => {
          answers.delete(response);
          if (!response.writableFinished) closed.resolve(undefined);
        });
        await answer(response, name);
      } else json({ error: 'not found' }, 404);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const fake: FakeOllama = {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    behavior: 'normal',
    models: [{ name: LOCAL_MODEL }, { name: SECOND_MODEL }],
    get openAnswers() {
      return answers.size;
    },
    closed: closed.promise,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return fake;
};
