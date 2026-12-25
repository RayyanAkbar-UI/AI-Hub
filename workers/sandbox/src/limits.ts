/** What one run of code may use at most (ADR-015). */
export const SANDBOX_LIMITS = {
  sourceChars: 20_000,
  inputFiles: 5,
  /** All files of one run together. Input and output count separately. */
  fileBytes: 1_048_576,
  outputFiles: 5,
  outputChars: 20_000,
  /** All memory of the engine, with the program, its data and the engine itself. */
  memoryBytes: 67_108_864,
  /** Counted from the first line of the program. */
  milliseconds: 5_000,
} as const;

/** Starting the process of the engine, on top of the time of the program. */
export const START_MILLISECONDS = 5_000;

/** A name and never a path. Letters, digits, spaces, dots, lines, and no dot at the beginning. */
export const isFileName = (name: string): boolean =>
  /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,99}$/.test(name) && !/[. ]$/.test(name);
