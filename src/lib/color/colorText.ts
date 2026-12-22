import { isPartialCssColorDraft, parseCssColorInput } from './color';

const DECLARATION_RE = /^(?:(?:--[a-z0-9_-]+|[a-z][a-z-]*)\s*:\s*)?(.+?)\s*;?$/i;
const COLOR_FUNCTION_RE = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)$/i;
const PARTIAL_FUNCTION_RE = /^(?:hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)?$/i;
const COLOR_NAME_RE = /^[a-z]{3,22}$/i;
/** Keywords the browser takes as a color but that name no color of their own. */
const NOT_A_COLOR = new Set(['currentcolor', 'inherit', 'initial', 'revert', 'transparent', 'unset']);

let probe: CanvasRenderingContext2D | null | undefined;

/** The browser's own reading of a CSS color as straight sRGB bytes; a color outside sRGB is held at its edge. */
function browserColorBytes(token: string): readonly number[] | null {
  if (typeof document === 'undefined' || typeof CSS === 'undefined' || !CSS.supports?.('color', token)) return null;
  if (probe === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!probe) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = token;
  probe.fillRect(0, 0, 1, 1);
  return [...probe.getImageData(0, 0, 1, 1).data];
}

/**
 * A color a person typed or pasted, as `#rrggbb` (`#rrggbbaa` with `alpha`): everything `parseCssColorInput` takes, then
 * any other CSS color the browser knows, such as `hsl()`, `lab()`, `oklch()` or `tomato`. A see-through one is refused without `alpha`.
 */
export function parseColorText(input: string, options?: { alpha?: boolean }): string | null {
  const plain = parseCssColorInput(input, options);
  if (plain) return plain;
  const token = DECLARATION_RE.exec(input.trim())?.[1] ?? '';
  if (!COLOR_FUNCTION_RE.test(token) && (!COLOR_NAME_RE.test(token) || NOT_A_COLOR.has(token.toLowerCase()))) return null;
  const bytes = browserColorBytes(token);
  if (!bytes || (options?.alpha !== true && bytes[3] !== 255)) return null;
  return `#${bytes.slice(0, options?.alpha ? 4 : 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/** True while the text could still become a color, so a field does not turn red under the typing hand. */
export function isPartialColorText(input: string, alpha = false): boolean {
  const text = input.trim();
  return isPartialCssColorDraft(text, alpha) || /^[a-z]{1,22}$/i.test(text) || PARTIAL_FUNCTION_RE.test(text);
}
