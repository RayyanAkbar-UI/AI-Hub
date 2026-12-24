import {
  AiHubError,
  InviteTokenSchema,
  RedeemInviteRequestSchema,
  type RedeemInviteRequest,
  type SignInRequest,
} from '@ai-hub/contracts';
import { ERROR_MESSAGE_KEYS, type MessageKey } from '@ai-hub/i18n';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLInputAutoCompleteAttribute,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { ModeBadge } from './Header.tsx';
import { usePreferences } from './preferences.tsx';
import { LanguageChoice, ThemeChoice } from './Segmented.tsx';

/** Stored with the account. Change it whenever the meaning of the consent text changes. */
const CONSENT_VERSION = 'local-server-1';

type PlainText = Extract<MessageKey, `server.${string}` | `error.${string}`>;
type GateText = Exclude<
  PlainText,
  | 'server.creditsAmount'
  | 'server.heldNow'
  | 'server.runCredits'
  | 'server.runHeld'
  | 'server.accountConsentAt'
>;

/** The entrance and every other screen without a workspace. It says that all is simulated. */
export const GateFrame = ({
  titleKey,
  takesFocus = false,
  children,
}: {
  readonly titleKey: GateText;
  /** The workspace was on the screen before, so whatever had the focus is gone. */
  readonly takesFocus?: boolean;
  readonly children?: ReactNode;
}) => {
  const { t } = usePreferences();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) heading.current?.focus({ preventScroll: true });
  }, [takesFocus]);
  return (
    <>
      <header className="app-header" aria-label={t('nav.header')}>
        <span className="wordmark">AI Hub</span>
        <ModeBadge />
        <div className="header-settings">
          <LanguageChoice />
          <ThemeChoice />
        </div>
      </header>
      <main id="main" className="gate">
        <h1 ref={heading} tabIndex={-1}>
          {t(titleKey)}
        </h1>
        <p className="mode-notice">
          <Info size={20} aria-hidden="true" />
          {t('mode.mockNotice')}
        </p>
        {children}
      </main>
    </>
  );
};

const TextField = ({
  name,
  labelKey,
  hintKey,
  type,
  autoComplete,
  error,
}: {
  readonly name: string;
  readonly labelKey: GateText;
  readonly hintKey?: GateText;
  readonly type: 'text' | 'email' | 'password';
  readonly autoComplete: HTMLInputAutoCompleteAttribute;
  readonly error: GateText | undefined;
}) => {
  const { t } = usePreferences();
  const id = useId();
  return (
    <div className="field field-wide">
      <label htmlFor={id}>{t(labelKey)}</label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={error !== undefined}
        aria-describedby={[hintKey && `${id}-hint`, error && `${id}-error`]
          .filter(Boolean)
          .join(' ')}
      />
      {hintKey && (
        <span id={`${id}-hint`} className="helper">
          {t(hintKey)}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {t(error)}
        </span>
      )}
    </div>
  );
};

type Errors = Readonly<Partial<Record<string, GateText>>>;

const isSampleAddress = (email: string): boolean =>
  RedeemInviteRequestSchema.shape.email.safeParse(email).success &&
  email.toLowerCase().endsWith('.test');

