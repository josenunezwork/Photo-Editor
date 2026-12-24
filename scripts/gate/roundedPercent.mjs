// @ts-check
/**
 * The eslint rule `display/rounded-percent`: `0.57 * 100` prints `56.99999999999999`, so a product with 100 may not
 * go straight into text or a number field. A browser rounds CSS lengths itself, so `style` and layout properties pass.
 * It reads syntax only: a product kept in a variable first is not seen.
 */
const MESSAGE = '`0.57 * 100` prints `56.99999999999999`. Use `percentText`/`numberText`/`roundForDisplay` from `@/lib/shell/copyFormat`.';

const CSS_PROPERTIES = new Set([
  'left', 'top', 'right', 'bottom', 'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'transform',
  'clipPath', 'inset', 'backgroundPosition', 'maskImage', 'backgroundImage', 'background',
]);
const NUMBER_INPUT_ATTRIBUTES = new Set(['value', 'min', 'max']);

/** @typedef {any} Node an ESTree, JSX or TypeScript node; eslint's own types leave out the last two */

const isHundred = (/** @type {Node} */ node) => node.type === 'Literal' && node.value === 100;
const isPlainText = (/** @type {Node} */ node) => (node.type === 'Literal' && typeof node.value === 'string')
  || (node.type === 'TemplateLiteral' && node.expressions.length === 0);

/** @param {Node} node */
function isCss(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === 'JSXAttribute' && (at.name.name === 'style' || CSS_PROPERTIES.has(at.name.name))) return true;
    if (at.type === 'Property' && !at.computed && CSS_PROPERTIES.has(at.key.name ?? at.key.value)) return true;
  }
  return false;
}

/** Whether the value goes straight into text or a number field. @param {Node} node */
function isShown(node) {
  const { parent } = node;
  switch (parent.type) {
    case 'MemberExpression':
      return parent.object === node && parent.property.name === 'toString' && parent.parent.type === 'CallExpression' && parent.parent.callee === parent;
    case 'CallExpression':
      return parent.callee.name === 'String' && parent.arguments.includes(node);
    case 'TemplateLiteral':
      return true;
    case 'BinaryExpression':
      return parent.operator === '+' && isPlainText(parent.left === node ? parent.right : parent.left);
    case 'JSXExpressionContainer': {
      const attribute = parent.parent;
      if (attribute.type !== 'JSXAttribute' || !NUMBER_INPUT_ATTRIBUTES.has(attribute.name.name)) return false;
      const tag = attribute.parent.name;
      return (tag.property ?? tag).name.endsWith('NumberInput');
    }
    default:
      return false;
  }
}

export const eslintPlugin = {
  meta: { name: 'display' },
  rules: {
    'rounded-percent': {
      meta: { type: /** @type {const} */ ('problem'), schema: [] },
      /** @param {import('eslint').Rule.RuleContext} context */
      create(context) {
        return {
          /** @param {Node} node */
          'BinaryExpression[operator="*"]'(node) {
            if ((isHundred(node.left) || isHundred(node.right)) && isShown(node) && !isCss(node)) context.report({ node, message: MESSAGE });
          },
        };
      },
    },
  },
};
