import { formatEachTextRun, textStyleSummary, wholeTextStyle } from '@/lib/text/textRunFormatting';
import type { Document } from '@/model/Document';
import { resolveRunStyle, type Layer, type TextContent } from '@/model/Layer';
import type { CommandValues } from '@/lib/command/commandValues';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { amountsInFigures } from './spokenFigures';
import { readColor } from './tableValues';

/**
 * Everyday words for a text layer already on the photo ("the words", "the date", "the numbers", "the title"),
 * and direct edits to its color, size, weight, and letters (spelling, lowercase, capitals). Inactive whenever the page has no text layer.
 */

type Page = Pick<Document, 'layers' | 'activeLayerId' | 'width' | 'height'>;

export type FontSizeChange =
  | Readonly<{ kind: 'step'; bigger: boolean; degree: 'small' | 'normal' | 'large' }>
  | Readonly<{ kind: 'factor'; factor: number }>
  | Readonly<{ kind: 'delta'; delta: number }>;

export type TextLayerPatch = Partial<Pick<TextContent, 'content' | 'color' | 'fontSize' | 'bold' | 'fontWeight'>> & {
  readonly fontSizeChange?: FontSizeChange;
};

export interface TextLayerEdit {
  readonly layer: Layer;
  readonly title: string;
  /** Short phrase describing the change on its own ("black", "bigger", "bold"), used when merging compound wishes. */
  readonly descriptor?: string;
  readonly already?: string;
  readonly blocked?: string;
  readonly said: Readonly<Record<string, string | number>>;
  readonly textPatch?: TextLayerPatch;
}

const MIN_TEXT_SIZE = 6;
const MAX_TEXT_SIZE = 2000;

/** Unambiguous text-layer nouns: on a page with one text layer, these always refer to that layer. */
const PURE_TEXT_NOUN_SOURCE = 'text|words|word|lettering|letters|writing|font|title|headline|heading|caption|subtitle|subheading|slogan|tagline|numbers|number|digits|date';
/** Context-dependent nouns that only refer to a text layer whose content or name actually fits (never hijacking a photo object). */
const CONTENT_TEXT_NOUN_SOURCE = 'price|time';
const TEXT_NOUN_SOURCE = `${PURE_TEXT_NOUN_SOURCE}|${CONTENT_TEXT_NOUN_SOURCE}`;
const TEXT_NOUN_RE = new RegExp(`^(?:${TEXT_NOUN_SOURCE})$`, 'u');
const DET = '(?:the|my|our|this|that)';

/** Words that name text baked into the photograph rather than a text layer on top. */
const BAKED_IN_PHOTO = /\b(?:words?|text|lettering|letters|writing)\s+(?:that\s+(?:is|are)\s+)?(?:in|on)\s+(?:the\s+|this\s+|my\s+)?(?:photo|picture|image|sign|bottle|label|wall|door|shirt|box|mug|cup|building|board|banner|poster|screen|background)\b/iu;
/** Questions that ask for information instead of a change. */
const INFO_QUESTION = /^(?:what|who|where|when|why|how|which|does|do|is|are|read\s+me|tell\s+me)\b/iu;
const POLITE_QUESTION = /^(?:can|could|would|will)\s+(?:you|we)\b/iu;
/** Verbs that add brand-new text instead of editing an existing layer. */
const ADDS_NEW_TEXT = /^(?:add|write|wite|type|insert|create)\b/u;
/** Commands that belong to fit, selection, opacity, or layer effects rather than Change Text. */
const OTHER_TEXT_COMMAND = /\b(?:fit|as (?:big|wide|tall|large) as|fill|select(?:ion|ed)?|outline|shadow|glow|neon|stroke|gradient|opacity|transparent|transparency|blur|rotate|flip|mirror|hide|show|lock|unlock|delete|duplicate|rename|group)\b/u;
/** Unquoted photo-tone/look words that must never be mistaken for literal text replacements ("cooler, not warm"). */
const PHOTO_TONE_WORD = /^(?:warm(?:er)?|cool(?:er)?|bright(?:er)?|dark(?:er)?|light(?:er)?|soft(?:er)?|sharp(?:er)?|crisp(?:er)?|vivid|vibrant|muted|saturated|desaturated|dramatic|natural|clean(?:er)?|clear(?:er)?|rich(?:er)?|deep(?:er)?|pale(?:r)?|bold(?:er)?|subtle|strong(?:er)?|gentle|smooth(?:er)?|blurry|blurrier|moody|cinematic|vintage|film|matte|glossy|flat|contrasty|punchy|colorful|colourful|monochrome|black\s+and\s+white|b&w|sepia|daylight|sunny|golden|neutral|balanced)$/iu;
/** Unquoted photo-edit nouns that must never trigger pair replacement against text layers ("white background, not black"). */
const PHOTO_EDIT_NOUN = /\b(?:background|photo|image|picture|sky|subject|border|margin|frame|canvas|shadow|exposure|contrast|saturation|highlights?|shadows?|skin|hair|face)\b/iu;

const DATE_HINT = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|(?:19|20)\d{2})\b/iu;
const TIME_HINT = /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s*(?:am|pm)\b/iu;
const NUMBER_HINT = /\d/u;
const PRICE_HINT = /[$€£¥]|\b\d+\.\d{2}\b/u;
const PLACE_ONLY = /^(?:(?:the|a|an)\s+)?(?:(?:very|far)\s+)?(?:top|bottom|upper|lower|left|right|middle|cent(?:er|re)|corner|edge|side|front|back)(?:\s+(?:left|right|top|bottom|middle|cent(?:er|re)|corner|edge|side)){0,2}$/u;

const textLayersOn = (page: Page): Layer[] => [...page.layers].reverse().filter(layer => Boolean(layer.text));
const clampTextSize = (size: number): number => Math.max(MIN_TEXT_SIZE, Math.min(MAX_TEXT_SIZE, Math.round(size)));

