import { MAX_PROMPT_CHARS } from '@ai-hub/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBrowserListener,
  createListener,
  LISTEN_LIMIT_MS,
  withSpoken,
  type Recognition,
  type RecognitionClass,
} from '../src/voice-listener.ts';

type Fake = Recognition & { readonly calls: string[]; readonly atStart: boolean[] };

/** A browser with an answer for `available`. It records every use of the microphone. */
const createBrowser = (available?: (options: unknown) => Promise<unknown>) => {
  const made: Fake[] = [];
  class Recognizer implements Recognition {
    lang = '';
    continuous = false;
    interimResults = true;
    #isLocal = false;
    onresult: Recognition['onresult'] = null;
    onerror: Recognition['onerror'] = null;
    onend: Recognition['onend'] = null;
    readonly calls: string[] = [];
    readonly atStart: boolean[] = [];
    constructor() {
      made.push(this);
    }
    get processLocally(): boolean {
      return this.#isLocal;
    }
    set processLocally(value: boolean) {
      this.#isLocal = value;
    }
    start(): void {
      this.calls.push('start');
      this.atStart.push(this.processLocally);
    }
    stop(): void {
      this.calls.push('stop');
    }
    abort(): void {
      this.calls.push('abort');
      this.onend?.();
    }
    static readonly available = available;
  }
  const said = (index: number, transcript: string, isFinal = true): void => {
    const results = Array.from({ length: index + 1 }, () =>
      Object.assign([{ transcript }], { isFinal }),
    );
    made.at(-1)?.onresult?.({ resultIndex: index, results });
  };
  const starts = (): number =>
    made.flatMap(({ calls }) => calls).filter((c) => c === 'start').length;
  return { Recognizer: Recognizer as unknown as RecognitionClass, made, said, starts };
};
const ready = () => createBrowser(async () => 'available');
const flush = () => vi.advanceTimersByTimeAsync(0);
const begin = async (browser: ReturnType<typeof createBrowser>) => {
  const listener = createListener(browser.Recognizer);
  const result = listener.listen({ locale: 'id', hasConsent: true });
  await flush();
  return { listener, result };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('speech input', () => {
  it('asks the browser about this language on this computer', async () => {
    const available = vi.fn(async () => 'available');
    const listener = createListener(createBrowser(available).Recognizer);
    await expect(listener.check('id')).resolves.toEqual({ isAvailable: true });
    await listener.check('en');
    expect(available.mock.calls).toEqual([
      [{ langs: ['id-ID'], processLocally: true }],
      [{ langs: ['en-US'], processLocally: true }],
    ]);
  });

  it.each([
    ['downloadable', async () => 'downloadable'],
    ['downloading', async () => 'downloading'],
    ['unavailable', async () => 'unavailable'],
    ['unknown', async () => 'maybe'],
    ['unknown', async () => true],
    ['unknown', async () => undefined],
    ['unknown', () => Promise.reject(new Error('Not allowed'))],
    ['unsupported', undefined],
  ])('never starts if the answer is %s', async (reason, available) => {
    const browser = createBrowser(available);
    const { listener, result } = await begin(browser);
    await expect(result).resolves.toEqual({ status: 'refused', reason });
    await expect(listener.check('id')).resolves.toEqual({ isAvailable: false, reason });
    expect(browser.made).toEqual([]);
  });

  it('never starts in a browser that cannot promise to stay on the computer', async () => {
    const start = vi.fn();
    // The older recognition: setting an unknown property on it would change nothing.
    class Older {
      static readonly available = async () => 'available';
      readonly start = start;
    }
    const older = Older as unknown as RecognitionClass;
    const unsupported = { status: 'refused', reason: 'unsupported' };
    for (const Recognizer of [older, undefined]) {
      const listener = createListener(Recognizer);
      await expect(listener.listen({ locale: 'en', hasConsent: true })).resolves.toEqual(
        unsupported,
      );
    }
    // The property exists and does not keep its value.
    const stubborn = ready();
    Object.defineProperty(stubborn.Recognizer.prototype, 'processLocally', {
      get: () => false,
      set: () => undefined,
    });
    const { result } = await begin(stubborn);
    await expect(result).resolves.toEqual(unsupported);
    expect(stubborn.starts()).toBe(0);
    expect(start).not.toHaveBeenCalled();
  });

  it('checks again before every start', async () => {
    let answer = 'available';
    const browser = createBrowser(async () => answer);
    const { listener, result } = await begin(browser);
    listener.cancel();
    await result;
    answer = 'unavailable';
    const second = listener.listen({ locale: 'id', hasConsent: true });
    await expect(second).resolves.toEqual({ status: 'refused', reason: 'unavailable' });
    expect(browser.starts()).toBe(1);
  });

  it('does not even ask without consent', async () => {
    const available = vi.fn(async () => 'available');
    const listener = createListener(createBrowser(available).Recognizer);
    await expect(listener.listen({ locale: 'id', hasConsent: false })).resolves.toEqual({
      status: 'refused',
      reason: 'no_consent',
    });
    expect(available).not.toHaveBeenCalled();
  });

  it('returns what was said once the person lets go', async () => {
    const browser = ready();
    const { listener, result } = await begin(browser);
    const [recognition] = browser.made;
    expect(recognition).toMatchObject({ lang: 'id-ID', continuous: true, interimResults: false });
    expect(recognition?.atStart).toEqual([true]);
    browser.said(0, ' buat ringkasan ');
    browser.said(1, 'belum pasti', false);
    listener.release();
    listener.release();
    // The last words can come after the end.
    browser.said(1, 'untuk hari ini');
    recognition?.onend?.();
    await expect(result).resolves.toEqual({
      status: 'done',
      text: 'buat ringkasan untuk hari ini',
    });
    expect(recognition?.calls).toEqual(['start', 'stop']);
  });

  it('closes the microphone after the limit, and if the browser does not end', async () => {
    const browser = ready();
    const { result } = await begin(browser);
    browser.said(0, 'halo');
    await vi.advanceTimersByTimeAsync(LISTEN_LIMIT_MS);
    expect(browser.made[0]?.calls).toEqual(['start', 'stop']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(browser.made[0]?.calls).toEqual(['start', 'stop', 'abort']);
    await expect(result).resolves.toEqual({ status: 'done', text: 'halo' });
  });

  it('forgets what was said if it is cancelled, also while it waits for the last words', async () => {
    for (const isReleased of [false, true]) {
      const browser = ready();
      const { listener, result } = await begin(browser);
      browser.said(0, 'rahasia');
      if (isReleased) listener.release();
      listener.cancel();
      await expect(result).resolves.toEqual({ status: 'cancelled' });
      expect(browser.made[0]?.calls.at(-1)).toBe('abort');
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('never opens the microphone if the person let go or cancelled before', async () => {
    for (const end of ['release', 'cancel'] as const) {
      const answer = Promise.withResolvers<string>();
      const browser = createBrowser(() => answer.promise);
      const { listener, result } = await begin(browser);
      listener[end]();
      answer.resolve('available');
      await expect(result).resolves.toEqual({ status: 'cancelled' });
      await flush();
      expect(browser.made).toEqual([]);
    }
    // At the last moment, when the page shows that it is about to open.
    const browser = ready();
    const listener = createListener(browser.Recognizer);
    const result = listener.listen({ locale: 'id', hasConsent: true, onOpen: listener.cancel });
    await expect(result).resolves.toEqual({ status: 'cancelled' });
    expect(browser.starts()).toBe(0);
  });

  it('has one recording at a time', async () => {
    const browser = ready();
    const { listener, result } = await begin(browser);
    const second = listener.listen({ locale: 'en', hasConsent: true });
    await expect(result).resolves.toEqual({ status: 'cancelled' });
    await flush();
    expect(browser.made.map(({ calls }) => calls)).toEqual([['start', 'abort'], ['start']]);
    listener.cancel();
    await second;
  });

  it.each([
    ['not-allowed', 'no_permission'],
    ['audio-capture', 'no_microphone'],
    ['service-not-allowed', 'unavailable'],
    ['language-not-supported', 'unavailable'],
    ['network', 'failed'],
  ])('ends with a reason after the error %s', async (error, reason) => {
    const browser = ready();
    const { result } = await begin(browser);
    browser.made[0]?.onerror?.({ error });
    await expect(result).resolves.toEqual({ status: 'refused', reason });
    expect(browser.made[0]?.calls.at(-1)).toBe('abort');
  });

  it('treats silence as an empty result and a failed start as a failure', async () => {
    const silent = ready();
    const { result } = await begin(silent);
    silent.made[0]?.onerror?.({ error: 'no-speech' });
    silent.made[0]?.onend?.();
    await expect(result).resolves.toEqual({ status: 'done', text: '' });

    const broken = ready();
    vi.spyOn(broken.Recognizer.prototype as Recognition, 'start').mockImplementation(() => {
      throw new Error('Already started');
    });
    const { result: failed } = await begin(broken);
    await expect(failed).resolves.toEqual({ status: 'refused', reason: 'failed' });
  });

  it('writes nothing to the console and calls no network', async () => {
    const outputs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const request = vi.spyOn(globalThis, 'fetch');
    const browser = ready();
    const { listener, result } = await begin(browser);
    browser.said(0, 'rahasia');
    listener.release();
    browser.made[0]?.onend?.();
    await result;
    for (const spy of [...outputs, request]) expect(spy).not.toHaveBeenCalled();
  });

  it('ends when the page is hidden or left', async () => {
    for (const leave of ['pagehide', 'visibilitychange']) {
      const browser = ready();
      const page = Object.assign(new EventTarget(), {
        SpeechRecognition: browser.Recognizer,
        document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
      });
      const listener = createBrowserListener(page as unknown as Window & typeof globalThis);
      const result = listener.listen({ locale: 'id', hasConsent: true });
      await flush();
      expect(browser.starts()).toBe(1);
      if (leave === 'pagehide') page.dispatchEvent(new Event(leave));
      else {
        page.document.visibilityState = 'hidden';
        page.document.dispatchEvent(new Event(leave));
      }
      await expect(result).resolves.toEqual({ status: 'cancelled' });
    }
  });
});

describe('the language package', () => {
  /** A browser that offers a package. The real `install` is never called in a test. */
  const offers = (answer: () => Promise<unknown>, after: string) => {
    let isInstalled = false;
    const browser = createBrowser(async () => (isInstalled ? after : 'downloadable'));
    const install = vi.fn(async (...options: unknown[]) => {
      expect(options).toHaveLength(1);
      const result = await answer();
      isInstalled = true;
      return result;
    });
    Object.assign(browser.Recognizer, { install });
    return { browser, install, listener: createListener(browser.Recognizer) };
  };

  it('is never asked for by a check or by speaking', async () => {
    const { install, listener, browser } = offers(async () => true, 'available');
    await listener.check('id');
    await expect(listener.listen({ locale: 'id', hasConsent: true })).resolves.toEqual({
      status: 'refused',
      reason: 'downloadable',
    });
    expect(install).not.toHaveBeenCalled();
    expect(browser.starts()).toBe(0);
  });

  it('is asked for at once, for recognition on this computer only, and opens no microphone', async () => {
    const { install, listener, browser } = offers(async () => true, 'available');
    const result = listener.install('id');
    // In the same moment as the click.
    expect(install.mock.calls).toEqual([[{ langs: ['id-ID'], processLocally: true }]]);
    await expect(result).resolves.toBe(true);
    expect(browser.starts()).toBe(0);
  });

  it('is ready only if the browser confirms it afterwards', async () => {
    for (const after of ['downloadable', 'downloading', 'unavailable']) {
      await expect(offers(async () => true, after).listener.install('en')).resolves.toBe(false);
    }
    await expect(offers(async () => false, 'available').listener.install('en')).resolves.toBe(true);
    const refused = offers(() => Promise.reject(new Error('NotAllowedError')), 'available');
    await expect(refused.listener.install('en')).resolves.toBe(false);
  });

  it('is not asked for in a browser that has none or cannot keep speech here', async () => {
    const without = createListener(ready().Recognizer);
    expect(without.isSupported).toBe(true);
    await expect(without.install('id')).resolves.toBe(false);
    for (const Recognizer of [undefined, createBrowser().Recognizer]) {
      const listener = createListener(Recognizer);
      expect(listener.isSupported).toBe(false);
      await expect(listener.install('id')).resolves.toBe(false);
    }
  });
});

it('spoken words go to the end of the draft and never make it too long', () => {
  expect(withSpoken('', ' halo ')).toBe('halo');
  expect(withSpoken('Buat', 'laporan')).toBe('Buat laporan');
  expect(withSpoken('Buat\n', 'laporan')).toBe('Buat\nlaporan');
  expect(withSpoken('Buat', '  ')).toBe('Buat');
  const full = 'x'.repeat(MAX_PROMPT_CHARS - 2);
  expect(withSpoken(full, 'laporan')).toBe(`${full} l`);
  expect(withSpoken(full, '\u{1F600}')).toBe(`${full} `);
});
