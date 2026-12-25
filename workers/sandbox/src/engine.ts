/**
 * Runs one program and ends. `run.ts` starts this file as a process of its own, without
 * environment, network, other processes, and with reading allowed only for the engine. The
 * program runs in QuickJS inside WebAssembly, which has nothing but the functions given here.
 */
import variant from '@jitl/quickjs-wasmfile-release-sync';
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
} from 'quickjs-emscripten-core';
import { isFileName, SANDBOX_LIMITS as LIMITS } from './limits.ts';
import type { EngineReply, EngineRequest } from './run.ts';

type Reason = 'time' | 'memory' | 'output';

const PAGE = 65_536;
/** The engine itself and its stack need the rest. */
const PROGRAM_MEMORY = LIMITS.memoryBytes - 256 * PAGE;
const STACK = 262_144;

const readRequest = async (): Promise<EngineRequest> => {
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString()) as EngineRequest;
};

const run = async ({ source, inputs, milliseconds }: EngineRequest): Promise<EngineReply> => {
  // The memory cannot grow over its maximum, whatever the engine does.
  const wasmMemory = new WebAssembly.Memory({ initial: 256, maximum: LIMITS.memoryBytes / PAGE });
  // Only the reply may be written to the output of this process.
  Object.assign(console, { log: () => undefined, error: () => undefined });
  const engine = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory }));
  const isFull = () => wasmMemory.buffer.byteLength > LIMITS.memoryBytes * 0.7;
  let output = '';
  const files = new Map<string, string>();
  let fileBytes = 0;
  let stopped: Reason | undefined;
  const failed = (reason: Reason | 'error'): EngineReply => ({ status: 'failed', reason, output });

  try {
    const runtime = engine.newRuntime();
    runtime.setMemoryLimit(PROGRAM_MEMORY);
    runtime.setMaxStackSize(STACK);
    const end = performance.now() + milliseconds;
    // Once this returns true, the program cannot catch it and go on.
    runtime.setInterruptHandler(() => {
      if (performance.now() > end) stopped ??= 'time';
      return stopped !== undefined;
    });
    const context = runtime.newContext();

    const stop = (reason: Reason): never => {
      stopped ??= reason;
      throw new Error(`The limit for ${reason} is reached`);
    };
    /** Looks at the length first, so that a long text is never copied out of the engine. */
    const textOf = (value: QuickJSHandle | undefined, most: number): string => {
      if (!value || context.typeof(value) !== 'string') throw new TypeError('Not a text');
      const length = context.getProp(value, 'length').consume((one) => context.getNumber(one));
      return length > most ? stop('output') : context.getString(value);
    };
    const provide = (
      name: string,
      call: (...values: QuickJSHandle[]) => QuickJSHandle | undefined,
    ): void => {
      context
        .newFunction(name, call)
        .consume((handle) => context.setProp(context.global, name, handle));
    };

    provide('print', (value) => {
      output += `${textOf(value, LIMITS.outputChars - output.length - 1)}\n`;
      return undefined;
    });
    provide('readText', (value) => {
      const input = inputs.find(({ name }) => name === textOf(value, 1_000));
      if (!input) throw new Error('There is no such file');
      return context.newString(Buffer.from(input.base64, 'base64').toString('utf8'));
    });
    provide('writeText', (nameHandle, value) => {
      const name = textOf(nameHandle, 1_000);
      if (!isFileName(name)) throw new Error('Not a file name');
      const old = Buffer.byteLength(files.get(name) ?? '');
      if (!files.has(name) && files.size >= LIMITS.outputFiles) stop('output');
      const text = textOf(value, LIMITS.fileBytes);
      const size = Buffer.byteLength(text);
      if (fileBytes - old + size > LIMITS.fileBytes) stop('output');
      fileBytes += size - old;
      files.set(name, text);
      return undefined;
    });
    setNames(
      context,
      inputs.map(({ name }) => name),
    );

    const result = context.evalCode(`'use strict';\n${source}`, 'program.js');
    let fault = result.error;
    while (!fault && !stopped && runtime.hasPendingJob()) {
      if (performance.now() > end) stopped = 'time';
      else fault = runtime.executePendingJobs(100).error;
    }
    if (stopped) return failed(stopped);
    if (fault) {
      const dumped = context.dump(fault) as { message?: unknown } | null;
      // Without memory for an error, the engine throws null.
      const isMemory = dumped === null ? isFull() : dumped.message === 'out of memory';
      return failed(isMemory ? 'memory' : 'error');
    }
    return {
      status: 'completed',
      output,
      files: [...files].map(([name, text]) => ({
        name,
        base64: Buffer.from(text).toString('base64'),
      })),
    };
  } catch {
    // The engine itself broke, which it does in some cases when its memory is full.
    return failed(stopped ?? (isFull() ? 'memory' : 'error'));
  }
};

const setNames = (context: QuickJSContext, names: readonly string[]): void => {
  const list = context.newArray();
  for (const [index, name] of names.entries()) {
    context.newString(name).consume((handle) => context.setProp(list, index, handle));
  }
  list.consume((handle) => context.setProp(context.global, 'inputNames', handle));
};

const reply = await run(await readRequest());
// Without this, a broken engine could keep the process open. All of the reply is written first.
process.stdout.write(JSON.stringify(reply), () => process.exit(0));
