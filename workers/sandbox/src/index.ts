/** What one run of code may use at most (ADR-015). */
export const SANDBOX_LIMITS = {
  sourceChars: 20_000,
  inputFiles: 5,
  /** Input and output count separately. */
  fileBytes: 1_048_576,
  outputFiles: 5,
  outputChars: 20_000,
  memoryBytes: 67_108_864,
  milliseconds: 5_000,
} as const;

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

/** P3-01 implements it. */
export type RunInSandbox = (request: SandboxRequest, signal: AbortSignal) => Promise<SandboxResult>;
