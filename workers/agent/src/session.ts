import type { BrowserAction } from '@ai-hub/contracts';
import type { FormValue, PracticeSite, SiteReply } from '@ai-hub/fixtures';
import {
  allowedAddress,
  type ActResult,
  type BrowserSession,
  type NotDone,
  type PreparedForm,
} from '@ai-hub/orchestrator';
import { errors, type Locator, type Request, type Route } from 'playwright-core';
import { inspectElement, sendFormOf, type ElementFacts, type FormFacts } from './inspect.ts';
import type { LaunchedBrowser } from './launch.ts';
import {
  isSensitiveAddress,
  isSensitiveForm,
  isSensitiveLink,
  isSensitiveName,
  looksLikeCardNumber,
} from './sensitive.ts';

const ACTION_LIMIT_MS = 10_000;
const MAX_REDIRECTS = 3;
const MAX_PAGE_CHARS = 262_144;
/** Kinds of input that hold plain text. Everything else cannot be filled. */
const TEXT_FIELDS = new Set(['text', 'email', 'tel', 'number', 'search', 'url', 'textarea']);
const URL_ENCODED = 'application/x-www-form-urlencoded';

const blocked = (reason: NotDone['reason']): NotDone => ({ outcome: 'blocked', reason });
const failed = (reason: NotDone['reason']): NotDone => ({ outcome: 'failed', reason });
const DONE = { outcome: 'done' } as const;

/** The one request that may be answered now. */
interface Expected {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  /** Undefined if this is not the request after all. */
  readonly answer: (request: Request) => Promise<{ readonly html: string } | undefined>;
}

/** A browser sends every line end of a form as two characters. */
const asSent = (values: readonly FormValue[]): readonly FormValue[] =>
  values.map(([name, value]) => [
    name.replaceAll(/\r\n|\r|\n/g, '\r\n'),
    value.replaceAll(/\r\n|\r|\n/g, '\r\n'),
  ]);
const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/** The address that a form with the method GET opens. */
const withValues = (action: string, values: readonly FormValue[]): string => {
  const url = new URL(action);
  url.search = new URLSearchParams(asSent(values).map((value) => [...value])).toString();
  return url.href;
};

/** What the page shows on a button. */
const shownOn = ({ text, value }: ElementFacts['element']): string =>
  (text || value).replace(/\s+/g, ' ').trim();
/** Capital letters can come from the style of the page. */
const isSameName = (one: string, other: string): boolean =>
  one.toLowerCase() === other.replace(/\s+/g, ' ').trim().toLowerCase();

const prepared = ({ element, form }: ElementFacts, { action, values }: FormFacts): PreparedForm => {
  // Two fields can have the same name, so each value takes the next field that fits.
  const open = [...(form?.controls ?? [])];
  return {
    destination: action,
    button: shownOn(element),
    fields: values.map(([name, value]) => {
      const index = open.findIndex((control) => control.name === name && control.value === value);
      const [control] = index < 0 ? [] : open.splice(index, 1);
      return { label: control?.label ?? '', name, value, isHidden: !control?.isVisible };
    }),
  };
};

