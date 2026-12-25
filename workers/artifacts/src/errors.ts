export type RenderRefusal =
  /** The request does not match the contract. */
  | 'invalid'
  /** The request, the number of pages or the finished file is over a limit. */
  | 'too_large'
  /** A formula depends on itself, also through other cells. */
  | 'circular_formula';

/** Nothing was created. The message never repeats text of the plan. */
export class RenderRefusedError extends Error {
  readonly reason: RenderRefusal;

  constructor(reason: RenderRefusal, message: string) {
    super(message);
    this.name = 'RenderRefusedError';
    this.reason = reason;
  }
}
