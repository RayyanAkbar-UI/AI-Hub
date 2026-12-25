import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runInSandbox, SANDBOX_LIMITS, type SandboxResult } from '../src/index.ts';
import { runSource } from '../src/run.ts';

const never = new AbortController().signal;
const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
const run = (source: string, options?: Parameters<typeof runSource>[3]) =>
  runSource(source, [], never, options);
const reasonOf = (result: SandboxResult) =>
  result.status === 'failed' ? result.reason : result.status;
const engine = (name: string) => fileURLToPath(new URL(`./${name}-engine.ts`, import.meta.url));
const SHORT = { milliseconds: 300 };
const SLOW = 30_000;

describe('prepared programs', () => {
  it('runs a program by its name and gives back its file', async () => {
    const inputs = [file('sales.csv', 'product,sold\nLatte,3\nMocha,4\n')];
    const result = await runInSandbox({ program: 'summarize-csv', inputs }, never);
    expect(result).toMatchObject({ status: 'completed', output: '1\n' });
    const [summary] = result.status === 'completed' ? result.files : [];
    expect(summary?.name).toBe('summary.csv');
    expect(new TextDecoder().decode(summary?.bytes)).toBe(
      'file,column,count,sum\nsales.csv,sold,2,7\n',
    );
  });

  it.each(['print("x")', '../engine.ts', 'constructor', '__proto__', ''])(
    'does not run %j as a program',
    async (program) => {
      expect(reasonOf(await runInSandbox({ program, inputs: [] }, never))).toBe('error');
    },
  );
});

describe('a program that tries to get out', () => {
  it('finds only the language and the four functions of the sandbox', async () => {
    const result = await run(`
      const wanted = ['process', 'require', 'module', 'fetch', 'XMLHttpRequest', 'WebSocket',
        'WebAssembly', 'Buffer', 'console', 'setTimeout', 'std', 'os', 'scriptArgs', 'navigator',
        'Deno', 'Bun', 'global', 'window', 'self', '__dirname'];
      const all = print.constructor('return this')();
      print(JSON.stringify([
        wanted.filter((name) => name in all),
        ['print', 'readText', 'writeText', 'inputNames'].filter((name) => name in all),
      ]));`);
    expect(result).toMatchObject({
      status: 'completed',
      output: '[[],["print","readText","writeText","inputNames"]]\n',
    });
  });

  it.each([
    ['a module of Node', `import('node:fs').then(() => print('in'), () => print('refused'))`],
    ['a file', `import('/etc/passwd').then(() => print('in'), () => print('refused'))`],
    [
      'an address',
      `import('https://example.com/x.js').then(() => print('in'), () => print('refused'))`,
    ],
    ['a file as input', `try { readText('/etc/passwd'); print('in') } catch { print('refused') }`],
    ['a path as output', `try { writeText('../x', 'x'); print('in') } catch { print('refused') }`],
    ['an object as text', `try { print({ length: 1 }); print('in') } catch { print('refused') }`],
  ])('cannot reach %s', async (_name, source) => {
    expect(await run(source)).toMatchObject({ status: 'completed', output: 'refused\n' });
  });

  it('cannot see a path of the host in an error', async () => {
    const result = await run(
      `try { readText('missing') } catch (error) { print(String(error) + error.stack) }`,
    );
    expect(result.output).toContain('There is no such file');
    expect(result.output).not.toMatch(
      /[\\/](?:home|Users|workers|node_modules|runner)|engine\.ts|file:/,
    );
  });

  it('leaves nothing behind for the next program', async () => {
    await run(`globalThis.left = 1; Object.prototype.left = 1; Array.prototype.map = null`);
    expect((await run(`print(typeof left + typeof [].map)`)).output).toBe('undefinedfunction\n');
  });
});

describe('the process of the engine', { concurrent: true }, () => {
  it('has no files, network, processes, workers or environment', { timeout: SLOW }, async () => {
    const { output } = await run('', { engine: engine('probe') });
    expect(JSON.parse(output)).toEqual({
      denied: [
        'read a file',
        'read the repository',
        'write a file',
        'start a process',
        'start a worker',
        'connect',
      ],
      names: [],
    });
    expect(existsSync(new URL('./written.txt', import.meta.url))).toBe(false);
  });

  it.each([
    ['aborting', 'error'],
    ['hanging', 'time'],
    ['flooding', 'output'],
    ['lying', 'error'],
  ])(
    'ends when the engine is %s, and the next run works',
    { timeout: SLOW },
    async (name, reason) => {
      expect(reasonOf(await run('', { ...SHORT, engine: engine(name) }))).toBe(reason);
      expect(await run('print("next")')).toMatchObject({ status: 'completed', output: 'next\n' });
    },
  );
});

