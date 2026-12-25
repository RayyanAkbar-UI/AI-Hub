import { cleanSelection, MAX_SELECTION_CHARS } from '@ai-hub/contracts';

/** What one frame of the page answers. `hasFocus`: the person was last in this frame. */
export type FrameAnswer =
  | { readonly kind: 'text'; readonly text: string; readonly hasFocus: boolean }
  | { readonly kind: 'too_long'; readonly length: number; readonly hasFocus: boolean }
  | { readonly kind: 'none' | 'password' | 'document'; readonly hasFocus: boolean };

export type Selection =
  | { readonly kind: 'text'; readonly text: string; readonly removed: number }
  | { readonly kind: 'too_long'; readonly length: number }
  | { readonly kind: 'none' | 'password' | 'frame' | 'protected' };

/** More is only counted. It would be refused anyway. */
const MAX_READ_CHARS = 100_000;

/**
 * Runs once in every frame of the page that Chrome opens to the extension, apart from the scripts
 * of the page. It changes nothing and reads only the selection. Chrome sends its source text into
 * the page, so it must not use anything from outside. `null`: this frame is not for reading.
 */
export const readFrame = (maxChars: number): FrameAnswer | null => {
  // First of all, and whatever Chrome allows: with the access to 127.0.0.1 it also opens such
  // frames inside pages of other sites. Only a frame whose surrounding pages all have its own
  // origin goes on. For any other, the browser gives no `frameElement`.
  for (let view: Window = window; view !== view.parent; view = view.parent) {
    if (view.frameElement === null) return null;
  }

  // Not `document.activeElement`: a page can put an element of that name in its place.
  // Not `instanceof` either: the page around a frame has classes of its own.
  const activeIn = (root: Document | ShadowRoot): Element | null =>
    Reflect.get(
      root.nodeType === Node.DOCUMENT_NODE ? Document.prototype : ShadowRoot.prototype,
      'activeElement',
      root,
    );
  let active = activeIn(document);
  while (active instanceof HTMLElement) {
    const root = chrome.dom.openOrClosedShadowRoot(active);
    const inner = root && activeIn(root);
    if (!inner) break;
    active = inner;
  }

  let hasFocus = !['IFRAME', 'FRAME', 'OBJECT', 'EMBED'].includes(active?.tagName ?? '');
  for (let view: Window = window; hasFocus && view !== view.parent; view = view.parent) {
    const frame = view.frameElement;
    hasFocus = frame !== null && activeIn(frame.ownerDocument) === frame;
  }

  const isPassword = (node: Node | null | undefined): boolean =>
    node instanceof HTMLInputElement &&
    (node.type === 'password' ||
      // Shown as plain text by a "show password" button.
      /\b(?:current-password|new-password|one-time-code)\b/i.test(node.autocomplete));

  if (document.contentType === 'application/pdf') return { kind: 'document', hasFocus };
  // Chrome would give one dot for each character, and so the length.
  if (isPassword(active)) return { kind: 'password', hasFocus };
  const selection = window.getSelection();
  // The selection of a field without the focus. It names the place of the field, not the field.
  if (selection && isPassword(selection.anchorNode?.childNodes[selection.anchorOffset])) {
    if (selection.isCollapsed) return { kind: 'none', hasFocus };
  }
  const text = selection?.toString() ?? '';
  if (text.trim() === '') return { kind: 'none', hasFocus };
  return text.length > maxChars
    ? { kind: 'too_long', length: text.length, hasFocus }
    : { kind: 'text', text, hasFocus };
};

/** The one selection that the person means: where they were last, or else the first one. */
export const chooseSelection = (answers: readonly FrameAnswer[]): Selection => {
  const focused = answers.find(({ hasFocus }) => hasFocus);
  if (focused?.kind === 'password') return { kind: 'password' };
  if (focused?.kind === 'document') return { kind: 'protected' };
  const hasText = (answer: FrameAnswer) => answer.kind === 'text' || answer.kind === 'too_long';
  const chosen = focused && hasText(focused) ? focused : answers.find(hasText);
  if (chosen?.kind === 'too_long') return { kind: 'too_long', length: chosen.length };
  if (chosen?.kind !== 'text') return { kind: focused ? 'none' : 'frame' };
  const { text, removed } = cleanSelection(chosen.text);
  if (text === '') return { kind: 'none' };
  if (text.length > MAX_SELECTION_CHARS) return { kind: 'too_long', length: text.length };
  return { kind: 'text', text, removed };
};

export const readSelection = async (tabId: number): Promise<Selection> => {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: readFrame,
      args: [MAX_READ_CHARS] as const,
    });
    return chooseSelection(frames.flatMap(({ result }) => (result ? [result] : [])));
  } catch {
    // Pages of Chrome, its store and other extensions.
    return { kind: 'protected' };
  }
};
