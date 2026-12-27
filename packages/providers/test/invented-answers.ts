/*
 * Invented answers in the form that the documentation of two providers describes. No provider has
 * ever sent one of them. They show that the adapters follow the documentation, not that they work.
 */

export type Invented = Readonly<Record<string, unknown>>;

export const INVENTED_MODEL = 'invented-model';
export const INVENTED_TEXT = 'Halo 👋, ini jawaban karangan é.';

const encoder = new TextEncoder();
const HALVES = [INVENTED_TEXT.slice(0, 9), INVENTED_TEXT.slice(9)] as const;

export const toStream = (events: readonly Invented[], newline = '\n'): Uint8Array =>
  encoder.encode(
    events
      .flatMap((event) => [`event: ${String(event['type'])}`, `data: ${JSON.stringify(event)}`, ''])
      .map((line) => line + newline)
      .join(''),
  );

export const openAiUsage = (changes: Invented = {}): Invented => ({
  input_tokens: 100,
  input_tokens_details: { cached_tokens: 40, cache_write_tokens: 0 },
  output_tokens: 30,
  output_tokens_details: { reasoning_tokens: 10 },
  total_tokens: 130,
  ...changes,
});

const openAiResponse = (changes: Invented = {}): Invented => ({
  id: 'resp_invented1',
  object: 'response',
  model: INVENTED_MODEL,
  status: 'completed',
  service_tier: 'default',
  output: [
    { type: 'reasoning', id: 'rs_1', summary: [] },
    {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      content: [{ type: 'output_text', text: INVENTED_TEXT, annotations: [] }],
    },
  ],
  usage: openAiUsage(),
  ...changes,
});

const numbered = (events: readonly Invented[]): readonly Invented[] =>
  events.map((event, index) => ({ sequence_number: index, ...event }));

/** The whole answer, with the last event built from `changes`. */
export const openAiAnswer = (
  changes: Invented = {},
  more: { readonly before?: readonly Invented[]; readonly after?: readonly Invented[] } = {},
): readonly Invented[] => {
  const response = openAiResponse(changes);
  const place = { item_id: 'msg_1', output_index: 1, content_index: 0 };
  return numbered([
    { type: 'response.created', response: { ...response, status: 'in_progress', usage: null } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning' } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message' } },
    ...HALVES.map((delta) => ({ type: 'response.output_text.delta', ...place, delta })),
    { type: 'response.output_text.done', ...place, text: INVENTED_TEXT },
    ...(more.before ?? []),
    { type: `response.${String(response['status'])}`, response },
    ...(more.after ?? []),
  ]);
};

export interface AnthropicChanges {
  readonly message?: Invented;
  readonly startUsage?: Invented;
  readonly usage?: Invented;
  readonly stopReason?: string | null;
  readonly before?: readonly Invented[];
  readonly after?: readonly Invented[];
}

export const anthropicAnswer = ({
  message = {},
  startUsage = {},
  usage = {},
  stopReason = 'end_turn',
  before = [],
  after = [],
}: AnthropicChanges = {}): readonly Invented[] => [
  {
    type: 'message_start',
    message: {
      id: 'msg_invented1',
      type: 'message',
      role: 'assistant',
      model: INVENTED_MODEL,
      content: [],
      stop_reason: null,
      usage: {
        input_tokens: 60,
        cache_read_input_tokens: 40,
        cache_creation_input_tokens: 0,
        cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
        output_tokens: 1,
        service_tier: 'standard',
        ...startUsage,
      },
      ...message,
    },
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'ping' },
  {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'signature_delta', signature: 'invented' },
  },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  ...HALVES.map((text) => ({
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'text_delta', text },
  })),
  { type: 'content_block_stop', index: 1 },
  ...before,
  {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 30, output_tokens_details: { thinking_tokens: 10 }, ...usage },
  },
  { type: 'message_stop' },
  ...after,
];
