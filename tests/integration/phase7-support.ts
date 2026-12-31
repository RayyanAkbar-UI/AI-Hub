import {
  EstimateSchema,
  JobSchema,
  LiveHeldListSchema,
  LiveStatusSchema,
  microIdr,
  type Job,
  type LiveApproval,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { convertBill, createPriceCheck } from '@ai-hub/providers/live';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLiveConnection } from '../../apps/api/src/live.ts';
import { approve, enterPrices, type RealSetup } from '../../apps/api/src/real-setup.ts';
import type { RealConnection } from '../../apps/api/src/real.ts';
import {
  createTestServer,
  taskRequest,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import {
  writePriceInputs,
  writeRealApproval,
  type Pool,
} from '../../packages/storage/src/index.ts';
import { openAsOwner } from './ledger-audit.ts';

/*
 * What the independent check of real calls needs (P7-08). The pretended provider, its answers, the
 * calculation of costs and the audit are written from ADR-027 and the public documentation. They
 * share no code with the product or with its own tests. Nothing here leaves this computer.
 */

export const pause = (milliseconds: number) =>
  new Promise<undefined>((resolve) => setTimeout(resolve, milliseconds, undefined));

export const MODEL = 'gpt-6-luna';
/** The day on which the official pages were read again. The recorded prices are old after 30 days. */
export const TODAY = new Date('2026-12-31T06:00:00.000Z');

/* The price, calculated separately ---------------------------------------------------------- */

/** US dollars for a million tokens, as read on 2026-12-31 (developers.openai.com, pricing.md). */
export const SHORT = { input: '0.10', cached: '0.01', w30: '0.125', w12: '0.25', output: '0.50' };
export const LONG = { input: '0.20', cached: '0.02', w30: '0.25', w12: '0.50', output: '0.75' };
export const LAST_SHORT_PROMPT = 272_000;
export const LONGEST_INPUT = 922_000;
export const MOST_OUTPUT = 1_500;

/** The digits of a plain number and how many of them stand after the point. */
const digits = (text: string): readonly [bigint, bigint] => {
  const [whole = '', places = ''] = text.split('.');
  return [BigInt(whole + places), 10n ** BigInt(places.length)];
};
const plus = (percent: string): readonly [bigint, bigint] => {
  const [top, bottom] = digits(percent);
  return [100n * bottom + top, 100n * bottom];
};

export interface Extra {
  readonly tax: string;
  readonly fee: string;
  readonly minimumFee: string;
  readonly purchase: string;
  readonly rate: string;
  readonly buffer: string;
}

/**
 * Whole micro-rupiah, rounded up once, for US dollars given as sums of `count` × `rate` ÷ `per`.
 * Only whole numbers of any length, so nothing is lost on the way.
 */
export const rupiahOf = (
  parts: readonly (readonly [count: number, usd: string, per: number])[],
  extra: Extra,
): bigint => {
  // One bottom for all parts: 10^24 is a multiple of everything that a price here can have.
  const common = 10n ** 24n;
  const usd = parts.reduce((sum, [count, text, per]) => {
    const [top, bottom] = digits(text);
    return sum + (BigInt(count) * top * common) / (bottom * BigInt(per));
  }, 0n);
  const [least, leastBottom] = digits(extra.minimumFee);
  const [bought, boughtBottom] = digits(extra.purchase);
  let fee = plus(extra.fee);
  const least_ = [bought * leastBottom + least * boughtBottom, bought * leastBottom] as const;
  if (least_[0] * fee[1] > fee[0] * least_[1]) fee = least_;
  const factors = [fee, plus(extra.tax), digits(extra.rate), plus(extra.buffer)];
  const top = factors.reduce((product, [value]) => product * value, usd * 1_000_000n);
  const bottom = factors.reduce((product, [, value]) => product * value, common);
  return top / bottom + (top % bottom > 0n ? 1n : 0n);
};

export const EXTRA: Extra = {
  tax: '11',
  fee: '0',
  minimumFee: '0',
  purchase: '5',
  rate: '20000',
  buffer: '5',
};
const million = 1_000_000;
/** The longest input at the highest rate of any kind, and the longest answer. */
export const highestOf = (extra: Extra = EXTRA, output = MOST_OUTPUT): bigint =>
  rupiahOf(
    [
      [LONGEST_INPUT, LONG.w12, million],
      [output, LONG.output, million],
    ],
    extra,
  );
export const HIGHEST = microIdr(Number(highestOf()));

const source = { url: 'https://example.com/invented', readOn: '2026-12-30', wording: 'Invented' };
export const inputsOf = (extra: Extra = EXTRA) => ({
  tax: { percent: extra.tax, source },
  purchaseFee: { percent: extra.fee, minimumUsd: extra.minimumFee, source },
  exchangeRate: { idrPerUsd: extra.rate, bufferPercent: extra.buffer, source },
  purchaseUsd: extra.purchase,
});

/* The pretended provider -------------------------------------------------------------------- */

export const ANSWER = 'Pasar buka pukul enam pagi.';

export interface Tokens {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
  readonly reasoning?: number;
}
export const TOKENS: Tokens = { input: 90, cached: 30, output: 25 };
/** What a short prompt with these tokens costs. */
export const costOf = ({ input, cached, output }: Tokens, extra: Extra = EXTRA) =>
  microIdr(
    Number(
      rupiahOf(
        [
          [input - cached, SHORT.input, million],
          [cached, SHORT.cached, million],
          [output, SHORT.output, million],
        ],
        extra,
      ),
    ),
  );

const line = (event: object) => `data: ${JSON.stringify(event)}\n\n`;
/** The events of an answer in the documented form, in three parts: begin, text, end. */
export const answerParts = (
  { input, cached, output, reasoning = 0 }: Tokens = TOKENS,
  changes: Readonly<Record<string, unknown>> = {},
): readonly [string, string, string] => {
  const response = {
    id: 'resp_qa',
    object: 'response',
    model: MODEL,
    status: 'completed',
    service_tier: 'default',
    output: [
      {
        type: 'message',
        id: 'm',
        role: 'assistant',
        content: [{ type: 'output_text', text: ANSWER }],
      },
    ],
    usage: {
      input_tokens: input,
      input_tokens_details: {
        cached_tokens: cached,
        cache_write_tokens: 0,
        cache_write_tokens_details: { ttl_30m_tokens: 0, ttl_12h_tokens: 0 },
      },
      output_tokens: output,
      output_tokens_details: { reasoning_tokens: reasoning },
      total_tokens: input + output,
    },
    ...changes,
  };
  return [
    line({
      type: 'response.created',
      sequence_number: 0,
      response: { ...response, status: 'in_progress', output: [], usage: null },
    }) +
      line({
        type: 'response.output_item.added',
        sequence_number: 1,
        output_index: 0,
        item: { type: 'message' },
      }),
    line({
      type: 'response.output_text.delta',
      sequence_number: 2,
      output_index: 0,
      content_index: 0,
      item_id: 'm',
      delta: ANSWER,
    }),
    line({ type: `response.${response.status}`, sequence_number: 3, response }),
  ];
};

export type Behaviour = (response: ServerResponse) => void;
const begin = (response: ServerResponse) =>
  response.writeHead(200, { 'content-type': 'text/event-stream' });
export const answers =
  (...args: Parameters<typeof answerParts>): Behaviour =>
  (response) => {
    begin(response).end(answerParts(...args).join(''));
  };
/** Takes the question and never says anything. */
export const staysSilent: Behaviour = () => undefined;
export const stopsHalfway: Behaviour = (response) => {
  const [first, text] = answerParts();
  begin(response).write(first + text);
};
/** The answer is complete, and the connection stays open. */
export const neverCloses: Behaviour = (response) => {
  begin(response).write(answerParts().join(''));
};

export interface Provider {
  readonly target: { readonly host: '127.0.0.1'; readonly port: number; readonly ca: string };
  behaviour: Behaviour;
  /** Every connection, also one that never became a request. */
  readonly connections: () => number;
  /** Every request, counted when its first line arrives. */
  readonly questions: { readonly key: string | undefined; body: string }[];
  readonly open: () => number;
  readonly stop: () => Promise<void>;
}

export const startProvider = async (): Promise<Provider> => {
  const folder = mkdtempSync(join(tmpdir(), 'ai-hub-qa7-'));
  const at = (name: string) => join(folder, name);
  const openssl = (command: string, ...more: string[]) =>
    execFileSync('openssl', [...command.split(' '), ...more], { cwd: folder, stdio: 'ignore' });
  writeFileSync(at('name'), 'subjectAltName=DNS:api.openai.com');
  openssl('req -x509 -newkey rsa:2048 -nodes -days 1 -keyout ca.key -out ca.pem -subj', '/CN=QA');
  openssl('req -newkey rsa:2048 -nodes -keyout own.key -out own.csr -subj', '/CN=QA provider');
  openssl(
    'x509 -req -days 1 -in own.csr -CA ca.pem -CAkey ca.key -CAcreateserial -extfile name -out own.pem',
  );
  const [key, cert, ca] = ['own.key', 'own.pem', 'ca.pem'].map((name) =>
    readFileSync(at(name), 'utf8'),
  );
  rmSync(folder, { recursive: true });
  let connections = 0;
  const open = new Set<Socket>();
  const questions: Provider['questions'] = [];
  const server = createTlsServer({ key, cert }, (request, response) => {
    const question = { key: request.headers.authorization, body: '' };
    questions.push(question);
    request.on('data', (data: Buffer) => (question.body += data.toString()));
    request.on('end', () => {
      provider.behaviour(response);
    });
    response.on('error', () => undefined);
  });
  server.on('connection', (socket: Socket) => {
    connections += 1;
    open.add(socket);
    socket.on('error', () => undefined).on('close', () => open.delete(socket));
  });
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const provider: Provider = {
    target: { host: '127.0.0.1', port: (server.address() as AddressInfo).port, ca: ca ?? '' },
    behaviour: answers(),
    connections: () => connections,
    questions,
    open: () => open.size,
    stop: async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      for (const socket of open) socket.destroy();
      await closed;
    },
  };
  return provider;
};