export const isBakedInPhotoText = (sentence: string): boolean => BAKED_IN_PHOTO.test(sentence);

/** First words of a text layer, used on buttons so several text layers are told apart at a glance. */
export function textLayerPreview(layer: Layer): string {
  const raw = layer.text?.content.trim().replace(/\s+/gu, ' ');
  if (!raw) return layer.name;
  if (raw.length <= 24) return raw;
  const cut = raw.slice(0, 24);
  const space = cut.lastIndexOf(' ');
  return `${(space >= 8 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const quotedLiteral = (value: string): string => `“${value.length > 24 ? `${value.slice(0, 23).trimEnd()}…` : value}”`;

function previewAmong(layer: Layer, layers: readonly Layer[]): string {
  const own = textLayerPreview(layer);
  const same = layers.filter(other => textLayerPreview(other) === own);
  if (same.length < 2) return `“${own}”`;
  return `the ${same[0] === layer ? 'upper' : same.at(-1) === layer ? 'lower' : 'middle'} “${own}”`;
}

/**
 * The text layers matching an everyday noun ("words", "date", "numbers", "title").
 * Returns all text layers (top-down, best content match first) for pure text nouns; for `price`/`time`,
 * only layers whose content or name actually holds a price or time.
 */
export function textLayersCalled(page: Page, said: string): Layer[] {
  const plain = said.trim().toLowerCase().replace(/ layer$/u, '');
  if (!TEXT_NOUN_RE.test(plain)) return [];
  const texts = textLayersOn(page);
  if (texts.length === 0) return [];
  if (plain === 'price') return texts.filter(layer => PRICE_HINT.test(layer.text!.content) || /\bprice\b/iu.test(layer.name));
  if (plain === 'time') return texts.filter(layer => TIME_HINT.test(layer.text!.content) || /\btime\b/iu.test(layer.name));
  if (texts.length <= 1) return texts;
  const prefer = (test: (content: string) => boolean): Layer[] => {
    const matched = texts.filter(layer => test(layer.text!.content));
    return matched.length > 0 && matched.length < texts.length
      ? [...matched, ...texts.filter(layer => !matched.includes(layer))]
      : texts;
  };
  if (plain === 'date') return prefer(content => DATE_HINT.test(content));
  if (plain === 'numbers' || plain === 'number' || plain === 'digits') return prefer(content => NUMBER_HINT.test(content));
  return texts;
}

/** Strips conversational prefixes while preserving the original letter casing of the rest. */
function stripPoliteKeepCase(sentence: string): string {
  return sentence.trim()
    .replace(/^(?:(?:hey|hi|ok(?:ay)?|well|wait|sorry|no|nah|actually|please|pls|just)\b[\s,]+)+/iu, '')
    .replace(/^(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i(?:'d|\s+would)\s+like\s+(?:you\s+)?to\s+|i\s+want\s+(?:you\s+)?to\s+|let(?:'s|\s+us)\s+)/iu, '')
    .replace(/\s+(?:please|thanks|thank\s+you)[.!?]*$/iu, '')
    .trim();
}

function unquote(value: string): Readonly<{ text: string; quoted: boolean }> {
  const trimmed = value.trim().replace(/[.!]+$/u, '').trim();
  const match = /^(?:["“](.+?)["”]|['‘](.+?)['’])$/u.exec(trimmed);
  return match ? { text: (match[1] ?? match[2]!).trim(), quoted: true } : { text: trimmed, quoted: false };
}

function readExactColor(raw: string): Readonly<{ hex: string; said: string; name: string }> | null {
  const cleaned = raw.trim().toLowerCase()
    .replace(/^(?:to|into|in|be|a|an)\s+/u, '')
    .replace(/\s+colou?r$/u, '')
    .trim();
  if (!cleaned || cleaned === 'light' || cleaned === 'lighter' || cleaned === 'dark' || cleaned === 'darker') return null;
  const color = readColor(cleaned);
  if (!color) return null;
  if (cleaned.startsWith('#')) return cleaned.length === 4 || cleaned.length === 7 ? color : null;
  const normalized = cleaned.replace(/gr[ae]y/gu, 'gray').replace(/[- ]colou?red$/u, '').trim();
  return color.name === normalized ? color : null;
}

interface WeightChoice { readonly bold: boolean; readonly fontWeight: number; readonly label: string; readonly already?: string }

const WEIGHT_WORDS = 'extra[- ]?bold|ultra[- ]?bold|semi[- ]?bold|demi[- ]?bold|extra[- ]?light|not\\s+bold|less\\s+bold|more\\s+bold|un-?bold|bold|bolder|heavy|heavier|thick|thicker|medium|regular|normal|plain|light|lighter|thin|thinner';

/** Distinct resolved styles across all visible spans of a text layer (accounts for styled runs). */
function visibleRunStyles(text: TextContent) {
  const runs = text.runs ?? [];
  if (runs.length === 0) return [resolveRunStyle(text, undefined)];
  const styles = runs.map(run => resolveRunStyle(text, run.style));
  let covered = 0;
  for (const run of runs) covered += Math.max(0, run.end - run.start);
  if (covered < text.content.length) styles.push(resolveRunStyle(text, undefined));
  return styles;
}

function resolveWeight(layer: Layer, rawWord: string): WeightChoice | null {
  const word = rawWord.trim().toLowerCase().replace(/\s+/gu, ' ');
  const summary = textStyleSummary(layer.text!, null);
  const exact = (fontWeight: number, label: string): WeightChoice => ({
    bold: fontWeight >= 600, fontWeight, label,
    already: summary.fontWeight === fontWeight ? `It is ${label} already.` : undefined,
  });
  switch (word) {
    case 'thin': case 'extra light': case 'extra-light': return exact(200, 'thin');
    case 'light': return exact(300, 'light');
    case 'regular': case 'normal': case 'plain': case 'not bold': case 'unbold': case 'un-bold': return exact(400, 'regular');
    case 'medium': return exact(500, 'medium');
    case 'semi bold': case 'semi-bold': case 'semibold': case 'demibold': case 'demi-bold': return exact(600, 'semi-bold');
    case 'bold': return exact(700, 'bold');
    case 'extra bold': case 'extra-bold': case 'extrabold': case 'ultra bold': case 'ultra-bold': case 'heavy': return exact(900, 'extra bold');
    case 'bolder': case 'heavier': case 'thicker': case 'more bold': {
      const weights = visibleRunStyles(layer.text!).map(style => style.fontWeight);
      const min = Math.min(...weights);
      const next = min < 700 ? 700 : min < 900 ? 900 : min;
      return { bold: true, fontWeight: next, label: next === 700 ? 'bold' : 'bolder', already: weights.every(weight => weight >= 900) ? 'It is as bold as it gets.' : undefined };
    }
    case 'lighter': case 'thinner': case 'less bold': {
      const weights = visibleRunStyles(layer.text!).map(style => style.fontWeight);
      const max = Math.max(...weights);
      const next = max > 700 ? 700 : max > 400 ? 400 : max > 300 ? 300 : max;
      return { bold: next >= 600, fontWeight: next, label: next === 400 ? 'regular' : 'lighter', already: weights.every(weight => weight <= 300) ? 'It is as light as it gets.' : undefined };
    }
    default: return null;
  }
}

function stepFontSize(current: number, bigger: boolean, degree: 'small' | 'normal' | 'large'): number {
  const factor = degree === 'small' ? 1.15 : degree === 'large' ? 1.5 : 1.25;
  const minDelta = degree === 'small' ? 2 : degree === 'large' ? 8 : 4;
  const scaled = bigger ? Math.max(Math.round(current * factor), Math.round(current) + minDelta)
    : Math.min(Math.round(current / factor), Math.round(current) - minDelta);
  return clampTextSize(scaled);
}

export function applyFontSizeChange(current: number, change: FontSizeChange): number {
  if (change.kind === 'step') return stepFontSize(current, change.bigger, change.degree);
  if (change.kind === 'factor') return clampTextSize(current * change.factor);
  return clampTextSize(current + change.delta);
}

/** Builds the minimal `Partial<TextContent>` for a text-layer patch, scaling mixed runs proportionally instead of shrinking them. */
export function applyTextLayerPatch(text: TextContent, patch: TextLayerPatch): Partial<TextContent> {
  const { fontSizeChange, ...rest } = patch;
  let next = text;
  const out: Partial<TextContent> = {};
  if (fontSizeChange) {
    if ((next.runs?.length ?? 0) > 0) {
      const formatted = formatEachTextRun(next, null, style => ({ fontSize: applyFontSizeChange(style.fontSize, fontSizeChange) }));
      if (formatted.ok) {
        next = formatted.text;
        out.fontSize = next.fontSize;
        out.runs = next.runs;
      }
    } else {
      const fontSize = applyFontSizeChange(next.fontSize, fontSizeChange);
      next = { ...next, fontSize };
      out.fontSize = fontSize;
    }
  }
  if (Object.keys(rest).length > 0) Object.assign(out, wholeTextStyle(next, rest));
  return out;
}

function styleEdit(
  layer: Layer,
  title: string,
  patch: TextLayerPatch,
  said: Readonly<Record<string, string | number>>,
  options: Readonly<{ descriptor?: string; already?: string; blocked?: string }> = {},
): TextLayerEdit {
  const { descriptor, already, blocked } = options;
  if (already || blocked) return { layer, title, descriptor, already, blocked, said };
  return { layer, title, descriptor, said, textPatch: patch };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function replaceFragment(content: string, oldFragment: string, wanted: string): string | null {
  const escaped = escapeRegExp(oldFragment);
  const boundary = /^[\p{L}\p{N}]/u.test(oldFragment) && /[\p{L}\p{N}]$/u.test(oldFragment)
    ? new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu')
    : new RegExp(escaped, 'iu');
  if (!boundary.test(content)) return null;
  const next = content.replace(boundary, wanted);
  return next === content ? null : next;
}

function levenshtein(a: string, b: string): number {
  const left = a.toLowerCase(), right = b.toLowerCase();
  if (left === right) return 0;
  const prev = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const saved = prev[j]!;
      prev[j] = left[i - 1] === right[j - 1] ? diag : 1 + Math.min(prev[j]!, prev[j - 1]!, diag);
      diag = saved;
    }
  }
  return prev[right.length]!;
}

/** Replaces the closest-spelled word or multi-word window in `content` when it is clearly a typo of `wanted`. */
function replaceClosestSpelling(content: string, wanted: string): Readonly<{ next: string; replaced: string; distance: number }> | null {
  const target = wanted.trim();
  const targetWords = target.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  if (!target || !targetWords || targetWords.length === 0) return null;
  const tokens = [...content.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)];
  const width = targetWords.length;
  if (tokens.length < width) return null;
  const targetJoined = targetWords.join(' ');
  let best: { start: number; end: number; span: string; distance: number } | null = null;
  for (let i = 0; i <= tokens.length - width; i += 1) {
    const start = tokens[i]!.index;
    const end = tokens[i + width - 1]!.index + tokens[i + width - 1]![0]!.length;
    const span = content.slice(start, end);
    const windowJoined = tokens.slice(i, i + width).map(match => match[0]!).join(' ');
    const rawDistance = levenshtein(windowJoined, targetJoined);
    const distance = rawDistance === 0 && span !== target ? 0.5 : rawDistance;
    const maxLen = Math.max(windowJoined.length, targetJoined.length);
    const limit = maxLen <= 3 ? 1 : Math.max(2, Math.floor(maxLen * 0.4));
    if (distance > 0 && distance <= limit && (!best || distance < best.distance)) {
      best = { start, end, span, distance };
    }
  }
  if (!best) return null;
  return { next: content.slice(0, best.start) + target + content.slice(best.end), replaced: best.span, distance: best.distance };
}

function readPairCorrection(texts: readonly Layer[], raw: string): readonly TextLayerEdit[] | null {
  const clean = stripPoliteKeepCase(raw);
  const forms: readonly (readonly [RegExp, number, number])[] = [
    // "2140, not 2410", "it's 2140 not 2410", "Katherine, not Catherine"
    [/^(?:(?:it(?:'s|\s+is)|that(?:'s|\s+is)|make\s+it|should\s+be)\s+)?(.+?)(?:,\s*|\s+)not\s+(.+?)[.!]?$/iu, 1, 2],
    // "not 2410, 2140", "not 2410, make it 2140"
    [/^not\s+(.+?)[,;]\s*(?:(?:it(?:'s|\s+is)|make\s+it|should\s+be)\s+)?(.+?)[.!]?$/iu, 2, 1],
    // "2140 instead of 2410"
    [/^(?:(?:make\s+it|use|it(?:'s|\s+is)|should\s+be)\s+)?(.+?)\s+instead\s+of\s+(.+?)[.!]?$/iu, 1, 2],
    // "change 2410 to 2140", "replace Catherine with Katherine"
    [/^(?:change|replace|fix|correct|swap)\s+(.+?)\s+(?:to|into|with|for)\s+(.+?)[.!]?$/iu, 2, 1],
    // "2410 should be 2140"
    [/^(.+?)\s+should\s+(?:be|say|read)\s+(.+?)[.!]?$/iu, 2, 1],
  ];
  for (const [pattern, wantedGroup, oldGroup] of forms) {
    const match = pattern.exec(clean);
    if (!match) continue;
    const wantedInfo = unquote(match[wantedGroup]!);
    const oldInfo = unquote(match[oldGroup]!);
    const wanted = wantedInfo.text, old = oldInfo.text;
    if (!wanted || !old || wanted.toLowerCase() === old.toLowerCase()) continue;
    if (new RegExp(`^(?:${DET}\\s+)?(?:${TEXT_NOUN_SOURCE})(?:\\s+layer)?$`, 'iu').test(old)) continue;
    // Unquoted photo-tone pairs ("cooler, not warm") and photo-part pairs ("white background, not black") belong to photo edits.
    if (!wantedInfo.quoted && !oldInfo.quoted && (PHOTO_TONE_WORD.test(wanted) || PHOTO_TONE_WORD.test(old) || PHOTO_EDIT_NOUN.test(`${wanted} ${old}`))) continue;
    const matched = texts.flatMap(layer => {
      const next = replaceFragment(layer.text!.content, old, wanted);
      return next === null ? [] : [{ layer, next }];
    });
    if (matched.length > 0) {
      return matched.map(({ layer, next }) => styleEdit(
        layer,
        matched.length === 1 ? `Change ${quotedLiteral(old)} to ${quotedLiteral(wanted)}` : `Change ${previewAmong(layer, matched.map(item => item.layer))} to ${quotedLiteral(next)}`,
        { content: next },
        { text: next },
      ));
    }
    const already = texts.filter(layer => replaceFragment(layer.text!.content, wanted, old) !== null);
    if (already.length > 0) {
      return already.map(layer => styleEdit(
        layer,
        `Change ${quotedLiteral(old)} to ${quotedLiteral(wanted)}`,
        { content: layer.text!.content },
        { text: wanted },
        { already: `It already says ${quotedLiteral(wanted)}.` },
      ));
    }
  }
  return null;
}

function readSpellingCorrection(texts: readonly Layer[], raw: string): readonly TextLayerEdit[] | null {
  const clean = stripPoliteKeepCase(raw);
  const match = /^(?:(?:it(?:'s|\s+is)|that(?:'s|\s+is)|its|(?:the|her|his|my)\s+name(?:'s|\s+is))\s+)?(?:spelled|spelt)\s+(.+?)(?:\s+(?:with\s+(?:an?\s+|two\s+|double\s+).+|not\s+with\s+.+))?[.!]?$/iu.exec(clean)
    ?? /^(?:spell\s+(?:it|that|(?:the|my|our)\s+\w+)\s+|(?:the\s+)?spelling\s+(?:is|should\s+be)\s+|(?:fix|correct|change)\s+(?:the\s+)?spelling\s+(?:to|as)\s+)(.+?)[.!]?$/iu.exec(clean);
  if (!match) return null;
  const wanted = unquote(match[1]!).text;
  if (!wanted) return null;
  const close = texts.flatMap(layer => {
    const found = replaceClosestSpelling(layer.text!.content, wanted);
    return found ? [{ layer, ...found }] : [];
  });
  if (close.length > 0) {
    return close.map(({ layer, next, replaced }) => styleEdit(
      layer,
      close.length === 1 ? `Change ${quotedLiteral(replaced)} to ${quotedLiteral(wanted)}` : `Change ${previewAmong(layer, close.map(item => item.layer))} to ${quotedLiteral(next)}`,
      { content: next },
      { text: next },
    ));
  }
  const already = texts.filter(layer => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(wanted)}(?![\\p{L}\\p{N}])`, 'u').test(layer.text!.content));
  if (already.length > 0) {
    return already.map(layer => styleEdit(layer, `Spell as ${quotedLiteral(wanted)}`, { content: wanted }, { text: wanted }, { already: `It already says ${quotedLiteral(wanted)}.` }));
  }
  return null;
}

