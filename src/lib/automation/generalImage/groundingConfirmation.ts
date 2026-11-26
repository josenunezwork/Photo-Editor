import { labelComponents } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import type {
  GroundingCandidate,
  MatteExpr,
  MatteGroundingConfirmation,
  MatteGroundingContext,
  NormRect,
  PartAtlas,
  PartAtlasPartMeta,
  PartGridCell,
  PartGridIndex,
  PartId,
  PartRef,
  PixelRect,
  Rgb,
} from './layerProgramTypes';

const NORM_GRID = 10_000;

export type GroundingColourName =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'tan'
  | 'brown'
  | 'green'
  | 'teal'
  | 'blue'
  | 'navy'
  | 'purple'
  | 'pink'
  | 'white'
  | 'black'
  | 'gray';

export type GroundingBrightnessModifier = 'dark' | 'light' | 'bright';
export type GroundingHorizontalPos = 'left' | 'center' | 'right';
export type GroundingVerticalPos = 'top' | 'middle' | 'bottom';
export type GroundingCornerPos = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type GroundingSizePref = 'largest' | 'large' | 'smallest' | 'small' | 'medium';
export type GroundingAspectHint = 'tall' | 'wide' | 'square';

export interface ParsedGroundingAttributes {
  readonly rawText: string;
  readonly baseNoun: string;
  readonly row: number | null;
  readonly rowFromBottom: number | null;
  readonly rowBand: 'middle' | null;
  readonly col: number | null;
  readonly colFromRight: number | null;
  readonly colBand: 'middle' | null;
  readonly ordinal: number | null;
  readonly ordinalFromEnd: boolean;
  readonly ordinalAxis: 'horizontal' | 'vertical' | 'reading' | null;
  readonly horizontal: GroundingHorizontalPos | null;
  readonly horizontalExtreme: boolean;
  readonly vertical: GroundingVerticalPos | null;
  readonly verticalExtreme: boolean;
  readonly corner: GroundingCornerPos | null;
  readonly colour: GroundingColourName | null;
  readonly brightness: GroundingBrightnessModifier | null;
  readonly size: GroundingSizePref | null;
  readonly aspect: GroundingAspectHint | null;
  readonly exactCount: number | null;
  readonly countMode: 'one' | 'all' | 'exact';
  readonly gridTargetNoun: boolean;
  readonly countableSingularNoun: boolean;
  readonly checkedAttributes: readonly string[];
}

export interface GroundingCandidateInput {
  readonly partId: PartId;
  readonly pick?: number;
  readonly kind: string;
  readonly label: string;
  readonly box: NormRect;
  readonly coverage: number;
  readonly dominantRgb: Rgb;
  readonly meanLuma: number;
  readonly isNeutral: boolean;
  readonly confidence: number;
  readonly nearOverlap?: number;
  readonly nearIoU?: number;
  readonly grid?: Readonly<{ gridId: string; row: number; col: number; rows: number; cols: number }>;
}

export type GroundingDecision =
  | Readonly<{
      status: 'resolved';
      selected: readonly GroundingCandidateInput[];
      decidedOnDevice: boolean;
      checkedAttributes: readonly string[];
      reason: string;
    }>
  | Readonly<{
      status: 'ambiguous';
      candidates: readonly GroundingCandidateInput[];
      checkedAttributes: readonly string[];
      disagreements: readonly string[];
      reason: string;
    }>
  | Readonly<{
      status: 'mismatch';
      candidates: readonly GroundingCandidateInput[];
      checkedAttributes: readonly string[];
      disagreements: readonly string[];
      reason: string;
    }>;

const ORDINAL_WORDS: Readonly<Record<string, number>> = Object.freeze({
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  sixth: 6,
  '6th': 6,
  seventh: 7,
  '7th': 7,
  eighth: 8,
  '8th': 8,
  ninth: 9,
  '9th': 9,
  tenth: 10,
  '10th': 10,
  eleventh: 11,
  '11th': 11,
  twelfth: 12,
  '12th': 12,
});

const COUNT_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  single: 1,
  two: 2,
  both: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
});

const COLOUR_SYNONYMS: Readonly<Record<string, GroundingColourName>> = Object.freeze({
  red: 'red',
  crimson: 'red',
  scarlet: 'red',
  maroon: 'red',
  burgundy: 'red',
  orange: 'orange',
  amber: 'orange',
  yellow: 'yellow',
  gold: 'yellow',
  golden: 'yellow',
  tan: 'tan',
  beige: 'tan',
  khaki: 'tan',
  cream: 'tan',
  sand: 'tan',
  putty: 'tan',
  parchment: 'tan',
  brown: 'brown',
  wood: 'brown',
  oak: 'brown',
  walnut: 'brown',
  bronze: 'brown',
  green: 'green',
  olive: 'green',
  lime: 'green',
  emerald: 'green',
  forest: 'green',
  teal: 'teal',
  cyan: 'teal',
  turquoise: 'teal',
  aqua: 'teal',
  blue: 'blue',
  cobalt: 'blue',
  azure: 'blue',
  royal: 'blue',
  slate: 'blue',
  navy: 'navy',
  indigo: 'navy',
  purple: 'purple',
  violet: 'purple',
  lavender: 'purple',
  magenta: 'pink',
  pink: 'pink',
  rose: 'pink',
  white: 'white',
  black: 'black',
  charcoal: 'black',
  gray: 'gray',
  grey: 'gray',
  silver: 'gray',
  aluminum: 'gray',
  aluminium: 'gray',
  chrome: 'gray',
  steel: 'gray',
});

const GRID_NOUN_RE = /\b(?:doors?|lockers?|mailboxes?|compartments?|cubbies|cubby|panes?|windows?|drawers?|slots?|boxes?|panels?|units?|cells?|bins?)\b/iu;
const COUNTABLE_NOUN_RE = /\b(?:door|locker|mailbox|compartment|cubby|pane|window|drawer|slot|box|panel|unit|cell|bin|sticker|badge|logo|tag|label|handle|lock|knob|mark|caption|sign)\b/iu;
const TARGET_NOUN_LIST = 'doors?|lockers?|mailboxes?|compartments?|cubbies|cubby|panes?|windows?|drawers?|slots?|boxes?|panels?|units?|cells?|bins?|stickers?|badges?|logos?|tags?|labels?|handles?|locks?|knobs?|marks?|captions?|text|lettering|signs?|parts?|objects?|items?|subjects?';
const COLOUR_TOKEN_PATTERN = Object.keys(COLOUR_SYNONYMS).join('|');
const ORDINAL_TOKEN_PATTERN = [...Object.keys(ORDINAL_WORDS), '\\d+(?:st|nd|rd|th)'].join('|');

function parseOrdinalToken(raw: string): number | null {
  const lower = raw.toLowerCase().trim();
  if (lower in ORDINAL_WORDS) return ORDINAL_WORDS[lower]!;
  const num = /^(\d+)(?:st|nd|rd|th)?$/u.exec(lower);
  if (!num) return null;
  const val = Number.parseInt(num[1]!, 10);
  return Number.isSafeInteger(val) && val >= 1 && val <= 48 ? val : null;
}

function parseCountToken(raw: string): number | null {
  const lower = raw.toLowerCase().trim();
  if (lower in COUNT_WORDS) return COUNT_WORDS[lower]!;
  const num = /^(\d+)$/u.exec(lower);
  if (!num) return null;
  const val = Number.parseInt(num[1]!, 10);
  return Number.isSafeInteger(val) && val >= 1 && val <= 48 ? val : null;
}

/**
 * Removes edit-destination colour clauses (e.g. "recolor the tan door to navy" -> "recolor the tan door")
 * so destination colours are never mistaken for the source part's existing colour.
 */
function stripDestinationColourClauses(text: string): string {
  let out = text;
  const destToRe = new RegExp(
    `\\b(?:to|into)\\s+(?:a\\s+|an\\s+|the\\s+)?(?:(?:dark|light|deep|bright|pale|soft|warm|cool|matte|glossy)\\s+)?(?:${COLOUR_TOKEN_PATTERN})(?:\\s+(?:${COLOUR_TOKEN_PATTERN}))?\\b`,
    'giu',
  );
  out = out.replace(destToRe, ' ');
  const destVerbEndRe = new RegExp(
    `(\\b(?:recolor|recolour|paint|color|colour|tint|turn|make|change|shift)\\s+(?:the\\s+|this\\s+|that\\s+|a\\s+|an\\s+)?[^.,;!?]+?\\b(?:${TARGET_NOUN_LIST}))\\s+(?:(?:dark|light|deep|bright|pale|soft|warm|cool)\\s+)?(?:${COLOUR_TOKEN_PATTERN})(?:\\s+(?:${COLOUR_TOKEN_PATTERN}))?(?=\\s*(?:[.,;!?]|\\band\\b|\\bwhile\\b|\\bwith\\b|\\bwithout\\b|\\bkeeping\\b|\\bleaving\\b|\\bpreserving\\b|$))`,
    'giu',
  );
  out = out.replace(destVerbEndRe, '$1');
  return out;
}