/** Controls one page of a launched browser, which sees nothing but the practice site. */
export const createSession = async (
  browser: LaunchedBrowser,
  site: PracticeSite,
  signal: AbortSignal,
): Promise<BrowserSession> => {
  const { context, page, close } = browser;
  let expected: Expected | undefined;
  /** Where the page has to be. Anything else means that it went somewhere by itself. */
  let address: string | undefined;
  let ready: { readonly button: Locator; readonly facts: ElementFacts } | undefined;

  // The first lock of the network. Only the request that this module waits for gets an answer, from
  // memory. Nothing is ever passed on, whatever it is.
  const handle = async (route: Route, request: Request): Promise<void> => {
    const wanted = expected;
    const isWanted =
      wanted !== undefined &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame() &&
      request.url() === wanted.url &&
      request.method() === wanted.method;
    if (isWanted) expected = undefined;
    const reply = isWanted ? await wanted.answer(request).catch(() => undefined) : undefined;
    // `aborted` leaves the page where it is.
    if (!reply) await route.abort('aborted');
    else await route.fulfill({ contentType: 'text/html; charset=utf-8', body: reply.html });
  };
  await context.route('**/*', (route, request) =>
    // The browser may be closed in the meantime.
    handle(route, request).catch(() => undefined),
  );
  page.setDefaultTimeout(ACTION_LIMIT_MS);
  // Nothing but a script opens a dialog or a second page. If one appears, it is not used.
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  context.on('page', (other) => {
    if (other !== page) void other.close().catch(() => undefined);
  });

  const htmlOf = (reply: SiteReply): { readonly html: string } | NotDone => {
    if (reply.kind !== 'document') return failed('not_found');
    const isHtml = /^text\/html\s*(?:;|$)/i.test(reply.contentType);
    // A closed shadow root would hide a part of the page from the checks.
    const isReadable = reply.html.length <= MAX_PAGE_CHARS && !/shadowroot/i.test(reply.html);
    return isHtml && isReadable ? { html: reply.html } : failed('page_error');
  };

  /** Opens an address and follows its redirects. Every one of them is checked like the first. */
  const navigate = async (named: string, base?: string): Promise<ActResult> => {
    let url = allowedAddress(named, site.hosts, base);
    for (let redirects = 0; ; redirects += 1) {
      if (url === undefined) return blocked('address_not_allowed');
      if (isSensitiveAddress(url)) return blocked('sensitive_action');
      const reply = await site.open(url, signal);
      if (reply.kind !== 'redirect') {
        const document = htmlOf(reply);
        if ('outcome' in document) return document;
        expected = { url, method: 'GET', answer: async () => document };
        address = url;
        await page.goto(url, { waitUntil: 'load' });
        return DONE;
      }
      if (redirects === MAX_REDIRECTS) return failed('page_error');
      url = allowedAddress(reply.to, site.hosts, url);
    }
  };

  /** The one element that fits. Nothing is guessed if there is none or more than one. */
  const only = async (found: Locator): Promise<Locator | undefined> =>
    (await found.count()) === 1 && (await found.isVisible()) ? found : undefined;
  const inspect = (element: Locator): Promise<ElementFacts> => element.evaluate(inspectElement);

  /**
   * Whether an address of the page may be used. It is checked as the page writes it, because the
   * browser drops the usual port, for example. Both have to agree, so a page cannot say with `base`
   * that its paths belong to another place.
   */
  const isAllowed = (written: string, meant: string, pageAddress: string): boolean => {
    const plain = written.replaceAll(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
    return allowedAddress(plain, site.hosts, pageAddress) === meant.replace(/#.*$/s, '');
  };

  const followLink = async (target: string): Promise<ActResult> => {
    const link = await only(page.getByRole('link', { name: target, exact: true }));
    if (!link) return failed('not_found');
    const facts = await inspect(link);
    // The browser can take the name from a picture or a style, which `facts` does not have.
    if (isSensitiveName(target) || isSensitiveLink(facts)) return blocked('sensitive_action');
    const { href, writtenHref } = facts.element;
    if (!isAllowed(writtenHref, href, facts.address)) return blocked('address_not_allowed');
    // The address is opened as if it had been typed. The link itself is never pressed.
    return navigate(href);
  };

  const fill = async (target: string, value: string): Promise<ActResult> => {
    const field = await only(
      page.getByLabel(target, { exact: true }).and(page.locator('input, textarea, select')),
    );
    if (!field) return failed('not_found');
    const { element, ...facts } = await inspect(field);
    if (
      isSensitiveName(target) ||
      isSensitiveForm({ element, ...facts }) ||
      looksLikeCardNumber(value)
    ) {
      return blocked('sensitive_action');
    }
    if (!TEXT_FIELDS.has(element.type) || !(await field.isEditable())) return failed('page_error');
    await field.fill(value);
    const isFilled = (await field.inputValue()) === value.replaceAll(/\r\n|\r/g, '\n');
    return isFilled ? DONE : failed('page_error');
  };

  const act: BrowserSession['act'] = async (action) => {
    ready = undefined;
    switch (action.type) {
      case 'open':
        return navigate(action.url);
      case 'follow_link':
        return followLink(action.target);
      case 'fill':
        return fill(action.target, action.value);
      case 'read': {
        const { title, pageText } = await inspect(page.locator('html'));
        const url = page.url();
        const name = title.trim().slice(0, 500) || new URL(url).hostname;
        return { outcome: 'done', page: { url, title: name, text: pageText } };
      }
      case 'screenshot':
        return { outcome: 'done', image: await page.screenshot({ type: 'png' }) };
    }
  };

  const prepareForm = async (target: string): Promise<PreparedForm | NotDone> => {
    ready = undefined;
    const button = await only(page.getByRole('button', { name: target, exact: true }));
    if (!button) return failed('not_found');
    const facts = await inspect(button);
    const { form, element } = facts;
    if (isSensitiveName(target) || isSensitiveForm(facts)) return blocked('sensitive_action');
    if (!form || !['submit', 'image'].includes(element.type)) return failed('not_found');
    if (!isAllowed(form.writtenAction, form.action, facts.address)) {
      return blocked('address_not_allowed');
    }
    // Everything else would send something that the approval cannot show, or somewhere else.
    const isPlain =
      ['GET', 'POST'].includes(form.method) &&
      form.encoding === URL_ENCODED &&
      ['', '_self'].includes(form.target.toLowerCase()) &&
      ['', 'utf-8'].includes(form.charset.trim().toLowerCase());
    if (!isPlain || !form.isValid) return failed('page_error');
    // The person has to be asked about the button that the browser found, by the name that it shows.
    if (!isSameName(shownOn(element), target)) return failed('page_error');
    ready = { button, facts };
    return prepared(facts, form);
  };

  const sendForm = async (): Promise<ActResult> => {
    const sending = ready;
    ready = undefined;
    if (!sending) return failed('page_error');
    const { button, facts } = sending;
    if ((await button.count()) !== 1 || !isSame(await inspect(button), facts) || !facts.form) {
      return failed('page_error');
    }
    const { action, values } = facts.form;
    const method = facts.form.method as 'GET' | 'POST';
    const url = method === 'GET' ? withValues(action, values) : action;
    const answered = Promise.withResolvers<ActResult | { readonly redirect: string }>();
    expected = {
      url,
      method,
      answer: async (request) => {
        const query = method === 'GET' ? new URL(request.url()).search : request.postData();
        // What the browser really sends is what the person has approved, and nothing else.
        if (!isSame([...new URLSearchParams(query ?? '')], asSent(values))) {
          answered.resolve(failed('page_error'));
          return undefined;
        }
        const reply = await site.submit({ url: action, method }, values, signal);
        if (reply.kind === 'redirect') {
          answered.resolve({ redirect: reply.to });
          return undefined;
        }
        const document = htmlOf(reply);
        answered.resolve('outcome' in document ? document : DONE);
        return 'outcome' in document ? undefined : document;
      },
    };
    address = url;
    const loaded = page.waitForEvent('load');
    // Not every form leads to a new page.
    loaded.catch(() => undefined);
    const late = Promise.withResolvers<ActResult>();
    const timer = setTimeout(() => late.resolve(failed('timeout')), ACTION_LIMIT_MS);
    try {
      await button.evaluate(sendFormOf);
      const result = await Promise.race([answered.promise, late.promise]);
      if ('redirect' in result) return await navigate(result.redirect, action);
      if (result.outcome === 'done') await loaded;
      return result;
    } finally {
      clearTimeout(timer);
      expected = undefined;
    }
  };

  /** Turns the errors of the browser into results, and notices a page that went away by itself. */
  const run = async <T extends object>(
    work: () => Promise<T>,
    { startsAnywhere = false } = {},
  ): Promise<T | NotDone> => {
    const isInPlace = (): boolean => page.url() === address;
    if (!startsAnywhere && !isInPlace()) return failed('page_error');
    try {
      const result = await work();
      const isUndone = 'reason' in result;
      return isUndone || isInPlace() ? result : failed('page_error');
    } catch (error) {
      return failed(error instanceof errors.TimeoutError ? 'timeout' : 'page_error');
    } finally {
      expected = undefined;
    }
  };

  const end = (): void => void close();
  signal.addEventListener('abort', end, { once: true });
  return {
    act: (action: Exclude<BrowserAction, { type: 'submit' }>) =>
      run(() => act(action), { startsAnywhere: action.type === 'open' }),
    prepareForm: (target) => run(() => prepareForm(target)),
    sendForm: () => run(sendForm),
    close: () => {
      signal.removeEventListener('abort', end);
      return close();
    },
  };
};