function readExplicitTextChange(page: Page, raw: string): readonly TextLayerEdit[] | null {
  const clean = stripPoliteKeepCase(raw);
  const says = new RegExp(`^(?:(?:make|have|set|change)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:to\\s+)?(?:say|read)|${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+should\\s+(?:say|read))\\s+(.+?)[.!]?$`, 'iu').exec(clean);
  if (says) {
    const noun = (says[1] ?? says[2]!).toLowerCase(), { text: wanted } = unquote(says[3]!);
    if (!wanted) return null;
    const targets = textLayersCalled(page, noun);
    return targets.length === 0 ? null : targets.map(layer => styleEdit(
      layer, `Change ${previewAmong(layer, targets)} to ${quotedLiteral(wanted)}`, { content: wanted }, { text: wanted },
      { already: layer.text!.content === wanted ? `It already says ${quotedLiteral(wanted)}.` : undefined },
    ));
  }
  const changed = new RegExp(`^(?:change|update|replace|set|edit)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:to|into|with)\\s+(.+?)[.!]?$`, 'iu').exec(clean);
  if (!changed) return null;
  const noun = changed[1]!.toLowerCase(), { text: wanted, quoted } = unquote(changed[2]!);
  if (!wanted) return null;
  const lower = wanted.toLowerCase();
  if (!quoted) {
    if (readExactColor(lower) || PLACE_ONLY.test(lower) || new RegExp(`^(?:${WEIGHT_WORDS})$`, 'u').test(lower)) return null;
    if (/^\d+(?:\.\d+)?\s*(?:px|pixels?|pt|points?|%)$/u.test(lower) || /^(?:bigger|smaller|larger)$/u.test(lower)) return null;
    if (/^(?:visible|invisible|uppercase|lowercase|caps|all caps|italic|italics|underlined?|bold)$/u.test(lower)) return null;
  }
  const targets = textLayersCalled(page, noun);
  return targets.length === 0 ? null : targets.map(layer => styleEdit(
    layer, `Change ${previewAmong(layer, targets)} to ${quotedLiteral(wanted)}`, { content: wanted }, { text: wanted },
    { already: layer.text!.content === wanted ? `It already says ${quotedLiteral(wanted)}.` : undefined },
  ));
}

