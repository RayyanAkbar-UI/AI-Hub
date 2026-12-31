import type { AccountAccess, LocalState } from '@ai-hub/contracts';
import { installBrowserNetworkGuard, parseRuntimeConfig } from '@ai-hub/config';
import { createTranslator } from '@ai-hub/i18n';
import {
  createBrowserData,
  createBrowserTabSignal,
  createServerSession,
  DeletionNotNotedError,
  QuestionNotStoredError,
  type ProjectDeletionNote,
  type ServerClient,
} from '@ai-hub/server-client';
import '@ai-hub/ui/tokens.css';
// After the tokens, because it maps their font names to the bundled files.
import '@ai-hub/ui/fonts.css';
import {
  Banknote,
  Coins,
  MessageSquareText,
  ShieldCheck,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import {
  StrictMode,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { App } from './App.tsx';
import type { Extension, Readable, RunService } from './extension.ts';
import { PreferencesProvider, usePreferences, type PreferenceStores } from './preferences.tsx';
import { AccessBanner, EndedContext } from './access.tsx';
import { AccountPage } from './AccountPage.tsx';
import { AdminPage } from './AdminPage.tsx';
import { CreditsPage } from './CreditsPage.tsx';
import { FeedbackPage } from './FeedbackPage.tsx';
import { RealComposer } from './RealComposer.tsx';
import { RealPage } from './RealPage.tsx';
import { StatisticsConsent } from './StatisticsConsent.tsx';
import { Gate, GateFrame } from './Gate.tsx';
import './server.css';
import { closeWhileSignedOut, SelectionPanel } from './selection.tsx';
import { createGateStores, SETTINGS } from './server-stores.ts';
import { forgetOpenSince } from './open-since.ts';
import { SERVER_TEXTS } from './server-texts.ts';
import { useNow } from './use-now.ts';
import { costFrom } from './use-workflows.ts';

const useReadable = <T,>(source: Readable<T>): T =>
  useSyncExternalStore(source.subscribe, source.get, source.get);

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const gate = createGateStores();

/** Reads the global late, so blocked storage is reported on the screen and not as a failed start. */
const databases = {
  open: (name: string, version?: number) => indexedDB.open(name, version),
  deleteDatabase: (name: string) => indexedDB.deleteDatabase(name),
} as IDBFactory;

const createSession = () =>
  createServerSession({
    fetch: (input, init) => fetch(input, init),
    locks: navigator.locks,
    ...createBrowserData({ page: window, factory: databases, settings: SETTINGS }),
    tabs: createBrowserTabSignal(window, 'ai-hub-server-session'),
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key),
      keys: () => Object.keys(localStorage),
      subscribe: (listener) => {
        addEventListener('storage', listener);
        return () => removeEventListener('storage', listener);
      },
    },
  });
type Session = ReturnType<typeof createSession>;

const Banner = ({
  access,
  isLost,
  isPaused,
  deletions,
}: {
  readonly access: AccountAccess | null;
  readonly isLost: boolean;
  readonly isPaused: boolean;
  readonly deletions: readonly ProjectDeletionNote[];
}) => {
  const { t } = usePreferences();
  return (
    <div role="status" className="service-state">
      {isLost && (
        <p className="warning">
          <TriangleAlert size={20} aria-hidden="true" />
          {t('server.connectionLost')}
        </p>
      )}
      {isPaused && (
        <p className="warning">
          <TriangleAlert size={20} aria-hidden="true" />
          {t('server.paused')}
        </p>
      )}
      <AccessBanner access={access} />
      {deletions.map(({ projectId, title, status }) => (
        <p key={projectId} className="warning">
          <TriangleAlert size={20} aria-hidden="true" />
          {title === null
            ? t('memory.deletionWaitingHere')
            : t(status === 'refused' ? 'memory.deletionRefused' : 'memory.deletionWaiting', {
                name: title,
              })}
        </p>
      ))}
    </div>
  );
};

