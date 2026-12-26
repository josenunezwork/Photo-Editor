import type { AiMade } from '@/lib/aiMadeType';
import type { MaskProperties } from '@/lib/layer/maskProperties';
import { isEmbeddedSourceId } from './EmbeddedSource';
import { isRecord } from '@/lib/guards';
import type { AddedLightContent } from './AddedLight';
import type { AdjustmentNode } from './AdjustmentNode';
import type { BlendMode, LayerType, Point, Size } from './types';
import type { VectorAnchor, VectorContent, VectorPath, VectorSubpath } from './VectorContent';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Text Contracts and CSS Sanitizers      — Text types, run/paragraph bounds, and CSS color and font-family sanitizers.
//   2. Text Run and Paragraph Normalization   — Run/paragraph resolution, grapheme snapping, typography defaults, and cloning.
//   3. Layer Types, Blend If, and Smart Objects — Layer record shapes, styles, Blend If ranges, and Smart Object helpers.
//   4. Layer and Text Factories               — Starting text defaults, style presets, ID generation, and layer constructors.
//   5. Layer Normalization and Lookups        — Persistence normalizers for Blend If, text styles, and source sizes, plus lookups.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Text Contracts and CSS Sanitizers ──────────────────────────────────────

/**
 * Horizontal alignment. `justify` is DT6a's addition and is paragraph-shaped:
 * it only means anything against a finite `boxWidth`, and the renderer
 * distributes the slack into the line's interior word gaps rather than handing
 * the word "justify" to something else.
 */
export type TextAlign = 'left' | 'center' | 'right' | 'justify';

/** Capitalization transform applied at paint and at measurement time. */
export type TextCaps = 'none' | 'all' | 'small';

export const TEXT_CAPS_VALUES = ['none', 'all', 'small'] as const satisfies readonly TextCaps[];

/** Baseline shift is a typographic nudge, not a layout escape hatch. */
export const MAX_TEXT_BASELINE_SHIFT_PX = 1000;
/** Paragraph spacing and indents are document-scale distances. */
export const MAX_TEXT_PARAGRAPH_METRIC_PX = 10_000;

/**
 * Per-run style overrides. Every field is optional; an absent field inherits the
 * layer-level default on `TextContent`. There is no cascade and no nesting: a run
 * either states a value or takes the layer's.
 *
 * `align`, `lineHeight`, `x`, `y`, `boxWidth`, `boxHeight`, `overflow`, and the
 * three paragraph metrics are deliberately absent — they are paragraph/box level
 * and never run-scoped.
 */
export interface TextRunStyle {
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly color?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  /** Numeric CSS weight; variable fonts use this as their `wght` axis. */
  readonly fontWeight?: number;
  /** CSS width percentage; variable fonts use this as their `wdth` axis. */
  readonly fontStretch?: number;
  readonly letterSpacing?: number;
  /** Px offset of this run's baseline; positive raises. */
  readonly baselineShift?: number;
  readonly underline?: boolean;
  readonly strikethrough?: boolean;
  readonly caps?: TextCaps;
}

/**
 * A contiguous span of `content`, in UTF-16 code units — the same index space as
 * `TextEditingLine.start/end/paintEnd`, `caretStops[].offset`, and the hidden
 * textarea's `selectionStart`/`selectionEnd`.
 */
export interface TextRun {
  /** Inclusive. */
  readonly start: number;
  /** Exclusive; `start < end <= content.length`. */
  readonly end: number;
  readonly style: TextRunStyle;
}

/**
 * A run style merged over the layer default: every field is present, and the
 * `bold`/`fontWeight` precedence has already been applied. This is what the
 * renderer measures and paints a fragment with.
 */
export interface ResolvedRunStyle {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly color: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Always concrete: an explicit numeric weight supersedes `bold`. */
  readonly fontWeight: number;
  readonly fontStretch: number;
  readonly letterSpacing: number;
  readonly baselineShift: number;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly caps: TextCaps;
}

/**
 * Per-paragraph overrides. A paragraph is a `'\n'`-delimited segment of
 * `content`; these are the properties that belong to that segment as a whole and
 * can never be run-scoped.
 *
 * Every field optional, absent means "the layer default" — the same relationship
 * `TextRunStyle` has to the layer's character fields.
 */
export interface TextParagraphStyle {
  readonly align?: TextAlign;
  /** Px inserted above the paragraph's first line. */
  readonly spaceBefore?: number;
  /** Px inserted below the paragraph's last line. */
  readonly spaceAfter?: number;
  /** Px indent of the paragraph's first line; negative hangs it. */
  readonly firstLineIndent?: number;
}

/**
 * A styled paragraph, addressed by **ordinal** — its index into
 * `content.split('\n')`.
 *
 * Runs are offset-addressed because a run is an arbitrary span. A paragraph is a
 * structural unit whose boundaries the content already determines, so an offset
 * address would only ever be snapped back to the paragraph containing it; the
 * ordinal is that answer directly, and it survives editing inside a paragraph
 * without rewriting every later entry.
 */
export interface TextParagraph {
  /** `0 <= index < content.split('\n').length`. */
  readonly index: number;
  readonly style: TextParagraphStyle;
}

/** A paragraph style merged over the layer defaults: every field concrete. */
export interface ResolvedParagraphStyle {
  readonly align: TextAlign;
  readonly spaceBefore: number;
  readonly spaceAfter: number;
  readonly firstLineIndent: number;
}

export interface TextContent {
  content: string;

  // --- Layer-level DEFAULT style. Every run inherits from these; a layer with
  //     no `runs` is byte-for-byte the pre-CS3a document. ---
  fontFamily: string;
  fontSize: number;
  color: string;
  /** Default for every paragraph that states no `align` of its own. */
  align: TextAlign;
  bold: boolean;
  italic: boolean;
  /** Numeric CSS weight; variable fonts use this as their `wght` axis. */
  fontWeight?: number;
  /** CSS width percentage; variable fonts use this as their `wdth` axis. */
  fontStretch?: number;
  letterSpacing: number;
  /** DT6a character defaults; absent means the pre-DT6a value (0 / false / 'none'). */
  baselineShift?: number;
  underline?: boolean;
  strikethrough?: boolean;
  caps?: TextCaps;
  lineHeight: number;
  // --- Layer-level PARAGRAPH defaults. Absent means 0, which is the pre-DT6a
  //     layout exactly. A `paragraphs` entry overrides these per paragraph. ---
  spaceBefore?: number;
  spaceAfter?: number;
  firstLineIndent?: number;
  x: number;
  y: number;
  /** Optional fixed-width text box. Omit for legacy point text. */
  boxWidth?: number;
  /** Optional fixed-height text box. Omit for legacy point text. */
  boxHeight?: number;
  /** Clip keeps a fixed type scale; auto-fit reduces it deterministically. */
  overflow?: 'visible' | 'clip' | 'auto-fit';

  /**
   * Sorted, non-overlapping, non-empty spans within `[0, content.length)`. Gaps
   * are legal and mean "the layer default". ABSENT means the whole string uses
   * the layer default — never serialize an empty array, omit the key.
   */
  runs?: readonly TextRun[];

  /**
   * Sorted, unique paragraph ordinals carrying an override. Gaps are legal and
   * mean "the layer defaults". ABSENT means every paragraph takes them — never
   * serialize an empty array, omit the key.
   */
  paragraphs?: readonly TextParagraph[];

  /** Text on a curve. Absent is straight; an older reader ignores the key and shows straight text. */
  bend?: TextBend;
}

export const TEXT_BEND_STYLES = ['arc', 'circle', 'wave'] as const;
export type TextBendStyle = typeof TEXT_BEND_STYLES[number];

export interface TextCurveBend {
  readonly style: TextBendStyle;
  /** -100 to 100: 0 is straight, 100 bends the longest line into a full circle, below 0 bends the other way. */
  readonly amount: number;
}

export interface TextPathBend {
  readonly style: 'path';
  /** Curve in text-origin coordinates (`text.x`, `text.y`), so moving, scaling or resizing the layer carries the path along. */
  readonly path: VectorPath;
  /** 0..1 share along the path where the words hang: their beginning, middle or end stands there, by the text's alignment. */
  readonly start: number;
  /** True puts the words on the other side of the path. */
  readonly flip?: boolean;
}