function readTextColor(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  const build = (targets: readonly Layer[], rawColor: string): readonly TextLayerEdit[] | null => {
    const color = readExactColor(rawColor);
    if (!color || targets.length === 0) return null;
    return targets.map(layer => {
      const summary = textStyleSummary(layer.text!, null);
      return styleEdit(
        layer, `Make ${previewAmong(layer, targets)} ${color.name}`, { color: color.hex }, { color: color.said },
        { descriptor: color.name, already: summary.color?.toLowerCase() === color.hex ? `It is ${color.name} already.` : undefined },
      );
    });
  };
  const patterns: readonly (readonly [RegExp, number, number])[] = [
    [new RegExp(`^(?:make|turn|change|set|colou?r|recolou?r|paint)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+colou?r)?\\s+(?:(?:to|into|in)\\s+)?(.+)$`, 'u'), 1, 2],
    [new RegExp(`^(?:change|set|make|turn)\\s+(?:the\\s+)?colou?r\\s+of\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:to|into)\\s+(.+)$`, 'u'), 1, 2],
    [new RegExp(`^put\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+in\\s+(.+)$`, 'u'), 1, 2],
    [new RegExp(`^${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:should\\s+be|in)\\s+(.+)$`, 'u'), 1, 2],
  ];
  for (const [pattern, nounGroup, colorGroup] of patterns) {
    const match = pattern.exec(spoken);
    if (!match) continue;
    const edits = build(textLayersCalled(page, match[nounGroup]!), match[colorGroup]!);
    if (edits) return edits;
  }
  return null;
}