/** Strips ordinal, grid, position, size, and colour modifiers from a query noun to form a clean detector prompt. */
export function stripAttributeModifiers(noun: string): string {
  let cleaned = noun.trim();
  if (!cleaned) return '';
  cleaned = cleaned
    .replace(/\b(?:on|in|of|at|from)\s+(?:the\s+)?(?:top|upper|bottom|lower|middle|center|centre|first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)?|last)\s+(?:row|column|col|tier|shelf|side|half|corner|end|left|right)\b/giu, ' ')
    .replace(/\b(?:row|column|col)\s*\d+\b/giu, ' ')
    .replace(/\br\d+c\d+\b/giu, ' ')
    .replace(/\b(?:top|upper|bottom|lower)[-\s]+(?:left|right)\b/giu, ' ')
    .replace(/\b(?:leftmost|rightmost|topmost|bottommost|far\s+left|far\s+right|left-hand|right-hand|left|right|top|bottom|upper|lower|middle|center|centre)\b/giu, ' ')
    .replace(new RegExp(`\\b(?:${ORDINAL_TOKEN_PATTERN}|last|second-to-last)\\b`, 'giu'), ' ')
    .replace(/\b(?:largest|biggest|large|big|smallest|tiniest|small|little|tiny|medium|mid-sized|tallest|tall|widest|wide|narrowest|narrow|shortest|short)\b/giu, ' ')
    .replace(/\b(?:dark|light|deep|bright|pale)\b/giu, ' ')
    .replace(new RegExp(`\\b(?:${COLOUR_TOKEN_PATTERN})\\b`, 'giu'), ' ')
    .replace(/\b(?:the|a|an|single|one|both|all|every|from|on|in|at|of|#\d+|\d+)\b/giu, ' ')
    .replace(/[,:;]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned || noun.trim();
}

/**
 * Parses stated target attributes (grid row/column, ordinal, relative position, colour, size, count)
 * from a query noun and/or layer intent/request while separating source attributes from edit destinations.
 */
export function parseGroundingAttributes(input: {
  readonly noun?: string;
  readonly intent?: string;
  readonly goal?: string;
  readonly count?: 'one' | 'all';
}): ParsedGroundingAttributes {
  const noun = (input.noun ?? '').trim();
  const intent = (input.intent ?? '').trim();
  const goal = (input.goal ?? '').trim();
  const primaryText = noun || intent || goal;
  const combinedSourceText = [noun, stripDestinationColourClauses(intent), stripDestinationColourClauses(goal)]
    .filter(Boolean)
    .join(' ; ');
  const text = combinedSourceText.trim();
  const lower = text.toLowerCase();

  let row: number | null = null;
  let rowFromBottom: number | null = null;
  let rowBand: 'middle' | null = null;
  let col: number | null = null;
  let colFromRight: number | null = null;
  let colBand: 'middle' | null = null;
  let ordinal: number | null = null;
  let ordinalFromEnd = false;
  let ordinalAxis: 'horizontal' | 'vertical' | 'reading' | null = null;
  let horizontal: GroundingHorizontalPos | null = null;
  let horizontalExtreme = false;
  let vertical: GroundingVerticalPos | null = null;
  let verticalExtreme = false;
  let corner: GroundingCornerPos | null = null;

  // 1. Explicit grid shorthand: r2c3, row 2 column 3, column 3 row 2.
  const rcShort = /\br(\d{1,2})\s*c(\d{1,2})\b/iu.exec(lower);
  if (rcShort) {
    row = Number.parseInt(rcShort[1]!, 10);
    col = Number.parseInt(rcShort[2]!, 10);
  }
  const explicitRowNum = /\brow\s*#?\s*(\d{1,2})\b/iu.exec(lower);
  if (explicitRowNum && row === null) {
    row = Number.parseInt(explicitRowNum[1]!, 10);
  }
  const explicitColNum = /\b(?:column|col)\s*#?\s*(\d{1,2})\b/iu.exec(lower);
  if (explicitColNum && col === null) {
    col = Number.parseInt(explicitColNum[1]!, 10);
  }

  // Row from bottom: "2nd row from the bottom", "second row from bottom", "bottom row", "last row".
  const rowFromBottomRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+row\\s+from\\s+(?:the\\s+)?bottom\\b`, 'iu');
  const mRowFromBottom = rowFromBottomRe.exec(lower);
  if (mRowFromBottom && row === null && rowFromBottom === null) {
    rowFromBottom = parseOrdinalToken(mRowFromBottom[1]!);
  }
  if (row === null && rowFromBottom === null) {
    const ordRowRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:row|tier|shelf)\\b`, 'iu');
    const mOrdRow = ordRowRe.exec(lower);
    if (mOrdRow) {
      row = parseOrdinalToken(mOrdRow[1]!);
    } else if (/\b(?:top|upper|topmost)\s+(?:row|tier|shelf)\b/iu.test(lower)) {
      row = 1;
    } else if (/\b(?:bottom|lower|bottommost|last)\s+(?:row|tier|shelf)\b/iu.test(lower)) {
      rowFromBottom = 1;
    } else if (/\b(?:middle|center|centre)\s+(?:row|tier|shelf)\b/iu.test(lower)) {
      rowBand = 'middle';
    }
  }

  // Column from right: "2nd column from the right", "rightmost column", "first column".
  const colFromRightRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:column|col)\\s+from\\s+(?:the\\s+)?right\\b`, 'iu');
  const mColFromRight = colFromRightRe.exec(lower);
  if (mColFromRight && col === null && colFromRight === null) {
    colFromRight = parseOrdinalToken(mColFromRight[1]!);
  }
  if (col === null && colFromRight === null) {
    const ordColRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:column|col)\\b`, 'iu');
    const mOrdCol = ordColRe.exec(lower);
    if (mOrdCol) {
      col = parseOrdinalToken(mOrdCol[1]!);
    } else if (/\b(?:leftmost|far\s+left|left)\s+(?:column|col)\b/iu.test(lower)) {
      col = 1;
    } else if (/\b(?:rightmost|far\s+right|right|last)\s+(?:column|col)\b/iu.test(lower)) {
      colFromRight = 1;
    } else if (/\b(?:middle|center|centre)\s+(?:column|col)\b/iu.test(lower)) {
      colBand = 'middle';
    }
  }

  const hasRowSpec = row !== null || rowFromBottom !== null || rowBand !== null;
  const hasColSpec = col !== null || colFromRight !== null || colBand !== null;

  // 2. Corners: "top-left", "upper right", "bottom-right", "lower-left".
  const cornerMatch = /\b(top|upper|bottom|lower)[-\s]+(left|right)\b/iu.exec(lower);
  if (cornerMatch) {
    const vPart = cornerMatch[1] === 'top' || cornerMatch[1] === 'upper' ? 'top' : 'bottom';
    const hPart = cornerMatch[2] === 'left' ? 'left' : 'right';
    corner = `${vPart}-${hPart}` as GroundingCornerPos;
    vertical = vPart;
    verticalExtreme = true;
    horizontal = hPart;
    horizontalExtreme = true;
  }

  // 3. Directional ordinals: "second door from the right", "third from the left", "second down", "2nd from bottom".
  const ordFromDirRe = new RegExp(
    `\\b(${ORDINAL_TOKEN_PATTERN})(?:\\s+(?:${TARGET_NOUN_LIST}))?\\s+from\\s+(?:the\\s+)?(left|right|top|bottom)\\b`,
    'iu',
  );
  const mOrdFromDir = ordFromDirRe.exec(lower);
  if (mOrdFromDir) {
    const n = parseOrdinalToken(mOrdFromDir[1]!);
    const dir = mOrdFromDir[2]!;
    if (n !== null) {
      if (dir === 'left') {
        if (hasRowSpec && col === null && colFromRight === null) col = n;
        else { ordinal = n; ordinalFromEnd = false; ordinalAxis = 'horizontal'; }
      } else if (dir === 'right') {
        if (hasRowSpec && col === null && colFromRight === null) colFromRight = n;
        else { ordinal = n; ordinalFromEnd = true; ordinalAxis = 'horizontal'; }
      } else if (dir === 'top') {
        if (hasColSpec && row === null && rowFromBottom === null) row = n;
        else { ordinal = n; ordinalFromEnd = false; ordinalAxis = 'vertical'; }
      } else if (dir === 'bottom') {
        if (hasColSpec && row === null && rowFromBottom === null) rowFromBottom = n;
        else { ordinal = n; ordinalFromEnd = true; ordinalAxis = 'vertical'; }
      }
    }
  }

  // "third door on the top row" / "2nd locker in row 2" / "second door down in the first column"
  if (hasRowSpec && !hasColSpec && col === null && colFromRight === null && colBand === null) {
    const itemOrdRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:(?:[a-z]+\\s+){0,2})(?:${TARGET_NOUN_LIST})\\b`, 'iu');
    const mItemOrd = itemOrdRe.exec(lower);
    if (mItemOrd) {
      const parsed = parseOrdinalToken(mItemOrd[1]!);
      if (parsed !== null) col = parsed;
    } else if (/\b(?:leftmost|far\s+left|first)\b/iu.test(lower.replace(/\b(?:first|1st)\s+(?:row|tier|shelf)\b/iu, ''))) {
      col = 1;
    } else if (/\b(?:rightmost|far\s+right|last)\b/iu.test(lower.replace(/\blast\s+(?:row|tier|shelf)\b/iu, ''))) {
      colFromRight = 1;
    } else if (/\b(?:middle|center|centre)\s+(?:${TARGET_NOUN_LIST})\b/iu.test(lower)) {
      colBand = 'middle';
    } else {
      const midItemRe = new RegExp(`\\b(?:middle|center|centre)\\s+(?:(?:[a-z]+\\s+){0,1})(?:${TARGET_NOUN_LIST})\\b`, 'iu');
      if (midItemRe.test(lower)) colBand = 'middle';
    }
  } else if (hasColSpec && !hasRowSpec && row === null && rowFromBottom === null && rowBand === null) {
    const itemOrdRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:(?:[a-z]+\\s+){0,2})(?:${TARGET_NOUN_LIST})\\b`, 'iu');
    const mItemOrd = itemOrdRe.exec(lower);
    if (mItemOrd) {
      const parsed = parseOrdinalToken(mItemOrd[1]!);
      if (parsed !== null) row = parsed;
    } else if (/\b(?:top|topmost|upper)\s+(?:[a-z]+\s+)?(?:doors?|lockers?|mailboxes?|compartments?|panes?|drawers?|boxes?|units?|cells?)\b/iu.test(lower)) {
      row = 1;
    } else if (/\b(?:bottom|bottommost|lower|last)\s+(?:[a-z]+\s+)?(?:doors?|lockers?|mailboxes?|compartments?|panes?|drawers?|boxes?|units?|cells?)\b/iu.test(lower)) {
      rowFromBottom = 1;
    } else if (/\b(?:middle|center|centre)\s+(?:[a-z]+\s+)?(?:doors?|lockers?|mailboxes?|compartments?|panes?|drawers?|boxes?|units?|cells?)\b/iu.test(lower)) {
      rowBand = 'middle';
    }
  }

  // Standalone ordinal when not consumed by row/column: "3rd door", "door #4", "second sticker", "last locker".
  if (ordinal === null && row === null && rowFromBottom === null && col === null && colFromRight === null) {
    const standaloneOrdRe = new RegExp(`\\b(${ORDINAL_TOKEN_PATTERN})\\s+(?:(?:[a-z]+\\s+){0,2})(?:${TARGET_NOUN_LIST})\\b`, 'iu');
    const mStandalone = standaloneOrdRe.exec(lower);
    if (mStandalone) {
      const parsed = parseOrdinalToken(mStandalone[1]!);
      if (parsed !== null) {
        ordinal = parsed;
        ordinalAxis = 'reading';
      }
    } else {
      const numAfterNounRe = new RegExp(`\\b(?:${TARGET_NOUN_LIST})\\s*(?:#|number\\s*|no\\.?\\s*)?(\\d{1,2})\\b`, 'iu');
      const mAfter = numAfterNounRe.exec(lower);
      if (mAfter) {
        const parsed = Number.parseInt(mAfter[1]!, 10);
        if (parsed >= 1 && parsed <= 48) {
          ordinal = parsed;
          ordinalAxis = 'reading';
        }
      } else if (/\bsecond[-\s]+to[-\s]+last\b/iu.test(lower)) {
        ordinal = 2;
        ordinalFromEnd = true;
        ordinalAxis = 'reading';
      } else if (new RegExp(`\\blast\\s+(?:(?:[a-z]+\\s+){0,2})(?:${TARGET_NOUN_LIST})\\b`, 'iu').test(lower)) {
        ordinal = 1;
        ordinalFromEnd = true;
        ordinalAxis = 'reading';
      }
    }
  }

  // 4. Relative horizontal & vertical positions (when not already set by corner).
  const textWithoutRowCol = lower
    .replace(/\b(?:top|upper|bottom|lower|middle|center|centre|first|last)\s+(?:row|tier|shelf|column|col)\b/giu, ' ')
    .replace(/\bfrom\s+(?:the\s+)?(?:left|right|top|bottom)\b/giu, ' ');
  if (horizontal === null) {
    if (/\b(?:leftmost|far\s+left)\b/iu.test(textWithoutRowCol)) {
      horizontal = 'left';
      horizontalExtreme = true;
    } else if (/\b(?:rightmost|far\s+right)\b/iu.test(textWithoutRowCol)) {
      horizontal = 'right';
      horizontalExtreme = true;
    } else if (/\b(?:left-hand|left)\b/iu.test(textWithoutRowCol)) {
      horizontal = 'left';
    } else if (/\b(?:right-hand|right)\b/iu.test(textWithoutRowCol)) {
      horizontal = 'right';
    } else if (/\b(?:center|centre|middle)\b/iu.test(textWithoutRowCol) && !hasRowSpec && !hasColSpec) {
      horizontal = 'center';
    }
  }
  if (vertical === null) {
    if (/\b(?:topmost|highest)\b/iu.test(textWithoutRowCol)) {
      vertical = 'top';
      verticalExtreme = true;
    } else if (/\b(?:bottommost|lowest)\b/iu.test(textWithoutRowCol)) {
      vertical = 'bottom';
      verticalExtreme = true;
    } else if (/\b(?:top|upper)\b/iu.test(textWithoutRowCol)) {
      vertical = 'top';
    } else if (/\b(?:bottom|lower)\b/iu.test(textWithoutRowCol)) {
      vertical = 'bottom';
    }
  }

  // 5. Colour extraction: prefer colour directly inside `noun`, otherwise only pre-nominal target colour in intent/goal.
  let colour: GroundingColourName | null = null;
  let brightness: GroundingBrightnessModifier | null = null;
  const extractColourFromNoun = (src: string): { colour: GroundingColourName | null; brightness: GroundingBrightnessModifier | null } => {
    const srcLower = src.toLowerCase();
    const brightMatch = /\b(dark|light|deep|bright|pale)\b/iu.exec(srcLower);
    const bright: GroundingBrightnessModifier | null = brightMatch
      ? (brightMatch[1] === 'dark' || brightMatch[1] === 'deep'
          ? 'dark'
          : brightMatch[1] === 'bright'
            ? 'bright'
            : 'light')
      : null;
    const colRe = new RegExp(`\\b(${COLOUR_TOKEN_PATTERN})\\b`, 'iu');
    const colMatch = colRe.exec(srcLower);
    if (!colMatch) return { colour: null, brightness: bright };
    let matched = COLOUR_SYNONYMS[colMatch[1]!.toLowerCase()] ?? null;
    if (matched === 'blue' && bright === 'dark' && /\bnavy\b/iu.test(srcLower)) matched = 'navy';
    return { colour: matched, brightness: bright };
  };

  if (noun) {
    const fromNoun = extractColourFromNoun(noun);
    colour = fromNoun.colour;
    brightness = fromNoun.brightness;
  }
  if (colour === null) {
    const safeIntentText = [stripDestinationColourClauses(intent), stripDestinationColourClauses(goal)]
      .filter(Boolean)
      .join(' ; ')
      .toLowerCase();
    const preNominalRe = new RegExp(
      `\\b(?:(dark|light|deep|bright|pale)\\s+)?(${COLOUR_TOKEN_PATTERN})\\s+(?:(?:[a-z]+\\s+){0,2})?(?:${TARGET_NOUN_LIST})\\b`,
      'iu',
    );
    const mPre = preNominalRe.exec(safeIntentText);
    if (mPre) {
      const bWord = mPre[1]?.toLowerCase();
      brightness = bWord === 'dark' || bWord === 'deep'
        ? 'dark'
        : bWord === 'bright'
          ? 'bright'
          : bWord
            ? 'light'
            : null;
      colour = COLOUR_SYNONYMS[mPre[2]!.toLowerCase()] ?? null;
    } else {
      const fromColourRe = new RegExp(
        `\\bfrom\\s+(?:(dark|light|deep|bright|pale)\\s+)?(${COLOUR_TOKEN_PATTERN})\\b`,
        'iu',
      );
      const mFrom = fromColourRe.exec(safeIntentText);
      if (mFrom) {
        const bWord = mFrom[1]?.toLowerCase();
        brightness = bWord === 'dark' || bWord === 'deep'
          ? 'dark'
          : bWord === 'bright'
            ? 'bright'
            : bWord
              ? 'light'
              : null;
        colour = COLOUR_SYNONYMS[mFrom[2]!.toLowerCase()] ?? null;
      }
    }
  }

  // 6. Size & aspect preferences.
  let size: GroundingSizePref | null = null;
  let aspect: GroundingAspectHint | null = null;
  if (/\b(?:largest|biggest)\b/iu.test(lower)) size = 'largest';
  else if (/\b(?:smallest|tiniest)\b/iu.test(lower)) size = 'smallest';
  else if (/\b(?:large|big|main)\b/iu.test(lower)) size = 'large';
  else if (/\b(?:small|little|tiny)\b/iu.test(lower)) size = 'small';
  else if (/\b(?:medium|mid-sized)\b/iu.test(lower)) size = 'medium';

  if (/\b(?:tallest|tall)\b/iu.test(lower)) {
    aspect = 'tall';
    if (!size && /\btallest\b/iu.test(lower)) size = 'largest';
  } else if (/\b(?:widest|wide)\b/iu.test(lower)) {
    aspect = 'wide';
    if (!size && /\bwidest\b/iu.test(lower)) size = 'largest';
  } else if (/\b(?:narrowest|narrow|shortest|short)\b/iu.test(lower)) {
    if (!size) size = /\b(?:narrowest|shortest)\b/iu.test(lower) ? 'smallest' : 'small';
  } else if (/\bsquare\b/iu.test(lower)) {
    aspect = 'square';
  }

  // 7. Count extraction.
  let exactCount: number | null = null;
  const countBeforeNounRe = new RegExp(
    `\\b(both|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2})\\s+(?:(?:[a-z]+\\s+){0,2})?(?:${TARGET_NOUN_LIST})\\b`,
    'iu',
  );
  const mCount = countBeforeNounRe.exec(lower);
  if (mCount) {
    const c = parseCountToken(mCount[1]!);
    if (c !== null && c >= 2) exactCount = c;
  }
  const hasAllKeyword = /\b(?:all|every|entire|whole\s+bank)\b/iu.test(lower);
  const countMode: ParsedGroundingAttributes['countMode'] = exactCount !== null
    ? 'exact'
    : input.count === 'all' || (input.count === undefined && hasAllKeyword)
      ? 'all'
      : 'one';

  const checkedAttributes: string[] = [];
  if (row !== null) checkedAttributes.push(`row=${row}`);
  if (rowFromBottom !== null) checkedAttributes.push(`rowFromBottom=${rowFromBottom}`);
  if (rowBand !== null) checkedAttributes.push(`row=${rowBand}`);
  if (col !== null) checkedAttributes.push(`col=${col}`);
  if (colFromRight !== null) checkedAttributes.push(`colFromRight=${colFromRight}`);
  if (colBand !== null) checkedAttributes.push(`col=${colBand}`);
  if (ordinal !== null) checkedAttributes.push(`ordinal=${ordinalFromEnd ? `-${ordinal}` : ordinal}`);
  if (corner !== null) checkedAttributes.push(`corner=${corner}`);
  else {
    if (horizontal !== null) checkedAttributes.push(`horizontal=${horizontal}`);
    if (vertical !== null) checkedAttributes.push(`vertical=${vertical}`);
  }
  if (colour !== null) checkedAttributes.push(`colour=${brightness ? `${brightness}-${colour}` : colour}`);
  if (size !== null) checkedAttributes.push(`size=${size}`);
  if (aspect !== null) checkedAttributes.push(`aspect=${aspect}`);
  if (exactCount !== null) checkedAttributes.push(`count=${exactCount}`);
  else if (countMode === 'one') checkedAttributes.push('count=one');

  return Object.freeze({
    rawText: primaryText,
    baseNoun: stripAttributeModifiers(noun || primaryText),
    row,
    rowFromBottom,
    rowBand,
    col,
    colFromRight,
    colBand,
    ordinal,
    ordinalFromEnd,
    ordinalAxis,
    horizontal,
    horizontalExtreme,
    vertical,
    verticalExtreme,
    corner,
    colour,
    brightness,
    size,
    aspect,
    exactCount,
    countMode,
    gridTargetNoun: GRID_NOUN_RE.test(lower),
    countableSingularNoun: COUNTABLE_NOUN_RE.test(lower),
    checkedAttributes: Object.freeze(checkedAttributes),
  });
}