export type TextBend = TextCurveBend | TextPathBend;

const MAX_TEXT_BEND_PATH_ANCHORS = 4096;

function parseBendPoint(value: unknown): Point | null {
  if (!isRecord(value) || typeof value.x !== 'number' || typeof value.y !== 'number'
    || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}

function parseBendPath(value: unknown): VectorPath | null {
  if (!isRecord(value) || !Array.isArray(value.subpaths)) return null;
  const subpaths: VectorSubpath[] = [];
  let totalAnchors = 0;
  let usable = false;
  for (const entry of value.subpaths) {
    if (!isRecord(entry) || typeof entry.closed !== 'boolean' || !Array.isArray(entry.anchors)) return null;
    totalAnchors += entry.anchors.length;
    if (totalAnchors > MAX_TEXT_BEND_PATH_ANCHORS) return null;
    const anchors: VectorAnchor[] = [];
    for (const raw of entry.anchors) {
      const point = parseBendPoint(raw);
      if (!point) return null;
      const hIn = raw.hIn === undefined || raw.hIn === null ? undefined : parseBendPoint(raw.hIn);
      const hOut = raw.hOut === undefined || raw.hOut === null ? undefined : parseBendPoint(raw.hOut);
      if (hIn === null || hOut === null) return null;
      anchors.push({ ...point, ...(hIn ? { hIn } : {}), ...(hOut ? { hOut } : {}) });
    }
    if (anchors.length >= 2) usable = true;
    subpaths.push({ closed: entry.closed, anchors });
  }
  return usable ? { subpaths } : null;
}

/** Whether a bend actually curves or follows a path (0 amount on a curve is straight). */
export function isTextBendActive(bend: TextBend | undefined): bend is TextBend {
  return Boolean(bend && (bend.style === 'path' || bend.amount !== 0));
}

function samePoint(a: Point | null | undefined, b: Point | null | undefined): boolean {
  return (!a && !b) || Boolean(a && b && a.x === b.x && a.y === b.y);
}

/** Structural equality for bends, so identical bends keep identity in store/History comparisons. */
export function sameTextBend(a: TextBend | undefined, b: TextBend | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.style !== b.style) return false;
  if (a.style !== 'path') return a.amount === (b as TextCurveBend).amount;
  const other = b as TextPathBend;
  if (a.start !== other.start || Boolean(a.flip) !== Boolean(other.flip)
    || a.path.subpaths.length !== other.path.subpaths.length) return false;
  return a.path.subpaths.every((sub, sIndex) => {
    const oSub = other.path.subpaths[sIndex]!;
    return sub.closed === oSub.closed && sub.anchors.length === oSub.anchors.length
      && sub.anchors.every((anchor, aIndex) => {
        const oAnchor = oSub.anchors[aIndex]!;
        return anchor.x === oAnchor.x && anchor.y === oAnchor.y
          && samePoint(anchor.hIn, oAnchor.hIn) && samePoint(anchor.hOut, oAnchor.hOut);
      });
  });
}

/** Admits a stored bend; anything else is no bend, never an error, so a damaged file still opens. */
export function parseTextBend(value: unknown): TextBend | undefined {
  if (!isRecord(value)) return undefined;
  if (value.style === 'path') {
    const path = parseBendPath(value.path);
    if (!path) return undefined;
    const rawStart = value.start === undefined ? 0 : value.start;
    if (typeof rawStart !== 'number' || !Number.isFinite(rawStart)) return undefined;
    if (value.flip !== undefined && typeof value.flip !== 'boolean') return undefined;
    const start = Math.max(0, Math.min(1, rawStart));
    return value.flip ? { style: 'path', path, start, flip: true } : { style: 'path', path, start };
  }
  if (typeof value.amount !== 'number' || !Number.isFinite(value.amount)) return undefined;
  const style = TEXT_BEND_STYLES.find((name) => name === value.style);
  return style ? { style, amount: Math.max(-100, Math.min(100, value.amount)) } : undefined;
}

/**
 * Per-layer run cap, in the `MAX_SAVED_SELECTIONS_PER_DOCUMENT` /
 * `DOCUMENT_LUT_MAX_ASSETS` tradition.
 *
 * Measured, not rounded: a fully-specified run serializes to 195 JSON bytes
 * (all eight override fields, five-digit offsets) and a typical one-field run
 * to 57. At 256 runs a worst-case layer costs 48.8 kB, and twenty such layers
 * cost 0.95 MB — under a quarter of `MAX_RECOVERY_METADATA_BYTES` (4 MB), which
 * leaves the rest of the session metadata its room. 512 would spend 1.90 MB of
 * that same budget, and `estimateTiledSessionBytes` reports the overrun only as
 * "Not protected", with no cause.
 */
export const MAX_TEXT_RUNS_PER_LAYER = 256;

/**
 * Per-layer styled-paragraph cap, measured against the same budget
 * `MAX_TEXT_RUNS_PER_LAYER` was measured against.
 *
 * A fully specified entry —
 * `{"index":1024,"style":{"align":"justify","spaceBefore":10000,"spaceAfter":10000,"firstLineIndent":-10000}}`
 * — is 106 JSON bytes. At 256 entries a worst-case layer costs 27.4 kB, below the
 * 48.8 kB a worst-case run array already costs against the 4 MB
 * `MAX_RECOVERY_METADATA_BYTES` budget, so the argument recorded for runs covers
 * this addition with room left rather than being re-derived from nothing.
 */
export const MAX_TEXT_PARAGRAPHS_PER_LAYER = 256;

const TEXT_RUN_STYLE_FIELDS = [
  'fontFamily', 'fontSize', 'color', 'bold', 'italic', 'fontWeight', 'fontStretch', 'letterSpacing',
  'baselineShift', 'underline', 'strikethrough', 'caps',
] as const satisfies readonly (keyof TextRunStyle)[];

const TEXT_ALIGN_VALUES = new Set<string>(['left', 'center', 'right', 'justify']);
const TEXT_CAPS_SET = new Set<string>(TEXT_CAPS_VALUES);