function readTextWeight(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  const build = (targets: readonly Layer[], rawWord: string): readonly TextLayerEdit[] | null => {
    if (targets.length === 0) return null;
    const edits = targets.flatMap(layer => {
      const choice = resolveWeight(layer, rawWord);
      return choice ? [styleEdit(layer, `Make ${previewAmong(layer, targets)} ${choice.label}`, { bold: choice.bold, fontWeight: choice.fontWeight }, { weight: choice.fontWeight }, { descriptor: choice.label, already: choice.already })] : [];
    });
    return edits.length > 0 ? edits : null;
  };
  const named = new RegExp(`^(?:make|set|change|turn)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+(?:font|text))?(?:\\s+weight)?\\s+(?:(?:to|into)\\s+)?(?:a\\s+(?:bit|little|touch)\\s+|slightly\\s+|much\\s+|way\\s+)?(${WEIGHT_WORDS})$`, 'u').exec(spoken)
    ?? new RegExp(`^${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+should\\s+be\\s+(${WEIGHT_WORDS})$`, 'u').exec(spoken);
  if (named) return build(textLayersCalled(page, named[1]!), named[2]!);
  const directVerb = new RegExp(`^(bold|un-?bold)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?$`, 'u').exec(spoken);
  if (directVerb) return build(textLayersCalled(page, directVerb[2]!), directVerb[1]!);
  const removeBold = new RegExp(`^(?:remove|take\\s+off|turn\\s+off)\\s+(?:the\\s+)?bold\\s+(?:from|on|off)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?$`, 'u').exec(spoken);
  if (removeBold) return build(textLayersCalled(page, removeBold[1]!), 'regular');
  const complaint = new RegExp(`^(?:${DET}\\s+)?(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:(?:is|are|'s)\\s+)?(?:a\\s+(?:bit|little)\\s+|way\\s+|much\\s+|very\\s+)?too\\s+(thin|light|bold|heavy|thick)$`, 'u').exec(spoken);
  if (complaint) return build(textLayersCalled(page, complaint[1]!), /^(?:thin|light)$/u.test(complaint[2]!) ? 'bolder' : 'lighter');

  const active = page.layers.find(layer => layer.id === page.activeLayerId);
  if (active?.text) {
    const bare = /^(?:make\s+(?:it|that|this)\s+)?(?:a\s+(?:bit|little)\s+|slightly\s+|much\s+)?(extra[- ]?bold|semi[- ]?bold|not\s+bold|less\s+bold|more\s+bold|un-?bold|bold|bolder|heavier|thinner|regular)$/u.exec(spoken);
    if (bare) return build([active], bare[1]!);
  }
  return null;
}

