import { type RenderRequest, RenderRequestSchema } from '@ai-hub/contracts';
import { RenderRefusedError } from './errors.ts';
import { RENDER_LIMITS } from './limits.ts';

const tooLarge = (): never => {
  throw new RenderRefusedError('too_large', 'The request is too large');
};

/** Stops at the limit, so an endless or nested value costs no more than the largest plan. */
const assertRawSize = (request: unknown): void => {
  let units = 0;
  const count = (value: unknown, depth: number): void => {
    units += 8 + (typeof value === 'string' ? value.length : 0);
    if (units > RENDER_LIMITS.requestUnits || depth > RENDER_LIMITS.requestDepth) tooLarge();
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      if (value.length > RENDER_LIMITS.requestUnits) tooLarge();
      for (const part of value as unknown[]) count(part, depth + 1);
      return;
    }
    for (const [key, part] of Object.entries(value)) {
      units += key.length;
      count(part, depth + 1);
    }
  };
  count(request, 0);
};

/** Limits the raw size first and checks the whole contract again after that. */
export const checkRequest = (request: unknown): RenderRequest => {
  assertRawSize(request);
  const { success, data } = RenderRequestSchema.safeParse(request);
  if (!success) throw new RenderRefusedError('invalid', 'The request does not match the contract');
  return data;
};

/** For a request that arrives as text, for example from a model. */
export const parseRequest = (json: Uint8Array): RenderRequest => {
  if (json.byteLength > RENDER_LIMITS.requestBytes) tooLarge();
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new RenderRefusedError('invalid', 'The request is not JSON');
  }
  return checkRequest(value);
};
