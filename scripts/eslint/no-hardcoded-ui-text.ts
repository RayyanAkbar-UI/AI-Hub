import type { Rule } from 'eslint';

/** Attributes a person can read or hear. */
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);

/** Brand names stay the same in every language. */
const ALLOWED = new Set(['AI Hub']);

interface Node {
  readonly type: string;
  readonly value?: unknown;
  readonly [key: string]: unknown;
}

const isUiText = (value: unknown): boolean =>
  typeof value === 'string' && /\p{L}/u.test(value) && !ALLOWED.has(value.trim());

/** Finds literal text in an expression, through conditions, `||`, `+` and templates. */
const hasLiteralText = (node: Node | null | undefined): boolean => {
  switch (node?.type) {
    case 'Literal':
      return isUiText(node.value);
    case 'TemplateLiteral':
      return (
        (node.quasis as { value: { cooked: string } }[]).some((part) =>
          isUiText(part.value.cooked),
        ) || (node.expressions as Node[]).some(hasLiteralText)
      );
    case 'ConditionalExpression':
      return hasLiteralText(node.consequent as Node) || hasLiteralText(node.alternate as Node);
    case 'BinaryExpression':
      // Comparisons such as role === 'user' never reach the screen.
      if (node.operator !== '+') return false;
      return hasLiteralText(node.left as Node) || hasLiteralText(node.right as Node);
    case 'LogicalExpression':
      return hasLiteralText(node.left as Node) || hasLiteralText(node.right as Node);
    case 'JSXExpressionContainer':
      return hasLiteralText(node.expression as Node);
    default:
      return false;
  }
};

export const noHardcodedUiText: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      hardcoded: 'Interface text must come from the @ai-hub/i18n catalogs in both languages.',
    },
  },
  create: (context) => {
    const report = (node: Node): void =>
      context.report({ node: node as unknown as Rule.Node, messageId: 'hardcoded' });
    const checkChildren = (node: Node): void => {
      for (const child of node.children as Node[]) {
        if (child.type === 'JSXText' ? isUiText(child.value) : hasLiteralText(child)) report(child);
      }
    };
    return {
      JSXElement: checkChildren,
      JSXFragment: checkChildren,
      JSXAttribute: (node: Node) => {
        const name = (node.name as { name: unknown }).name;
        if (typeof name === 'string' && TEXT_ATTRIBUTES.has(name)) {
          if (hasLiteralText(node.value as Node | null)) report(node);
        }
      },
    } as unknown as Rule.RuleListener;
  },
};
