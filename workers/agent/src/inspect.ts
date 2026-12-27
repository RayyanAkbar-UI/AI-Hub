import type { FormValue } from '@ai-hub/fixtures';

export interface ControlFacts {
  readonly type: string;
  readonly name: string;
  readonly value: string;
  readonly label: string;
  readonly autocomplete: string;
  /** Everything else that names it, also what the page does not show. */
  readonly names: readonly string[];
  readonly isVisible: boolean;
  /** Shows dots instead of letters, although it is not a password field. */
  readonly isMasked: boolean;
}

export interface FormFacts {
  /** Without the part after `#`, as the browser sends it. */
  readonly action: string;
  /** The same as the page writes it. */
  readonly writtenAction: string;
  readonly method: string;
  readonly encoding: string;
  readonly target: string;
  readonly charset: string;
  readonly isValid: boolean;
  readonly text: string;
  readonly names: readonly string[];
  readonly controls: readonly ControlFacts[];
  /** What would be sent, in this order. */
  readonly values: readonly FormValue[];
  readonly hasFile: boolean;
}

/** What a page and one of its elements really are. */
export interface ElementFacts {
  readonly address: string;
  readonly title: string;
  readonly headings: readonly string[];
  readonly pageText: string;
  /** Anywhere on the page. */
  readonly hasPasswordField: boolean;
  readonly element: ControlFacts & {
    readonly text: string;
    /** What a person can see on a button. Empty if a part of its text cannot be seen. */
    readonly shown: string;
    readonly href: string;
    /** The same as the page writes it. */
    readonly writtenHref: string;
  };
  readonly form: FormFacts | null;
}

/**
 * Runs in the page. It uses the functions of the browser's own prototypes, because an element with a
 * name such as `action` or `elements` replaces the property of its form or of the document.
 */
