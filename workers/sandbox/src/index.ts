import { PROGRAMS } from './programs.ts';
import { runSource } from './run.ts';

export { SANDBOX_LIMITS } from './limits.ts';

export interface SandboxFile {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface SandboxRequest {
  /**
   * One of the prepared programs, by its name. Code from a person or a model has no way in until a
   * reviewed runtime is accepted (docs/05, docs/07).
   */
  readonly program: string;
  readonly inputs: readonly SandboxFile[];
}

/** A failure says which limit or fault ended the program, and never names a path of the host. */
export type SandboxResult =
  | {
      readonly status: 'completed';
      readonly output: string;
      readonly files: readonly SandboxFile[];
    }
  | {
      readonly status: 'failed';
      readonly reason: 'time' | 'memory' | 'output' | 'error' | 'cancelled';
      readonly output: string;
    };

/** ADR-016 says what the isolation guarantees and what it does not. */
export type RunInSandbox = (request: SandboxRequest, signal: AbortSignal) => Promise<SandboxResult>;

export const runInSandbox: RunInSandbox = async ({ program, inputs }, signal) => {
  const source = PROGRAMS.get(program);
  if (source === undefined) return { status: 'failed', reason: 'error', output: '' };
  return runSource(source, inputs, signal);
};
