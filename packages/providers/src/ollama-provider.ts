import {
  AiHubError,
  ModelDescriptorSchema,
  type ErrorCode,
  type Locale,
  type ModelDescriptor,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import http from 'node:http';
import { LOCAL_ANSWER_PRICE } from './prices.ts';
import { createEvents, createFail, type ModelCall, type ModelProvider } from './provider.ts';

/*
 * Talks to an Ollama that the person has installed. Only for Node, never for a browser.
 * Nothing in the app creates this adapter while local mode is not approved. See ADR-012.
 */

export interface OllamaLimits {
  /** For each question about models. */
  readonly metadataMs: number;
  /** For the whole list. Models that were not reached in time are listed as not verified. */
  readonly listMs: number;
  /** The longest silence while an answer is on its way. Loading the model counts too. */
  readonly silenceMs: number;
  readonly answerMs: number;
  readonly metadataBytes: number;
  readonly answerBytes: number;
  readonly lineBytes: number;
  /** Asked of Ollama for every answer, because its own default depends on the computer. */
  readonly contextTokens: number;
  readonly outputTokens: number;
}

export const OLLAMA_LIMITS: OllamaLimits = {
  metadataMs: 10_000,
  listMs: 30_000,
  silenceMs: 120_000,
  answerMs: 10 * 60_000,
  metadataBytes: 4 * 1024 * 1024,
  answerBytes: 16 * 1024 * 1024,
  lineBytes: 1024 * 1024,
  contextTokens: 8_192,
  outputTokens: 1_024,
};

export interface OllamaProviderOptions {
  /** `http://`, a loopback address as numbers, and a port. */
  readonly baseUrl?: string;
  readonly limits?: Partial<OllamaLimits>;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
}

/** What Ollama's template adds around the messages, generously. */
const TEMPLATE_TOKENS = 256;

const LANGUAGE_NAMES: Readonly<Record<Locale, string>> = { id: 'Indonesian', en: 'English' };

/**
 * Names are refused, `localhost` too, because looking one up could lead to another computer.
 * The URL parser has already turned every spelling of an address into this one.
 */
const parseBaseUrl = (baseUrl: string): { readonly host: string; readonly port: number } => {
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (
    url?.protocol !== 'http:' ||
    !/^(?:127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname) ||
    url.href !== `${url.origin}/`
  ) {
    // The value is not repeated, because it could hold a password.
    throw new TypeError('Ollama must be at http:// and a loopback address, without a path');
  }
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) };
};

type Json = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** Ollama sends the prompt for these to its own servers, so they are not local. */
const isCloudModel = (model: Json): boolean =>
  Boolean(model.remote_host) ||
  Boolean(model.remote_model) ||
  /[:-]cloud$/i.test(String(model.name)) ||
  /[:-]cloud$/i.test(String(model.model));

const STATUS_CODES: Readonly<
  Record<number, readonly [ErrorCode, humanMessage: string, retryable: boolean]>
> = {
  401: ['CAPABILITY_UNAVAILABLE', 'Ollama asks for an account, so the model is not local', false],
  402: ['QUOTA_EXCEEDED', 'Ollama asks for a payment, so the model is not local', false],
  403: ['CAPABILITY_UNAVAILABLE', 'Ollama does not allow this model', false],
  404: ['CAPABILITY_UNAVAILABLE', 'Ollama does not have this model', false],
  429: ['RATE_LIMITED', 'Ollama has too many requests', true],
  503: ['RATE_LIMITED', 'Ollama has too many requests', true],
};

