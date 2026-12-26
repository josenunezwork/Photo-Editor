/**
 * Steering text → typed constraints (draft ADR rec-automate, decision 14).
 *
 * The person's words never execute. Each phrase is matched on device ($0) by
 * one named matcher per row of the decision-14 table; a matcher emits only
 * members of the closed `RecordedConstraintV1` union. A phrase no matcher maps
 * stays `unmapped` (shown as "Not understood — this part is ignored") and
 * carries the template names the compile turn may offer as numbered choices.
 */

import { parseFrameMarginPixelsFromText, parseFrameSizeFromText } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_LIMITS } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationCanvasAnchor } from '@/lib/automation/recipe/recipeTypes';
import { normalizeRecordedSteerTextV1 } from './recordedAutomationValidation';
import { isRecordedPictureV1, RECORDED_AUTOMATION_LIMITS, type RecordedConstraintV1, type RecordedStepV1 } from './recordedAutomationTypes';

/** One template per table row; the compile turn may only pick among these. */
export const RECORDED_STEER_TEMPLATES = Object.freeze([
  'skip-people',
  'one-product-only',
  'keep-logo',
  'frame',
  'never-enlarge',
  'match-brightness',
  'text-under-product',
  'white-background',
] as const);

export type RecordedSteerTemplateV1 = (typeof RECORDED_STEER_TEMPLATES)[number];

export interface RecordedSteerResultV1 {
  /** Mapped constraints, then one `unmapped` entry per unmapped phrase; at most 16. */
  readonly constraints: readonly RecordedConstraintV1[];
  readonly unmapped: readonly Readonly<{ text: string; templates: readonly RecordedSteerTemplateV1[] }>[];
}

type Matcher = (phrase: string, steps: readonly RecordedStepV1[]) => readonly RecordedConstraintV1[] | null;

const PEOPLE = /\b(?:people|persons?|humans?|models?|someone|faces?|man|woman|men|women|kids?|children)\b/;
const PRODUCT = /\b(?:products?|items?|objects?|things?)\b/;