/** The access of the person. The server is asked again once it should have ended. */
const useAccess = (session: Session): AccountAccess | null => {
  const access = useReadable(session.access);
  const now = useNow();
  const isDue =
    access?.state === 'active' &&
    access.endsAt !== null &&
    Date.parse(access.endsAt) <= Date.parse(now);
  useEffect(() => {
    if (isDue) void session.refreshAccess();
  }, [session, isDue, now]);
  return access;
};

const Workspace = ({
  session,
  client,
  takesFocus,
}: {
  readonly session: Session;
  readonly client: ServerClient;
  readonly takesFocus: boolean;
}) => {
  const connection = useReadable(session.connection);
  const statement = useReadable(client.statement);
  const pending = useReadable(session.pending);
  const deletions = useReadable(client.deletions);
  const access = useAccess(session);
  const statistics = useReadable(session.statisticsConsent);
  const isAdmin = client.account.role === 'admin';
  const hasEnded = access !== null && access.state !== 'active';
  const service = useMemo(
    (): RunService => ({
      statement: client.statement,
      readBalance: client.readBalance,
      space: client.space,
      gone: client.gone,
      creditsOf: client.creditsOf,
      restore: client.restore,
      real: client.real,
      runBehind: (error) => (error instanceof QuestionNotStoredError ? error.runId : null),
    }),
    [client],
  );
  const status = useReadable(client.real.status);
  // The approval names one account, so the server refuses everybody else, who then sees nothing.
  const canSeeReal = status !== null;
  const real = useMemo(
    (): Extension['real'] =>
      status && {
        status,
        Composer: RealComposer,
      },
    [status],
  );
  const pages = useMemo(
    (): Extension['pages'] => [
      {
        view: 'credits',
        icon: Coins,
        label: 'nav.credits',
        content: <CreditsPage statement={client.statement} onRefresh={client.refreshCredits} />,
      },
      {
        view: 'account',
        icon: UserRound,
        label: 'nav.account',
        content: (
          <AccountPage
            account={client.account}
            access={access}
            onSignOut={session.signOut}
            onExport={session.exportData}
            onDelete={session.deleteAccount}
            isNotStorable={(error) => error instanceof DeletionNotNotedError}
            pending={pending}
            onDeleteLeftovers={session.deleteLeftovers}
            statistics={
              <StatisticsConsent
                consent={statistics}
                isAdmin={isAdmin}
                onSet={session.privacy.setStatistics}
              />
            }
          />
        ),
      },
      ...(canSeeReal
        ? [
            {
              view: 'real',
              icon: Banknote,
              label: 'nav.real',
              content: (
                <RealPage onRead={client.real.read} administration={client.real.administration} />
              ),
            } as const,
          ]
        : []),
      // Feedback goes to the administrator, who has no use for the own one.
      ...(isAdmin
        ? []
        : [
            {
              view: 'feedback',
              icon: MessageSquareText,
              label: 'nav.feedback',
              content: <FeedbackPage service={session.privacy} />,
            } as const,
          ]),
      // Everybody else gets the same answer at this address as at an unknown one.
      ...(client.administration && !hasEnded
        ? [
            {
              view: 'admin',
              icon: ShieldCheck,
              label: 'nav.admin',
              content: <AdminPage administration={client.administration} />,
            } as const,
          ]
        : []),
    ],
    [session, client, access, statistics, isAdmin, hasEnded, pending, canSeeReal],
  );
  const isLost = connection === 'lost';
  const isPaused = statement?.isPaused ?? false;
  const available = statement?.balance.available;
  const extension = useMemo(
    (): Extension => ({
      service,
      pages,
      banner: <Banner access={access} isLost={isLost} isPaused={isPaused} deletions={deletions} />,
      estimateKey: JSON.stringify([isLost, available]),
      takesFocus,
      real,
      selection: SelectionPanel,
    }),
    [service, real, pages, access, isLost, isPaused, deletions, available, takesFocus],
  );
  const costOf = useMemo(() => costFrom(client.creditsOf), [client]);
  return (
    <EndedContext value={hasEnded}>
      <App client={client} costOf={costOf} extension={extension} />
    </EndedContext>
  );
};

