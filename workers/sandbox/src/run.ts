import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxFile, SandboxResult } from './index.ts';
import { isFileName, SANDBOX_LIMITS as LIMITS, START_MILLISECONDS } from './limits.ts';

export interface EngineRequest {
  readonly source: string;
  readonly inputs: readonly { readonly name: string; readonly base64: string }[];
  readonly milliseconds: number;
}
export type EngineReply =
  | {
      readonly status: 'completed';
      readonly output: string;
      readonly files: readonly { readonly name: string; readonly base64: string }[];
    }
  | {
      readonly status: 'failed';
      readonly reason: 'time' | 'memory' | 'output' | 'error';
      readonly output: string;
    };

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(HERE, 'engine.ts');

/** The folder of a package, once where it is linked and once where it really is. */
const foldersOf = (name: string, user: string): string[] => {
  const entry = realpathSync(createRequire(user).resolve(name));
  const folder = entry.slice(0, entry.lastIndexOf(`${sep}dist${sep}`));
  return [join(dirname(user), 'node_modules', name), folder];
};
const PACKAGE = join(HERE, '..', 'package.json');
const TYPES = '@jitl/quickjs-ffi-types';
/** What the process of the engine may read: its own code and the packages of QuickJS. */
const READABLE = [
  HERE,
  PACKAGE,
  ...['@jitl/quickjs-wasmfile-release-sync', 'quickjs-emscripten-core'].flatMap((name) => {
    const [link = '', folder = ''] = foldersOf(name, PACKAGE);
    // Both use one more package, which is linked next to them.
    const next = join(folder.slice(0, -name.length), TYPES);
    return [link, folder, next, ...foldersOf(TYPES, join(folder, 'package.json')).slice(1)];
  }),
];

/** Base64 of the files, the output with each sign escaped, and room for the names. */
const MAX_REPLY = Math.ceil((LIMITS.fileBytes * 4) / 3) + LIMITS.outputChars * 6 + 4_096;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

/** The process ran foreign code, so what it says is checked like any other input. */
const readReply = (bytes: Buffer): SandboxResult | undefined => {
  let reply: unknown;
  try {
    reply = JSON.parse(bytes.toString());
  } catch {
    return undefined;
  }
  if (!isRecord(reply)) return undefined;
  const { status, reason, output, files } = reply;
  if (typeof output !== 'string' || output.length > LIMITS.outputChars) return undefined;
  if (status === 'failed') {
    const known = (['time', 'memory', 'output', 'error'] as const).find((one) => one === reason);
    return known && { status, reason: known, output };
  }
  if (status !== 'completed' || !Array.isArray(files) || files.length > LIMITS.outputFiles) {
    return undefined;
  }
  const read: SandboxFile[] = [];
  let size = 0;
  for (const file of files as unknown[]) {
    if (!isRecord(file)) return undefined;
    const { name, base64 } = file;
    if (typeof name !== 'string' || !isFileName(name) || typeof base64 !== 'string') {
      return undefined;
    }
    const content = Buffer.from(base64, 'base64');
    // Node passes over signs that are not base64, so only the exact text of these bytes counts.
    if (content.toString('base64') !== base64 || read.some((one) => one.name === name)) {
      return undefined;
    }
    size += content.length;
    read.push({ name, bytes: new Uint8Array(content) });
  }
  return size > LIMITS.fileBytes ? undefined : { status, output, files: read };
};

interface RunOptions {
  readonly milliseconds?: number;
  readonly engine?: string;
}

/**
 * Runs code in a process of its own that the caller can always end. Not exported from the package:
 * only the prepared programs and the tests come here. `engine` is another file in the tests.
 */
export const runSource = async (
  source: string,
  inputs: readonly SandboxFile[],
  signal: AbortSignal,
  { milliseconds = LIMITS.milliseconds, engine = ENGINE }: RunOptions = {},
): Promise<SandboxResult> => {
  const failed = (reason: 'time' | 'output' | 'error' | 'cancelled'): SandboxResult => ({
    status: 'failed',
    reason,
    output: '',
  });
  if (signal.aborted) return failed('cancelled');
  if (
    source.length > LIMITS.sourceChars ||
    inputs.length > LIMITS.inputFiles ||
    inputs.reduce((sum, { bytes }) => sum + bytes.length, 0) > LIMITS.fileBytes ||
    !inputs.every(({ name }) => isFileName(name)) ||
    new Set(inputs.map(({ name }) => name)).size !== inputs.length
  ) {
    return failed('error');
  }
  const request: EngineRequest = {
    source,
    inputs: inputs.map(({ name, bytes }) => ({
      name,
      base64: Buffer.from(bytes).toString('base64'),
    })),
    milliseconds,
  };

  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [
        '--permission',
        ...[...READABLE, engine].map((path) => `--allow-fs-read=${path}`),
        '--max-old-space-size=64',
        engine,
      ],
      { env: {}, cwd: HERE, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
    );
    const parts: Buffer[] = [];
    let size = 0;
    let ended: SandboxResult | undefined;
    const end = (result: SandboxResult): void => {
      ended ??= result;
      child.kill('SIGKILL');
    };
    const cancel = () => end(failed('cancelled'));
    // The engine stops a program by itself and keeps its output. This is for an engine that hangs.
    const timer = setTimeout(() => end(failed('time')), milliseconds + START_MILLISECONDS);
    signal.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', (part: Buffer) => {
      size += part.length;
      if (size > MAX_REPLY) end(failed('output'));
      else parts.push(part);
    });
    child.on('error', () => (ended ??= failed('error')));
    // A process that ended early does not read its input. `close` reports that.
    child.stdin.on('error', () => undefined);
    child.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      // A process that breaks after its reply is a fault too. The code is null after a signal.
      const reply = code === 0 ? readReply(Buffer.concat(parts)) : undefined;
      done(ended ?? reply ?? failed('error'));
    });
    child.stdin.end(JSON.stringify(request));
  });
};
