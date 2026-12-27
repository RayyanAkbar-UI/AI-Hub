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
 * The Responses API of OpenAI, as its documentation described it in December 2026:
 * https://developers.openai.com/api/reference/resources/responses/streaming-events
 * https://developers.openai.com/api/docs/guides/prompt-caching.md
 */

/** Cached and written tokens are parts of `input_tokens`, and reasoning is one of `output_tokens`. */
const readUsage = (value: unknown): TokenUsage | null => {
  if (!isObject(value)) return null;
  const { input_tokens_details: inputParts, output_tokens_details: outputParts } = value;
  if (!isObject(inputParts) || !isObject(outputParts)) return null;
  const { input_tokens: prompt, output_tokens: output, total_tokens: total } = value;
  const { cached_tokens: cachedInput, cache_write_tokens: written } = inputParts;
  const { reasoning_tokens: reasoning } = outputParts;
  if (
    !isCount(prompt) ||
    !isCount(output) ||
    !isCount(total) ||
    !isCount(cachedInput) ||
    !isCount(written) ||
    !isCount(reasoning)
  ) {
    return null;
  }
  if (total !== prompt + output || cachedInput > prompt) return null;
  if (
    hasOtherAmounts(value, [
      'input_tokens',
      'input_tokens_details',
      'output_tokens',
      'output_tokens_details',
      'total_tokens',
    ]) ||
    // The adapter allows no write to the cache, so a write is something that nobody expected.
    hasOtherAmounts(inputParts, ['cached_tokens']) ||
    hasOtherAmounts(outputParts, ['reasoning_tokens'])
  ) {
    return null;
  }
  return {
    input: prompt - cachedInput,
    cachedInput,
    cacheWrites: {},
    output,
    reasoning,
    other: {},
  };
};

/** Only a message and reasoning were asked for. Everything else would be a tool. */
const requireOwnItem = (item: StreamData): void => {
  if (item['type'] !== 'message' && item['type'] !== 'reasoning') unreadable('An item of a tool');
};

const listAt = (data: StreamData, name: string): readonly StreamData[] => {
  const value = data[name];
  return Array.isArray(value) && value.every(isObject) ? value : unreadable(`No list "${name}"`);
};

const textOf = (response: StreamData): string =>
  listAt(response, 'output')
    .flatMap((item) => {
      requireOwnItem(item);
      return item['type'] === 'message' ? listAt(item, 'content') : [];
    })
    .map((part) => (part['type'] === 'output_text' ? textAt(part, 'text') : ''))
    .join('');

const createReader = (modelId: string): AnswerReader => {
  let end: CallEnd | null = null;
  let sequence = -1;
  let text = '';
  let isRefused = false;

  const finish = (response: StreamData): CallEnd => {
    const { status, service_tier: tier, model } = response;
    if (model !== modelId) unreadable('Another model');
    // Another kind of processing has another price.
    const usage =
      tier === undefined || tier === null || tier === 'default'
        ? readUsage(response['usage'])
        : null;
    const providerRequestId = requestIdOf(response['id']);
    if (status === 'completed') {
      if (textOf(response) !== text) unreadable('Another text than before');
      return { finish: isRefused ? 'refused' : 'complete', providerRequestId, usage };
    }
    if (status === 'incomplete') {
      const { reason } = objectAt(response, 'incomplete_details');
      const isLimit = reason === 'max_output_tokens';
      return { finish: isLimit ? 'output_limit' : 'refused', providerRequestId, usage };
    }
    return status === 'failed'
      ? { finish: 'failed', providerRequestId, usage }
      : unreadable('An end without a status');
  };

  return {
    get end() {
      return end;
    },
    accept: (event) => {
      const type = textAt(event, 'type');
      if (type === 'error') return unreadable('The provider reported an error');
      const { sequence_number: next } = event;
      if (!isCount(next) || next <= sequence) return unreadable('An event out of order');
      sequence = next;
      switch (type) {
        case 'response.output_text.delta': {
          const delta = textAt(event, 'delta');
          text += delta;
          return delta;
        }
        case 'response.refusal.delta':
          // Its words are not an answer, so they are neither shown nor kept.
          isRefused = true;
          return '';
        case 'response.output_item.added':
          requireOwnItem(objectAt(event, 'item'));
          return '';
        case 'response.completed':
        case 'response.incomplete':
        case 'response.failed': {
          const response = objectAt(event, 'response');
          if (type !== `response.${textAt(response, 'status')}`) unreadable('Two kinds of end');
          end = finish(response);
          return '';
        }
        default:
          return '';
      }
    },
  };
};

const openAi: Protocol = {
  provider: 'openai',
  name: 'OpenAI',
  createRequest: ({ rules, parts }, model, maxOutputTokens) => ({
    path: '/v1/responses',
    headers: { 'content-type': 'application/json' },
    body: {
      model,
      instructions: rules,
      input: [{ role: 'user', content: parts.map((text) => ({ type: 'input_text', text })) }],
      max_output_tokens: maxOutputTokens,
      stream: true,
      // Otherwise the provider keeps the answer for 30 days, so that it can be fetched again.
      store: false,
      service_tier: 'default',
      // Without a breakpoint, nothing is written to the cache, and no write is billed.
      prompt_cache_options: { mode: 'explicit' },
    },
  }),
  createReader,
};

export const createOpenAiProvider = (options: LiveProviderOptions) =>
  createLiveProvider(openAi, options);