export const createOllamaProvider = (options: OllamaProviderOptions = {}): ModelProvider => {
  const target = parseBaseUrl(options.baseUrl ?? 'http://127.0.0.1:11434');
  const limits: OllamaLimits = { ...OLLAMA_LIMITS, ...options.limits };
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  // Its own agent, because the global one can be set to use a proxy.
  const agent = new http.Agent({ keepAlive: false });

  const fail = createFail(newId);
  const invalid = (what: string): AiHubError =>
    fail('PROVIDER_INVALID_RESPONSE', `Ollama sent ${what}`, true);
  const unsupported = async (): Promise<never> => {
    throw fail('CAPABILITY_UNAVAILABLE', 'The Ollama adapter only lists models and streams');
  };

  /**
   * One request. Yields the body in pieces, and always closes the connection at the end, also
   * if the caller stops reading. Redirects are answers like any other here, and refused.
   */
  async function* send(
    path: '/api/tags' | '/api/show' | '/api/chat',
    body: Json | undefined,
    signal: AbortSignal,
    limit: { readonly silenceMs: number; readonly totalMs: number; readonly bytes: number },
  ): AsyncGenerator<Buffer, void> {
    const late = new AbortController();
    const total = setTimeout(() => late.abort(), limit.totalMs);
    const inTime = async <T>(step: Promise<T>): Promise<T> => {
      const silence = setTimeout(() => late.abort(), limit.silenceMs);
      try {
        return await step;
      } finally {
        clearTimeout(silence);
      }
    };
    const content = body && JSON.stringify(body);
    const request = http.request({
      ...target,
      path,
      agent,
      method: content === undefined ? 'GET' : 'POST',
      headers: {
        accept: 'application/json, application/x-ndjson',
        ...(content !== undefined && {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(content),
        }),
      },
      signal: AbortSignal.any([signal, late.signal]),
    });
    // A failure after the answer has begun reaches the reader below. This keeps it from
    // ending the process when nobody is reading.
    request.on('error', () => undefined);
    let hasAnswered = false;
    try {
      const response = await inTime(
        new Promise<http.IncomingMessage>((resolve, reject) => {
          request.once('response', resolve);
          request.once('error', reject);
          request.end(content);
        }),
      );
      hasAnswered = true;
      const status = response.statusCode ?? 0;
      if (status !== 200) {
        // Its text could repeat the prompt or a path, so it is never read.
        const known = STATUS_CODES[status];
        if (known) throw fail(...known);
        if (status < 400) throw invalid('a redirect or another unexpected status');
        throw fail('PROVIDER_FAILED', `Ollama answered with status ${status}`, true);
      }
      const pieces = response[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
      let size = 0;
      for (;;) {
        const next = await inTime(pieces.next());
        if (next.done) return;
        size += next.value.length;
        if (size > limit.bytes) throw invalid('more than the allowed size');
        yield next.value;
      }
    } catch (error) {
      if (error instanceof AiHubError || signal.aborted) throw error;
      if (late.signal.aborted) throw fail('PROVIDER_TIMEOUT', 'Ollama took too long', true);
      if (!hasAnswered && (error as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
        throw fail('CAPABILITY_UNAVAILABLE', 'Ollama is not installed or not running', true);
      }
      throw fail('PROVIDER_FAILED', 'The connection to Ollama broke off', true);
    } finally {
      clearTimeout(total);
      request.destroy();
    }
  }

  const parseObject = (bytes: Uint8Array): Json => {
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw invalid('something that is not JSON');
    }
    if (!isObject(value)) throw invalid('something that is not an object');
    return value;
  };

  const readObject = async (
    path: '/api/tags' | '/api/show',
    body: Json | undefined,
    signal: AbortSignal,
  ): Promise<Json> => {
    const limit = {
      silenceMs: limits.metadataMs,
      totalMs: limits.metadataMs,
      bytes: limits.metadataBytes,
    };
    return parseObject(Buffer.concat(await Array.fromAsync(send(path, body, signal, limit))));
  };

  const readInstalled = async (signal: AbortSignal): Promise<readonly Json[]> => {
    const { models } = await readObject('/api/tags', undefined, signal);
    if (!Array.isArray(models) || !models.every(isObject)) throw invalid('no list of models');
    if (models.some(({ name }) => typeof name !== 'string' || !/^[\w./:@-]{1,200}$/.test(name))) {
      throw invalid('a model without a usable name');
    }
    return models;
  };

  /** Returns nothing for a model that cannot chat, for example one that only makes embeddings. */
  const describe = async (
    installed: Json,
    signal: AbortSignal,
  ): Promise<ModelDescriptor | undefined> => {
    const name = String(installed.name);
    const build = (
      reason: ModelDescriptor['unavailableReason'],
      context = limits.contextTokens,
    ): ModelDescriptor =>
      ModelDescriptorSchema.parse({
        id: name,
        provider: 'Ollama',
        displayName: name.length > 100 ? `${name.slice(0, 99)}…` : name,
        mode: 'local',
        // Only what this adapter passes on. Ollama may be able to do more.
        capabilities: ['text'],
        contextLimitTokens: context,
        maxOutputTokens: Math.min(limits.outputTokens, Math.ceil(context / 4)),
        priceVersion: LOCAL_ANSWER_PRICE.priceVersion,
        enabled: reason === null,
        unavailableReason: reason,
      });
    if (isCloudModel(installed)) return build('not_authorized');

    let shown: Json;
    try {
      shown = await readObject('/api/show', { model: name }, signal);
    } catch {
      return build('not_verified');
    }
    if (isCloudModel({ ...shown, name })) return build('not_authorized');
    const { capabilities, model_info: info } = shown;
    if (!Array.isArray(capabilities) || !isObject(info)) return build('not_verified');
    if (!capabilities.includes('completion')) return undefined;
    const context = info[`${String(info['general.architecture'])}.context_length`];
    if (!isCount(context) || context === 0) return build('not_verified');
    return build(null, Math.min(context, limits.contextTokens));
  };

  const listModels = async (): Promise<readonly ModelDescriptor[]> => {
    const signal = AbortSignal.timeout(limits.listMs);
    const models: ModelDescriptor[] = [];
    // One at a time, because the person's computer does the work.
    for (const installed of await readInstalled(signal)) {
      const model = await describe(installed, signal);
      if (model) models.push(model);
    }
    return models;
  };

  /** Looks again right before the prompt is sent, because the list may be old. */
  const requireLocal = async (id: string, signal: AbortSignal): Promise<ModelDescriptor> => {
    const installed = (await readInstalled(signal)).find(({ name }) => name === id);
    if (!installed) throw fail('CAPABILITY_UNAVAILABLE', 'Ollama does not have this model');
    const model = await describe(installed, signal);
    if (!model?.enabled) throw fail('CAPABILITY_UNAVAILABLE', 'This model cannot be used');
    return model;
  };

  /** Refuses what the model would otherwise miss without anyone noticing. */
  const requireSupported = (request: TaskRequest): void => {
    if (request.mode !== 'local') throw fail('MODE_DISABLED', 'Ollama only answers in local mode');
    if (request.taskType !== 'ask' && request.taskType !== 'compare') {
      throw fail('CAPABILITY_UNAVAILABLE', 'Ollama only answers questions');
    }
    if (request.attachmentIds.length > 0) {
      throw fail('CAPABILITY_UNAVAILABLE', 'The Ollama adapter cannot read files');
    }
    if (request.memoryScope !== 'none') {
      throw fail('CAPABILITY_UNAVAILABLE', 'The Ollama adapter gets no earlier messages');
    }
  };

  /** Until it can hand over the answer of another model or instructions as what they are. */
  const requireNothingElse = (call: ModelCall | undefined): void => {
    if (call?.instruction !== undefined) {
      throw fail('CAPABILITY_UNAVAILABLE', 'The Ollama adapter cannot follow instructions yet');
    }
    if (call?.stage || call?.earlier?.length) {
      throw fail('CAPABILITY_UNAVAILABLE', 'The Ollama adapter cannot work on another answer');
    }
  };

  const messagesFor = ({ prompt, language }: TaskRequest, call: ModelCall | undefined) => {
    const locale =
      call?.locale ??
      (language.responseLanguage === 'auto' ? undefined : language.responseLanguage);
    const user = { role: 'user', content: prompt };
    if (!locale) return [user];
    const content = `Answer in ${LANGUAGE_NAMES[locale]}, unless the user asks for another language.`;
    return [{ role: 'system', content }, user];
  };

  /** Ollama silently drops the start of a prompt that does not fit. A token has at least a byte. */
  const requireSpace = (
    messages: readonly { readonly content: string }[],
    { maxOutputTokens }: TaskRequest,
    model: ModelDescriptor,
  ): void => {
    if (maxOutputTokens > model.maxOutputTokens) {
      throw fail('INVALID_INPUT', 'The output limit is above the limit of the model');
    }
    const bytes = messages.reduce((sum, { content }) => sum + Buffer.byteLength(content), 0);
    if (bytes + TEMPLATE_TOKENS + maxOutputTokens > model.contextLimitTokens) {
      throw fail('INVALID_INPUT', 'The prompt is too long for this model');
    }
  };

  async function* readLines(pieces: AsyncIterable<Buffer>): AsyncGenerator<Json> {
    let rest = Buffer.alloc(0);
    for await (const piece of pieces) {
      rest = Buffer.concat([rest, piece]);
      for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
        const line = rest.subarray(0, end);
        rest = rest.subarray(end + 1);
        if (line.length > limits.lineBytes) throw invalid('a line above the allowed size');
        if (line.length > 0) yield parseObject(line);
      }
      if (rest.length > limits.lineBytes) throw invalid('a line above the allowed size');
    }
    if (rest.length > 0) yield parseObject(rest);
  }

  async function* stream(
    request: TaskRequest,
    signal: AbortSignal,
    call?: ModelCall,
  ): AsyncGenerator<RunEvent> {
    const event = createEvents(newId(), now);
    const messageId = newId();
    // A function, because the signal can change between two looks at it.
    const isStopped = (): boolean => signal.aborted;
    if (isStopped()) return;
    yield event('run.started', { modelId: request.modelId, mode: 'local' });
    try {
      requireSupported(request);
      requireNothingElse(call);
      const model = await requireLocal(request.modelId, signal);
      const messages = messagesFor(request, call);
      requireSpace(messages, request, model);
      const body = {
        model: model.id,
        messages,
        stream: true,
        // Thoughts would use up the output limit without being shown.
        think: false,
        options: { num_ctx: model.contextLimitTokens, num_predict: request.maxOutputTokens },
      };
      const { silenceMs, answerMs: totalMs, answerBytes: bytes } = limits;
      const pieces = send('/api/chat', body, signal, { silenceMs, totalMs, bytes });
      let hasText = false;
      let last: Json | undefined;
      for await (const line of readLines(pieces)) {
        if (isStopped()) return;
        if (line.error !== undefined)
          throw fail('PROVIDER_FAILED', 'Ollama reported a failure', true);
        if (line.model !== model.id || line.remote_host || line.remote_model) {
          throw invalid('an answer of another model');
        }
        const { message, done } = line;
        if (
          !isObject(message) ||
          typeof message.content !== 'string' ||
          typeof done !== 'boolean'
        ) {
          throw invalid('something that is not part of an answer');
        }
        // Its thoughts, in `message.thinking`, are neither shown nor kept.
        if (message.content !== '') {
          hasText = true;
          yield event('text.delta', { messageId, text: message.content });
        }
        if (!done) continue;
        last = line;
        break;
      }
      // The connection and its timers are gone by now, whether or not the caller reads on.
      if (!last) throw invalid('an answer without an end');
      if (!hasText) throw invalid('an answer without text');
      if (last.done_reason === 'length') {
        // No event can say yet that an answer was cut off. Until then it must not look complete.
        throw fail('PROVIDER_FAILED', 'The answer reached the output limit', true);
      }
      const { prompt_eval_count: input = null, eval_count: output = null } = last;
      if (![input, output].every((count) => count === null || isCount(count))) {
        throw invalid('an impossible number of tokens');
      }
      yield event('usage.reported', {
        usage: {
          providerRequestId: null,
          reportedAt: now().toISOString(),
          // Null if Ollama does not say. The price is known either way, because it is zero.
          inputTokens: input as number | null,
          outputTokens: output as number | null,
          reasoningTokens: null,
          cachedInputTokens: null,
          toolCharge: null,
          totalCharge: LOCAL_ANSWER_PRICE.charge,
          priceVersion: LOCAL_ANSWER_PRICE.priceVersion,
          status: 'confirmed',
        },
      });
      yield event('run.completed', { messageId });
    } catch (error) {
      if (isStopped()) return;
      const known =
        error instanceof AiHubError
          ? error
          : fail('PROVIDER_FAILED', 'The Ollama adapter failed unexpectedly', true);
      yield event('run.failed', { error: known.data });
    }
  }

  return {
    listModels,
    stream,
    estimate: unsupported,
    startJob: unsupported,
    pollJob: unsupported,
    cancelJob: unsupported,
    getUsage: unsupported,
  };
};
