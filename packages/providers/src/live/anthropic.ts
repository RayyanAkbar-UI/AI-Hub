import type { TokenUsage } from './cost.ts';
import {
  createLiveProvider,
  type AnswerReader,
  type CallEnd,
  type LiveProviderOptions,
  type Protocol,
} from './live-provider.ts';
import { hasOtherAmounts, isCount, objectAt, requestIdOf, textAt, unreadable } from './reading.ts';
import { isObject, type StreamData } from './sse.ts';

/*
 * The Messages API of Anthropic, as its documentation described it on 2026-12-27:
 * https://platform.claude.com/docs/en/build-with-claude/streaming
 * https://platform.claude.com/docs/en/build-with-claude/thinking/pricing
 */

const KNOWN = [
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'cache_creation',
  'output_tokens_details',
  'service_tier',
  'inference_geo',
  'speed',
] as const;

/** `input_tokens` leaves out what was read from the cache, and `output_tokens` has the thinking. */
const readUsage = (value: StreamData): TokenUsage | null => {
  const { input_tokens: input, output_tokens: output } = value;
  const cachedInput = value['cache_read_input_tokens'] ?? 0;
  const details = value['output_tokens_details'] ?? {};
  if (!isObject(details)) return null;
  const reasoning = details['thinking_tokens'] ?? 0;
  if (!isCount(input) || !isCount(output) || !isCount(cachedInput) || !isCount(reasoning)) {
    return null;
  }
  // The adapter asks for no write to a cache, and for the standard way of processing.
  const isStandard =
    !hasOtherAmounts({ writes: value['cache_creation_input_tokens'] }, []) &&
    !hasOtherAmounts({ writes: value['cache_creation'] }, []) &&
    [undefined, null, 'standard'].includes(value['service_tier'] as string) &&
    [undefined, null, 'standard'].includes(value['speed'] as string) &&
    [undefined, null, 'global'].includes(value['inference_geo'] as string);
  if (!isStandard || hasOtherAmounts(value, KNOWN)) return null;
  if (hasOtherAmounts(details, ['thinking_tokens'])) return null;
  return { input, cachedInput, cacheWrites: {}, output, reasoning, other: {} };
};

/** Only text and thinking were asked for. Everything else would be a tool or another model. */
const BLOCKS: readonly unknown[] = ['text', 'thinking', 'redacted_thinking'];

const FINISH: Readonly<Record<string, CallEnd['finish']>> = {
  end_turn: 'complete',
  max_tokens: 'output_limit',
  model_context_window_exceeded: 'output_limit',
  refusal: 'refused',
};

const createReader = (modelId: string): AnswerReader => {
  let end: CallEnd | null = null;
  let id: string | null = null;
  let hasStarted = false;
  /** The block that is open, with its number. */
  let open: { readonly index: unknown; readonly type: unknown } | null = null;
  let blocks = 0;
  let usage: StreamData = {};
  let stopReason: unknown = null;

  const start = (event: StreamData): void => {
    if (hasStarted) unreadable('A second start');
    const message = objectAt(event, 'message');
    if (message['model'] !== modelId) unreadable('Another model');
    hasStarted = true;
    id = requestIdOf(message['id']);
    usage = objectAt(message, 'usage');
  };

  /** The numbers of a later report are totals, so they replace the earlier ones and never shrink. */
  const update = (event: StreamData): void => {
    const next = objectAt(event, 'usage');
    if (next['output_tokens'] === undefined) unreadable('A report without output');
    for (const [name, value] of Object.entries(next)) {
      const before = usage[name];
      if (isCount(before) && (!isCount(value) || value < before)) unreadable('A smaller total');
      // Without a tool, the input cannot grow while the model writes.
      if (name === 'input_tokens' && before !== undefined && before !== value) {
        unreadable('Two amounts of input');
      }
    }
    usage = { ...usage, ...next };
    const { stop_reason: reason } = objectAt(event, 'delta');
    if (reason === null || reason === undefined) return;
    if (stopReason !== null && stopReason !== reason) unreadable('Two reasons for the end');
    stopReason = reason;
  };

  const finish = (): CallEnd => {
    if (open || typeof stopReason !== 'string') return unreadable('An end in the middle');
    const kind = Object.hasOwn(FINISH, stopReason) ? FINISH[stopReason] : undefined;
    if (!kind) return unreadable('A reason that was not possible');
    return {
      finish: kind,
      providerRequestId: id,
      // Some refusals are billed and others are not, and the usage does not say which.
      usage: kind === 'refused' ? null : readUsage(usage),
    };
  };

  return {
    get end() {
      return end;
    },
    accept: (event) => {
      const type = textAt(event, 'type');
      if (type === 'error') return unreadable('The provider reported an error');
      if (type === 'message_start') {
        start(event);
        return '';
      }
      if (!hasStarted && type !== 'ping') return unreadable('No start');
      switch (type) {
        case 'content_block_start': {
          const block = objectAt(event, 'content_block');
          if (open || event['index'] !== blocks || stopReason !== null) {
            return unreadable('A block out of order');
          }
          if (!BLOCKS.includes(block['type'])) return unreadable('A block of a tool');
          open = { index: blocks, type: block['type'] };
          blocks += 1;
          return block['type'] === 'text' ? textAt(block, 'text') : '';
        }
        case 'content_block_delta': {
          const delta = objectAt(event, 'delta');
          if (!open || event['index'] !== open.index) return unreadable('A part without a block');
          if ((delta['type'] === 'text_delta') !== (open.type === 'text')) {
            return unreadable('A part of another block');
          }
          // Thoughts are neither shown nor kept.
          return open.type === 'text' ? textAt(delta, 'text') : '';
        }
        case 'content_block_stop':
          if (!open || event['index'] !== open.index) return unreadable('An end without a block');
          open = null;
          return '';
        case 'message_delta':
          update(event);
          return '';
        case 'message_stop':
          end = finish();
          return '';
        default:
          // The documentation says that new kinds can come, and that they are to be ignored.
          return '';
      }
    },
  };
};

const anthropic: Protocol = {
  provider: 'anthropic',
  name: 'Anthropic',
  createRequest: ({ rules, parts }, model, maxOutputTokens) => ({
    path: '/v1/messages',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2026-10-21' },
    body: {
      model,
      system: rules,
      messages: [{ role: 'user', content: parts.map((text) => ({ type: 'text', text })) }],
      max_tokens: maxOutputTokens,
      stream: true,
      service_tier: 'standard_only',
      inference_geo: 'global',
    },
  }),
  createReader,
};

export const createAnthropicProvider = (options: LiveProviderOptions) =>
  createLiveProvider(anthropic, options);