/* A way to the database that can stand still -------------------------------------------------- */

export type Moment = 'before the commit' | 'after the commit';
export interface Gate {
  readonly port: number;
  to: number;
  /** Stands still at the next commit after a statement with this text. Resolves when it does. */
  readonly holdAt: (text: string, moment: Moment) => Promise<undefined>;
  readonly stop: () => void;
}

/**
 * For the server that a test kills. Whatever stands still is lost with it: before the commit, the
 * database undoes the transaction, and after it, it is stored although the server never heard so.
 */
export const startGate = async (): Promise<Gate> => {
  const sockets = new Set<Socket>();
  let wanted: { text: string; moment: Moment; reached: () => void } | undefined;
  const server = createServer((client) => {
    const database = connect(gate.to, '127.0.0.1');
    let found: typeof wanted;
    let isStanding = false;
    let isCommitting = false;
    const cut = () => {
      client.destroy();
      database.destroy();
    };
    for (const socket of [client, database]) {
      sockets.add(socket);
      socket.on('error', cut).on('close', cut);
    }
    client.on('data', (data) => {
      if (isStanding) return;
      if (wanted && data.includes(wanted.text)) {
        found = wanted;
        wanted = undefined;
      }
      if (found && data.includes('COMMIT')) {
        if (found.moment === 'before the commit') {
          isStanding = true;
          found.reached();
          return;
        }
        isCommitting = true;
      }
      database.write(data);
    });
    database.on('data', (data) => {
      if (isCommitting && found) {
        isStanding = true;
        found.reached();
      }
      if (!isStanding) client.write(data);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const gate: Gate = {
    port: (server.address() as AddressInfo).port,
    to: 0,
    holdAt: (text, moment) => {
      const reached = Promise.withResolvers<undefined>();
      wanted = { text, moment, reached: () => reached.resolve(undefined) };
      return reached.promise;
    },
    stop: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
  return gate;
};

/** The transactions of ADR-027, by a statement that only each of them has. */
export const STEP = {
  reserve: 'INSERT INTO real_reservations',
  mark: 'SET sent_at = ',
  settle: "SET status = 'settled'",
} as const;

/* An audit of real money from the entries alone ------------------------------------------------ */

/** What does not add up, from the entries and the calls alone. It uses no function of the product. */
export const auditReal = async (owner: Pool): Promise<readonly string[]> => {
  const { rows } = await owner.query<{ problem: string }>(`
    SELECT 'totals ' || t.approval_id AS problem FROM real_totals t
      LEFT JOIN real_entries e USING (approval_id)
      GROUP BY t.approval_id, t.calls, t.reserved, t.settled
      HAVING t.settled <> coalesce(sum(e.amount) FILTER (WHERE e.type = 'settle'), 0)
        OR t.calls <> count(*) FILTER (WHERE e.type = 'send')
        OR t.reserved <> coalesce(sum(CASE WHEN e.type IN ('reserve', 'excess') THEN e.amount
             ELSE -e.amount END), 0)
    UNION ALL
    SELECT 'held or active ' || t.approval_id FROM real_totals t
      LEFT JOIN real_reservations r ON r.approval_id = t.approval_id
        AND r.status IN ('active', 'unresolved')
      GROUP BY t.approval_id, t.reserved HAVING t.reserved <> coalesce(sum(r.amount), 0)
    UNION ALL
    SELECT 'marked and free ' || id FROM real_reservations
      WHERE status = 'released' AND sent_at IS NOT NULL
    UNION ALL
    SELECT 'open twice' FROM real_reservations WHERE status = 'active' HAVING count(*) > 1
    UNION ALL
    SELECT 'run and money ' || r.id FROM real_reservations r JOIN runs ON runs.id = r.run_id
      WHERE (r.status = 'active') <> (runs.finished_at IS NULL)
        OR (r.status = 'unresolved') AND runs.error_code IS DISTINCT FROM 'UNKNOWN_USAGE'`);
  return rows.map(({ problem }) => problem);
};

/** Every row of each table that is not about real money, runs or the checks of the server, as text. */
export const simulatedMoney = async (owner: Pool): Promise<string> => {
  const { rows: tables } = await owner.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'
     AND tablename NOT LIKE 'real\\_%'
     AND tablename NOT IN ('runs', 'run_events', 'request_ids', 'audit_events', 'service_state',
       'reconciliations')
     ORDER BY 1`,
  );
  const parts: string[] = [];
  for (const { name } of tables) {
    const { rows } = await owner.query<{ row: string }>(
      `SELECT t::text AS row FROM ${name} AS t ORDER BY 1`,
    );
    parts.push(name, ...rows.map(({ row }) => row));
  }
  return parts.join('\n');
};

/* The stage ----------------------------------------------------------------------------------- */

export const QUESTION = 'Rahasia QA 5517: kapan pasar buka?';

export interface Stage {
  readonly server: TestServer;
  readonly owner: Pool;
  readonly provider: Provider;
  readonly gate: Gate;
  readonly person: Person;
  readonly key: string;
  readonly keyFile: string;
  readonly writeKey: (text?: string) => void;
  readonly enter: (inputs: unknown) => Promise<void>;
  readonly approve: (changes?: Partial<LiveApproval & { ownerId: Uuid }>) => Promise<Uuid>;
  readonly question: (changes?: Partial<TaskRequest>) => TaskRequest;
  readonly prepare: (request?: TaskRequest) => Promise<object>;
  readonly ask: () => Promise<Job>;
  /** Waits for the end of the run. */
  readonly ended: (job: Job) => Promise<Job>;
  readonly status: () => Promise<ReturnType<typeof LiveStatusSchema.parse>>;
  readonly held: () => Promise<ReturnType<typeof LiveHeldListSchema.parse>['reservations']>;
  /** One computer reaches the limits of its attempts quickly. */
  readonly clearLimits: () => Promise<unknown>;
  readonly stop: () => Promise<void>;
}

export const createStage = async (
  /** Used in place of the connection of the product. */
  connection?: RealConnection,
  /** The built page, for a check in a browser. */
  pageDirectory?: string,
): Promise<Stage> => {
  const folder = mkdtempSync(join(tmpdir(), 'ai-hub-qa7-key-'));
  const keyFile = join(folder, 'key');
  const key = `qa7-${randomBytes(30).toString('hex')}`;
  const writeKey = (text = key) => {
    rmSync(keyFile, { force: true });
    writeFileSync(keyFile, text, { mode: 0o600 });
  };
  writeKey();
  const provider = await startProvider();
  const gate = await startGate();
  const separateEnv: Record<string, string> = {
    AI_HUB_LIVE_ENABLED: 'true',
    AI_HUB_LIVE_KEY_FILE: keyFile,
    TEST_REHEARSAL: JSON.stringify({ target: provider.target, now: TODAY.toISOString() }),
  };
  const real =
    connection ??
    createLiveConnection({ keyFile }, { pretended: provider.target, now: () => TODAY });
  if (!real) throw new Error('There is no connection');
  const server = await createTestServer({
    real,
    maintenanceMs: 100,
    separateEnv,
    ...(pageDirectory !== undefined && { pageDirectory }),
  });
  // The server that is killed reaches the database only through the gate.
  const url = new URL(server.env['AI_HUB_APP_DATABASE_URL'] ?? '');
  gate.to = Number(url.port);
  url.port = String(gate.port);
  separateEnv['AI_HUB_APP_DATABASE_URL'] = url.href;
  const owner = openAsOwner(server.cluster.ownerUrl);
  const person = await server.addPerson(1_000);
  const clearLimits = () => owner.query('DELETE FROM auth.rate_limits');

  const question = (changes: Partial<TaskRequest> = {}): TaskRequest =>
    taskRequest(QUESTION, {
      mode: 'live',
      modelId: MODEL,
      maxOutputTokens: MOST_OUTPUT,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: HIGHEST },
      ...changes,
    });
  const prepare = async (request = question()) => {
    const { epoch } = person.account;
    const { estimateId } = EstimateSchema.parse(
      await person.json('POST', '/real/estimates', { request, epoch }),
    );
    return { request, estimateId, epoch };
  };
  return {
    server,
    owner,
    provider,
    gate,
    person,
    key,
    keyFile,
    writeKey,
    clearLimits,
    enter: (inputs) => writePriceInputs(owner, 'openai', { id: randomUUID(), inputs }),
    approve: async (changes = {}) => {
      const approval = {
        id: randomUUID(),
        ownerId: person.account.id,
        provider: 'openai',
        modelId: MODEL,
        limitMicroIdr: microIdr(HIGHEST * 5),
        maxCalls: 20,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        ...changes,
      } as const;
      await writeRealApproval(owner, approval, HIGHEST);
      return approval.id;
    },
    question,
    prepare,
    ask: async () => JobSchema.parse(await person.json('POST', '/real/runs', await prepare())),
    ended: async ({ id }) => {
      await person.events(id);
      return JobSchema.parse(await person.json('GET', `/runs/${id}`));
    },
    status: async () => LiveStatusSchema.parse(await server.admin.json('GET', '/real')),
    held: async () =>
      LiveHeldListSchema.parse(await server.admin.json('GET', '/real/held')).reservations,
    stop: async () => {
      await owner.end();
      await server.stop();
      gate.stop();
      await provider.stop();
      rmSync(folder, { recursive: true, force: true });
    },
  };
};

/** Enters the prices and writes an approval with the functions of the commands, as a person does it. */
export const approveAtServer = async (
  { owner }: Pick<Stage, 'owner'>,
  who: Person,
  amount = '40000',
): Promise<void> => {
  const setup: RealSetup = {
    owner,
    print: () => undefined,
    ask: async (question) => (question.includes('SAVE') ? 'SAVE' : 'APPROVE'),
    highestCostOf: (name, inputs, modelId, output) =>
      createPriceCheck(name, inputs, () => TODAY).highestCostOf(modelId, output),
    convertBill,
  };
  const day = (offset: number): string =>
    new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  await enterPrices(setup, 'openai', inputsOf());
  const isStored = await approve(setup, {
    provider: 'openai',
    model: MODEL,
    account: who.account.id,
    amount,
    calls: '20',
    firstDay: day(0),
    lastDay: day(6),
  });
  if (!isStored) throw new Error('The approval was not stored');
};