describe('the reply of the engine', { timeout: SLOW, concurrent: true }, () => {
  const file64 = (name: string, base64 = 'eA==') => ({ name, base64 });
  const completed = (...files: unknown[]) => ({ status: 'completed', output: 'done', files });
  const answer = (reply: unknown, ending = 'clean', signal = never) =>
    runSource(JSON.stringify({ reply, ending }), [], signal, {
      ...SHORT,
      engine: engine('replying'),
    });

  it('counts when the process ends without a fault', async () => {
    expect(await answer(completed(file64('a.txt'), file64('b.txt', '')))).toEqual({
      status: 'completed',
      output: 'done',
      files: [file('a.txt', 'x'), file('b.txt', '')],
    });
  });

  it.each(['fault', 'abort'])('is an error when the process ends with: %s', async (ending) => {
    expect(await answer(completed(file64('a.txt')), ending)).toEqual({
      status: 'failed',
      reason: 'error',
      output: '',
    });
    const failure = { status: 'failed', reason: 'memory', output: '' };
    expect(reasonOf(await answer(failure, ending))).toBe('error');
    expect(reasonOf(await answer(failure))).toBe('memory');
  });

  it('does not hide that the time was over or that the caller stopped', async () => {
    expect(reasonOf(await answer(completed(), 'hang'))).toBe('time');
    const signal = AbortSignal.timeout(1_000);
    expect(reasonOf(await answer(completed(), 'hang', signal))).toBe('cancelled');
  });

  it.each([
    ['the same name twice', [file64('a.txt'), file64('a.txt')]],
    ['signs that are not base64', [file64('a.txt', 'e A==')]],
    ['no padding', [file64('a.txt', 'eA')]],
    ['bits that are not used', [file64('a.txt', 'eB==')]],
    ['the other alphabet', [file64('a.txt', '_-8=')]],
  ])('is an error with %s', async (_name, files) => {
    expect(reasonOf(await answer(completed(...files)))).toBe('error');
  });
});

describe('limits', { timeout: SLOW, concurrent: true }, () => {
  it.each([
    ['a loop', 'print("before"); for (;;);'],
    [
      'a loop that catches its end',
      'print("before"); for (;;) try { for (;;); } catch {} finally {}',
    ],
    ['promises without end', 'print("before"); const f = () => Promise.resolve().then(f); f();'],
    ['a slow pattern', 'print("before"); /^(a+)+$/.test("a".repeat(40) + "b")'],
  ])('stops %s in time and keeps the output', async (_name, source) => {
    expect(await run(source, SHORT)).toEqual({
      status: 'failed',
      reason: 'time',
      output: 'before\n',
    });
  });

  it.each([
    ['lists', 'const a = []; for (;;) a.push(new Array(1000).fill(1.5));'],
    ['buffers', 'const a = []; for (;;) a.push(new Uint8Array(1e6));'],
    ['one buffer', `new Uint8Array(${SANDBOX_LIMITS.memoryBytes})`],
    ['objects', 'const a = []; for (;;) a.push({ a: [1, { b: "c" }], d: new Date() });'],
  ])('stops when %s fill the memory, and the next run works', async (_name, source) => {
    expect(reasonOf(await run(source))).toBe('memory');
    expect(await run('print("next")')).toMatchObject({ status: 'completed', output: 'next\n' });
  });

  it('ends a program that goes on after its memory is full', async () => {
    const source = 'const a = []; for (;;) try { for (;;) a.push({ x: [1] }); } catch {}';
    expect(['memory', 'time']).toContain(reasonOf(await run(source, { milliseconds: 1_500 })));
  });

  it('stops endless calls as a fault of the program', async () => {
    expect(reasonOf(await run('const f = () => f() + 1; f();'))).toBe('error');
  });

  it.each([
    ['printed text', 'for (;;) print("a".repeat(999));'],
    ['printed text that catches its end', 'for (;;) try { print("a".repeat(999)) } catch {}'],
    ['one long text', 'print("a".repeat(1e7));'],
    ['many files', 'for (let i = 0; ; i++) writeText("f" + i, "x");'],
    ['one large file', 'writeText("f", "a".repeat(2e6));'],
    ['bytes of letters', 'writeText("f", "é".repeat(6e5));'],
    ['files together', 'writeText("a", "a".repeat(6e5)); writeText("b", "a".repeat(6e5));'],
  ])('stops too much output: %s', async (_name, source) => {
    const result = await run(source);
    expect(reasonOf(result)).toBe('output');
    expect(result.output.length).toBeLessThanOrEqual(SANDBOX_LIMITS.outputChars);
  });

  it('takes output up to the limits', async () => {
    const result = await run(
      `writeText('a', 'a'.repeat(${SANDBOX_LIMITS.fileBytes})); print('\\u0001'.repeat(${SANDBOX_LIMITS.outputChars - 1}))`,
    );
    expect(result.status).toBe('completed');
    expect(result.output).toHaveLength(SANDBOX_LIMITS.outputChars);
  });

  it('refuses too much input before it starts', async () => {
    const inputs = Array.from({ length: SANDBOX_LIMITS.inputFiles + 1 }, (_, i) =>
      file(`f${i}`, ''),
    );
    const large = [{ name: 'f', bytes: new Uint8Array(SANDBOX_LIMITS.fileBytes + 1) }];
    const tooMuch = [
      runSource('print("in")', inputs, never),
      runSource('print("in")', large, never),
      runSource('print("in")', [file('../f', '')], never),
      runSource('print("in")', [file('f', ''), file('f', '')], never),
      runSource(' '.repeat(SANDBOX_LIMITS.sourceChars + 1), [], never),
    ];
    for (const result of await Promise.all(tooMuch)) expect(reasonOf(result)).toBe('error');
  });
});

describe('a stop by the caller', () => {
  it('ends a running program at once', async () => {
    const controller = new AbortController();
    const running = runSource('for (;;);', [], controller.signal);
    setTimeout(() => controller.abort(), 400);
    const from = performance.now();
    expect(reasonOf(await running)).toBe('cancelled');
    expect(performance.now() - from).toBeLessThan(2_500);
  });

  it('starts nothing when it is already stopped', async () => {
    const result = await runSource('print("in")', [], AbortSignal.abort());
    expect(result).toEqual({ status: 'failed', reason: 'cancelled', output: '' });
  });

  it('keeps the caller working while a program runs', async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 20);
    await run('for (;;);', SHORT);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(5);
  });
});