/** Reads the fields only when the form is sent, so that no secret is kept in the state. */
const EntranceForm = <T,>({
  titleKey,
  action,
  read,
  refused,
  onSend,
  children,
}: {
  readonly titleKey: GateText;
  readonly action: GateText;
  readonly read: (field: (name: string) => string) => {
    readonly input: T;
    readonly errors: Errors;
  };
  /** For INVALID_INPUT, which does not say what is wrong. */
  readonly refused: GateText;
  readonly onSend: (input: T) => Promise<void>;
  readonly children: (errors: Errors) => ReactNode;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<GateText | null>(null);
  const [isSending, setIsSending] = useState(false);

  const send = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isSending) return;
    const data = new FormData(event.currentTarget);
    const { input, errors: found } = read((name) => {
      const value = data.get(name);
      return typeof value === 'string' ? value : '';
    });
    setErrors(found);
    setFailure(null);
    const [first] = Object.keys(found);
    if (first !== undefined) {
      const field = form.current?.elements.namedItem(first);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    setIsSending(true);
    try {
      await onSend(input);
    } catch (error) {
      const code = error instanceof AiHubError ? error.data.code : null;
      setFailure(
        code === 'INVALID_INPUT' ? refused : code ? ERROR_MESSAGE_KEYS[code] : 'error.unexpected',
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id}>{t(titleKey)}</h2>
      <form ref={form} noValidate onSubmit={(event) => void send(event)}>
        {children(errors)}
        <div role="alert" className="form-failure">
          {failure && (
            <p className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {t(failure)}
            </p>
          )}
        </div>
        <div className="button-row">
          {/* Not disabled while it works, so that it keeps the focus. */}
          <button type="submit" className="button" aria-disabled={isSending}>
            {t(isSending ? 'server.working' : action)}
          </button>
        </div>
      </form>
    </section>
  );
};

export interface GateProps {
  readonly reason: 'signed_out' | 'ended' | 'deleted' | 'deletion_unconfirmed' | null;
  readonly hasLeftovers: boolean;
  readonly isConnected: boolean;
  readonly onSignIn: (input: SignInRequest) => Promise<void>;
  readonly onRedeem: (input: RedeemInviteRequest) => Promise<void>;
  readonly onDeleteLeftovers: () => Promise<void>;
}

const REASONS = {
  signed_out: 'server.signedOut',
  ended: 'server.sessionEnded',
  deleted: 'server.accountDeleted',
  deletion_unconfirmed: 'server.deletionUnconfirmed',
} as const;

export const Gate = ({
  reason,
  hasLeftovers,
  isConnected,
  onSignIn,
  onRedeem,
  onDeleteLeftovers,
}: GateProps) => {
  const { t, locale } = usePreferences();
  const isDeletion = reason === 'deleted' || reason === 'deletion_unconfirmed';
  return (
    <GateFrame titleKey="server.gateTitle" takesFocus={reason !== null}>
      <div role="status" className="status">
        {reason && t(REASONS[reason])}
        {isDeletion && !hasLeftovers && <> {t('server.localDeleted')}</>}
      </div>
      {!isConnected && (
        <p className="warning">
          <TriangleAlert size={20} aria-hidden="true" />
          {t('server.unreachableTitle')}
        </p>
      )}
      {hasLeftovers && (
        <div className="panel">
          <p className="warning">
            <TriangleAlert size={20} aria-hidden="true" />
            {t('server.localLeft')}
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button button-danger"
              // It stays on the screen if this fails.
              onClick={() => void onDeleteLeftovers().catch(() => undefined)}
            >
              {t('server.localRetry')}
            </button>
          </div>
        </div>
      )}
      <p className="intro">{t('server.gateIntro')}</p>

      <EntranceForm<SignInRequest>
        titleKey="server.signInTitle"
        action="server.signIn"
        refused="server.signInRefused"
        read={(field) => {
          const input = { email: field('email').trim(), password: field('password') };
          return {
            input,
            errors: {
              ...(!isSampleAddress(input.email) && { email: 'server.emailInvalid' }),
              ...(input.password === '' && { password: 'server.passwordMissing' }),
            },
          };
        }}
        onSend={onSignIn}
      >
        {(errors) => (
          <>
            <TextField
              name="email"
              type="email"
              labelKey="server.email"
              autoComplete="username"
              error={errors.email}
            />
            <TextField
              name="password"
              type="password"
              labelKey="server.password"
              autoComplete="current-password"
              error={errors.password}
            />
          </>
        )}
      </EntranceForm>

      <EntranceForm<RedeemInviteRequest>
        titleKey="server.inviteTitle"
        action="server.redeem"
        refused="server.redeemRefused"
        read={(field) => {
          const input: RedeemInviteRequest = {
            invite: field('invite').trim(),
            email: field('email').trim(),
            password: field('password'),
            displayName: field('name').trim(),
            consentVersion: CONSENT_VERSION,
            displayedLocale: locale,
          };
          const { password, displayName } = RedeemInviteRequestSchema.shape;
          return {
            input,
            // In the order on the screen, because the first one gets the focus.
            errors: {
              ...(!InviteTokenSchema.safeParse(input.invite).success && {
                invite: 'server.inviteInvalid',
              }),
              ...(!displayName.safeParse(input.displayName).success && {
                name: 'server.nameInvalid',
              }),
              ...(!isSampleAddress(input.email) && { email: 'server.emailInvalid' }),
              ...(!password.safeParse(input.password).success && {
                password: 'server.passwordInvalid',
              }),
              ...(field('consent') === '' && { consent: 'server.consentMissing' }),
            },
          };
        }}
        onSend={onRedeem}
      >
        {(errors) => (
          <>
            <TextField
              name="invite"
              // Hidden like a password, because whoever reads it can use it.
              type="password"
              labelKey="server.invite"
              hintKey="server.inviteHint"
              autoComplete="off"
              error={errors.invite}
            />
            <TextField
              name="name"
              type="text"
              labelKey="server.name"
              autoComplete="off"
              error={errors.name}
            />
            <TextField
              name="email"
              type="email"
              labelKey="server.email"
              hintKey="server.emailHint"
              autoComplete="username"
              error={errors.email}
            />
            <TextField
              name="password"
              type="password"
              labelKey="server.password"
              hintKey="server.passwordHint"
              autoComplete="new-password"
              error={errors.password}
            />
            <Consent error={errors.consent} />
          </>
        )}
      </EntranceForm>

      <p className="warning">
        <TriangleAlert size={20} aria-hidden="true" />
        {t('server.gateStorage')}
      </p>
    </GateFrame>
  );
};

const Consent = ({ error }: { readonly error: GateText | undefined }) => {
  const { t } = usePreferences();
  const id = useId();
  return (
    <div className="consent">
      <h3>{t('server.consentTitle')}</h3>
      <p id={`${id}-body`}>{t('server.consentBody')}</p>
      <label className="checkbox">
        <input
          type="checkbox"
          name="consent"
          value="agreed"
          aria-invalid={error !== undefined}
          aria-describedby={error ? `${id}-body ${id}-error` : `${id}-body`}
        />
        {t('server.consentAgree')}
      </label>
      {error && (
        <span id={`${id}-error`} className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {t(error)}
        </span>
      )}
    </div>
  );
};