/** "skip / don't touch photos with people" */
export const matchSkipPeopleV1: Matcher = (phrase) =>
  /\b(?:skip|don'?t touch|do not touch|leave out|leave alone|ignore|hold|exclude|avoid)\b/.test(phrase) && PEOPLE.test(phrase)
    ? [{ kind: 'hold-if', role: 'person', present: true }]
    : null;

/** "only photos with one product" */
export const matchOneProductOnlyV1: Matcher = (phrase) =>
  /\bonly\b/.test(phrase) && /\b(?:one|single|a single)\b/.test(phrase) && PRODUCT.test(phrase)
    ? [{ kind: 'hold-if', role: 'subject', count: 'more-than-one' }]
    : null;

const CORNER_WORDS: readonly (readonly [RegExp, AutomationCanvasAnchor])[] = [
  [/\b(?:bottom|lower)[ -](?:right)\b/, 'bottom-right'],
  [/\b(?:bottom|lower)[ -](?:left)\b/, 'bottom-left'],
  [/\b(?:top|upper)[ -](?:right)\b/, 'top-right'],
  [/\b(?:top|upper)[ -](?:left)\b/, 'top-left'],
];

/**
 * The one step that is plausibly the logo: the picture put on the photo, or without one the text, when there is
 * exactly one. A canvas resize, a fill or any other document step is never pinned to a corner (rec-steerpin F5).
 */
function onlyLogoStep(steps: readonly RecordedStepV1[]): RecordedStepV1 | null {
  const repeated = steps.filter((step) => step.kind === 'document' && step.status !== 'cannot-repeat');
  const pictures = repeated.filter((step) => step.kind === 'document' && isRecordedPictureV1(step.placed));
  const marks = pictures.length > 0 ? pictures : repeated.filter((step) => step.kind === 'document' && step.literal.type === 'add-text-layer');
  return marks.length === 1 ? marks[0]! : null;
}

/** "always keep the logo at the bottom right" */
export const matchKeepLogoV1: Matcher = (phrase, steps) => {
  if (!/\b(?:keep|leave|preserve)\b/.test(phrase) || !/\b(?:logos?|brand marks?|watermarks?)\b/.test(phrase)) return null;
  const out: RecordedConstraintV1[] = [{ kind: 'policy', logos: 'keep' }];
  const corner = CORNER_WORDS.find(([pattern]) => pattern.test(phrase))?.[1];
  const placed = corner ? onlyLogoStep(steps) : null;
  if (corner && placed) {
    // A placement guess only: a pinned text keeps its recorded font and is aligned by its own width when bound.
    const size = placed.binding.kind === 'anchor' ? placed.binding.size : 0.2;
    const offsetX = corner.endsWith('right') ? -0.04 : 0.04;
    const offsetY = corner.startsWith('bottom') ? -0.04 - 0.1 : 0.04;
    out.push({ kind: 'pin', stepId: placed.id, binding: { kind: 'anchor', of: 'canvas', anchor: corner, offsetX, offsetY, size } });
  }
  return out;
};

/** "square, 2000 px, 8% margin" (sizes and pixel margins through the shared frame parsers). */
export const matchFrameV1: Matcher = (phrase) => {
  const size = parseFrameSizeFromText(phrase)
    ?? (() => {
      const square = /\bsquare\b/.test(phrase) ? /\b(\d{2,5})\s*(?:px|pixels?)\b/.exec(phrase) : null;
      const side = square ? Number(square[1]) : NaN;
      return Number.isInteger(side) && side >= 16 && side <= ROLE_PROGRAM_LIMITS.maxDimension ? { width: side, height: side, square: true } : null;
    })();
  if (!size) return null;
  const percent = /\b(\d{1,2}(?:\.\d+)?)\s*%\s*(?:of\s+)?(?:margin|padding|border)\b/.exec(phrase)
    ?? /\b(?:margin|padding|border)\s+(?:of\s+)?(\d{1,2}(?:\.\d+)?)\s*%/.exec(phrase);
  const pixels = percent ? null : parseFrameMarginPixelsFromText(phrase);
  const margin = percent ? Number(percent[1]) / 100
    : pixels !== null ? pixels / Math.min(size.width, size.height)
      : 0.08;
  const rounded = Math.round(margin * 1000) / 1000;
  if (!(rounded >= ROLE_PROGRAM_LIMITS.minMargin && rounded <= ROLE_PROGRAM_LIMITS.maxMargin)) return null;
  return [{ kind: 'frame', width: size.width, height: size.height, margin: rounded }];
};

/** "never make photos bigger" */
export const matchNeverEnlargeV1: Matcher = (phrase) =>
  /\b(?:never|don'?t|do not|no)\b/.test(phrase) && /\b(?:bigger|larger|enlarge|enlarging|upscale|upscaling|upsize|blow up)\b/.test(phrase)
    ? [{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }]
    : null;

/** "match brightness across the set" */
export const matchBrightnessV1: Matcher = (phrase) =>
  (/\bmatch\b/.test(phrase) || /\b(?:consistent|same|even)\b/.test(phrase)) && /\b(?:brightness|exposure|tone|lighting|light)\b/.test(phrase)
    ? [{ kind: 'tone', toneSync: 'set-median' }]
    : null;

/** "put the text under the product" (one pin per text step). */
export const matchTextUnderProductV1: Matcher = (phrase, steps) => {
  if (!/\b(?:text|caption|label|words?|title)\b/.test(phrase) || !/\b(?:under|below|beneath|underneath)\b/.test(phrase) || !PRODUCT.test(phrase)) return null;
  const texts = steps.filter((step) => step.kind === 'document' && step.status !== 'cannot-repeat' && step.literal.type === 'add-text-layer');
  if (texts.length === 0) return null;
  return texts.map((step): RecordedConstraintV1 => {
    // The recorded size is a fraction of the canvas or of another part, not of the product: it is kept only as a
    // placement guess (the stored shape needs one). The binder keeps a pinned text's recorded font and aligns it by its
    // own width, so the label keeps its visual size under any product (rec-steerpin).
    const size = step.binding.kind === 'anchor' ? step.binding.size : 0.5;
    return { kind: 'pin', stepId: step.id, binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size } };
  });
};

/** "white background" (one pin per fill step that paints the background). */
export const matchWhiteBackgroundV1: Matcher = (phrase, steps) => {
  if (!/\bwhite\s+(?:background|backdrop|bg)\b/.test(phrase)) return null;
  const fills = steps.filter((step) => step.kind === 'role-layer' && step.status !== 'cannot-repeat' && step.literal.kind === 'patch'
    && step.binding.kind === 'role' && !('kind' in step.binding.where) && JSON.stringify(step.binding.where).includes('"backdrop"'));
  if (fills.length === 0) return null;
  return fills.map((step): RecordedConstraintV1 => ({ kind: 'pin', stepId: step.id, color: { kind: 'explicit', rgb: [255, 255, 255] } }));
};

const MATCHERS: readonly (readonly [RecordedSteerTemplateV1, Matcher, RegExp])[] = [
  ['skip-people', matchSkipPeopleV1, PEOPLE],
  ['one-product-only', matchOneProductOnlyV1, /\bonly\b/],
  ['keep-logo', matchKeepLogoV1, /\b(?:logos?|brand|watermarks?)\b/],
  ['frame', matchFrameV1, /\b(?:square|px|pixels?|margin|frame|crop)\b/],
  ['never-enlarge', matchNeverEnlargeV1, /\b(?:bigger|larger|enlarge|upscale)\b/],
  ['match-brightness', matchBrightnessV1, /\b(?:brightness|exposure|tone|lighting)\b/],
  ['text-under-product', matchTextUnderProductV1, /\b(?:text|caption|label)\b/],
  ['white-background', matchWhiteBackgroundV1, /\b(?:background|backdrop|white)\b/],
];

/** Phrases end at a full stop, semicolon, line break, "!" or "?" (commas stay inside: "square, 2000 px, 8% margin"). */
export function splitRecordedSteerPhrasesV1(text: string): string[] {
  return text.split(/[\r\n]+/)
    .flatMap((line) => normalizeRecordedSteerTextV1(line).split(/(?:[.!?](?=\s|$)|;)/))
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase.length > 0);
}