const DEFAULT_TEXT_COLOR = '#ffffff';
const DEFAULT_TEXT_FONT_FAMILY = 'Inter, system-ui, sans-serif';
const MAX_CSS_COLOR_LENGTH = 128;
const MAX_CSS_FONT_FAMILY_LENGTH = 1024;
const CSS_COLOR_FORBIDDEN = /[;{}<>\\"'\u0000-\u001f\u007f]/;
const CSS_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CSS_RGB_COMMA_COLOR = /^rgba?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)%?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?(?:\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?)?\s*\)$/i;
const CSS_RGB_SPACE_COLOR = /^rgba?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)%?\s+[+-]?(?:\d+\.?\d*|\.\d+)%?\s+[+-]?(?:\d+\.?\d*|\.\d+)%?\s*\)$/i;
const CSS_HSL_COMMA_COLOR = /^hsla?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:deg|grad|rad|turn)?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%(?:\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?)?\s*\)$/i;
const CSS_HSL_SPACE_COLOR = /^hsla?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:deg|grad|rad|turn)?\s+[+-]?(?:\d+\.?\d*|\.\d+)%\s+[+-]?(?:\d+\.?\d*|\.\d+)%\s*\)$/i;
// CSS Color 4 space-separated functions, optionally with ` / alpha` (`rgb(0 0 0 / 50%)`,
// `oklch(70% 0.1 200)`). Every component is a plain number, percentage, angle or `none`, so
// the `/` this admits can never start a `/*` comment.
const CSS_COLOR_COMPONENT = String.raw`(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:%|deg|grad|rad|turn)?|none)`;
const CSS_MODERN_SPACE_COLOR = new RegExp(
  String.raw`^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*${CSS_COLOR_COMPONENT}\s+${CSS_COLOR_COMPONENT}\s+${CSS_COLOR_COMPONENT}(?:\s*\/\s*${CSS_COLOR_COMPONENT})?\s*\)$`,
  'i',
);
const CSS_NAMED_COLORS = new Set<string>(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown '
    + 'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson currentcolor cyan darkblue '
    + 'darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange '
    + 'darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise '
    + 'darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia '
    + 'gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory '
    + 'khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow '
    + 'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray '
    + 'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue '
    + 'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred '
    + 'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid '
    + 'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple '
    + 'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver '
    + 'skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato transparent '
    + 'turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);
const SAFE_UNQUOTED_FONT_FAMILY = /^[\p{L}\p{M}\p{N}_-]+(?: +[\p{L}\p{M}\p{N}_-]+)*$/u;
const CSS_SINGLE_QUOTED_UNSAFE = /[\\'"<\u0000-\u001f\u007f]/;
// What lets an unquoted family end its declaration or rule, open a block, comment or string, or escape.
const CSS_UNQUOTED_FAMILY_UNSAFE = /[;{}()[\]<>\\/'"!*@:\u0000-\u001f\u007f]/;

/**
 * Escapes a font family name for placement inside a CSS double-quoted string.
 * Escapes `\`, `"` and `<` (`\3c `) so neither the CSS string nor an enclosing
 * HTML `<style>` rawtext element can be closed early. A `/` inside a CSS string
 * is not a comment, and `</style>` needs a literal `<`, so `/` stays as written.
 */
export function escapeCssString(value: string): string {
  return value
    .replace(/[\n\r\f]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\3c ');
}

/**
 * Validates a CSS color string for text layers and handoff CSS. Allows `#hex`,
 * `rgb(...)`, `rgba(...)`, `hsl(...)`, `hsla(...)`, and standard CSS Color 4
 * named keywords, plus CSS Color 4 space syntax with `/ alpha` and `hwb`, `lab`,
 * `lch`, `oklab`, `oklch`; zero `;{}<>\"'` characters. Legitimate values
 * round-trip unchanged.
 */
export function sanitizeCssColor(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed.length > MAX_CSS_COLOR_LENGTH || CSS_COLOR_FORBIDDEN.test(trimmed)) {
    return undefined;
  }

  if (
    CSS_HEX_COLOR.test(trimmed)
    || CSS_RGB_COMMA_COLOR.test(trimmed)
    || CSS_RGB_SPACE_COLOR.test(trimmed)
    || CSS_HSL_COMMA_COLOR.test(trimmed)
    || CSS_HSL_SPACE_COLOR.test(trimmed)
    || CSS_MODERN_SPACE_COLOR.test(trimmed)
    || (/^[a-zA-Z]{3,20}$/.test(trimmed) && CSS_NAMED_COLORS.has(trimmed.toLowerCase()))
  ) {
    // A valid stored value comes back exactly as written, so opening a file never rewrites it.
    return CSS_COLOR_FORBIDDEN.test(value) ? trimmed : value;
  }

  return undefined;
}

function splitCssFontFamilyList(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index]!;

    if (quote !== null) {
      if (ch === '\\' && index + 1 < input.length) {
        current += ch + input[index + 1]!;
        index += 1;
        continue;
      }

      if (ch === quote) {
        quote = null;
      }

      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === ',') {
      tokens.push(current);
      current = '';
      continue;
    }

    current += ch;
  }

  tokens.push(current);
  return tokens;
}

function decodeCssQuotedString(token: string): { readonly quote: '"' | "'"; readonly value: string } | null {
  const quote = token[0];

  if ((quote !== '"' && quote !== "'") || token.length < 2) {
    return null;
  }

  let decoded = '';

  for (let index = 1; index < token.length; index += 1) {
    const ch = token[index]!;

    if (ch === '\\') {
      if (index + 1 >= token.length) {
        return null;
      }

      const hexMatch = /^([0-9a-fA-F]{1,6})([ \t\r\n\f])?/.exec(token.slice(index + 1));

      if (hexMatch) {
        const codePoint = parseInt(hexMatch[1]!, 16);
        decoded += codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)
          ? String.fromCodePoint(codePoint)
          : '\uFFFD';
        index += hexMatch[0].length;
        continue;
      }

      decoded += token[index + 1]!;
      index += 1;
      continue;
    }

    if (ch === quote) {
      return index === token.length - 1 ? { quote, value: decoded } : null;
    }

    decoded += ch;
  }

  return null;
}

/**
 * True when a stack can be written into CSS text as it stands: no literal `<` or control
 * character anywhere, every quoted family is one well-formed CSS string, and every unquoted
 * family is free of the characters that could end a declaration or open a block or comment.
 */
function cssFontFamilySafeAsWritten(value: string): boolean {
  if (/[<\u0000-\u001f\u007f]/.test(value)) {
    return false;
  }

  return splitCssFontFamilyList(value.trim()).every((rawToken) => {
    const token = rawToken.trim();

    if (!token) {
      return false;
    }

    if (token[0] === '"' || token[0] === "'") {
      return decodeCssQuotedString(token) !== null;
    }

    return !CSS_UNQUOTED_FAMILY_UNSAFE.test(token);
  });
}

/**
 * Sanitizes a CSS `font-family` stack for storage and CSS/HTML handoff.
 * A stack that is already safe comes back exactly as written, so opening a
 * saved file never rewrites a stored family. Otherwise every token carrying
 * CSS syntax characters, `<`, or unclosed quotes is double-quoted with `\`,
 * `"` and `<` (`\3c `) escaped so it can never inject declarations or close `<style>`.
 */
export function sanitizeCssFontFamily(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed.length > MAX_CSS_FONT_FAMILY_LENGTH) {
    return undefined;
  }

  if (cssFontFamilySafeAsWritten(value)) {
    return value;
  }

  const sanitizedTokens: string[] = [];

  for (const rawToken of splitCssFontFamilyList(trimmed)) {
    const token = rawToken.trim();

    if (!token) {
      continue;
    }

    if (SAFE_UNQUOTED_FONT_FAMILY.test(token)) {
      sanitizedTokens.push(token);
      continue;
    }

    const quoted = decodeCssQuotedString(token);

    if (quoted) {
      if (quoted.quote === "'" && !CSS_SINGLE_QUOTED_UNSAFE.test(quoted.value)) {
        sanitizedTokens.push(`'${quoted.value}'`);
      } else {
        sanitizedTokens.push(`"${escapeCssString(quoted.value)}"`);
      }
      continue;
    }

    sanitizedTokens.push(`"${escapeCssString(token)}"`);
  }

  return sanitizedTokens.length > 0 ? sanitizedTokens.join(', ') : undefined;
}

// ── 2. Text Run and Paragraph Normalization ───────────────────────────────────

function clampNumeric(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * A finite number inside `[min, max]`, or `undefined`.
 *
 * Out-of-range is **refused**, not clamped: a stated bound that silently becomes
 * its own limit is a value the author never wrote. The pre-existing
 * `fontWeight` / `fontStretch` clamps below are deliberately left alone — they
 * describe documents already on disk, and changing them would change those
 * documents, which is a different decision from how a new field behaves.
 */
function boundedNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

/** Parses `TextAlign`, admitting DT6a's `justify`. */
export function parseTextAlign(value: unknown): TextAlign | undefined {
  return typeof value === 'string' && TEXT_ALIGN_VALUES.has(value) ? value as TextAlign : undefined;
}

/** Parses `TextCaps`. */
export function parseTextCaps(value: unknown): TextCaps | undefined {
  return typeof value === 'string' && TEXT_CAPS_SET.has(value) ? value as TextCaps : undefined;
}

/**
 * Keeps only the twelve run-scoped fields, applying the same bounds
 * `parseTextContent` applies to the layer default. Returns `undefined` when the
 * record states no usable override, so an empty style can never become a run.
 */
function sanitizeTextRunStyle(value: unknown): TextRunStyle | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const style: {
    -readonly [K in keyof TextRunStyle]: TextRunStyle[K];
  } = {};

  const fontFamily = sanitizeCssFontFamily(value.fontFamily);

  if (fontFamily !== undefined) {
    style.fontFamily = fontFamily;
  }
  if (typeof value.fontSize === 'number' && Number.isFinite(value.fontSize) && value.fontSize > 0) {
    style.fontSize = value.fontSize;
  }

  const color = sanitizeCssColor(value.color);

  if (color !== undefined) {
    style.color = color;
  }
  if (typeof value.bold === 'boolean') {
    style.bold = value.bold;
  }
  if (typeof value.italic === 'boolean') {
    style.italic = value.italic;
  }
  if (typeof value.fontWeight === 'number' && Number.isFinite(value.fontWeight)) {
    style.fontWeight = clampNumeric(value.fontWeight, 1, 1000);
  }
  if (typeof value.fontStretch === 'number' && Number.isFinite(value.fontStretch)) {
    style.fontStretch = clampNumeric(value.fontStretch, 50, 200);
  }
  if (typeof value.letterSpacing === 'number' && Number.isFinite(value.letterSpacing)) {
    style.letterSpacing = value.letterSpacing;
  }

  const baselineShift = boundedNumber(value.baselineShift, -MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_BASELINE_SHIFT_PX);

  if (baselineShift !== undefined) {
    style.baselineShift = baselineShift;
  }
  if (typeof value.underline === 'boolean') {
    style.underline = value.underline;
  }
  if (typeof value.strikethrough === 'boolean') {
    style.strikethrough = value.strikethrough;
  }

  const caps = parseTextCaps(value.caps);

  if (caps !== undefined) {
    style.caps = caps;
  }

  return Object.keys(style).length > 0 ? style : undefined;
}

