import { useLayoutEffect, useId, useRef, type ReactNode } from 'react';

/**
 * Open for as long as it is rendered. The native modal dialog traps focus and gives it back when
 * it closes. The first button gets the focus, so put the safe choice first.
 */
export const Modal = ({
  title,
  onDismiss,
  children,
  actions,
}: {
  readonly title: string;
  /** Escape. It must be the safe choice. */
  readonly onDismiss: () => void;
  readonly children: ReactNode;
  readonly actions: ReactNode;
}) => {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // A layout effect, because it must close before the element is removed to give the focus back.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // The first button has the focus, but a long dialog is read from its beginning.
    if (element) element.scrollTop = 0;
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      // The browser may close it without asking when Escape is pressed again.
      onClose={(event) => {
        if (!event.currentTarget.open) onDismiss();
      }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className="dialog-body">
        {children}
      </div>
      <div className="dialog-actions">{actions}</div>
    </dialog>
  );
};

export const ConfirmDialog = ({
  title,
  body,
  cancel,
  confirm,
  onCancel,
  onConfirm,
}: {
  readonly title: string;
  readonly body: ReactNode;
  readonly cancel: string;
  readonly confirm: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) => (
  <Modal
    title={title}
    onDismiss={onCancel}
    actions={
      <>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          {cancel}
        </button>
        <button type="button" className="button button-danger" onClick={onConfirm}>
          {confirm}
        </button>
      </>
    }
  >
    {typeof body === 'string' ? <p>{body}</p> : body}
  </Modal>
);