function readTextSize(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  const figures = amountsInFigures(spoken);
  const exactSize = (targets: readonly Layer[], rawSize: number): readonly TextLayerEdit[] | null => {
    if (targets.length === 0) return null;
    const next = Math.round(rawSize);
    if (next < MIN_TEXT_SIZE || next > MAX_TEXT_SIZE) {
      const limit = `Text size goes from ${MIN_TEXT_SIZE} to ${MAX_TEXT_SIZE.toLocaleString('en-US')} px.`;
      return targets.map(layer => styleEdit(layer, `Make ${previewAmong(layer, targets)} ${next} px`, {}, {}, { descriptor: `${next} px`, blocked: limit }));
    }
    return targets.map(layer => {
      const summary = textStyleSummary(layer.text!, null);
      return styleEdit(
        layer, `Make ${previewAmong(layer, targets)} ${next} px`, { fontSize: next }, { size: next, pixels: next },
        { descriptor: `${next} px`, already: summary.fontSize !== null && Math.round(summary.fontSize) === next ? `It is ${next} px already.` : undefined },
      );
    });
  };
  const scaledSize = (targets: readonly Layer[], change: FontSizeChange, label: (next: number | null) => string): readonly TextLayerEdit[] | null => {
    if (targets.length === 0) return null;
    return targets.map(layer => {
      const text = layer.text!;
      const hasRuns = (text.runs?.length ?? 0) > 0;
      const summary = textStyleSummary(text, null);
      const sizes = visibleRunStyles(text).map(style => style.fontSize);
      const atLimit = sizes.every(size => applyFontSizeChange(size, change) === Math.round(size));
      const uniformNext = summary.fontSize !== null ? applyFontSizeChange(summary.fontSize, change) : null;
      const descriptor = label(uniformNext);
      const growing = change.kind === 'step' ? change.bigger : change.kind === 'factor' ? change.factor > 1 : change.delta > 0;
      const patch: TextLayerPatch = hasRuns ? { fontSizeChange: change } : { fontSize: applyFontSizeChange(text.fontSize, change) };
      const said: Readonly<Record<string, string | number>> = uniformNext !== null ? { size: uniformNext } : {};
      return styleEdit(
        layer, `Make ${previewAmong(layer, targets)} ${descriptor}`, patch, said,
        { descriptor, already: atLimit ? `It is as ${growing ? 'big' : 'small'} as it gets.` : undefined },
      );
    });
  };

  // Explicit pixel/point size: "make the words 80 px", "set the title size to 72", "font size 64"
  const explicitUnit = new RegExp(`^(?:(?:make|set|change)\\s+)?${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+(?:font|text))?(?:\\s+size)?\\s+(?:(?:to|at)\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:px|pixels?|pt|points?)$`, 'u').exec(figures)
    ?? new RegExp(`^(?:(?:make|set|change)\\s+)?${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:'s)?(?:\\s+(?:font|text))?\\s+size\\s+(?:(?:to|at|is)\\s+)?(\\d+(?:\\.\\d+)?)(?:\\s*(?:px|pixels?|pt|points?))?$`, 'u').exec(figures);
  if (explicitUnit) return exactSize(textLayersCalled(page, explicitUnit[1]!), Number(explicitUnit[2]));
  const fontSizeBare = /^(?:(?:make|set|change)\s+)?(?:the\s+)?(?:font|text)\s+size\s+(?:(?:to|at|is)\s+)?(\d+(?:\.\d+)?)(?:\s*(?:px|pixels?|pt|points?))?$/u.exec(figures);
  if (fontSizeBare) return exactSize(textLayersOn(page), Number(fontSizeBare[1]));

  // Relative percentage or delta: "make the words 50% bigger", "make the text twice as big", "make the text half the size", "make the words 10 px bigger"
  const percentStep = new RegExp(`^(?:make|scale|resize)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(\\d+(?:\\.\\d+)?)\\s*%\\s*(bigger|larger|smaller)$`, 'u').exec(figures);
  if (percentStep) {
    const pct = Number(percentStep[2]) / 100, bigger = percentStep[3] !== 'smaller';
    return scaledSize(textLayersCalled(page, percentStep[1]!), { kind: 'factor', factor: bigger ? 1 + pct : Math.max(0.05, 1 - pct) }, next => next !== null ? `${next} px` : bigger ? 'bigger' : 'smaller');
  }
  const factorStep = new RegExp(`^(?:make|scale|resize)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:as\\s+(?:big|large)|(?:of\\s+)?(?:the|its)\\s+size)|(twice|double|half)\\s+(?:as\\s+(?:big|large)|(?:of\\s+)?(?:the|its)\\s+size))$`, 'u').exec(figures);
  if (factorStep) {
    const factor = factorStep[2] ? Number(factorStep[2]) / 100 : factorStep[3] === 'half' ? 0.5 : 2;
    return scaledSize(textLayersCalled(page, factorStep[1]!), { kind: 'factor', factor }, next => next !== null ? `${next} px` : factor >= 1 ? 'bigger' : 'smaller');
  }
  const pxDelta = new RegExp(`^(?:make\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+|(?:increase|decrease|grow|shrink)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+size)?\\s+by\\s+)(\\d+(?:\\.\\d+)?)\\s*(?:px|pixels?|pt|points?)\\s*(bigger|larger|smaller)?$`, 'u').exec(figures);
  if (pxDelta && (pxDelta[2] || pxDelta[4])) {
    const noun = (pxDelta[1] ?? pxDelta[2]!)!, delta = Number(pxDelta[3]), bigger = pxDelta[4] ? pxDelta[4] !== 'smaller' : /^(?:increase|grow)/u.test(figures);
    return scaledSize(textLayersCalled(page, noun), { kind: 'delta', delta: bigger ? delta : -delta }, next => next !== null ? `${next} px` : bigger ? 'bigger' : 'smaller');
  }

  // Relative verb step: "make the words bigger", "enlarge the title", "shrink the text"
  const relativeVerb = new RegExp(`^(?:make|set)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+size)?\\s+(?:(a\\s+(?:bit|little|touch)|slightly)|(much|way|a\\s+lot|far))?\\s*(bigger|larger|smaller)$`, 'u').exec(spoken);
  if (relativeVerb) {
    const degree = relativeVerb[2] ? 'small' : relativeVerb[3] ? 'large' : 'normal', bigger = relativeVerb[4] !== 'smaller';
    return scaledSize(textLayersCalled(page, relativeVerb[1]!), { kind: 'step', bigger, degree }, () => bigger ? 'bigger' : 'smaller');
  }
  const directSizeVerb = new RegExp(`^(enlarge|grow|increase|bump\\s+up|shrink|reduce|decrease)\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:\\s+(?:font\\s+)?size)?$`, 'u').exec(spoken);
  if (directSizeVerb) {
    const bigger = /^(?:enlarge|grow|increase|bump)/u.test(directSizeVerb[1]!);
    return scaledSize(textLayersCalled(page, directSizeVerb[2]!), { kind: 'step', bigger, degree: 'normal' }, () => bigger ? 'bigger' : 'smaller');
  }

  // Complaint: "the text is too small", "the words are too big", "can't read the words"
  const complaint = new RegExp(`^(?:${DET}\\s+)?(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:(?:is|are|'s)\\s+)?(?:(a\\s+(?:bit|little|touch)|slightly)|(way|much|far|very|so|really))?\\s*(?:too\\s+)?(small|tiny|hard\\s+to\\s+read|big|large|huge)$`, 'u').exec(spoken);
  if (complaint) {
    const bigger = /^(?:small|tiny|hard)/u.test(complaint[4]!);
    const degree = complaint[2] ? 'small' : complaint[3] || /^(?:tiny|huge)$/u.test(complaint[4]!) ? 'large' : 'normal';
    return scaledSize(textLayersCalled(page, complaint[1]!), { kind: 'step', bigger, degree }, () => bigger ? 'bigger' : 'smaller');
  }
  const unreadable = new RegExp(`^(?:i\\s+)?(?:can't|cannot|hard\\s+to)\\s+read\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?(?:[,\\s]+(?:it's|they're|too)?\\s*(?:too\\s+)?small)?$`, 'u').exec(spoken);
  if (unreadable) return scaledSize(textLayersCalled(page, unreadable[1]!), { kind: 'step', bigger: true, degree: 'normal' }, () => 'bigger');

  // Bare "bigger" / "smaller" / "too small" right after words were put on (active layer is a text layer).
  const active = page.layers.find(layer => layer.id === page.activeLayerId);
  if (active?.text) {
    const bare = /^(?:make\s+(?:it|that|this)\s+)?(?:(a\s+(?:bit|little|touch)|slightly)|(much|way|a\s+lot|far))?\s*(bigger|larger|smaller)$/u.exec(spoken)
      ?? /^(?:(?:it|that|this)(?:'s|\s+is)\s+)?(?:(a\s+(?:bit|little|touch)|slightly)|(way|much|far|very))?\s*too\s+(small|tiny|big|large|huge)$/u.exec(spoken);
    if (bare) {
      const bigger = /^(?:bigger|larger|small|tiny)$/u.test(bare[3]!);
      const degree = bare[1] ? 'small' : bare[2] || /^(?:tiny|huge)$/u.test(bare[3]!) ? 'large' : 'normal';
      return scaledSize([active], { kind: 'step', bigger, degree }, () => bigger ? 'bigger' : 'smaller');
    }
  }
  return null;
}

const LOWER_LETTERS = '(?:all\\s+)?(?:lower[- ]?case|small\\s+(?=letters))|(?:no|without(?:\\s+any)?|not(?:\\s+in)?(?:\\s+all)?)\\s+(?:caps|capitals?|upper[- ]?case)';
const UPPER_LETTERS = '(?:all\\s+)?(?:upper[- ]?case|caps|capitals?)';
const LETTERS_CASE = `(?:(?:to|into|in|with)\\s+)?(?:(${LOWER_LETTERS})|${UPPER_LETTERS})(?:\\s*letters?)?`;

/** "Make the title lowercase", "all caps": the same words in other letters. A photo has none, so "it" is the words. */
function readTextCase(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  const build = (targets: readonly Layer[], isLower: boolean): readonly TextLayerEdit[] | null => targets.length === 0 ? null : targets.map(layer => {
    const content = layer.text!.content, next = isLower ? content.toLocaleLowerCase() : content.toLocaleUpperCase(), descriptor = isLower ? 'lowercase' : 'uppercase';
    return styleEdit(layer, `Make ${previewAmong(layer, targets)} ${descriptor}`, { content: next }, { text: next },
      { descriptor, already: next === content ? `It is ${descriptor} already.` : undefined });
  });
  const named = new RegExp(`^(?:(?:make|set|change|turn|put|convert)\\s+)?(?:all\\s+)?${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?\\s+(?:should\\s+be\\s+)?${LETTERS_CASE}$`, 'u').exec(spoken);
  if (named) return build(textLayersCalled(page, named[1]!), Boolean(named[2]));
  const verb = new RegExp(`^(lower|upper)[- ]?case\\s+${DET}\\s+(${TEXT_NOUN_SOURCE})(?:\\s+layer)?$`, 'u').exec(spoken);
  if (verb) return build(textLayersCalled(page, verb[2]!), verb[1] === 'lower');
  const bare = new RegExp(`^(?:(?:(?:make|set|change|turn|put|convert)\\s+)?(?:it|that|this|them)\\s+(?:all\\s+)?(?:should\\s+be\\s+)?)?${LETTERS_CASE}$`, 'u').exec(spoken);
  if (!bare) return null;
  const active = page.layers.find(layer => layer.id === page.activeLayerId);
  return build(active?.text ? [active] : textLayersOn(page), Boolean(bare[1]));
}

function readSingleTextStyleEdit(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  return readTextColor(page, spoken) ?? readTextWeight(page, spoken) ?? readTextSize(page, spoken) ?? readTextCase(page, spoken);
}

/** Merges compatible text-layer style wishes ("make the words black and bigger", "make the words black and make the words bold") into one Undo step. */
function readCompoundTextStyle(page: Page, spoken: string): readonly TextLayerEdit[] | null {
  if (!/(?:\band\b|,)/u.test(spoken)) return null;
  let clauses: string[] = [];
  const shared = new RegExp(`^(make|set|turn|change)\\s+(${DET}\\s+(?:${TEXT_NOUN_SOURCE})(?:\\s+layer)?)\\s+(.+)$`, 'u').exec(spoken);
  if (shared) {
    const rawParts = shared[3]!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/u).map(part => part.trim()).filter(Boolean);
    if (rawParts.length >= 2 && rawParts.length <= 3) {
      clauses = rawParts.map(part => /^(?:make|set|turn|change|enlarge|shrink|bold)\b/u.test(part) ? part : `${shared[1]!} ${shared[2]!} ${part}`);
    }
  }
  if (clauses.length < 2) {
    const rawClauses = spoken.split(/\s*,\s*(?:and\s+)?|\s+and\s+/u).map(part => part.trim()).filter(Boolean);
    if (rawClauses.length >= 2 && rawClauses.length <= 3) clauses = rawClauses;
  }
  if (clauses.length < 2) return null;

  const parsed = clauses.map(clause => readSingleTextStyleEdit(page, clause));
  if (parsed.some(edits => !edits || edits.length === 0)) return null;
  const groups = parsed as readonly (readonly TextLayerEdit[])[];
  const targetLayers = groups[0]!.map(edit => edit.layer);
  if (groups.some(group => group.length !== targetLayers.length || group.some((edit, index) => edit.layer.id !== targetLayers[index]!.id))) return null;

  const merged: TextLayerEdit[] = [];
  for (let index = 0; index < targetLayers.length; index += 1) {
    const layer = targetLayers[index]!;
    const layerEdits = groups.map(group => group[index]!);
    const seenKinds = new Set<'color' | 'weight' | 'size' | 'letters'>();
    const combinedPatch: Record<string, unknown> = {};
    const combinedSaid: Record<string, string | number> = {};
    const descriptors: string[] = [];
    for (const edit of layerEdits) {
      const patch = edit.textPatch ?? {};
      const hasColor = patch.color !== undefined || 'color' in edit.said;
      const hasWeight = patch.bold !== undefined || patch.fontWeight !== undefined || 'weight' in edit.said;
      const hasSize = patch.fontSize !== undefined || patch.fontSizeChange !== undefined || 'size' in edit.said || Boolean(edit.blocked);
      if (hasColor) { if (seenKinds.has('color')) return null; seenKinds.add('color'); }
      if (hasWeight) { if (seenKinds.has('weight')) return null; seenKinds.add('weight'); }
      if (hasSize) { if (seenKinds.has('size')) return null; seenKinds.add('size'); }
      if (patch.content !== undefined || 'text' in edit.said) { if (seenKinds.has('letters')) return null; seenKinds.add('letters'); }
      if (!edit.already && !edit.blocked) Object.assign(combinedPatch, patch);
      Object.assign(combinedSaid, edit.said);
      if (edit.descriptor) descriptors.push(edit.descriptor);
    }
    const blocked = layerEdits.find(edit => edit.blocked)?.blocked;
    const allAlready = !blocked && layerEdits.every(edit => edit.already);
    const joined = descriptors.length === 2 ? `${descriptors[0]!} and ${descriptors[1]!}`
      : descriptors.length > 2 ? `${descriptors.slice(0, -1).join(', ')}, and ${descriptors.at(-1)!}` : descriptors.join(' and ');
    const title = `Make ${previewAmong(layer, targetLayers)} ${joined}`;
    const already = allAlready ? layerEdits.map(edit => edit.already!).join(' ') : undefined;
    merged.push({
      layer, title, descriptor: joined, already, blocked, said: combinedSaid,
      ...(!already && !blocked ? { textPatch: combinedPatch as TextLayerPatch } : {}),
    });
  }
  return merged;
}

/**
 * Direct edits to text layers on the page (color, size, font weight, spelling/letters).
 * Empty whenever there is no text layer on the page or the sentence asks for something else.
 */
export function readTextLayerEdits(page: Page, sentence: string): readonly TextLayerEdit[] {
  const texts = textLayersOn(page);
  if (texts.length === 0) return [];
  const trimmed = sentence.trim();
  if (!trimmed || BAKED_IN_PHOTO.test(trimmed)) return [];
  if (INFO_QUESTION.test(trimmed) || trimmed.endsWith('?') && !POLITE_QUESTION.test(trimmed)) return [];
  const spoken = stripConversationalEdgesV1(trimmed);
  if (!spoken || ADDS_NEW_TEXT.test(spoken)) return [];

  const pair = readPairCorrection(texts, trimmed);
  if (pair) return pair;
  const spelling = readSpellingCorrection(texts, trimmed);
  if (spelling) return spelling;
  if (OTHER_TEXT_COMMAND.test(spoken)) return [];

  return readSingleTextStyleEdit(page, spoken)
    ?? readCompoundTextStyle(page, spoken)
    ?? readExplicitTextChange(page, trimmed)
    ?? [];
}

/** The `CommandValues` for one button built from `readTextLayerEdits`, matched by its target `layerId`. */
export function readTextLayerValues(page: Page, layerId: string, sentence: string): CommandValues | null {
  const edit = readTextLayerEdits(page, sentence).find(({ layer }) => layer.id === layerId);
  if (!edit || edit.already || edit.blocked || !edit.textPatch) return null;
  return { said: edit.said, textPatch: edit.textPatch };
}