/**
 * Keeps only the four paragraph-scoped fields, with the same refusal discipline.
 * Returns `undefined` when the record states no usable override, so an empty
 * style can never become a paragraph entry.
 */
function sanitizeTextParagraphStyle(value: unknown): TextParagraphStyle | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const style: {
    -readonly [K in keyof TextParagraphStyle]: TextParagraphStyle[K];
  } = {};
  const align = parseTextAlign(value.align);

  if (align !== undefined) {
    style.align = align;
  }

  const spaceBefore = boundedNumber(value.spaceBefore, 0, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (spaceBefore !== undefined) {
    style.spaceBefore = spaceBefore;
  }

  const spaceAfter = boundedNumber(value.spaceAfter, 0, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (spaceAfter !== undefined) {
    style.spaceAfter = spaceAfter;
  }

  // Negative is a hanging indent, which is a real typographic form rather than a
  // malformed positive one.
  const firstLineIndent = boundedNumber(value.firstLineIndent, -MAX_TEXT_PARAGRAPH_METRIC_PX, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (firstLineIndent !== undefined) {
    style.firstLineIndent = firstLineIndent;
  }

  return Object.keys(style).length > 0 ? style : undefined;
}

function textRunStylesEqual(a: TextRunStyle, b: TextRunStyle): boolean {
  return TEXT_RUN_STYLE_FIELDS.every((field) => a[field] === b[field]);
}

/**
 * Single-level merge of a run style over the layer default. This is the ONLY
 * composition rule; there is no cascade and no run nesting.
 *
 * The `bold`/`fontWeight` precedence is applied *after* the merge, exactly as
 * `renderTextToPixels` applies it at layer level today: an explicit numeric
 * weight supersedes `bold`, and only an absent weight falls back to 700/400.
 */
export function resolveRunStyle(text: TextContent, style: TextRunStyle | undefined): ResolvedRunStyle {
  const fontSize = style?.fontSize ?? text.fontSize;
  const bold = style?.bold ?? text.bold;
  const mergedWeight = style?.fontWeight ?? text.fontWeight;
  const mergedStretch = style?.fontStretch ?? text.fontStretch;
  const letterSpacing = style?.letterSpacing ?? text.letterSpacing;

  return {
    fontFamily: style?.fontFamily ?? text.fontFamily,
    fontSize: Number.isFinite(fontSize) ? fontSize : 48,
    color: style?.color ?? text.color,
    bold,
    italic: style?.italic ?? text.italic,
    fontWeight: typeof mergedWeight === 'number' && Number.isFinite(mergedWeight)
      ? clampNumeric(mergedWeight, 1, 1000)
      : bold ? 700 : 400,
    fontStretch: typeof mergedStretch === 'number' && Number.isFinite(mergedStretch) && mergedStretch !== 0
      ? clampNumeric(mergedStretch, 50, 200)
      : 100,
    letterSpacing: Number.isFinite(letterSpacing) ? letterSpacing : 0,
    baselineShift: boundedNumber(style?.baselineShift ?? text.baselineShift, -MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_BASELINE_SHIFT_PX) ?? 0,
    underline: style?.underline ?? text.underline ?? false,
    strikethrough: style?.strikethrough ?? text.strikethrough ?? false,
    caps: style?.caps ?? text.caps ?? 'none',
  };
}

/**
 * Single-level merge of a paragraph style over the layer defaults. Same rule as
 * `resolveRunStyle`: one level, no cascade.
 */
export function resolveParagraphStyle(text: TextContent, style: TextParagraphStyle | undefined): ResolvedParagraphStyle {
  return {
    align: style?.align ?? parseTextAlign(text.align) ?? 'left',
    spaceBefore: boundedNumber(style?.spaceBefore ?? text.spaceBefore, 0, MAX_TEXT_PARAGRAPH_METRIC_PX) ?? 0,
    spaceAfter: boundedNumber(style?.spaceAfter ?? text.spaceAfter, 0, MAX_TEXT_PARAGRAPH_METRIC_PX) ?? 0,
    firstLineIndent: boundedNumber(style?.firstLineIndent ?? text.firstLineIndent, -MAX_TEXT_PARAGRAPH_METRIC_PX, MAX_TEXT_PARAGRAPH_METRIC_PX) ?? 0,
  };
}

/** The stated override for one paragraph ordinal, or `undefined` for "layer defaults". */
export function paragraphStyleAt(text: TextContent, index: number): TextParagraphStyle | undefined {
  return text.paragraphs?.find((paragraph) => paragraph.index === index)?.style;
}

/**
 * True when this layer states any paragraph-level typography beyond the pre-DT6a
 * model — a justified default, a nonzero spacing/indent default, or any
 * paragraph entry at all.
 *
 * This is the predicate the project writer's conditional version bump and the
 * renderer's legacy-path decision both key off, so it is spelled once.
 */
export function textCarriesParagraphTypography(text: TextContent): boolean {
  if ((text.paragraphs?.length ?? 0) > 0 || text.align === 'justify') {
    return true;
  }

  const defaults = resolveParagraphStyle(text, undefined);
  return defaults.spaceBefore !== 0 || defaults.spaceAfter !== 0 || defaults.firstLineIndent !== 0;
}

/**
 * True when this layer states any DT6a *character* typography — at layer level or
 * inside a run.
 */
export function textCarriesRunDecoration(text: TextContent): boolean {
  const layer = resolveRunStyle(text, undefined);

  if (layer.baselineShift !== 0 || layer.underline || layer.strikethrough || layer.caps !== 'none') {
    return true;
  }

  return (text.runs ?? []).some((run) => run.style.baselineShift !== undefined
    || run.style.underline !== undefined
    || run.style.strikethrough !== undefined
    || run.style.caps !== undefined);
}

/**
 * Grapheme-cluster start offsets of `value`, ascending, always beginning at 0.
 *
 * One segmentation policy with two callers that have to agree: this decides
 * where `normalizeTextRuns` may place a run boundary, and it decides where
 * `src/lib/text/text.ts` may chop an unbreakable token. Two copies of the rule would
 * drift, and the symptom would be a run boundary the layout engine does not
 * consider a boundary.
 *
 * `byGrapheme: false` falls back to code points, which the source-mode line
 * breaker needs to reproduce the pre-CS3a `wrapTextLines` chop exactly.
 */
export function graphemeStarts(value: string, byGrapheme = true): number[] {
  type Segment = { readonly segment: string; readonly index: number };
  type Segmenter = { segment(value: string): Iterable<Segment> };
  type SegmenterConstructor = new (locales?: string | string[], options?: { granularity: 'grapheme' }) => Segmenter;
  const Segmenter = byGrapheme ? (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter : undefined;

  if (Segmenter) {
    return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(value), (entry) => entry.index);
  }

  const starts: number[] = [];
  let offset = 0;

  for (const codePoint of value) {
    starts.push(offset);
    offset += codePoint.length;
  }

  return starts;
}

/**
 * Sorts by `start`; drops runs that are empty, inverted, out of range, or whose
 * style resolves to no override; snaps every boundary outward to a grapheme
 * cluster edge, so a run can never cut a cluster in half;
 * clips overlaps by truncating the later run;
 * merges adjacent runs with equal styles; caps the count at
 * `MAX_TEXT_RUNS_PER_LAYER`; returns `undefined` when nothing survives, so a
 * single-style layer carries no `runs` key at all.
 *
 * Idempotent by construction: `normalize(normalize(x))` equals `normalize(x)`.
 */
export function normalizeTextRuns(content: string, runs: unknown): readonly TextRun[] | undefined {
  if (!Array.isArray(runs) || runs.length === 0) {
    return undefined;
  }

  const limit = content.length;
  const candidates: TextRun[] = [];
  // Run offsets are UTF-16 code units — the same index space as `caretStops`
  // and the hidden textarea's `selectionStart` — but a boundary is only
  // *meaningful* on a cluster edge. Splitting `👍👍` at offset 1 cuts a surrogate
  // pair: the layout engine slices there, so the line paints two replacement
  // glyphs instead of one emoji, and `caretStops` gains a stop inside the pair
  // that `InlineTextEditor` hands straight to `setSelectionRange`.
  const boundaries = new Set<number>(graphemeStarts(content));
  boundaries.add(limit);
  const snapDown = (offset: number): number => { let value = offset; while (value > 0 && !boundaries.has(value)) value -= 1; return value; };
  const snapUp = (offset: number): number => { let value = offset; while (value < limit && !boundaries.has(value)) value += 1; return value; };

  for (const entry of runs) {
    if (!isRecord(entry)) {
      continue;
    }

    const rawStart = entry.start;
    const rawEnd = entry.end;

    if (typeof rawStart !== 'number' || typeof rawEnd !== 'number'
      || !Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      continue;
    }

    // Snap outward, never inward: a styled cluster stays whole rather than
    // shrinking to nothing, and a run that already sits on cluster edges is
    // untouched.
    const start = snapDown(Math.max(0, Math.floor(rawStart)));
    const end = snapUp(Math.min(limit, Math.floor(rawEnd)));

    if (start >= end) {
      continue;
    }

    const style = sanitizeTextRunStyle(entry.style);

    if (!style) {
      continue;
    }

    candidates.push({ start, end, style });
  }

  if (candidates.length === 0) {
    return undefined;
  }

  candidates.sort((a, b) => (a.start - b.start) || (a.end - b.end));

  const resolved: TextRun[] = [];

  for (const candidate of candidates) {
    const previous = resolved[resolved.length - 1];
    // Overlaps are clipped by truncating the later run: the earlier run wins the
    // contested characters, so the array stays a partition of disjoint spans.
    const start = previous ? Math.max(candidate.start, previous.end) : candidate.start;

    if (start >= candidate.end) {
      continue;
    }

    if (previous && previous.end === start && textRunStylesEqual(previous.style, candidate.style)) {
      resolved[resolved.length - 1] = { start: previous.start, end: candidate.end, style: previous.style };
      continue;
    }

    resolved.push(start === candidate.start ? candidate : { start, end: candidate.end, style: candidate.style });

    if (resolved.length >= MAX_TEXT_RUNS_PER_LAYER) {
      break;
    }
  }

  return resolved.length > 0 ? resolved : undefined;
}

/** Number of `'\n'`-delimited paragraphs in `content`; always at least 1. */
export function textParagraphCount(content: string): number {
  let count = 1;

  for (let index = 0; index < content.length; index += 1) {
    if (content.charCodeAt(index) === 10) {
      count += 1;
    }
  }

  return count;
}

/**
 * Sorts by ordinal; drops entries that are not records, whose index is not an
 * integer inside `[0, paragraphCount)`, or whose style resolves to no override;
 * keeps the FIRST entry for a repeated ordinal (the same "earlier wins" rule
 * `normalizeTextRuns` applies to a contested character); caps the count at
 * `MAX_TEXT_PARAGRAPHS_PER_LAYER`; returns `undefined` when nothing survives, so
 * a layer with no paragraph typography carries no `paragraphs` key at all.
 *
 * Idempotent by construction: `normalize(normalize(x))` equals `normalize(x)`.
 */
export function normalizeTextParagraphs(content: string, paragraphs: unknown): readonly TextParagraph[] | undefined {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
    return undefined;
  }

  const limit = textParagraphCount(content);
  const candidates: TextParagraph[] = [];

  for (const entry of paragraphs) {
    if (!isRecord(entry)) {
      continue;
    }

    const index = entry.index;

    // Refused, not rounded and not clamped into range: a paragraph that does not
    // exist has no style, and inventing the nearest one that does would attach
    // the author's spacing to a paragraph they never touched.
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= limit) {
      continue;
    }

    const style = sanitizeTextParagraphStyle(entry.style);

    if (!style) {
      continue;
    }

    candidates.push({ index, style });
  }

  if (candidates.length === 0) {
    return undefined;
  }

  // Stable sort keeps the earlier of two entries with the same ordinal first,
  // which is what makes "first wins" below deterministic for a hand-authored array.
  candidates.sort((a, b) => a.index - b.index);

  const resolved: TextParagraph[] = [];

  for (const candidate of candidates) {
    if (resolved[resolved.length - 1]?.index === candidate.index) {
      continue;
    }

    resolved.push(candidate);

    if (resolved.length >= MAX_TEXT_PARAGRAPHS_PER_LAYER) {
      break;
    }
  }

  return resolved.length > 0 ? resolved : undefined;
}