// ── Perceptual colour measurement from atlas RGB ───────────────────────────

function rgbToHsv(rgb: Rgb): { readonly h: number; readonly s: number; readonly v: number; readonly chroma: number; readonly luma: number } {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const s = max > 0 ? chroma / max : 0;
  const v = max / 255;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  let h = 0;
  if (chroma > 0) {
    if (max === r) h = 60 * (((g - b) / chroma) % 6);
    else if (max === g) h = 60 * ((b - r) / chroma + 2);
    else h = 60 * ((r - g) / chroma + 4);
    if (h < 0) h += 360;
  }
  return { h, s, v, chroma, luma };
}

function hueDistanceDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Measures how closely an observed sRGB colour matches a stated colour name in `[0, 1]`. */
export function colourMatchScore(
  target: GroundingColourName,
  brightness: GroundingBrightnessModifier | null,
  rgb: Rgb,
): number {
  const { h, s, chroma, luma } = rgbToHsv(rgb);
  const isLowChroma = chroma <= 24 || s <= 0.14;
  let score = 0;

  switch (target) {
    case 'white':
      score = luma >= 205 && chroma <= 28 ? 1 : luma >= 180 && chroma <= 36 ? 0.6 : 0;
      break;
    case 'black':
      score = luma <= 55 && chroma <= 28 ? 1 : luma <= 82 && chroma <= 34 ? 0.55 : 0;
      break;
    case 'gray':
      score = isLowChroma && luma > 48 && luma < 220
        ? 1
        : chroma <= 36 && s <= 0.2 && luma > 40 && luma < 230
          ? 0.55
          : 0;
      break;
    case 'tan': {
      const warmHue = hueDistanceDeg(h, 36) <= 22;
      if (warmHue && luma >= 120 && luma <= 235 && chroma >= 12 && s <= 0.55) {
        score = 1 - Math.min(0.4, hueDistanceDeg(h, 36) / 55);
      } else if (warmHue && luma >= 95 && luma <= 240 && chroma >= 10 && s <= 0.65) {
        score = 0.5;
      }
      break;
    }
    case 'brown': {
      const warmHue = hueDistanceDeg(h, 28) <= 24;
      if (warmHue && luma >= 25 && luma <= 145 && chroma >= 14) {
        score = 1 - Math.min(0.4, hueDistanceDeg(h, 28) / 60);
      } else if (warmHue && luma <= 165 && chroma >= 10) {
        score = 0.45;
      }
      break;
    }
    case 'red': {
      const dist = hueDistanceDeg(h, 0);
      if (dist <= 18 && chroma >= 30 && s >= 0.25 && !(luma >= 185 && s < 0.42)) {
        score = 1 - dist / 45;
      } else if (dist <= 26 && chroma >= 22 && s >= 0.2) {
        score = 0.5;
      }
      break;
    }
    case 'orange': {
      const dist = hueDistanceDeg(h, 28);
      if (dist <= 16 && chroma >= 42 && s >= 0.4 && luma >= 85) {
        score = 1 - dist / 40;
      } else if (dist <= 22 && chroma >= 32 && s >= 0.32 && luma >= 75) {
        score = 0.5;
      }
      break;
    }
    case 'yellow': {
      const dist = hueDistanceDeg(h, 55);
      if (dist <= 18 && chroma >= 35 && s >= 0.28 && luma >= 125) {
        score = 1 - dist / 45;
      } else if (dist <= 26 && chroma >= 24 && s >= 0.2 && luma >= 110) {
        score = 0.5;
      }
      break;
    }
    case 'green': {
      const dist = hueDistanceDeg(h, 120);
      if (dist <= 42 && chroma >= 20 && s >= 0.16) {
        score = 1 - Math.min(0.45, dist / 95);
      } else if (dist <= 52 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'teal': {
      const dist = hueDistanceDeg(h, 180);
      if (dist <= 24 && chroma >= 20 && s >= 0.16) {
        score = 1 - dist / 55;
      } else if (dist <= 32 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'blue': {
      const dist = hueDistanceDeg(h, 222);
      if (dist <= 34 && chroma >= 18 && s >= 0.14) {
        score = 1 - Math.min(0.4, dist / 85);
      } else if (dist <= 44 && chroma >= 12 && s >= 0.1) {
        score = 0.45;
      }
      break;
    }
    case 'navy': {
      const dist = hueDistanceDeg(h, 222);
      if (dist <= 34 && chroma >= 16 && s >= 0.16 && luma <= 120) {
        score = 1 - Math.min(0.35, dist / 85);
      } else if (dist <= 40 && chroma >= 14 && luma <= 145) {
        score = 0.5;
      }
      break;
    }
    case 'purple': {
      const dist = hueDistanceDeg(h, 282);
      if (dist <= 28 && chroma >= 20 && s >= 0.16) {
        score = 1 - dist / 65;
      } else if (dist <= 36 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'pink': {
      const dist = hueDistanceDeg(h, 332);
      const isLightRed = hueDistanceDeg(h, 0) <= 18 && luma >= 165 && chroma >= 24 && s < 0.55;
      if ((dist <= 24 && chroma >= 22 && s >= 0.15) || isLightRed) {
        score = 0.9;
      } else if (dist <= 32 && chroma >= 16) {
        score = 0.5;
      }
      break;
    }
  }

  if (score > 0 && brightness !== null) {
    if (brightness === 'dark' && luma > 145) score *= 0.4;
    else if (brightness === 'light' && luma < 115) score *= 0.4;
    else if (brightness === 'bright' && (luma < 110 || chroma < 28)) score *= 0.55;
  }
  return Math.max(0, Math.min(1, Math.round(score * 1000) / 1000));
}

/** Returns a concise human-readable colour word for a measured sRGB triple (for plain-language mismatch notes). */
export function describeRgbColour(rgb: Rgb): string {
  const { h, s, chroma, luma } = rgbToHsv(rgb);
  if (chroma <= 22 || s <= 0.13) {
    if (luma >= 205) return 'white';
    if (luma <= 55) return 'black';
    return 'gray';
  }
  if (hueDistanceDeg(h, 36) <= 20 && s < 0.48 && luma >= 120) return 'tan';
  if (hueDistanceDeg(h, 28) <= 22 && luma < 120) return 'brown';
  if (h < 18 || h >= 342) return luma >= 175 && s < 0.48 ? 'pink' : 'red';
  if (h < 42) return 'orange';
  if (h < 72) return 'yellow';
  if (h < 160) return 'green';
  if (h < 200) return 'teal';
  if (h < 258) return luma <= 95 ? 'navy' : 'blue';
  if (h < 308) return 'purple';
  return 'pink';
}

// ── Regular Grid Indexing (1-based row/col) ────────────────────────────────

export interface GridItemInput {
  readonly partId: PartId;
  readonly pick?: number;
  readonly kind: string;
  readonly box: NormRect;
  readonly confidence?: number;
}

function medianNumber(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Indexes a set of 2+ similarly sized parts into an explicit 1-based `(row, col)` `PartGridIndex`.
 * Supports 1×N horizontal banks, N×1 vertical stacks, and R×C 2D grids (locker & mailbox banks).
 */
export function buildRegularGridIndex(
  items: readonly GridItemInput[],
  options: Readonly<{ gridId: string; kind: string }> = { gridId: 'grid:0', kind: 'product-subpart' },
): PartGridIndex | null {
  if (items.length < 2) return null;
  const enriched = items.map(item => {
    const w = Math.max(1, item.box.right - item.box.left);
    const h = Math.max(1, item.box.bottom - item.box.top);
    return {
      item,
      w,
      h,
      cx: (item.box.left + item.box.right) / 2,
      cy: (item.box.top + item.box.bottom) / 2,
      confidence: item.confidence ?? 0.85,
    };
  });

  const medW = medianNumber(enriched.map(e => e.w));
  const medH = medianNumber(enriched.map(e => e.h));
  if (medW < 50 || medH < 50) return null;

  const inliers = enriched.filter(
    e => e.w >= medW * 0.42 && e.w <= medW * 2.25 && e.h >= medH * 0.42 && e.h <= medH * 2.25,
  );
  if (inliers.length < 2) return null;

  // Cluster by Y into rows.
  const rowTol = Math.max(120, medH * 0.48);
  const byY = [...inliers].sort((a, b) => a.cy - b.cy);
  const rowClusters: { cy: number; items: (typeof inliers[number])[] }[] = [];
  for (const entry of byY) {
    let best: (typeof rowClusters)[number] | null = null;
    let bestDist = Infinity;
    for (const cluster of rowClusters) {
      const dist = Math.abs(entry.cy - cluster.cy);
      if (dist <= rowTol && dist < bestDist) {
        bestDist = dist;
        best = cluster;
      }
    }
    if (best) {
      best.items.push(entry);
      best.cy = best.items.reduce((acc, item) => acc + item.cy, 0) / best.items.length;
    } else {
      rowClusters.push({ cy: entry.cy, items: [entry] });
    }
  }
  rowClusters.sort((a, b) => a.cy - b.cy);

  // Cluster by X into columns.
  const colTol = Math.max(120, medW * 0.48);
  const byX = [...inliers].sort((a, b) => a.cx - b.cx);
  const colClusters: { cx: number; items: (typeof inliers[number])[] }[] = [];
  for (const entry of byX) {
    let best: (typeof colClusters)[number] | null = null;
    let bestDist = Infinity;
    for (const cluster of colClusters) {
      const dist = Math.abs(entry.cx - cluster.cx);
      if (dist <= colTol && dist < bestDist) {
        bestDist = dist;
        best = cluster;
      }
    }
    if (best) {
      best.items.push(entry);
      best.cx = best.items.reduce((acc, item) => acc + item.cx, 0) / best.items.length;
    } else {
      colClusters.push({ cx: entry.cx, items: [entry] });
    }
  }
  colClusters.sort((a, b) => a.cx - b.cx);

  const rows = rowClusters.length;
  const cols = colClusters.length;
  if (rows < 1 || cols < 1 || (rows === 1 && cols === 1)) return null;

  // Assign each inlier to its nearest (row, col) slot (1-based).
  const slotMap = new Map<string, { readonly row: number; readonly col: number; readonly entry: (typeof inliers[number]) }>();
  for (const entry of inliers) {
    let bestRow = 1;
    let bestRowDist = Infinity;
    for (let r = 0; r < rows; r += 1) {
      const d = Math.abs(entry.cy - rowClusters[r]!.cy);
      if (d < bestRowDist) { bestRowDist = d; bestRow = r + 1; }
    }
    let bestCol = 1;
    let bestColDist = Infinity;
    for (let c = 0; c < cols; c += 1) {
      const d = Math.abs(entry.cx - colClusters[c]!.cx);
      if (d < bestColDist) { bestColDist = d; bestCol = c + 1; }
    }
    const key = `${bestRow}:${bestCol}`;
    const existing = slotMap.get(key);
    if (!existing || entry.confidence > existing.entry.confidence) {
      slotMap.set(key, { row: bestRow, col: bestCol, entry });
    }
  }

  const totalSlots = rows * cols;
  const filled = slotMap.size;
  if (filled < 2) return null;
  // Require regular grid occupancy (>= 50% of R×C cells occupied; for 2D grids at least 3 cells).
  if (filled / totalSlots < 0.5) return null;
  if (rows >= 2 && cols >= 2 && filled < 3) return null;

  // Verify spacing regularity along any axis with >= 3 lines.
  if (cols >= 3) {
    const pitches: number[] = [];
    for (let c = 1; c < cols; c += 1) pitches.push(colClusters[c]!.cx - colClusters[c - 1]!.cx);
    const medPitch = medianNumber(pitches);
    if (medPitch <= 0 || pitches.some(p => p < medPitch * 0.45 || p > medPitch * 2.15)) return null;
  }
  if (rows >= 3) {
    const pitches: number[] = [];
    for (let r = 1; r < rows; r += 1) pitches.push(rowClusters[r]!.cy - rowClusters[r - 1]!.cy);
    const medPitch = medianNumber(pitches);
    if (medPitch <= 0 || pitches.some(p => p < medPitch * 0.45 || p > medPitch * 2.15)) return null;
  }

  const cells: PartGridCell[] = [...slotMap.values()]
    .sort((a, b) => (a.row - b.row) || (a.col - b.col))
    .map(({ row, col, entry }) =>
      Object.freeze({
        row,
        col,
        rows,
        cols,
        partId: entry.item.partId,
        ...(entry.item.pick !== undefined ? { pick: entry.item.pick } : {}),
        box: entry.item.box,
      }),
    );

  return Object.freeze({
    gridId: options.gridId,
    kind: options.kind,
    rows,
    cols,
    cells: Object.freeze(cells),
  });
}

// ── Tier-0 Structural Regular Grid Detector (locker / mailbox door banks) ──

export interface StructuralGridCellDetection {
  readonly row: number;
  readonly col: number;
  readonly rows: number;
  readonly cols: number;
  readonly pixelBox: PixelRect;
}

export interface StructuralGridDetection {
  readonly rows: number;
  readonly cols: number;
  readonly cells: readonly StructuralGridCellDetection[];
}

function findRegularSeamDividers(
  profile: Float64Array,
  spanStart: number,
  spanLength: number,
  minCellSpan: number,
  maxDividers: number,
): readonly number[] {
  if (spanLength < minCellSpan * 2) return [];
  const margin = Math.max(4, Math.floor(spanLength * 0.07));
  const innerStart = margin;
  const innerEnd = spanLength - margin;
  if (innerEnd <= innerStart + 4) return [];

  const interiorValues: number[] = [];
  for (let i = innerStart; i < innerEnd; i += 1) interiorValues.push(profile[i]!);
  const bgMedian = medianNumber(interiorValues);
  const absDevs = interiorValues.map(v => Math.abs(v - bgMedian));
  const mad = medianNumber(absDevs);
  const peakFloor = Math.max(0.32, bgMedian + Math.max(0.16, mad * 3.5));

  const rawPeaks: { pos: number; score: number }[] = [];
  for (let i = innerStart + 1; i < innerEnd - 1; i += 1) {
    const val = profile[i]!;
    if (val < peakFloor) continue;
    if (val >= profile[i - 1]! && val >= profile[i + 1]!) {
      rawPeaks.push({ pos: i, score: val });
    }
  }
  if (rawPeaks.length === 0) return [];

  // Greedy non-maximum suppression by peak strength.
  rawPeaks.sort((a, b) => b.score - a.score);
  const selected: { pos: number; score: number }[] = [];
  for (const peak of rawPeaks) {
    if (selected.some(kept => Math.abs(kept.pos - peak.pos) < minCellSpan)) continue;
    selected.push(peak);
    if (selected.length >= maxDividers) break;
  }
  selected.sort((a, b) => a.pos - b.pos);

  // Verify that the resulting intervals form a regular partition of the product span.
  const testPartitions = (divs: readonly number[]): boolean => {
    if (divs.length === 0) return false;
    const edges = [0, ...divs, spanLength];
    const widths: number[] = [];
    for (let i = 1; i < edges.length; i += 1) widths.push(edges[i]! - edges[i - 1]!);
    const med = medianNumber(widths);
    if (med < minCellSpan) return false;
    return widths.every(w => w >= med * 0.62 && w <= med * 1.48);
  };

  const positions = selected.map(s => s.pos);
  if (testPartitions(positions)) {
    return positions.map(p => spanStart + p);
  }
  // If an extra weak noise peak broke regularity, test keeping the strongest K peaks (K = 1..selected.length - 1).
  const byScore = [...selected].sort((a, b) => b.score - a.score);
  for (let k = Math.min(byScore.length - 1, maxDividers); k >= 1; k -= 1) {
    const subset = byScore.slice(0, k).map(s => s.pos).sort((a, b) => a - b);
    if (testPartitions(subset)) {
      return subset.map(p => spanStart + p);
    }
  }
  return [];
}

/**
 * Detects regular door/compartment seam lines inside a product silhouette on device at Tier-0.
 * Returns null unless continuous, regularly spaced interior seam lines partition the product into >= 2 cells.
 */
export function detectProductStructuralGrid(
  source: RgbaImage,
  productAlpha: Uint8Array,
  productBox: PixelRect,
): StructuralGridDetection | null {
  const { width, height, data } = source;
  const px0 = Math.max(1, productBox.x);
  const py0 = Math.max(1, productBox.y);
  const px1 = Math.min(width - 2, productBox.x + productBox.width);
  const py1 = Math.min(height - 2, productBox.y + productBox.height);
  const pw = px1 - px0;
  const ph = py1 - py0;
  if (pw < 48 || ph < 48) return null;

  const lumaAt = (x: number, y: number): number => {
    const o = (y * width + x) * 4;
    return 0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!;
  };

  // Vertical seam profile (column dividers).
  const vProfile = new Float64Array(pw);
  const yInset = Math.max(2, Math.floor(ph * 0.06));
  for (let dx = 0; dx < pw; dx += 1) {
    const x = px0 + dx;
    let hits = 0;
    let valid = 0;
    for (let y = py0 + yInset; y < py1 - yInset; y += 1) {
      if (productAlpha[y * width + x]! < 128) continue;
      valid += 1;
      const c = lumaAt(x, y);
      const l = lumaAt(x - 1, y);
      const r = lumaAt(x + 1, y);
      const l2 = x >= 2 ? lumaAt(x - 2, y) : l;
      const r2 = x + 2 < width ? lumaAt(x + 2, y) : r;
      const grad = Math.abs(r - l);
      const valley = Math.min(l2, r2) - c;
      if (grad >= 15 || valley >= 9) hits += 1;
    }
    if (valid >= ph * 0.35) vProfile[dx] = hits / valid;
  }

  // Horizontal seam profile (row dividers).
  const hProfile = new Float64Array(ph);
  const xInset = Math.max(2, Math.floor(pw * 0.06));
  for (let dy = 0; dy < ph; dy += 1) {
    const y = py0 + dy;
    let hits = 0;
    let valid = 0;
    for (let x = px0 + xInset; x < px1 - xInset; x += 1) {
      if (productAlpha[y * width + x]! < 128) continue;
      valid += 1;
      const c = lumaAt(x, y);
      const u = lumaAt(x, y - 1);
      const d = lumaAt(x, y + 1);
      const u2 = y >= 2 ? lumaAt(x, y - 2) : u;
      const d2 = y + 2 < height ? lumaAt(x, y + 2) : d;
      const grad = Math.abs(d - u);
      const valley = Math.min(u2, d2) - c;
      if (grad >= 15 || valley >= 9) hits += 1;
    }
    if (valid >= pw * 0.35) hProfile[dy] = hits / valid;
  }

  const minColSpan = Math.max(16, Math.floor(pw * 0.09));
  const minRowSpan = Math.max(16, Math.floor(ph * 0.09));
  const vDividers = findRegularSeamDividers(vProfile, px0, pw, minColSpan, 9);
  const hDividers = findRegularSeamDividers(hProfile, py0, ph, minRowSpan, 9);

  const cols = vDividers.length + 1;
  const rows = hDividers.length + 1;
  if (cols * rows < 2 || cols * rows > 36) return null;

  const xEdges = [px0, ...vDividers, px1];
  const yEdges = [py0, ...hDividers, py1];
  const cells: StructuralGridCellDetection[] = [];
  for (let r = 0; r < rows; r += 1) {
    const y0 = yEdges[r]!;
    const y1 = yEdges[r + 1]!;
    for (let c = 0; c < cols; c += 1) {
      const x0 = xEdges[c]!;
      const x1 = xEdges[c + 1]!;
      const insetX = Math.min(2, Math.floor((x1 - x0) * 0.04));
      const insetY = Math.min(2, Math.floor((y1 - y0) * 0.04));
      const cellX = x0 + insetX;
      const cellY = y0 + insetY;
      const cellW = Math.max(2, x1 - x0 - insetX * 2);
      const cellH = Math.max(2, y1 - y0 - insetY * 2);
      cells.push(Object.freeze({
        row: r + 1,
        col: c + 1,
        rows,
        cols,
        pixelBox: Object.freeze({ x: cellX, y: cellY, width: cellW, height: cellH }),
      }));
    }
  }
  return Object.freeze({ rows, cols, cells: Object.freeze(cells) });
}

// ── On-device candidate confirmation ───────────────────────────────────────

function boxCenter(box: NormRect): { readonly cx: number; readonly cy: number; readonly w: number; readonly h: number; readonly area: number } {
  const w = Math.max(1, box.right - box.left);
  const h = Math.max(1, box.bottom - box.top);
  return { cx: (box.left + box.right) / 2, cy: (box.top + box.bottom) / 2, w, h, area: w * h };
}

function normRectIoU(a: NormRect, b: NormRect): number {
  const ix0 = Math.max(a.left, b.left);
  const iy0 = Math.max(a.top, b.top);
  const ix1 = Math.min(a.right, b.right);
  const iy1 = Math.min(a.bottom, b.bottom);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = Math.max(1, (a.right - a.left) * (a.bottom - a.top));
  const areaB = Math.max(1, (b.right - b.left) * (b.bottom - b.top));
  return inter / Math.max(1, areaA + areaB - inter);
}

/**
 * Counts substantial separated spatial components inside a working alpha mask.
 * Detects when a singular target query (e.g. "one door") resolved to multiple disconnected parts.
 */
export function countSubstantialMaskComponents(alpha: Uint8Array, width: number, height: number): number {
  if (alpha.length !== width * height || width < 2 || height < 2) return 0;
  const binary = new Uint8Array(alpha.length);
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! >= 128) { binary[i] = 1; fg += 1; }
  }
  if (fg < 8) return 0;
  const { components } = labelComponents(binary, width, height, 4);
  if (components.length <= 1) return components.length;
  let maxPixels = 0;
  for (const comp of components) if (comp.pixels > maxPixels) maxPixels = comp.pixels;
  const minSubstantial = Math.max(16, Math.floor(maxPixels * 0.18));
  return components.filter(comp => comp.pixels >= minSubstantial).length;
}

/**
 * Decides grounding on device using measurable attributes (grid row/col arithmetic, ordinal,
 * relative position, perceptual colour, size, count, and optional near-box tie-breaking).
 * Returns `'resolved'` when uniquely decided, `'ambiguous'` with top candidates when still
 * ambiguous, or `'mismatch'` with a plain-language reason when stated attributes disagree.
 */
export function confirmGroundingCandidates(input: {
  readonly candidates: readonly GroundingCandidateInput[];
  readonly attributes: ParsedGroundingAttributes;
  readonly grid?: PartGridIndex | null;
  readonly near?: NormRect | null;
}): GroundingDecision {
  const { attributes, near } = input;
  if (input.candidates.length === 0) {
    return Object.freeze({
      status: 'mismatch' as const,
      candidates: Object.freeze([]),
      checkedAttributes: attributes.checkedAttributes,
      disagreements: Object.freeze(['no-candidates']),
      reason: `No matching part was found for "${attributes.rawText || 'the requested target'}".`,
    });
  }

  // Build or reuse a regular grid index over the candidate pool when candidates form a grid.
  const grid = input.grid
    ?? (input.candidates.length >= 2
      ? buildRegularGridIndex(
          input.candidates.map(c => ({
            partId: c.partId,
            ...(c.pick !== undefined ? { pick: c.pick } : {}),
            kind: c.kind,
            box: c.box,
            confidence: c.confidence,
          })),
          { gridId: 'cand-grid', kind: input.candidates[0]!.kind },
        )
      : null);

  const gridCellByPart = new Map<PartId, PartGridCell>();
  if (grid) {
    for (const cell of grid.cells) gridCellByPart.set(cell.partId, cell);
  }
  const enrichWithGrid = (c: GroundingCandidateInput): GroundingCandidateInput => {
    if (c.grid) return c;
    const cell = gridCellByPart.get(c.partId);
    if (!cell || !grid) return c;
    return Object.freeze({
      ...c,
      grid: Object.freeze({ gridId: grid.gridId, row: cell.row, col: cell.col, rows: grid.rows, cols: grid.cols }),
    });
  };

  let pool: GroundingCandidateInput[] = input.candidates.map(enrichWithGrid);
  const disagreements: string[] = [];
  let decidedByAttribute = false;

  // 1. Explicit grid row / column arithmetic.
  const wantsRow = attributes.row !== null || attributes.rowFromBottom !== null || attributes.rowBand !== null;
  const wantsCol = attributes.col !== null || attributes.colFromRight !== null || attributes.colBand !== null;
  if ((wantsRow || wantsCol) && grid) {
    let allowedRows: number[] | null = null;
    if (attributes.row !== null) {
      if (attributes.row < 1 || attributes.row > grid.rows) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`row ${attributes.row} out of range (${grid.rows} rows)`]),
          reason: `Requested row ${attributes.row}, but this bank has ${grid.rows} ${grid.rows === 1 ? 'row' : 'rows'}.`,
        });
      }
      allowedRows = [attributes.row];
    } else if (attributes.rowFromBottom !== null) {
      const targetRow = grid.rows - attributes.rowFromBottom + 1;
      if (targetRow < 1 || targetRow > grid.rows) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`row from bottom ${attributes.rowFromBottom} out of range (${grid.rows} rows)`]),
          reason: `Requested row ${attributes.rowFromBottom} from the bottom, but this bank has ${grid.rows} ${grid.rows === 1 ? 'row' : 'rows'}.`,
        });
      }
      allowedRows = [targetRow];
    } else if (attributes.rowBand === 'middle') {
      allowedRows = grid.rows % 2 === 1
        ? [(grid.rows + 1) / 2]
        : [grid.rows / 2, grid.rows / 2 + 1];
    }

    let allowedCols: number[] | null = null;
    if (attributes.col !== null) {
      if (attributes.col < 1 || attributes.col > grid.cols) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`column ${attributes.col} out of range (${grid.cols} columns)`]),
          reason: `Requested column ${attributes.col}, but this bank has ${grid.cols} ${grid.cols === 1 ? 'column' : 'columns'}.`,
        });
      }
      allowedCols = [attributes.col];
    } else if (attributes.colFromRight !== null) {
      const targetCol = grid.cols - attributes.colFromRight + 1;
      if (targetCol < 1 || targetCol > grid.cols) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`column from right ${attributes.colFromRight} out of range (${grid.cols} columns)`]),
          reason: `Requested column ${attributes.colFromRight} from the right, but this bank has ${grid.cols} ${grid.cols === 1 ? 'column' : 'columns'}.`,
        });
      }
      allowedCols = [targetCol];
    } else if (attributes.colBand === 'middle') {
      allowedCols = grid.cols % 2 === 1
        ? [(grid.cols + 1) / 2]
        : [grid.cols / 2, grid.cols / 2 + 1];
    }

    const filtered = pool.filter(c => {
      if (!c.grid) return false;
      if (allowedRows && !allowedRows.includes(c.grid.row)) return false;
      if (allowedCols && !allowedCols.includes(c.grid.col)) return false;
      return true;
    });
    if (filtered.length === 0) {
      return Object.freeze({
        status: 'mismatch' as const,
        candidates: Object.freeze(pool.slice(0, 6)),
        checkedAttributes: attributes.checkedAttributes,
        disagreements: Object.freeze(['grid-cell-empty']),
        reason: `No part occupies the requested grid position in the ${grid.rows}×${grid.cols} bank.`,
      });
    }
    pool = filtered;
    decidedByAttribute = true;
  } else if ((wantsRow || wantsCol) && !grid && pool.length === 1) {
    // A single candidate cannot satisfy a row/column index >= 2 without a grid.
    const requestedIndex = Math.max(attributes.row ?? 0, attributes.col ?? 0, attributes.rowFromBottom ?? 0, attributes.colFromRight ?? 0);
    if (requestedIndex >= 2) {
      return Object.freeze({
        status: 'mismatch' as const,
        candidates: Object.freeze(pool),
        checkedAttributes: attributes.checkedAttributes,
        disagreements: Object.freeze(['grid-not-found']),
        reason: `Requested a grid position (${attributes.checkedAttributes.join(', ')}), but only one unindexed part was found.`,
      });
    }
  }

  // 2. Corner on a grid (e.g. "top-right door" on a 3×4 bank -> row 1, col 4 by arithmetic).
  if (attributes.corner && grid && !wantsRow && !wantsCol) {
    const targetRow = attributes.corner.startsWith('top') ? 1 : grid.rows;
    const targetCol = attributes.corner.endsWith('left') ? 1 : grid.cols;
    const cornerHit = pool.filter(c => c.grid && c.grid.row === targetRow && c.grid.col === targetCol);
    if (cornerHit.length > 0) {
      pool = cornerHit;
      decidedByAttribute = true;
    }
  }

  // 3. Colour matching measured directly from atlas dominant RGB.
  if (attributes.colour !== null) {
    const scored = pool.map(c => ({
      cand: c,
      score: colourMatchScore(attributes.colour!, attributes.brightness, c.dominantRgb),
    }));
    const passing = scored.filter(s => s.score >= 0.45).sort((a, b) => b.score - a.score);
    if (passing.length === 0) {
      const observed = [...new Set(pool.map(c => describeRgbColour(c.dominantRgb)))].slice(0, 3).join('/');
      const wanted = attributes.brightness ? `${attributes.brightness} ${attributes.colour}` : attributes.colour;
      return Object.freeze({
        status: 'mismatch' as const,
        candidates: Object.freeze(pool.slice(0, 6)),
        checkedAttributes: attributes.checkedAttributes,
        disagreements: Object.freeze([`colour mismatch (requested ${wanted}, found ${observed})`]),
        reason: `Requested a ${wanted} part, but the candidate parts are ${observed}.`,
      });
    }
    if (passing.length >= 2 && passing[0]!.score >= 0.72 && passing[0]!.score - passing[1]!.score >= 0.28) {
      pool = [passing[0]!.cand];
    } else {
      pool = passing.map(s => s.cand);
    }
    decidedByAttribute = true;
  }

  // 4. Ordinal indexing (when not already consumed by explicit grid row/col).
  if (attributes.ordinal !== null && !wantsRow && !wantsCol) {
    const axis = attributes.ordinalAxis ?? 'reading';
    const has2dGrid = grid !== null && grid.rows >= 2 && grid.cols >= 2;
    if (has2dGrid && axis === 'horizontal' && pool.every(c => c.grid !== undefined)) {
      const targetCol = attributes.ordinalFromEnd
        ? grid.cols - attributes.ordinal + 1
        : attributes.ordinal;
      if (targetCol < 1 || targetCol > grid.cols) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`ordinal ${attributes.ordinal} out of range (${grid.cols} columns)`]),
          reason: `Requested column ${attributes.ordinal}, but only ${grid.cols} columns exist.`,
        });
      }
      const inCol = pool.filter(c => c.grid!.col === targetCol);
      if (inCol.length > 0) {
        pool = inCol;
        decidedByAttribute = true;
      }
    } else if (has2dGrid && axis === 'vertical' && pool.every(c => c.grid !== undefined)) {
      const targetRow = attributes.ordinalFromEnd
        ? grid.rows - attributes.ordinal + 1
        : attributes.ordinal;
      if (targetRow < 1 || targetRow > grid.rows) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`ordinal ${attributes.ordinal} out of range (${grid.rows} rows)`]),
          reason: `Requested row ${attributes.ordinal}, but only ${grid.rows} rows exist.`,
        });
      }
      const inRow = pool.filter(c => c.grid!.row === targetRow);
      if (inRow.length > 0) {
        pool = inRow;
        decidedByAttribute = true;
      }
    } else {
      const sorted = [...pool].sort((a, b) => {
        if (axis === 'horizontal') return boxCenter(a.box).cx - boxCenter(b.box).cx;
        if (axis === 'vertical') return boxCenter(a.box).cy - boxCenter(b.box).cy;
        if (a.grid && b.grid) return (a.grid.row - b.grid.row) || (a.grid.col - b.grid.col);
        const ca = boxCenter(a.box);
        const cb = boxCenter(b.box);
        const rowBand = Math.max(ca.h, cb.h) * 0.45;
        return Math.abs(ca.cy - cb.cy) <= rowBand ? ca.cx - cb.cx : ca.cy - cb.cy;
      });
      if (attributes.ordinalFromEnd) sorted.reverse();
      if (attributes.ordinal < 1 || attributes.ordinal > sorted.length) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(sorted.slice(0, 6)),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`ordinal #${attributes.ordinal} exceeds ${sorted.length} candidates`]),
          reason: `Requested item #${attributes.ordinal}, but only ${sorted.length} matching ${sorted.length === 1 ? 'part exists' : 'parts exist'}.`,
        });
      }
      pool = [sorted[attributes.ordinal - 1]!];
      decidedByAttribute = true;
    }
  }

  // 5. Relative position (horizontal / vertical / corner) when not already narrowed by grid.
  if (attributes.horizontal !== null && !wantsCol) {
    if (pool.length === 1) {
      const { cx } = boxCenter(pool[0]!.box);
      const badLeft = attributes.horizontal === 'left' && cx > 6200;
      const badRight = attributes.horizontal === 'right' && cx < 3800;
      const badCenter = attributes.horizontal === 'center' && (cx < 2600 || cx > 7400);
      if (badLeft || badRight || badCenter) {
        const actualSide = cx < 3800 ? 'left' : cx > 6200 ? 'right' : 'center';
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`position mismatch (requested ${attributes.horizontal}, part is on the ${actualSide})`]),
          reason: `Requested the ${attributes.horizontal} part, but the resolved part sits on the ${actualSide}.`,
        });
      }
      decidedByAttribute = true;
    } else {
      const sortedX = [...pool].sort((a, b) => boxCenter(a.box).cx - boxCenter(b.box).cx);
      const minX = boxCenter(sortedX[0]!.box).cx;
      const maxX = boxCenter(sortedX[sortedX.length - 1]!.box).cx;
      const spanX = Math.max(1, maxX - minX);
      if (spanX >= 350) {
        const tol = Math.max(180, spanX * 0.14);
        if (attributes.horizontal === 'left') {
          const picked = attributes.exactCount !== null && attributes.exactCount < sortedX.length
            ? sortedX.slice(0, attributes.exactCount)
            : attributes.horizontalExtreme || attributes.countMode === 'one'
              ? sortedX.filter(c => boxCenter(c.box).cx <= minX + tol)
              : sortedX.filter(c => boxCenter(c.box).cx <= minX + spanX * 0.45);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        } else if (attributes.horizontal === 'right') {
          const picked = attributes.exactCount !== null && attributes.exactCount < sortedX.length
            ? sortedX.slice(sortedX.length - attributes.exactCount)
            : attributes.horizontalExtreme || attributes.countMode === 'one'
              ? sortedX.filter(c => boxCenter(c.box).cx >= maxX - tol)
              : sortedX.filter(c => boxCenter(c.box).cx >= maxX - spanX * 0.45);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        } else if (attributes.horizontal === 'center') {
          const midX = (minX + maxX) / 2;
          const byMid = [...sortedX].sort((a, b) => Math.abs(boxCenter(a.box).cx - midX) - Math.abs(boxCenter(b.box).cx - midX));
          const bestDist = Math.abs(boxCenter(byMid[0]!.box).cx - midX);
          const picked = byMid.filter(c => Math.abs(boxCenter(c.box).cx - midX) <= bestDist + tol);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        }
      } else if (attributes.horizontal === 'center' && attributes.vertical === null) {
        // Vertical 1D stack: "middle" / "center" refers to vertical center when horizontal span is flat.
        const sortedY = [...pool].sort((a, b) => boxCenter(a.box).cy - boxCenter(b.box).cy);
        const minY = boxCenter(sortedY[0]!.box).cy;
        const maxY = boxCenter(sortedY[sortedY.length - 1]!.box).cy;
        const spanY = Math.max(1, maxY - minY);
        if (spanY >= 350) {
          const midY = (minY + maxY) / 2;
          const tolY = Math.max(180, spanY * 0.14);
          const byMid = [...sortedY].sort((a, b) => Math.abs(boxCenter(a.box).cy - midY) - Math.abs(boxCenter(b.box).cy - midY));
          const bestDist = Math.abs(boxCenter(byMid[0]!.box).cy - midY);
          const picked = byMid.filter(c => Math.abs(boxCenter(c.box).cy - midY) <= bestDist + tolY);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        }
      }
    }
  }

  if (attributes.vertical !== null && !wantsRow) {
    if (pool.length === 1) {
      const { cy } = boxCenter(pool[0]!.box);
      const badTop = attributes.vertical === 'top' && cy > 6200;
      const badBottom = attributes.vertical === 'bottom' && cy < 3800;
      const badMiddle = attributes.vertical === 'middle' && (cy < 2600 || cy > 7400);
      if (badTop || badBottom || badMiddle) {
        const actualBand = cy < 3800 ? 'top' : cy > 6200 ? 'bottom' : 'middle';
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`vertical position mismatch (requested ${attributes.vertical}, part is at the ${actualBand})`]),
          reason: `Requested the ${attributes.vertical} part, but the resolved part is at the ${actualBand}.`,
        });
      }
      decidedByAttribute = true;
    } else {
      const sortedY = [...pool].sort((a, b) => boxCenter(a.box).cy - boxCenter(b.box).cy);
      const minY = boxCenter(sortedY[0]!.box).cy;
      const maxY = boxCenter(sortedY[sortedY.length - 1]!.box).cy;
      const spanY = Math.max(1, maxY - minY);
      if (spanY >= 350) {
        const tol = Math.max(180, spanY * 0.14);
        if (attributes.vertical === 'top') {
          const picked = attributes.exactCount !== null && attributes.exactCount < sortedY.length
            ? sortedY.slice(0, attributes.exactCount)
            : attributes.verticalExtreme || attributes.countMode === 'one'
              ? sortedY.filter(c => boxCenter(c.box).cy <= minY + tol)
              : sortedY.filter(c => boxCenter(c.box).cy <= minY + spanY * 0.45);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        } else if (attributes.vertical === 'bottom') {
          const picked = attributes.exactCount !== null && attributes.exactCount < sortedY.length
            ? sortedY.slice(sortedY.length - attributes.exactCount)
            : attributes.verticalExtreme || attributes.countMode === 'one'
              ? sortedY.filter(c => boxCenter(c.box).cy >= maxY - tol)
              : sortedY.filter(c => boxCenter(c.box).cy >= maxY - spanY * 0.45);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        } else if (attributes.vertical === 'middle') {
          const midY = (minY + maxY) / 2;
          const byMid = [...sortedY].sort((a, b) => Math.abs(boxCenter(a.box).cy - midY) - Math.abs(boxCenter(b.box).cy - midY));
          const bestDist = Math.abs(boxCenter(byMid[0]!.box).cy - midY);
          const picked = byMid.filter(c => Math.abs(boxCenter(c.box).cy - midY) <= bestDist + tol);
          if (picked.length > 0) { pool = picked; decidedByAttribute = true; }
        }
      }
    }
  }

  // 6. Size and aspect filtering measured from coverage / bounding-box area.
  if (attributes.aspect !== null && pool.length > 1) {
    const aspectFiltered = pool.filter(c => {
      const { w, h } = boxCenter(c.box);
      const ratio = w / h;
      if (attributes.aspect === 'tall') return ratio <= 0.85;
      if (attributes.aspect === 'wide') return ratio >= 1.2;
      return ratio >= 0.8 && ratio <= 1.25;
    });
    if (aspectFiltered.length > 0) {
      pool = aspectFiltered;
      decidedByAttribute = true;
    }
  }

  if (attributes.size !== null) {
    const areaOf = (c: GroundingCandidateInput) =>
      c.coverage > 0 ? c.coverage : boxCenter(c.box).area / (NORM_GRID * NORM_GRID);
    if (pool.length === 1) {
      const area = areaOf(pool[0]!);
      if ((attributes.size === 'small' || attributes.size === 'smallest') && area > 0.45) {
        return Object.freeze({
          status: 'mismatch' as const,
          candidates: Object.freeze(pool),
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`size mismatch (requested ${attributes.size}, resolved covers ${(area * 100).toFixed(0)}%)`]),
          reason: `Requested a ${attributes.size} part, but the resolved matte covers ${(area * 100).toFixed(0)}% of the frame.`,
        });
      }
    } else {
      const byArea = [...pool].sort((a, b) => areaOf(b) - areaOf(a));
      const largestArea = areaOf(byArea[0]!);
      const smallestArea = areaOf(byArea[byArea.length - 1]!);
      if (attributes.size === 'largest' || attributes.size === 'large') {
        const secondArea = areaOf(byArea[1]!);
        if (largestArea >= secondArea * 1.18) {
          pool = [byArea[0]!];
          decidedByAttribute = true;
        } else {
          const upper = byArea.filter(c => areaOf(c) >= largestArea * 0.78);
          if (upper.length < byArea.length) { pool = upper; decidedByAttribute = true; }
        }
      } else if (attributes.size === 'smallest' || attributes.size === 'small') {
        const asc = [...byArea].reverse();
        const secondSmall = areaOf(asc[1]!);
        if (smallestArea * 1.18 <= secondSmall) {
          pool = [asc[0]!];
          decidedByAttribute = true;
        } else {
          const lower = asc.filter(c => areaOf(c) <= smallestArea * 1.28);
          if (lower.length < asc.length) { pool = lower; decidedByAttribute = true; }
        }
      } else if (attributes.size === 'medium' && byArea.length >= 3) {
        const mid = Math.floor(byArea.length / 2);
        pool = [byArea[mid]!];
        decidedByAttribute = true;
      }
    }
  }

  // 7. Near-box tie-breaker when still > 1 candidate and a detector seed box was provided.
  const targetCount = attributes.exactCount ?? (attributes.countMode === 'one' ? 1 : null);
  if (near && targetCount === 1 && pool.length > 1) {
    const withNear = pool.map(c => {
      const iou = c.nearIoU ?? normRectIoU(c.box, near);
      const overlap = c.nearOverlap ?? iou;
      return { cand: c, score: iou + overlap, iou, overlap };
    }).sort((a, b) => b.score - a.score);
    const top = withNear[0]!;
    const second = withNear[1]!;
    if (top.iou > second.iou + 0.2 || top.overlap > second.overlap + 0.25) {
      pool = [top.cand];
      decidedByAttribute = true;
    } else {
      pool = withNear.map(e => e.cand);
    }
  }

  // 8. Final count check.
  if (attributes.countMode === 'all' && attributes.exactCount === null) {
    return Object.freeze({
      status: 'resolved' as const,
      selected: Object.freeze(pool),
      decidedOnDevice: decidedByAttribute || pool.length === 1,
      checkedAttributes: attributes.checkedAttributes,
      reason: `Matched ${pool.length} ${pool.length === 1 ? 'part' : 'parts'} on device.`,
    });
  }

  const wantedCount = targetCount ?? 1;
  if (pool.length === wantedCount) {
    return Object.freeze({
      status: 'resolved' as const,
      selected: Object.freeze(pool),
      decidedOnDevice: decidedByAttribute || input.candidates.length === wantedCount,
      checkedAttributes: attributes.checkedAttributes,
      reason: `Confirmed ${wantedCount === 1 ? pool[0]!.label : `${wantedCount} parts`} on device.`,
    });
  }

  if (pool.length < wantedCount) {
    return Object.freeze({
      status: 'mismatch' as const,
      candidates: Object.freeze(pool.slice(0, 6)),
      checkedAttributes: attributes.checkedAttributes,
      disagreements: Object.freeze([`count mismatch (requested ${wantedCount}, found ${pool.length})`]),
      reason: `Requested ${wantedCount} matching parts for "${attributes.rawText || 'the target'}", but only found ${pool.length}.`,
    });
  }

  // Still more than `wantedCount` plausible candidates -> surface top candidates for confirmation.
  const ranked = [...pool].sort((a, b) => {
    const na = (a.nearIoU ?? 0) + (a.nearOverlap ?? 0);
    const nb = (b.nearIoU ?? 0) + (b.nearOverlap ?? 0);
    return (nb - na) || (b.confidence - a.confidence);
  });
  return Object.freeze({
    status: 'ambiguous' as const,
    candidates: Object.freeze(ranked.slice(0, 6)),
    checkedAttributes: attributes.checkedAttributes,
    disagreements: Object.freeze(disagreements),
    reason: `Multiple plausible parts (${ranked.length}) matched "${attributes.rawText || 'the requested target'}".`,
  });
}

