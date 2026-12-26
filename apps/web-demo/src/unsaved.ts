/**
 * Marks the page while something the person wrote or deleted is not stored yet. The browser then
 * asks before it leaves the page, and the Windows app waits before it closes its window.
 */
const MARK = 'data-unsaved';
/** Its value once the person has seen that the Windows app could not close safely. */
const WARNED = 'warned';
let pending = 0;
/** The last draft could not be stored. It is only on the screen until a later one is. */
let draftFailed = false;
/** An editor holds changes that the person has not saved. */
let isEditing = false;

const update = (): void => {
  // Keeps the value while it stays unsaved.
  document.documentElement.toggleAttribute(MARK, pending > 0 || draftFailed || isEditing);
};

export const isUnsaved = (): boolean => document.documentElement.hasAttribute(MARK);

/** Follows one write. The caller still handles its error. */
export const trackSave = (saving: Promise<unknown>): void => {
  pending += 1;
  update();
  const done = (): void => {
    pending -= 1;
    update();
  };
  saving.then(done, done);
};

export const setDraftFailed = (failed: boolean): void => {
  draftFailed = failed;
  update();
};

export const setEditing = (editing: boolean): void => {
  isEditing = editing;
  update();
};

/** Sent by the Windows app when it kept its window open because of the mark. See main.rs. */
const CLOSE_REFUSED = 'ai-hub:close-refused';

export const guardLeaving = (
  /** Gets whether the only reason is an editor, whose changes the person can save or discard. */
  onRefused: (isOnlyEditing: boolean) => void,
): (() => void) => {
  const ask = (event: BeforeUnloadEvent): void => {
    if (isUnsaved()) event.preventDefault();
  };
  const warn = (): void => {
    if (!isUnsaved()) return;
    document.documentElement.setAttribute(MARK, WARNED);
    onRefused(isEditing && pending === 0 && !draftFailed);
  };
  addEventListener('beforeunload', ask);
  addEventListener(CLOSE_REFUSED, warn);
  return () => {
    removeEventListener('beforeunload', ask);
    removeEventListener(CLOSE_REFUSED, warn);
  };
};