export const inspectElement = (element: Element): ElementFacts => {
  const get = <T extends object, K extends keyof T & string>(
    prototype: T,
    property: K,
    of: T,
  ): T[K] => Object.getOwnPropertyDescriptor(prototype, property)?.get?.call(of) as T[K];
  const find = (selector: string): Element[] => [
    ...Document.prototype.querySelectorAll.call(document, selector),
  ];
  const textOf = (node: Element | null | undefined): string =>
    node instanceof HTMLElement ? node.innerText : (node?.textContent ?? '');

  const describe = (control: Element): ControlFacts => {
    // Not every element has these.
    const field: Partial<HTMLInputElement> = control;
    const box = control.getBoundingClientRect();
    const attribute = (name: string): string => control.getAttribute(name) ?? '';
    const labelledBy = attribute('aria-labelledby')
      .split(/\s+/)
      .flatMap((id) => (id ? find(`#${CSS.escape(id)}`) : []));
    const labels = [...(field.labels ?? []), ...labelledBy].map(textOf);
    const type = field.type ?? '';
    return {
      type,
      name: attribute('name'),
      value: field.value ?? '',
      label: (labels.join(' ') || attribute('aria-label') || attribute('placeholder'))
        .replace(/\s+/g, ' ')
        .trim(),
      autocomplete: attribute('autocomplete'),
      names: [
        ...labels,
        ...['name', 'id', 'aria-label', 'placeholder', 'title', 'alt'].map(attribute),
        ...(['submit', 'button', 'reset', 'image'].includes(type)
          ? [attribute('value'), textOf(control)]
          : []),
      ],
      isVisible:
        type !== 'hidden' &&
        control.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        box.width > 2 &&
        box.height > 2 &&
        box.right + window.scrollX > 0 &&
        box.bottom + window.scrollY > 0,
      isMasked: !['', 'none'].includes(
        getComputedStyle(control).getPropertyValue('-webkit-text-security'),
      ),
    };
  };

  const describeForm = (form: HTMLFormElement): FormFacts => {
    const prototype = HTMLFormElement.prototype;
    const attribute = (name: string): string =>
      Element.prototype.getAttribute.call(form, name) ?? '';
    /** The button can replace what the form says. */
    const chosen = (
      name: 'action' | 'method' | 'enctype',
      property: 'formAction' | 'formMethod' | 'formEnctype',
    ): string =>
      element.hasAttribute(`form${name}`)
        ? String(Reflect.get(element, property))
        : get(prototype, name, form);
    const controls = [...get(prototype, 'elements', form)];
    const isSubmitter =
      (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) &&
      ['submit', 'image'].includes(element.type);
    const data = [...new FormData(form, isSubmitter ? element : null)];
    return {
      action: chosen('action', 'formAction').replace(/#.*$/s, ''),
      writtenAction: element.getAttribute('formaction') ?? attribute('action'),
      method: chosen('method', 'formMethod').toUpperCase(),
      encoding: chosen('enctype', 'formEnctype'),
      target: element.getAttribute('formtarget') ?? attribute('target'),
      charset: attribute('accept-charset'),
      isValid: prototype.checkValidity.call(form),
      text: get(HTMLElement.prototype, 'innerText', form),
      names: ['name', 'id', 'aria-label', 'title'].map(attribute),
      controls: controls.map(describe),
      values: data.map(([name, value]) => [name, typeof value === 'string' ? value : '']),
      hasFile: data.some(([, value]) => typeof value !== 'string'),
    };
  };

  /** Whether letters with the style of this element can be seen. */
  const showsText = (of: Element): boolean => {
    const { color, webkitTextFillColor } = getComputedStyle(of);
    return (
      of.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      // `transparent` and every other color without strength is written like this.
      ![color, webkitTextFillColor].some((one) => /^rgba\(.*,\s*0\)$|\/\s*0%?\)$/.test(one))
    );
  };
  const isInside = (inner: DOMRect, outer: DOMRect): boolean =>
    inner.width > 2 &&
    inner.height > 2 &&
    inner.left >= outer.left - 1 &&
    inner.right <= outer.right + 1 &&
    inner.top >= outer.top - 1 &&
    inner.bottom <= outer.bottom + 1;
  /**
   * The value of a button is only shown if it is an `input` with that purpose. In a `button` or a
   * picture it is only sent.
   */
  const shownOn = (button: Element): string => {
    if (button instanceof HTMLInputElement) {
      const style = getComputedStyle(button);
      const isShown =
        ['submit', 'button', 'reset'].includes(button.type) &&
        showsText(button) &&
        parseFloat(style.fontSize) > 2 &&
        parseFloat(style.textIndent) === 0;
      return isShown ? button.value : '';
    }
    const box = button.getBoundingClientRect();
    const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      if (!text.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const isSeen =
        text.parentElement !== null &&
        showsText(text.parentElement) &&
        isInside(range.getBoundingClientRect(), box);
      if (!isSeen) return '';
    }
    return textOf(button);
  };

  const form = (element as HTMLInputElement).form;
  return {
    address: location.href,
    title: textOf(find('title')[0]),
    headings: find('h1, h2, h3, h4, h5, h6, legend, [role=heading]').map(textOf),
    pageText: find('body').map(textOf).join('\n'),
    hasPasswordField: find('input').some(
      (input) => (input as HTMLInputElement).type === 'password',
    ),
    element: {
      ...describe(element),
      text: textOf(element),
      shown: shownOn(element),
      href: element instanceof HTMLAnchorElement ? element.href : '',
      writtenHref: element.getAttribute('href') ?? '',
    },
    form: form instanceof HTMLFormElement ? describeForm(form) : null,
  };
};

/** Runs in the page. Sends the form of a button as the browser would, without a click. */
export const sendFormOf = (button: Element): void => {
  const { form } = button as HTMLButtonElement;
  if (form) HTMLFormElement.prototype.requestSubmit.call(form, button as HTMLButtonElement);
};