// ── Matte-level grounding confirmation (called inside resolveMatte) ────────

function primaryLeafRef(expr: MatteExpr): PartRef | null {
  if ('pick' in expr || 'part' in expr) return expr;
  if ('minus' in expr) return primaryLeafRef(expr.minus[0]);
  if ('ring' in expr) return primaryLeafRef(expr.ring);
  if ('holesOf' in expr) return primaryLeafRef(expr.holesOf);
  if ('intersect' in expr && expr.intersect.length > 0) return primaryLeafRef(expr.intersect[0]!);
  return null;
}

function toGroundingCandidate(cand: GroundingCandidateInput): GroundingCandidate {
  return Object.freeze({
    ...(cand.pick !== undefined ? { pick: cand.pick } : {}),
    partId: cand.partId,
    label: cand.label,
    box: cand.box,
    score: cand.confidence,
    ...(cand.grid ? { grid: cand.grid } : {}),
    dominantRgb: cand.dominantRgb,
    coverage: cand.coverage,
  });
}

function metaToCandidate(meta: PartAtlasPartMeta): GroundingCandidateInput {
  return Object.freeze({
    partId: meta.id,
    ...(meta.pick !== undefined ? { pick: meta.pick } : {}),
    kind: meta.kind,
    label: meta.label,
    box: meta.box,
    coverage: meta.coverage,
    dominantRgb: meta.dominantRgb,
    meanLuma: meta.meanLuma,
    isNeutral: meta.isNeutral,
    confidence: meta.reliable ? 0.9 : 0.4,
    ...(meta.grid ? { grid: meta.grid } : {}),
  });
}

