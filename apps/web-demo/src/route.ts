import type { Uuid } from '@ai-hub/contracts';
import { useSyncExternalStore } from 'react';

export const TASK_VIEWS = [
  'chat',
  'research',
  'documents',
  'studio',
  'developer',
  'agent',
  'voice',
  'automation',
] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

/** Views that only the page for the local server has. */
export type ExtraView = 'credits' | 'account' | 'feedback' | 'admin';

const WORKFLOW_PAGES = ['new', 'example', 'edit', 'start', 'run'] as const;
export type WorkflowPage = 'list' | (typeof WORKFLOW_PAGES)[number];

const SCHEDULE_PAGES = ['new', 'edit', 'due'] as const;

/** Views whose address says nothing more. */
const PLAIN_VIEWS = ['conversations', 'settings', 'instructions', 'temporary'] as const;

/**
 * `conversation` is a stored one, `new`, or null if the address names none. Then the chat view
 * shows the latest conversation and the other views start a new one.
 */
export type Route =
  | {
      readonly view: TaskView;
      /** A UUID or `new`. */
      readonly conversation: string | null;
      /** The project of a new conversation. */
      readonly project: Uuid | null;
    }
  | { readonly view: (typeof PLAIN_VIEWS)[number] | ExtraView }
  | { readonly view: 'projects'; readonly project: Uuid | null }
  | {
      readonly view: 'workflows';
      readonly page: WorkflowPage;
      /** The workflow or its run. Null on the pages that need none. */
      readonly id: Uuid | null;
    }
  | {
      readonly view: 'schedules';
      readonly page: 'list' | (typeof SCHEDULE_PAGES)[number];
      /** The schedule, or on the page `new` its workflow if one is chosen already. */
      readonly id: Uuid | null;
      /** The planned time on the page `due`, in milliseconds as in the address. */
      readonly dueAt: number | null;
    };

const HOME: Route = { view: 'chat', conversation: null, project: null };

/** Anything unknown leads to the start, like an unknown path does. */
export const parseRoute = (hash: string, extraViews: readonly ExtraView[] = []): Route => {
  const [view, first = '', second = '', third = ''] = hash.replace(/^#/, '').split('/');
  const plainView = PLAIN_VIEWS.find((known) => known === view);
  if (plainView) return { view: plainView };
  const extraView = extraViews.find((known) => known === view);
  if (extraView) return { view: extraView };
  if (view === 'projects') return { view, project: first || null };
  if (view === 'workflows') {
    const page = WORKFLOW_PAGES.find((known) => known === first);
    if (page === 'new' || page === 'example') return { view, page, id: null };
    return page && second ? { view, page, id: second } : { view, page: 'list', id: null };
  }
  if (view === 'schedules') {
    const page = SCHEDULE_PAGES.find((known) => known === first);
    const dueAt = /^\d{1,14}$/.test(third) ? Number(third) : null;
    if (page === 'new') return { view, page, id: second || null, dueAt: null };
    if (page === 'edit' && second) return { view, page, id: second, dueAt: null };
    if (page === 'due' && second && dueAt !== null) return { view, page, id: second, dueAt };
    return { view, page: 'list', id: null, dueAt: null };
  }
  const taskView = TASK_VIEWS.find((known) => known === view);
  if (!taskView) return HOME;
  return { view: taskView, conversation: first || null, project: second || null };
};

export const routeHref = (route: Route): string => {
  if (route.view === 'schedules') {
    if (route.page === 'list') return '#schedules';
    const parts = [route.page, route.id, route.dueAt].filter((part) => part !== null);
    return `#schedules/${parts.join('/')}`;
  }
  if ('page' in route) {
    if (route.page === 'list') return '#workflows';
    return `#workflows/${route.page}${route.id === null ? '' : `/${route.id}`}`;
  }
  if (!('project' in route)) return `#${route.view}`;
  if (!('conversation' in route)) return route.project ? `#projects/${route.project}` : '#projects';
  const parts = [route.view, route.conversation, route.project].filter((part) => part !== null);
  return `#${parts.join('/')}`;
};

export const newTaskHref = (project: Uuid | null = null): string =>
  routeHref({ view: 'chat', conversation: 'new', project });

/** Fired by `navigate`, because changing the history does not fire `hashchange`. */
const NAVIGATED = 'ai-hub:navigated';

/**
 * Moves to another view from code. Links use plain `href`s instead. With `replace`, only the
 * address of what is already on the screen changes, so the focus and the notice stay.
 */
export const navigate = (route: Route, { replace = false } = {}): void => {
  const href = routeHref(route);
  if (href === location.hash) return;
  if (replace) history.replaceState(null, '', href);
  else history.pushState(null, '', href);
  dispatchEvent(new CustomEvent(NAVIGATED, { detail: { replace } }));
};

const subscribe = (listener: () => void): (() => void) => {
  addEventListener('hashchange', listener);
  addEventListener('popstate', listener);
  addEventListener(NAVIGATED, listener);
  return () => {
    removeEventListener('hashchange', listener);
    removeEventListener('popstate', listener);
    removeEventListener(NAVIGATED, listener);
  };
};

/** The address without its fragment never changes, so the offline worker is not involved. */
export const useHash = (): string => useSyncExternalStore(subscribe, () => location.hash);

/** Calls back after a move to another view, once that view is on the screen. */
export const onMoved = (listener: (byLink: boolean) => void): (() => void) => {
  const byLink = (): void => void setTimeout(listener, 0, true);
  const byCode = (event: Event): void => {
    if ((event as CustomEvent<{ replace: boolean }>).detail.replace) return;
    setTimeout(listener, 0, false);
  };
  addEventListener('hashchange', byLink);
  addEventListener(NAVIGATED, byCode);
  return () => {
    removeEventListener('hashchange', byLink);
    removeEventListener(NAVIGATED, byCode);
  };
};