/**
 * The DT6a layer-level typography defaults, as one list.
 *
 * Spelling them once is the point: three prior regressions in this repo came
 * from an optional text field admitted by one reader and forgotten by another,
 * so `parseTextContent` (`.gimpshop`) and `normalizeLayerTextStyles` (IndexedDB)
 * both go through `parseTextTypographyDefaults` rather than re-listing bounds.
 */
export const TEXT_TYPOGRAPHY_DEFAULT_FIELDS = [
  'baselineShift', 'underline', 'strikethrough', 'caps', 'spaceBefore', 'spaceAfter', 'firstLineIndent',
] as const;

export type TextTypographyDefaults = Partial<Pick<TextContent, typeof TEXT_TYPOGRAPHY_DEFAULT_FIELDS[number]>>;

/**
 * Admits the DT6a layer-level defaults from an untrusted record, with the same
 * refusal discipline `sanitizeTextRunStyle` applies to a run: out of range or
 * off-enum is dropped, never clamped, so the key is simply absent and the
 * pre-DT6a meaning (0 / false / 'none') applies.
 */
export function parseTextTypographyDefaults(value: unknown): TextTypographyDefaults {
  if (!isRecord(value)) {
    return {};
  }

  const defaults: { -readonly [K in keyof TextTypographyDefaults]: TextTypographyDefaults[K] } = {};
  const baselineShift = boundedNumber(value.baselineShift, -MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_BASELINE_SHIFT_PX);

  if (baselineShift !== undefined) {
    defaults.baselineShift = baselineShift;
  }
  if (typeof value.underline === 'boolean') {
    defaults.underline = value.underline;
  }
  if (typeof value.strikethrough === 'boolean') {
    defaults.strikethrough = value.strikethrough;
  }

  const caps = parseTextCaps(value.caps);

  if (caps !== undefined) {
    defaults.caps = caps;
  }

  const spaceBefore = boundedNumber(value.spaceBefore, 0, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (spaceBefore !== undefined) {
    defaults.spaceBefore = spaceBefore;
  }

  const spaceAfter = boundedNumber(value.spaceAfter, 0, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (spaceAfter !== undefined) {
    defaults.spaceAfter = spaceAfter;
  }

  const firstLineIndent = boundedNumber(value.firstLineIndent, -MAX_TEXT_PARAGRAPH_METRIC_PX, MAX_TEXT_PARAGRAPH_METRIC_PX);

  if (firstLineIndent !== undefined) {
    defaults.firstLineIndent = firstLineIndent;
  }

  return defaults;
}

/** Deep-clones runs so a checkpoint never shares an array with the live document. */
function cloneTextRuns(runs: readonly TextRun[] | undefined): TextRun[] | undefined {
  return runs ? runs.map((run) => ({ start: run.start, end: run.end, style: { ...run.style } })) : undefined;
}

function cloneTextParagraphs(paragraphs: readonly TextParagraph[] | undefined): TextParagraph[] | undefined {
  return paragraphs ? paragraphs.map((paragraph) => ({ index: paragraph.index, style: { ...paragraph.style } })) : undefined;
}

/** Deep-clones a `TextContent`, including its runs and paragraph styles. */
export function cloneTextContent(text: TextContent): TextContent {
  const runs = cloneTextRuns(text.runs);
  const paragraphs = cloneTextParagraphs(text.paragraphs);
  return {
    ...text,
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
  };
}

// ── 3. Layer Types, Blend If, and Smart Objects ───────────────────────────────

/**
 * Optional non-destructive perspective transform: the four document-space corners
 * that the layer's un-transformed display rect (`0,0 → size.w,size.h`) lands on,
 * in TL, TR, BR, BL order. Present only on raster-family layers; supersedes
 * `offset`/`size`/`rotation` for rendering and hit-testing, which are retained so
 * that clearing the quad restores the previous affine transform.
 * See `docs/adr/0012-layer-quad-transform.md`.
 */
export interface LayerQuad {
  corners: readonly [Point, Point, Point, Point];
}

export type LayerStyleType = 'drop-shadow' | 'inner-shadow' | 'outer-glow' | 'inner-glow' | 'bevel-emboss' | 'stroke' | 'color-overlay' | 'gradient-overlay';
export const LAYER_COLOR_LABELS = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'] as const;
export type LayerColorLabel = (typeof LAYER_COLOR_LABELS)[number];
export const ADJUSTMENT_SCOPES = ['backdrop', 'group', 'clipping-base'] as const;
export type AdjustmentScope = (typeof ADJUSTMENT_SCOPES)[number];

export type RasterSourceImportMode = 'open' | 'place';
export type RasterSourceFingerprintAlgorithm = 'sha-256' | 'fnv1a-32';

/**
 * Immutable facts about the file that supplied a raster layer. This is provenance metadata,
 * not a live file reference: browsers do not retain a path or permission-bearing handle here.
 */
export interface RasterSourceProvenance {
  readonly version: 1;
  readonly importMode: RasterSourceImportMode;
  readonly original: {
    readonly name: string;
    readonly type: string;
    readonly byteSize: number;
    readonly lastModified: number | null;
    /** Null when the file could no longer be read to fingerprint it; the open itself went ahead. */
    readonly fingerprint: {
      readonly algorithm: RasterSourceFingerprintAlgorithm;
      readonly value: string;
    } | null;
  };
  readonly capabilities: {
    /** The decoded raster is carried with the editor document/project. */
    readonly pixelStorage: 'embedded';
    /** The original encoded file is not copied into a native project. */
    readonly originalFileBytes: 'not-retained';
    /** No permission-bearing File System Access handle is retained. */
    readonly linkedFile: 'not-linked';
    /** Updating from disk requires the user to import/place the file again. */
    readonly refresh: 'reimport-required';
  };
}

export interface LayerStyle {
  id: string;
  type: LayerStyleType;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

/**
 * One Blend If band: four stops in `0..255`, **sRGB-encoded display space**, ascending.
 * Photoshop's sliders are gamma-encoded 0-255 while this app composites in linear light, so the
 * comparison is made after `linear_to_srgb` — see `GIMP_ALGORITHMS.md` § Blend If.
 *
 * `blackFull === blackFade` (or `whiteFade === whiteFull`) is an un-split stop: a hard cut rather
 * than a ramp. That is the Photoshop default; Alt-dragging a stop is what splits it.
 */
export interface BlendIfRange {
  /** Fully transparent at and below. */
  blackFull: number;
  /** Fully opaque at and above. */
  blackFade: number;
  /** Fully opaque at and below. */
  whiteFade: number;
  /** Fully transparent at and above. */
  whiteFull: number;
}

export type BlendIfChannel = 'gray' | 'red' | 'green' | 'blue';

export interface BlendIf {
  channel: BlendIfChannel;
  /** Tests the layer's own pixel. */
  thisLayer: BlendIfRange;
  /** Tests the accumulated backdrop. */
  underlying: BlendIfRange;
}

export const BLEND_IF_CHANNELS: readonly BlendIfChannel[] = ['gray', 'red', 'green', 'blue'];

/** The fully open range: passes every value, so the feature is inert. */
export const OPEN_BLEND_IF_RANGE: BlendIfRange = Object.freeze({
  blackFull: 0,
  blackFade: 0,
  whiteFade: 255,
  whiteFull: 255,
});

export const DEFAULT_BLEND_IF: BlendIf = Object.freeze({
  channel: 'gray',
  thisLayer: OPEN_BLEND_IF_RANGE,
  underlying: OPEN_BLEND_IF_RANGE,
});

/**
 * The channel encoding shared with `blend_if_value()` in the composite shader and
 * `blendIfValueReference()` in the CPU reference. 0 = gray (LUMA), 1..3 = R/G/B.
 */
export function blendIfChannelIndex(channel: BlendIfChannel): number {
  switch (channel) {
    case 'red':
      return 1;
    case 'green':
      return 2;
    case 'blue':
      return 3;
    default:
      return 0;
  }
}

/** The four stops divided by 255, ascending — the exact form the shader's `vec4` uniform takes. */
export function blendIfRangeStops(range: BlendIfRange): [number, number, number, number] {
  return [
    range.blackFull / 255,
    range.blackFade / 255,
    range.whiteFade / 255,
    range.whiteFull / 255,
  ];
}

export function isOpenBlendIfRange(range: BlendIfRange): boolean {
  return (
    range.blackFull === 0 && range.blackFade === 0 && range.whiteFade === 255 && range.whiteFull === 255
  );
}

/**
 * A layer whose Blend If is default carries no coverage change at all, so the renderer, the project
 * writer, and the PSD writer all skip it. The channel alone never makes it non-default.
 */
export function isDefaultBlendIf(blendIf: BlendIf | undefined): boolean {
  return !blendIf || (isOpenBlendIfRange(blendIf.thisLayer) && isOpenBlendIfRange(blendIf.underlying));
}

function normalizeBlendIfStop(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return Math.min(255, Math.max(0, Math.round(numeric)));
}

/**
 * Clamps to `0..255` integers and sorts ascending. Stop order is an invariant the shader relies on
 * (a zero-width ramp must never divide by zero), and neither a hostile archive nor a malformed PSD
 * is trusted to preserve it.
 */
export function normalizeBlendIfRange(range: Partial<BlendIfRange> | undefined): BlendIfRange {
  const [blackFull, blackFade, whiteFade, whiteFull] = [
    normalizeBlendIfStop(range?.blackFull),
    normalizeBlendIfStop(range?.blackFade ?? range?.blackFull),
    normalizeBlendIfStop(range?.whiteFade ?? 255),
    normalizeBlendIfStop(range?.whiteFull ?? range?.whiteFade ?? 255),
  ].sort((a, b) => a - b);

  return { blackFull, blackFade, whiteFade, whiteFull };
}

export function normalizeBlendIf(blendIf: Partial<BlendIf> | undefined): BlendIf {
  const channel = BLEND_IF_CHANNELS.includes(blendIf?.channel as BlendIfChannel)
    ? (blendIf?.channel as BlendIfChannel)
    : 'gray';

  return {
    channel,
    thisLayer: normalizeBlendIfRange(blendIf?.thisLayer),
    underlying: normalizeBlendIfRange(blendIf?.underlying),
  };
}

/**
 * Marks a raster layer as a Smart Object.
 *
 * Deliberately a MARKER, not a container. This editor already transforms, warps, adjusts, and
 * filters every raster layer non-destructively — `size` is a display transform over a texture stored
 * at `sourceSize`, and `effects` are live nodes — so a smart object here buys none of the things a
 * Photoshop user converts a layer to get. What it buys is the CONTRACT: destructive pixel tools
 * refuse the layer and say why, exactly as Photoshop does, so the pixels behind it stay the pixels
 * that were placed. See `docs/adr/0045-smart-objects.md`.
 *
 * An embedded, separately editable source is stage C and is not this.
 */
export interface SmartObjectContent {
  readonly version: 1;
  readonly originalSourceId?: string;
  /** What the contents are — usually the placed file's name. Shown wherever the layer is described. */
  readonly name: string;
}

export function isSmartObjectLayer(layer: Pick<Layer, 'smartObject' | 'type'> | null | undefined): boolean {
  return Boolean(layer && layer.type === 'raster' && layer.smartObject);
}

export function createSmartObjectContent(name: string): SmartObjectContent {
  const trimmed = name.trim();
  return { version: 1, name: trimmed.length > 0 ? trimmed.slice(0, 120) : 'Smart Object' };
}

/** Parses a persisted marker, dropping anything malformed rather than repairing it. */
export function normalizeSmartObject(value: unknown): SmartObjectContent | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Partial<SmartObjectContent>;

  if (record.version !== 1 || typeof record.name !== 'string') {
    return undefined;
  }

  const content = createSmartObjectContent(record.name);
  return isEmbeddedSourceId(record.originalSourceId) ? { ...content, originalSourceId: record.originalSourceId } : content;
}

export type { AiMade };

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  /** Paint changes the color of this layer's pixels and leaves how see-through each one is. Absent means free. */
  transparencyLocked?: boolean;
  opacity: number;
  blendMode: BlendMode;
  offset: Point;
  rotation: number;
  /** Canonical pixel/texture dimensions. Raster display transforms change `size`, not this value. */
  sourceSize: Size;
  /** Displayed document-space dimensions after non-destructive scaling. */
  size: Size;
  /** Optional 4-corner perspective transform; supersedes offset/size/rotation when set. */
  quad?: LayerQuad;
  /** Present only when a raster was created from a user-supplied file. */
  sourceProvenance?: RasterSourceProvenance;
  /** Present when these pixels came from an image model; an exported file then says so. See `lib/layer/aiMark.ts`. */
  aiMade?: AiMade;
  hasMask: boolean;
  maskEnabled: boolean;
  maskLinked: boolean;
  maskProperties?: MaskProperties;
  effects: AdjustmentNode[];
  styles: LayerStyle[];
  /**
   * Present when this raster layer is a Smart Object: destructive pixel tools refuse it, while
   * transforms, adjustments, masks, styles, opacity, and blend mode stay fully available — those
   * are already non-destructive here, so the guard costs nothing.
   */
  smartObject?: SmartObjectContent;
  /**
   * Photoshop-style Blend If. Absent means fully open, which is the same as no Blend If at all: the
   * property is only materialized once it is non-default, so untouched layers cost nothing in the
   * renderer, the archive, or the PSD writer.
   */
  blendIf?: BlendIf;
  text?: TextContent;
  /**
   * Live vector geometry for a shape/path layer. Present only on raster-family
   * layers, exactly like `text`: the layer stays `type: 'raster'` and its pixels
   * are re-rasterized from this sidecar on every committed edit. Clearing it
   * ("rasterize") detaches the geometry and keeps the pixels.
   */
  vector?: VectorContent;
  /** The lights of Add Light, so they can be changed later: all of them on their group, and each one on its own layer. */
  addedLight?: AddedLightContent;
  parentId: string | null;
  /** Clips this layer to the alpha of the nearest unclipped sibling below it. */
  clipToBelow: boolean;
  /** Meaningful for adjustment layers; normalized to backdrop for every other layer type. */
  adjustmentScope: AdjustmentScope;
  /** A self-contained adjustment mask may replace the live document selection. */
  adjustmentSelection?: 'ignore';
  collapsed: boolean;
  colorLabel: LayerColorLabel;
}

// ── 4. Layer and Text Factories ───────────────────────────────────────────────

/** Keeps a new caption readable at fit zoom, with familiar six-pixel size increments. */
export function startingTextFontSize(width: number, height: number): number {
  return Math.max(24, Math.min(400, Math.round(Math.min(width, height) * 0.05 / 6) * 6));
}

/** The words a new text layer gets when none are typed; the Add Text Layer box shows them as a placeholder. */
export const DEFAULT_TEXT_CONTENT = 'New text';

/**
 * A name for the next text layer, numbered from the text layers already in the
 * document: the first is "Text", then "Text 2", "Text 3", skipping any taken name.
 */
export function textLayerNameDraft(layers: ReadonlyArray<Pick<Layer, 'name' | 'text'>>): string {
  const names = new Set(layers.map((layer) => layer.name));
  let index = layers.filter((layer) => layer.text).length + 1;
  let name = index === 1 ? 'Text' : 'Text ' + index.toString();

  while (names.has(name)) {
    index += 1;
    name = 'Text ' + index.toString();
  }

  return name;
}

export function createTextContent(width: number, height: number): TextContent {
  return {
    content: DEFAULT_TEXT_CONTENT,
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: startingTextFontSize(width, height),
    color: '#ffffff',
    align: 'left',
    bold: true,
    italic: false,
    fontWeight: 700,
    fontStretch: 100,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: Math.round(width * 0.08),
    y: Math.round(height * 0.38),
    overflow: 'visible',
  };
}

export interface RasterLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  offset?: Point;
  rotation?: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  blendIf?: BlendIf;
  sourceSize?: Size;
  sourceProvenance?: RasterSourceProvenance;
  aiMade?: AiMade;
}