function refMatchesMeta(ref: PartRef, meta: PartAtlasPartMeta): boolean {
  if ('pick' in ref) return meta.pick === ref.pick;
  return meta.id === ref.part;
}

function findRelevantAtlasPeers(
  referenced: PartAtlasPartMeta | null,
  allMeta: readonly PartAtlasPartMeta[],
  grids: readonly PartGridIndex[],
  attributes: ParsedGroundingAttributes,
): { readonly peers: readonly PartAtlasPartMeta[]; readonly grid: PartGridIndex | null } {
  const byId = new Map<PartId, PartAtlasPartMeta>(allMeta.map(m => [m.id, m]));
  const wantsGrid = attributes.row !== null || attributes.rowFromBottom !== null || attributes.rowBand !== null
    || attributes.col !== null || attributes.colFromRight !== null || attributes.colBand !== null;

  // 1. If the referenced part belongs to an indexed grid, or the request explicitly addresses a grid cell, use the grid.
  const matchingGrid = (referenced?.grid
    ? grids.find(g => g.gridId === referenced.grid!.gridId)
    : null)
    ?? ((wantsGrid || attributes.gridTargetNoun) && grids.length > 0 ? grids[0]! : null);

  if (matchingGrid) {
    const cellMetas: PartAtlasPartMeta[] = [];
    for (const cell of matchingGrid.cells) {
      const m = byId.get(cell.partId);
      if (m) cellMetas.push(m);
    }
    if (cellMetas.length >= 2) {
      return { peers: cellMetas, grid: matchingGrid };
    }
  }

  // 2. Otherwise collect non-backdrop / non-whole-photo peers of the same kind (or matching the noun tokens).
  const nounTokens = attributes.baseNoun.toLowerCase().split(/[^a-z0-9]+/u).filter(t => t.length >= 2);
  const peers = allMeta.filter(m => {
    if (!m.reliable) return false;
    if (m.id === 'whole-photo' || m.id === 'full-frame') return false;
    if (referenced && m.id === referenced.id) return true;
    if (referenced && m.kind === referenced.kind && m.kind !== 'product' && m.kind !== 'backdrop') return true;
    if (nounTokens.length > 0) {
      const hay = `${m.id} ${m.label} ${m.kind}`.toLowerCase();
      if (nounTokens.some(t => hay.includes(t))) return true;
    }
    return false;
  });

  if (referenced && !peers.some(p => p.id === referenced.id)) {
    peers.unshift(referenced);
  }
  return { peers, grid: null };
}

