import {
  InstructionSchema,
  MAX_INSTRUCTIONS,
  type Instruction,
  type LocalState,
  type Uuid,
} from '@ai-hub/contracts';
import { CircleAlert, Info, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { EndedNote, useHasEnded } from './access.tsx';
import { memoryConsentOf } from './memory.ts';
import { ConsentDialog, OutdatedConsent } from './MemoryConsent.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { setEditing } from './unsaved.ts';
import type { Workspace } from './use-workspace.ts';

const { title: Title, text: Text } = InstructionSchema.shape;
const MAX_TITLE_CHARS = Title.maxLength ?? undefined;
const MAX_TEXT_CHARS = Text.maxLength ?? 0;

type Fields = Pick<Instruction, 'title' | 'text' | 'isDefault'>;
const EMPTY: Fields = { title: '', text: '', isDefault: false };

/** Everything that was written and not saved. It stays while the person looks at other views. */
export interface InstructionEdits {
  /** The one in the form. Null for a new one. */
  readonly shown: Uuid | null;
  /** The same one for every try, so that a lost answer never makes two. */
  readonly newId: Uuid;
  readonly unsaved: Readonly<Record<Uuid, Fields>>;
}
const noEdits = (): InstructionEdits => ({
  shown: null,
  newId: crypto.randomUUID(),
  unsaved: {},
});

/** Lives as long as the workspace, and starts again with every new state. */
export const useInstructionEdits = (epoch: Uuid | undefined) => {
  const [edits, setEdits] = useState(noEdits);
  const [shownEpoch, setShownEpoch] = useState(epoch);
  if (shownEpoch !== epoch) {
    setShownEpoch(epoch);
    setEdits(noEdits());
  }
  const isEditing = Object.keys(edits.unsaved).length > 0;
  useEffect(() => {
    setEditing('instruction', isEditing);
    return () => setEditing('instruction', false);
  }, [isEditing]);
  return [edits, setEdits] as const;
};

const without = (unsaved: InstructionEdits['unsaved'], id: Uuid): Readonly<Record<Uuid, Fields>> =>
  Object.fromEntries(Object.entries(unsaved).filter(([other]) => other !== id));

export const InstructionsPage = ({
  state,
  workspace,
  edits,
  onEdits,
}: {
  readonly state: LocalState;
  readonly workspace: Workspace;
  readonly edits: InstructionEdits;
  readonly onEdits: (change: (current: InstructionEdits) => InstructionEdits) => void;
}) => {
  const { t, locale } = usePreferences();
  const hasEnded = useHasEnded();
  const { canStoreFiles } = workspace;
  const { instructions } = state;
  const { shown, newId, unsaved } = edits;
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState<Instruction | null>(null);
  const [problem, setProblem] = useState<'title' | 'text' | null>(null);
  const id = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const textField = useRef<HTMLTextAreaElement>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);

  // Deleted somewhere else, or never stored: what was written is saved as a new one.
  const stored = instructions.find((one) => one.id === shown);
  const key = stored?.id ?? shown ?? newId;
  const fields = unsaved[key] ?? stored ?? EMPTY;
  const isFull = !stored && instructions.length >= MAX_INSTRUCTIONS;

  const show = (next: Uuid | null): void => {
    setProblem(null);
    onEdits((current) => ({ ...current, shown: next }));
  };
  const write = (change: Partial<Fields>): void => {
    const { title, text, isDefault } = { ...fields, ...change };
    const next: Fields = { title, text, isDefault };
    const before = stored ?? EMPTY;
    const isSame = before.title === title && before.text === text && before.isDefault === isDefault;
    onEdits((current) => ({
      ...current,
      unsaved: isSame ? without(current.unsaved, key) : { ...current.unsaved, [key]: next },
    }));
  };
  const close = (): void => {
    setProblem(null);
    onEdits((current) => ({
      shown: null,
      newId: stored ? current.newId : crypto.randomUUID(),
      unsaved: without(current.unsaved, key),
    }));
  };

  const save = (hasAgreed: boolean): void => {
    setAsking(false);
    // An ID that was deleted is never accepted again.
    const target = stored || shown === null ? key : newId;
    void workspace
      .saveInstruction({
        id: target,
        title: fields.title.trim(),
        text: fields.text.trim(),
        isDefault: fields.isDefault,
        consentLocale: hasAgreed ? locale : undefined,
        memoryRevision: state.memoryRevision,
      })
      .then((isStored) => {
        if (!isStored) return;
        onEdits((current) => ({
          // Whoever went on writing or opened another one meanwhile keeps that.
          shown: current.shown === shown ? null : current.shown,
          newId: target === current.newId ? crypto.randomUUID() : current.newId,
          unsaved:
            current.unsaved[key] === unsaved[key] ? without(current.unsaved, key) : current.unsaved,
        }));
      });
  };
  const submit = (): void => {
    const missing =
      fields.title.trim() === '' ? 'title' : fields.text.trim() === '' ? 'text' : null;
    setProblem(missing);
    if (missing) (missing === 'title' ? nameField : textField).current?.focus();
    else if (memoryConsentOf(state, canStoreFiles)) save(false);
    else setAsking(true);
  };

  return (
    <>
      <h1 tabIndex={-1}>{t('instruction.title')}</h1>
      <p className="intro">{t('instruction.intro')}</p>
      <p className="mode-notice">
        <Info size={20} aria-hidden="true" />
        {t('instruction.simulated')}
      </p>
      <OutdatedConsent state={state} workspace={workspace} />

      <section className="panel" aria-labelledby={`${id}-list`}>
        <h2 id={`${id}-list`} ref={listTitle} tabIndex={-1}>
          {t('instruction.count', { count: instructions.length, limit: MAX_INSTRUCTIONS })}
        </h2>
        {instructions.length === 0 ? (
          <p className="helper">{t('instruction.empty')}</p>
        ) : (
          <ul className="notes">
            {instructions.map((one) => (
              <li key={one.id}>
                <div>
                  <p>
                    <strong>{one.title}</strong>{' '}
                    {one.isDefault && (
                      <span className="badge">{t('instruction.defaultBadge')}</span>
                    )}{' '}
                    {unsaved[one.id] && (
                      <span className="badge badge-warning">{t('workflow.unsaved')}</span>
                    )}
                  </p>
                  <p className="note-text">{one.text}</p>
                </div>
                <div className="item-actions">
                  {!hasEnded && (
                    <button
                      type="button"
                      className="button button-secondary button-icon"
                      aria-label={t('instruction.edit', { name: one.title })}
                      title={t('instruction.edit', { name: one.title })}
                      onClick={() => {
                        show(one.id);
                        nameField.current?.focus();
                      }}
                    >
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-secondary button-icon"
                    aria-label={t('instruction.delete', { name: one.title })}
                    title={t('instruction.delete', { name: one.title })}
                    onClick={() => setDeleting(one)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {hasEnded ? (
        <EndedNote text="access.noAdding" />
      ) : (
        <form
          className="panel instruction-editor"
          aria-labelledby={`${id}-form`}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <h2 id={`${id}-form`}>
            {stored ? t('instruction.edit', { name: stored.title }) : t('instruction.new')}
          </h2>
          {isFull && (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('instruction.limit')}
            </p>
          )}
          <label className="field field-wide">
            {t('instruction.name')}
            <input
              ref={nameField}
              type="text"
              autoComplete="off"
              maxLength={MAX_TITLE_CHARS}
              value={fields.title}
              aria-invalid={problem === 'title'}
              aria-describedby={problem === 'title' ? `${id}-problem` : undefined}
              onChange={(event) => write({ title: event.target.value })}
            />
          </label>
          {problem === 'title' && (
            <p id={`${id}-problem`} className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {t('instruction.needName')}
            </p>
          )}
          <label className="field field-wide">
            {t('instruction.text')}
            <textarea
              ref={textField}
              rows={5}
              maxLength={MAX_TEXT_CHARS}
              value={fields.text}
              aria-invalid={problem === 'text'}
              aria-describedby={problem === 'text' ? `${id}-hint ${id}-problem` : `${id}-hint`}
              onChange={(event) => write({ text: event.target.value })}
            />
          </label>
          <p id={`${id}-hint`} className="helper">
            {t('instruction.textHint', { limit: MAX_TEXT_CHARS })}
          </p>
          {problem === 'text' && (
            <p id={`${id}-problem`} className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {t('instruction.needText')}
            </p>
          )}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={fields.isDefault}
              aria-describedby={`${id}-default`}
              onChange={(event) => write({ isDefault: event.target.checked })}
            />
            {t('instruction.default')}
          </label>
          <p id={`${id}-default`} className="helper">
            {t('instruction.defaultHint')}
          </p>
          <div className="button-row">
            <button type="submit" className="button" disabled={isFull}>
              {t('instruction.save')}
            </button>
            {(shown !== null || unsaved[key]) && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  close();
                  nameField.current?.focus();
                }}
              >
                {t(unsaved[key] ? 'instruction.discard' : 'reset.cancel')}
              </button>
            )}
          </div>
        </form>
      )}

      {asking && !hasEnded && (
        <ConsentDialog
          canStoreFiles={canStoreFiles}
          onAllow={() => save(true)}
          onDecline={() => {
            setAsking(false);
            workspace.declineConsent('instruction_declined');
          }}
        />
      )}
      {deleting && instructions.some((one) => one.id === deleting.id) && (
        <ConfirmDialog
          title={t('instruction.deleteTitle')}
          body={t('instruction.deleteBody', { name: deleting.title })}
          cancel={t('reset.cancel')}
          confirm={t('instruction.deleteConfirm')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void workspace.deleteInstruction(deleting.id).then((isGone) => {
              if (isGone) listTitle.current?.focus();
            });
          }}
        />
      )}
    </>
  );
};