export interface GroupLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  collapsed?: boolean;
  rotation?: number;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  blendIf?: BlendIf;
  sourceSize?: Size;
  addedLight?: AddedLightContent;
}

export interface AdjustmentLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  effects: AdjustmentNode[];
  opacity?: number;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  rotation?: number;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  blendIf?: BlendIf;
  adjustmentScope?: AdjustmentScope;
  adjustmentSelection?: 'ignore';
  sourceSize?: Size;
}

const LAYER_STYLE_DEFAULT_PARAMS: Record<LayerStyleType, Record<string, number | string | boolean>> = {
  'drop-shadow': { color: '#000000', opacity: 0.55, distance: 8, angle: 135, size: 8 },
  'inner-shadow': { color: '#000000', opacity: 0.5, distance: 8, angle: 135, size: 6 },
  'outer-glow': { color: '#ffd24d', opacity: 0.6, size: 16 },
  'inner-glow': { color: '#ffe7a0', opacity: 0.6, size: 14 },
  'bevel-emboss': { highlightColor: '#ffffff', shadowColor: '#000000', angle: 135, size: 8, depth: 1, opacity: 0.75 },
  stroke: { color: '#ffffff', opacity: 1, width: 3, placement: 'outside' },
  'color-overlay': { color: '#3b82f6', opacity: 0.5 },
  'gradient-overlay': { color1: '#ff5e7a', color2: '#5b8cff', angle: 90, opacity: 0.85 },
};