/**
 * Grounding confirmation step executed inside `resolveMatte` for every layer.
 * Checks whether the resolved matte agrees with stated attributes (count, position, size, colour,
 * row/column in a regular grid). Resolves on device where measurable; returns `'ambiguous'` with
 * top candidates or `'mismatch'` with a plain reason when unresolved.
 */
export function confirmResolvedMatte(input: {
  readonly where: MatteExpr;
  readonly workingAlpha: Uint8Array;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly reliable: boolean;
  readonly atlas: PartAtlas;
  readonly confirmation: MatteGroundingContext;
}): MatteGroundingConfirmation | null {
  const { where, workingAlpha, workingWidth, workingHeight, reliable, atlas, confirmation } = input;
  if (!atlas.listPartMeta && !atlas.getPartMeta && !atlas.listGrids) return null;

  const attributes = parseGroundingAttributes({
    noun: confirmation.queryNoun,
    intent: confirmation.intent,
    count: confirmation.queryCount,
  });

  const hasMeasurableAttr = attributes.row !== null
    || attributes.rowFromBottom !== null
    || attributes.rowBand !== null
    || attributes.col !== null
    || attributes.colFromRight !== null
    || attributes.colBand !== null
    || attributes.ordinal !== null
    || attributes.corner !== null
    || attributes.horizontal !== null
    || attributes.vertical !== null
    || attributes.colour !== null
    || attributes.size !== null
    || attributes.exactCount !== null;

  const primaryRef = primaryLeafRef(where);
  const referencedMeta = primaryRef && atlas.getPartMeta ? atlas.getPartMeta(primaryRef) : null;
  const allMeta = atlas.listPartMeta ? atlas.listPartMeta() : (referencedMeta ? [referencedMeta] : []);
  const grids = atlas.listGrids ? atlas.listGrids() : [];

  // Skip confirmation for whole-photo / backdrop operations that carry no specific target attributes.
  if (
    !hasMeasurableAttr
    && referencedMeta
    && (referencedMeta.kind === 'backdrop' || referencedMeta.kind === 'product' || referencedMeta.id === 'whole-photo' || referencedMeta.id === 'full-frame')
  ) {
    return Object.freeze({
      status: 'confirmed' as const,
      reason: 'Resolved matte matches the referenced part.',
      checkedAttributes: attributes.checkedAttributes,
      disagreements: Object.freeze([]),
      candidates: Object.freeze([toGroundingCandidate(metaToCandidate(referencedMeta))]),
      onDevice: true,
    });
  }

  // If the primary ref did not resolve to any reliable mask at all, try resolving on device from peers/grid.
  const hasPixels = workingAlpha.some(v => v >= 128);
  const { peers, grid } = findRelevantAtlasPeers(referencedMeta, allMeta, grids, attributes);

  // Check if a singular countable target resolved to multiple disconnected spatial components (count disagreement).
  if (
    hasPixels
    && reliable
    && attributes.countMode === 'one'
    && attributes.countableSingularNoun
    && !('union' in where)
  ) {
    const compCount = countSubstantialMaskComponents(workingAlpha, workingWidth, workingHeight);
    if (compCount > 1 && peers.length > 1) {
      const peerDecision = confirmGroundingCandidates({
        candidates: peers.map(metaToCandidate),
        attributes,
        grid,
        near: confirmation.near ?? null,
      });
      if (peerDecision.status === 'resolved' && peerDecision.selected.length === 1) {
        const chosen = peerDecision.selected[0]!;
        const resolvedRef: PartRef = chosen.pick !== undefined
          ? Object.freeze({ pick: chosen.pick })
          : Object.freeze({ part: chosen.partId });
        return Object.freeze({
          status: 'resolved-on-device' as const,
          reason: `Resolved matte spanned ${compCount} disconnected parts; narrowed to ${chosen.label} on device.`,
          checkedAttributes: attributes.checkedAttributes,
          disagreements: Object.freeze([`count mismatch (expected 1 part, matte covered ${compCount})`]),
          candidates: Object.freeze(peers.slice(0, 6).map(m => toGroundingCandidate(metaToCandidate(m)))),
          resolvedRef,
          onDevice: true,
        });
      }
      return Object.freeze({
        status: peerDecision.status === 'mismatch' ? 'mismatch' as const : 'ambiguous' as const,
        reason: `Expected one part for "${attributes.rawText || 'this edit'}", but the matte spans ${compCount} separate parts.`,
        checkedAttributes: attributes.checkedAttributes,
        disagreements: Object.freeze([`count mismatch (expected 1 part, matte covered ${compCount})`]),
        candidates: Object.freeze(peerDecision.candidates.map(toGroundingCandidate)),
        onDevice: false,
      });
    }
  }

  if (!hasMeasurableAttr) {
    // No stated attribute constraints: confirm if referenced mask exists and is unique, or flag if missing.
    if (hasPixels && reliable) {
      return Object.freeze({
        status: 'confirmed' as const,
        reason: 'Resolved matte matches the referenced part.',
        checkedAttributes: attributes.checkedAttributes,
        disagreements: Object.freeze([]),
        candidates: Object.freeze(referencedMeta ? [toGroundingCandidate(metaToCandidate(referencedMeta))] : []),
        onDevice: true,
      });
    }
    return null;
  }

  // Evaluate measurable attributes across the relevant peer pool (or the referenced part alone).
  const candidatePool = peers.length > 0 ? peers.map(metaToCandidate) : (referencedMeta ? [metaToCandidate(referencedMeta)] : []);
  if (candidatePool.length === 0) return null;

  const decision = confirmGroundingCandidates({
    candidates: candidatePool,
    attributes,
    grid,
    near: confirmation.near ?? null,
  });

  if (decision.status === 'resolved') {
    const primaryMatch = decision.selected[0]!;
    const alreadyMatched = primaryRef !== null && referencedMeta !== null && decision.selected.some(sel => sel.partId === referencedMeta.id);
    if (alreadyMatched && hasPixels && reliable) {
      // Double-check single-part spatial match when a single part was checked alone.
      return Object.freeze({
        status: 'confirmed' as const,
        reason: decision.reason,
        checkedAttributes: decision.checkedAttributes,
        disagreements: Object.freeze([]),
        candidates: Object.freeze(decision.selected.map(toGroundingCandidate)),
        onDevice: true,
      });
    }
    if (decision.selected.length === 1) {
      const resolvedRef: PartRef = primaryMatch.pick !== undefined
        ? Object.freeze({ pick: primaryMatch.pick })
        : Object.freeze({ part: primaryMatch.partId });
      const disagreesWithOriginal = referencedMeta !== null && !refMatchesMeta(resolvedRef, referencedMeta);
      return Object.freeze({
        status: 'resolved-on-device' as const,
        reason: disagreesWithOriginal
          ? `Initially referenced "${referencedMeta.label}" disagreed with stated attributes (${attributes.checkedAttributes.join(', ')}); resolved to "${primaryMatch.label}" on device.`
          : decision.reason,
        checkedAttributes: decision.checkedAttributes,
        disagreements: Object.freeze(disagreesWithOriginal ? [`initial ref "${referencedMeta.label}" disagreed with ${attributes.checkedAttributes.join(', ')}`] : []),
        candidates: Object.freeze(candidatePool.slice(0, 6).map(toGroundingCandidate)),
        resolvedRef,
        onDevice: true,
      });
    }
    return Object.freeze({
      status: 'confirmed' as const,
      reason: decision.reason,
      checkedAttributes: decision.checkedAttributes,
      disagreements: Object.freeze([]),
      candidates: Object.freeze(decision.selected.map(toGroundingCandidate)),
      onDevice: true,
    });
  }

  if (decision.status === 'ambiguous') {
    return Object.freeze({
      status: 'ambiguous' as const,
      reason: decision.reason,
      checkedAttributes: decision.checkedAttributes,
      disagreements: decision.disagreements,
      candidates: Object.freeze(decision.candidates.map(toGroundingCandidate)),
      onDevice: false,
    });
  }

  return Object.freeze({
    status: 'mismatch' as const,
    reason: decision.reason,
    checkedAttributes: decision.checkedAttributes,
    disagreements: decision.disagreements,
    candidates: Object.freeze(decision.candidates.map(toGroundingCandidate)),
    onDevice: false,
  });
}
