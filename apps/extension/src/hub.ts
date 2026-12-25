import {
  SELECTION_STATE_ATTRIBUTE,
  SelectionReceivedSchema,
  type SelectionHandoff,
} from '@ai-hub/contracts';

/** Chrome has no smaller permission: a pattern without a port covers every port. */
export const HUB_HOSTS = { origins: ['http://127.0.0.1/*'] } as const;

const hubOrigin = (port: number): string => `http://127.0.0.1:${port}`;

const LOAD_LIMIT_MS = 10_000;
const READY_LIMIT_MS = 6_000;
const ANSWER_LIMIT_MS = 4_000;

/** `sent` only if the page has said that it shows this text. */
export type HandoverResult = 'sent' | 'not_running' | 'signed_out' | 'not_ready' | 'no_answer';

interface Delivery {
  readonly state: 'signed_out' | 'not_ready' | 'no_answer' | 'answered';
  readonly answer?: unknown;
}

/**
 * Runs in the page of AI Hub, apart from its scripts. It gives the text to nobody unless the page
 * is at the right address and says that it takes a selection. It must not use anything from outside.
 */
const deliver = async (
  /** As JSON, because Chrome leaves out every `null` on the way into a page. */
  message: string,
  origin: string,
  attribute: string,
  readyLimit: number,
  answerLimit: number,
): Promise<Delivery> => {
  const handoff = JSON.parse(message) as SelectionHandoff;
  const end = Date.now() + readyLimit;
  for (;;) {
    if (location.origin !== origin) return { state: 'not_ready' };
    const state = document.documentElement.getAttribute(attribute);
    if (state === 'signed_out') return { state };
    if (state === 'ready') break;
    if (Date.now() > end) return { state: 'not_ready' };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return new Promise((resolve) => {
    const finish = (delivery: Delivery): void => {
      clearTimeout(timer);
      removeEventListener('message', onMessage);
      resolve(delivery);
    };
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== window || event.origin !== origin) return;
      const answer = event.data;
      if (typeof answer !== 'object' || answer === null) return;
      if (!('id' in answer) || answer.id !== handoff.id || !('kind' in answer)) return;
      // The text itself comes by here as well, because the page and this script share the window.
      if (answer.kind !== handoff.kind) finish({ state: 'answered', answer });
    };
    const timer = setTimeout(finish, answerLimit, { state: 'no_answer' });
    addEventListener('message', onMessage);
    window.postMessage(handoff, origin);
  });
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Until the tab shows the page and not the empty one that a new tab begins with. */
const loaded = async (tabId: number, origin: string): Promise<boolean> => {
  const end = Date.now() + LOAD_LIMIT_MS;
  while (Date.now() < end) {
    const { status, url } = await chrome.tabs.get(tabId);
    if (status === 'complete' && url !== undefined && new URL(url).origin === origin) return true;
    await wait(100);
  }
  return false;
};

const deliverTo = async (
  tabId: number,
  handoff: SelectionHandoff,
  origin: string,
): Promise<HandoverResult> => {
  let delivery: Delivery | undefined;
  try {
    if (!(await loaded(tabId, origin))) return 'not_running';
    const running = chrome.scripting.executeScript({
      target: { tabId },
      func: deliver,
      args: [
        JSON.stringify(handoff),
        origin,
        SELECTION_STATE_ATTRIBUTE,
        READY_LIMIT_MS,
        ANSWER_LIMIT_MS,
      ] as const,
    });
    // A page that hangs never answers at all.
    const limit = wait(READY_LIMIT_MS + ANSWER_LIMIT_MS + 2_000).then(() => null);
    const frames = await Promise.race([running, limit]);
    if (!frames) return 'no_answer';
    delivery = frames[0]?.result;
  } catch {
    // Chrome shows its own error page, or the tab was closed.
    return 'not_running';
  }
  if (delivery?.state !== 'answered') return delivery?.state ?? 'no_answer';
  const received = SelectionReceivedSchema.safeParse(delivery.answer);
  return received.success ? 'sent' : 'no_answer';
};

/** The tab of AI Hub that the person used last. A sleeping one could not take anything. */
const findTab = async (origin: string): Promise<chrome.Tab | undefined> => {
  const [url] = HUB_HOSTS.origins;
  const tabs = await chrome.tabs.query({ url });
  return tabs
    .filter((tab) => tab.url !== undefined && new URL(tab.url).origin === origin)
    .filter(({ discarded, frozen }) => !discarded && frozen !== true)
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
};

/** Shows the tab. The popup of the extension closes with it. */
export const showTab = async (tabId: number): Promise<void> => {
  const { windowId } = await chrome.tabs.get(tabId);
  await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(windowId, { focused: true });
};

/**
 * Gives the text to a tab of AI Hub, or to a new one in the background. No tab comes to the front
 * here, because the popup would close before it can say what went wrong.
 */
export const handOver = async (
  handoff: SelectionHandoff,
  port: number,
): Promise<{ readonly result: HandoverResult; readonly tabId: number | null }> => {
  const origin = hubOrigin(port);
  const found = (await findTab(origin))?.id;
  if (found !== undefined) {
    const result = await deliverTo(found, handoff, origin);
    // An old tab can still show the error page from before the server was started.
    if (result !== 'not_running') return { result, tabId: found };
  }
  const { id: tabId } = await chrome.tabs.create({ url: `${origin}/`, active: false });
  if (tabId === undefined) return { result: 'not_running', tabId: null };
  const result = await deliverTo(tabId, handoff, origin);
  if (result !== 'not_running') return { result, tabId };
  await chrome.tabs.remove(tabId).catch(() => undefined);
  return { result, tabId: null };
};