/** Preset default parameters for a layer-style type (a fresh copy). Used by the style factory and reset-to-defaults. */
export function layerStyleDefaultParams(type: LayerStyleType): Record<string, number | string | boolean> {
  return { ...LAYER_STYLE_DEFAULT_PARAMS[type] };
}

export function createLayerStyle(type: LayerStyleType): LayerStyle {
  return { id: createId('style'), type, enabled: true, params: layerStyleDefaultParams(type) };
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createRasterLayer({
  id = createId('layer'),
  name,
  width,
  height,
  offset = { x: 0, y: 0 },
  rotation = 0,
  opacity = 1,
  blendMode = 'normal',
  locked = false,
  visible = true,
  parentId = null,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
  colorLabel = 'none',
  clipToBelow = false,
  blendIf,
  sourceSize = { w: width, h: height },
  sourceProvenance,
  aiMade,
}: RasterLayerOptions): Layer {
  return {
    id,
    name,
    type: 'raster',
    visible,
    locked,
    opacity,
    blendMode,
    offset,
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    ...(sourceProvenance ? { sourceProvenance } : {}),
    ...(aiMade ? { aiMade } : {}),
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    styles: [],
    parentId,
    clipToBelow,
    ...(blendIf && !isDefaultBlendIf(blendIf) ? { blendIf } : {}),
    adjustmentScope: 'backdrop',
    collapsed: false,
    colorLabel,
  };
}

export function createGroupLayer({
  id = createId('group'),
  name,
  width,
  height,
  opacity = 1,
  blendMode = 'pass-through',
  locked = false,
  visible = true,
  parentId = null,
  collapsed = false,
  rotation = 0,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
  colorLabel = 'none',
  clipToBelow = false,
  blendIf,
  sourceSize = { w: width, h: height },
  addedLight,
}: GroupLayerOptions): Layer {
  return {
    id,
    name,
    type: 'group',
    visible,
    locked,
    opacity,
    blendMode,
    offset: { x: 0, y: 0 },
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    styles: [],
    ...(addedLight ? { addedLight } : {}),
    parentId,
    clipToBelow,
    ...(blendIf && !isDefaultBlendIf(blendIf) ? { blendIf } : {}),
    adjustmentScope: 'backdrop',
    collapsed,
    colorLabel,
  };
}

export function createAdjustmentLayer({
  id = createId('adjustment'),
  name,
  width,
  height,
  effects,
  opacity = 1,
  locked = false,
  visible = true,
  parentId = null,
  rotation = 0,
  colorLabel = 'none',
  clipToBelow = false,
  blendIf,
  adjustmentScope = clipToBelow ? 'clipping-base' : 'backdrop',
  adjustmentSelection,
  sourceSize = { w: width, h: height },
}: AdjustmentLayerOptions): Layer {
  return {
    id,
    name,
    type: 'adjustment',
    visible,
    locked,
    opacity,
    blendMode: 'normal',
    offset: { x: 0, y: 0 },
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    hasMask: false,
    maskEnabled: true,
    maskLinked: true,
    effects,
    styles: [],
    parentId,
    clipToBelow,
    ...(blendIf && !isDefaultBlendIf(blendIf) ? { blendIf } : {}),
    adjustmentScope,
    ...(adjustmentSelection ? { adjustmentSelection } : {}),
    collapsed: false,
    colorLabel,
  };
}

function finiteSourceDimension(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

// ── 5. Layer Normalization and Lookups ────────────────────────────────────────

/** Runtime-safe source dimensions for migrated/hand-authored layer objects. */
export function layerSourceSize(layer: Pick<Layer, 'size' | 'sourceSize' | 'type'>): Size {
  if (layer.type !== 'raster') {
    return layer.size;
  }

  return {
    w: finiteSourceDimension(layer.sourceSize?.w, layer.size.w),
    h: finiteSourceDimension(layer.sourceSize?.h, layer.size.h),
  };
}

/**
 * Re-validates every layer's text runs **and paragraph styles**, for the two
 * persistence surfaces that structured-clone `Document` straight in and out of
 * IndexedDB with no manifest and no version to bump. Identity-preserving for
 * layers that carry neither — which is every pre-CS3a document — so a restore
 * does not churn the layer array.
 *
 * Paragraph ordinals are content-relative, so this is the surface where a
 * document whose text was edited by an older build (runs re-indexed, content
 * shortened) has its out-of-range paragraph entries dropped rather than silently
 * styling the wrong paragraph.
 */
/**
 * Canonicalizes `Layer.blendIf` across a layer list, and DROPS it when it is fully open so an
 * untouched layer stays byte-identical to one that never carried the property.
 *
 * Identity-preserving, like its `normalizeLayerTextStyles` sibling: layers that need no change come
 * back unchanged. This exists because the shader treats ascending, in-range stops as a
 * precondition, and two persistence surfaces structured-clone a `Document` straight out of
 * IndexedDB with no manifest and no schema version to gate on.
 */
export function normalizeLayerBlendIf(layers: readonly Layer[]): Layer[] {
  return layers.map((layer) => {
    if (!layer.blendIf) {
      return layer;
    }

    if (isDefaultBlendIf(layer.blendIf)) {
      const { blendIf: _blendIf, ...rest } = layer;
      return rest;
    }

    const normalized = normalizeBlendIf(layer.blendIf);
    const unchanged = normalized.channel === layer.blendIf.channel
      && (['thisLayer', 'underlying'] as const).every((band) => (
        normalized[band].blackFull === layer.blendIf?.[band].blackFull
        && normalized[band].blackFade === layer.blendIf[band].blackFade
        && normalized[band].whiteFade === layer.blendIf[band].whiteFade
        && normalized[band].whiteFull === layer.blendIf[band].whiteFull
      ));

    return unchanged ? layer : { ...layer, blendIf: normalized };
  });
}

export function normalizeLayerTextStyles(layers: readonly Layer[]): Layer[] {
  return layers.map((layer) => {
    if (!layer.text) {
      return layer;
    }

    const runs = normalizeTextRuns(layer.text.content, layer.text.runs);
    const paragraphs = normalizeTextParagraphs(layer.text.content, layer.text.paragraphs);
    const defaults = parseTextTypographyDefaults(layer.text);
    const text = layer.text;
    const color = sanitizeCssColor(text.color) ?? DEFAULT_TEXT_COLOR;
    const fontFamily = sanitizeCssFontFamily(text.fontFamily) ?? DEFAULT_TEXT_FONT_FAMILY;
    const defaultsUnchanged = TEXT_TYPOGRAPHY_DEFAULT_FIELDS.every((field) => text[field] === defaults[field]);
    // A bend read back from the browser's store is checked like one from a file; a bad one opens straight.
    const bend = parseTextBend(text.bend);
    const bendUnchanged = text.bend === undefined || (bend !== undefined && sameTextBend(bend, text.bend));

    if (
      runs === text.runs
      && paragraphs === text.paragraphs
      && bendUnchanged
      && defaultsUnchanged
      && color === text.color
      && fontFamily === text.fontFamily
    ) {
      return layer;
    }

    const {
      runs: _runs, paragraphs: _paragraphs,
      baselineShift: _baselineShift, underline: _underline, strikethrough: _strikethrough, caps: _caps,
      spaceBefore: _spaceBefore, spaceAfter: _spaceAfter, firstLineIndent: _firstLineIndent, bend: _bend,
      ...rest
    } = text;
    return {
      ...layer,
      text: {
        ...rest,
        color,
        fontFamily,
        ...defaults,
        ...(runs ? { runs } : {}),
        ...(paragraphs ? { paragraphs } : {}),
        ...(bend ? { bend } : {}),
      },
    };
  });
}

/** Adds canonical raster source geometry to legacy layers without changing display geometry. */
export function normalizeLayerSourceSizes(layers: readonly Layer[]): Layer[] {
  return layers.map((layer) => {
    const sourceSize = layer.type === 'raster' ? layerSourceSize(layer) : layer.size;

    return layer.sourceSize?.w === sourceSize.w && layer.sourceSize?.h === sourceSize.h
      ? layer
      : { ...layer, sourceSize: { ...sourceSize } };
  });
}

/**
 * The layer with this id, or `undefined` when there is none — the same value
 * `Array.prototype.find` returns, so a call site that needs `null` keeps its own `?? null`.
 *
 * Both parameters tolerate `null`/`undefined` because the common caller holds an optional
 * document and a `string | null` id; requiring a definite array costs every such site a
 * `doc ? … : null` ternary or a `?? []`.
 *
 * Lives in `Layer.ts` rather than a new module because a module boundary costs install-time
 * bytes the boot budget does not have.
 */
export function findLayerById(
  layers: readonly Layer[] | null | undefined,
  layerId: string | null | undefined,
): Layer | undefined {
  if (!layers || layerId === null || layerId === undefined) return undefined;
  return layers.find((candidate) => candidate.id === layerId);
}

/**
 * The active layer of a document, or `null` when there is none.
 *
 * Takes a structural shape rather than `Document` on purpose: `Document.ts` imports this module, so
 * importing it back would close a cycle. This is the same technique `lib/layerMeta.ts` uses with its
 * `Pick<Layer, …>` parameter types.
 *
 * Returns `null` where {@link findLayerById} returns `undefined` — a deliberate asymmetry, because
 * the result usually feeds a prop typed `Layer | null` and would otherwise carry a trailing
 * `?? null` at every call site.
 */
export function activeLayerOf(
  document: { readonly layers: readonly Layer[]; readonly activeLayerId: string | null } | null | undefined,
): Layer | null {
  if (!document) return null;
  return findLayerById(document.layers, document.activeLayerId) ?? null;
}