const Texts = ({
  stores,
  children,
}: {
  readonly stores: PreferenceStores;
  readonly children: ReactNode;
}) => (
  <PreferencesProvider stores={stores} replacements={SERVER_TEXTS}>
    {children}
  </PreferencesProvider>
);

/** Waits for the stored state, so that no wrong language flashes. */
const FIRST_SCREEN_LIMIT_MS = 1_000;

/** The workspace of one account. A new account gets a new one, so nothing on the screen is kept. */
const AccountWorkspace = ({
  session,
  client,
  takesFocus,
}: {
  readonly session: Session;
  readonly client: ServerClient;
  readonly takesFocus: boolean;
}) => {
  const [stores, setStores] = useState<PreferenceStores | null>(null);
  useEffect(() => {
    let ignore = false;
    const open = (state: LocalState | undefined): void => {
      // Without the state, the app reports the problem in the language of the entrance.
      if (ignore) return;
      const { account, isOpen } = client;
      setStores(gate.openAccount({ epoch: account.epoch, isOpen }, state));
    };
    void Promise.race([
      client.loadState().catch(() => undefined),
      new Promise<undefined>((resolve) => setTimeout(resolve, FIRST_SCREEN_LIMIT_MS, undefined)),
    ]).then(open);
    return () => {
      ignore = true;
    };
  }, [client]);
  useEffect(
    () => () => {
      if (stores) gate.carry(stores);
    },
    [stores],
  );
  if (!stores) return null;
  return (
    <Texts stores={stores}>
      <Workspace session={session} client={client} takesFocus={takesFocus} />
    </Texts>
  );
};

const Message = ({ text }: { readonly text: 'server.unreachableBody' }) => {
  const { t } = usePreferences();
  return <p role="status">{t(text)}</p>;
};

const ServerPage = ({ session }: { readonly session: Session }) => {
  const view = useReadable(session.view);
  const connection = useReadable(session.connection);
  const pending = useReadable(session.pending);
  /** True once the entrance was on the screen, so that a sign-in moves the focus. */
  const [cameFromGate, setCameFromGate] = useState(false);
  const isSignedOut = view.status === 'signed_out';
  if (isSignedOut && !cameFromGate) setCameFromGate(true);

  const reason = isSignedOut ? view.reason : null;
  useEffect(() => {
    // The address can name a conversation of the person who was here.
    if (reason === null) return;
    history.replaceState(null, '', location.pathname);
    forgetOpenSince();
  }, [reason]);

  switch (view.status) {
    case 'signed_in':
      return (
        <AccountWorkspace
          key={view.account.epoch}
          session={session}
          client={view.client}
          takesFocus={cameFromGate}
        />
      );
    case 'signed_out':
      return (
        <Texts stores={gate.stores}>
          <Gate
            reason={view.reason}
            pending={pending}
            isConnected={connection === 'ok'}
            onSignIn={session.signIn}
            onRedeem={session.redeem}
            onDeleteLeftovers={session.deleteLeftovers}
          />
        </Texts>
      );
    case 'unreachable':
      return (
        <Texts stores={gate.stores}>
          <GateFrame titleKey="server.unreachableTitle">
            <Message text="server.unreachableBody" />
          </GateFrame>
        </Texts>
      );
    case 'loading':
      return (
        <Texts stores={gate.stores}>
          <GateFrame titleKey="server.checking" />
        </Texts>
      );
  }
};

try {
  // Checked again here, in case the build was configured by something else.
  parseRuntimeConfig(__AI_HUB_CONFIG__);
  // The policy of the page allows only the server that delivered it. This is a second layer.
  installBrowserNetworkGuard(globalThis);
  const session = createSession();
  closeWhileSignedOut(session.view);
  session.start();
  createRoot(container).render(
    <StrictMode>
      <ServerPage session={session} />
    </StrictMode>,
  );
} catch (error) {
  console.error(error);
  container.role = 'alert';
  container.textContent = createTranslator(gate.stores.locale.get())('error.startup');
}