export function parseRecordedSteerV1(text: string, steps: readonly RecordedStepV1[]): RecordedSteerResultV1 {
  const constraints: RecordedConstraintV1[] = [];
  const unmapped: { text: string; templates: RecordedSteerTemplateV1[] }[] = [];
  const max = RECORDED_AUTOMATION_LIMITS.maxConstraints;
  for (const phrase of splitRecordedSteerPhrasesV1(text.slice(0, RECORDED_AUTOMATION_LIMITS.maxSteerChars * 2))) {
    const lower = phrase.toLowerCase();
    const mapped: RecordedConstraintV1[] = [];
    for (const [, matcher] of MATCHERS) {
      const out = matcher(lower, steps);
      if (out) mapped.push(...out);
    }
    if (mapped.length > 0 && constraints.length + mapped.length <= max) {
      constraints.push(...mapped);
      continue;
    }
    const shown = phrase.slice(0, RECORDED_AUTOMATION_LIMITS.maxSteerChars);
    unmapped.push({ text: shown, templates: MATCHERS.filter(([, , hint]) => hint.test(lower)).map(([name]) => name) });
  }
  for (const entry of unmapped) {
    if (constraints.length >= max) break;
    constraints.push({ kind: 'unmapped', text: entry.text });
  }
  return { constraints, unmapped };
}
