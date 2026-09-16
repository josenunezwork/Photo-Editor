/**
 * The lab's font model — deterministic advance widths for an offline corpus,
 * supplied to `resolveTextEditingLayout`'s injected measurer. The shipped
 * wrapper still does the line breaking, the auto-fit search and the `maxLines`
 * clamp; only advances come from here.
 *
 * Not a font: no kerning, hinting, ligatures or outlines, and the absolute
 * widths are not a browser's. The five metric classes separate in the direction
 * real faces separate, so between-run and between-candidate comparisons hold
 * and absolute numbers do not — every number printed from it is "in the lab
 * font model", and the scorecard header says so. A flat advance would make
 * every typographic choice invisible to the corpus it exists to measure, and a
 * model that read installed fonts would change its verdict on a CI box without
 * Georgia. See `.codex/dt8-quality-lab.md`.
 *
 * Pure: no capability, no I/O, no clock, no randomness.
 */
import type { ResolvedRunStyle } from '@/model/Layer';
import type { DesignFontCatalogIdV2 } from '@/lib/automation/studio/grammar/designSpecV2';

export const DESIGN_LAB_TEXT_METRICS_V1 = 'design-lab-text-metrics-v1' as const;

/**
 * The five classes the fifteen shipped catalog families fall into. Grouping is
 * deliberate: modelling fifteen different width tables would be fifteen
 * fictions instead of five, and nothing downstream can tell Helvetica from Arial
 * anyway.
 */
export type LabFontClassV1 = 'grotesque' | 'humanist' | 'wide-sans' | 'serif' | 'mono' | 'display';

export interface LabFontMetricV1 {
  /** Mean advance as a fraction of the em, for the lowercase-dominant case. */
  readonly meanAdvanceEm: number;
  /** Advance of a space, as a fraction of the em. */
  readonly spaceAdvanceEm: number;
  /** Cap height as a fraction of the em; drives the ink band. */
  readonly capHeightEm: number;
  /** x-height as a fraction of the em; drives the ink band and the stem count. */
  readonly xHeightEm: number;
  /** Ascender above the cap, as a fraction of the em. */
  readonly ascenderEm: number;
  /** Descender below the baseline, as a fraction of the em. */
  readonly descenderEm: number;
  /** Stem width at weight 400, as a fraction of the em. */
  readonly stemEm: number;
}

/**
 * Per-class metrics. The numbers are the published proportions of a
 * representative face in each class, rounded to three places — a grotesque like
 * Helvetica sits near a 0.52 em mean advance and a 0.52 x-height; Georgia's
 * x-height is famously large (0.48 em) against a narrower advance; a monospace
 * has one advance for every character by definition.
 *
 * They approximate representative faces, chosen so the classes separate in the
 * direction real faces separate; they are not measurements of any installed
 * font.
 */
export const LAB_FONT_METRICS_V1: Readonly<Record<LabFontClassV1, LabFontMetricV1>> = Object.freeze({
  grotesque: Object.freeze({ meanAdvanceEm: 0.512, spaceAdvanceEm: 0.278, capHeightEm: 0.717, xHeightEm: 0.523, ascenderEm: 0.041, descenderEm: 0.212, stemEm: 0.084 }),
  humanist: Object.freeze({ meanAdvanceEm: 0.527, spaceAdvanceEm: 0.260, capHeightEm: 0.727, xHeightEm: 0.545, ascenderEm: 0.042, descenderEm: 0.216, stemEm: 0.088 }),
  'wide-sans': Object.freeze({ meanAdvanceEm: 0.601, spaceAdvanceEm: 0.352, capHeightEm: 0.727, xHeightEm: 0.545, ascenderEm: 0.049, descenderEm: 0.242, stemEm: 0.096 }),
  serif: Object.freeze({ meanAdvanceEm: 0.498, spaceAdvanceEm: 0.240, capHeightEm: 0.692, xHeightEm: 0.481, ascenderEm: 0.055, descenderEm: 0.216, stemEm: 0.076 }),
  mono: Object.freeze({ meanAdvanceEm: 0.600, spaceAdvanceEm: 0.600, capHeightEm: 0.700, xHeightEm: 0.520, ascenderEm: 0.040, descenderEm: 0.200, stemEm: 0.090 }),
  display: Object.freeze({ meanAdvanceEm: 0.452, spaceAdvanceEm: 0.180, capHeightEm: 0.760, xHeightEm: 0.635, ascenderEm: 0.030, descenderEm: 0.190, stemEm: 0.150 }),
});

/**
 * Every catalog id classified exactly once. An exhaustive `Record` rather than a
 * lookup with a fallback: the day DT6 adds a sixteenth family, this stops
 * compiling instead of quietly measuring it as a grotesque.
 */
export const LAB_FONT_CLASS_BY_CATALOG_V1: Readonly<Record<DesignFontCatalogIdV2, LabFontClassV1>> = Object.freeze({
  inter: 'grotesque',
  'system-ui': 'humanist',
  arial: 'grotesque',
  'helvetica-neue': 'grotesque',
  verdana: 'wide-sans',
  trebuchet: 'humanist',
  georgia: 'serif',
  times: 'serif',
  palatino: 'serif',
  garamond: 'serif',
  'jetbrains-mono': 'mono',
  'system-mono': 'mono',
  'courier-new': 'mono',
  impact: 'display',
  'arial-black': 'display',
});

/**
 * A compiled plan carries a resolved CSS font *stack*, not a catalog id, so the
 * measurer has to classify e.g. `'Inter, system-ui, sans-serif'`. Two rules:
 *
 * 1. Classify by the FIRST recognised family, walking the stack in order — a
 *    substring search over the whole stack finds whichever needle appears
 *    earliest in this table, which is not what the browser would pick.
 * 2. `sans-serif` is tested before `serif`, because it CONTAINS it. Reversed,
 *    every stack ending in the near-universal `sans-serif` fallback classifies
 *    as a serif, which makes the grotesque, humanist and wide-sans classes
 *    unreachable for the whole catalog while every test stays green.
 *
 * Generic keywords sit last so a named family always wins over the fallback it
 * is followed by.
 */
const STACK_CLASSIFIERS: readonly (readonly [string, LabFontClassV1])[] = Object.freeze([
  ['arial black', 'display'],
  ['impact', 'display'],
  ['jetbrains mono', 'mono'],
  ['courier', 'mono'],
  ['ui-monospace', 'mono'],
  ['monospace', 'mono'],
  ['georgia', 'serif'],
  ['times', 'serif'],
  ['palatino', 'serif'],
  ['garamond', 'serif'],
  ['verdana', 'wide-sans'],
  ['tahoma', 'wide-sans'],
  ['geneva', 'wide-sans'],
  ['trebuchet', 'humanist'],
  ['system-ui', 'humanist'],
  ['segoe', 'humanist'],
  ['-apple-system', 'humanist'],
  ['blinkmacsystemfont', 'humanist'],
  ['inter', 'grotesque'],
  ['helvetica', 'grotesque'],
  ['arial', 'grotesque'],
  // Generic keywords, last, and `sans-serif` before `serif`.
  ['sans-serif', 'grotesque'],
  ['serif', 'serif'],
]);

/** `'Inter, system-ui, sans-serif'` -> `['inter', 'system-ui', 'sans-serif']`. */
function stackFamilies(stack: string): readonly string[] {
  return stack.toLowerCase().split(',')
    .map((family) => family.trim().replace(/^['"]|['"]$/gu, '').trim())
    .filter((family) => family.length > 0);
}

/**
 * Classify a resolved CSS font stack by the first family the lab recognises.
 *
 * The final fallback is `grotesque`, and it is a real fallback rather than a
 * hidden default: a brand kit slot may hold any family string at all, and the
 * lab cannot know its metrics. `labFontClassIsInferredV1` reports how often that
 * happened, so a caller can count how much of a corpus is measured against an
 * assumed face.
 */
export function labFontClassForStackV1(stack: string): LabFontClassV1 {
  for (const family of stackFamilies(stack)) {
    for (const [needle, klass] of STACK_CLASSIFIERS) if (family.includes(needle)) return klass;
  }
  return 'grotesque';
}

/**
 * True when the stack's OWN first family is not one the lab models.
 *
 * Deliberately stricter than "nothing in the stack matched". A brand kit holding
 * `'Harbour Display, Georgia, serif'` is measured with Georgia's metrics, which
 * is the best the lab can do — and is still not a measurement of Harbour
 * Display. Reporting that as "recognised" would hide the size of the assumption
 * behind every typographic number those candidates contributed.
 */
export function labFontClassIsInferredV1(stack: string): boolean {
  const first = stackFamilies(stack)[0];
  if (first === undefined) return true;
  return !STACK_CLASSIFIERS.some(([needle]) => first.includes(needle));
}

/**
 * Per-character advance, in ems.
 *
 * Five buckets rather than a 128-entry table: the wide/narrow split is what
 * changes a line break, and a per-codepoint table would be a much bigger fiction
 * for no extra signal. Characters outside Latin-1 take the mean advance, which
 * is honest for the corpus (whose copy is Latin) and does not pretend to know
 * CJK metrics.
 */
function advanceEm(character: string, metric: LabFontMetricV1): number {
  if (character === ' ' || character === '\t') return metric.spaceAdvanceEm;
  const code = character.codePointAt(0) ?? 0;
  if (metric === LAB_FONT_METRICS_V1.mono) return metric.meanAdvanceEm;
  // i/j/l/t/f/r and the thin punctuation are the narrow set in every Latin face.
  if ('iíjltfr.,;:\'!|[]()'.includes(character)) return metric.meanAdvanceEm * 0.52;
  // m/w/M/W and the wide punctuation.
  if ('mwMW@%—'.includes(character)) return metric.meanAdvanceEm * 1.62;
  // Capitals and digits run wider than the lowercase mean they were derived from.
  if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) return metric.meanAdvanceEm * 1.18;
  return metric.meanAdvanceEm;
}

/**
 * The advance of one character under one resolved style, in pixels.
 *
 * The rasterizer needs exactly the same arithmetic the measurer uses, because a
 * painter that stepped its cursor differently from the wrapper that measured the
 * line would drift across the line and paint ink outside the box the layout
 * says it occupies — and the contrast finding would then be measured over a
 * frame the type had wandered out of.
 *
 * Letter spacing is NOT included: `measureTextLine` adds tracking once per
 * glyph *after* the advance, and the caller that owns the cursor owns that too.
 */
export function labAdvancePxV1(character: string, style: ResolvedRunStyle): number {
  const metric = LAB_FONT_METRICS_V1[labFontClassForStackV1(style.fontFamily)];
  const size = Number.isFinite(style.fontSize) ? style.fontSize : 16;
  const width = advanceEm(character, metric) * size * weightWidthFactor(style.fontWeight);
  return style.italic ? width * 0.98 : width;
}

/**
 * The ink band one character occupies above (and below) the alphabetic baseline.
 *
 * Three bands rather than one flat x-height box: a capital reaches the cap
 * height, a descender drops below the baseline, and everything else sits in the
 * x-height. That is the difference between a coverage model that separates a
 * line of capitals from a line of lowercase and one that paints every line as
 * the same grey bar — and DT3's `small-size-legibility` evaluator measures
 * exactly how much of that survives a downsample.
 *
 * `null` for a character that leaves no mark: whitespace paints nothing, and
 * saying so is what lets the rasterizer's "this element painted no ink" guard
 * mean something.
 */
export function labInkBandPxV1(
  character: string,
  style: ResolvedRunStyle,
): Readonly<{ readonly abovePx: number; readonly belowPx: number }> | null {
  if (!character.trim()) return null;
  const metric = LAB_FONT_METRICS_V1[labFontClassForStackV1(style.fontFamily)];
  const size = Number.isFinite(style.fontSize) ? style.fontSize : 16;
  const code = character.codePointAt(0) ?? 0;
  const capital = (code >= 65 && code <= 90) || (code >= 48 && code <= 57)
    || 'bdfhklt'.includes(character);
  const above = (capital ? metric.capHeightEm : metric.xHeightEm) * size;
  const below = 'gjpqy,;'.includes(character) ? metric.descenderEm * size : 0;
  return Object.freeze({ abovePx: above, belowPx: below });
}

/**
 * Weight scales the advance: a 900-weight cut of a family is wider than its 300
 * cut at the same size, by roughly 8 % across the ladder. Modelled linearly
 * about weight 400 and bounded, so a weight outside 100..900 (which the grammar
 * already refuses) cannot produce a negative advance here either.
 */
function weightWidthFactor(weight: number): number {
  const clamped = Math.min(900, Math.max(100, weight));
  return 1 + ((clamped - 400) / 500) * 0.08;
}

export interface LabTextMeasurerV1 {
  readonly measure: Pick<CanvasRenderingContext2D, 'measureText'>;
  readonly applyStyle: (style: ResolvedRunStyle) => void;
  /** The style the last `applyStyle` set; exposed so the rasterizer can ask. */
  readonly currentStyle: () => ResolvedRunStyle | null;
  /** Metrics for the style currently applied, or the grotesque default. */
  readonly currentMetric: () => LabFontMetricV1;
}

/**
 * Build a measurer.
 *
 * The measurer is stateful in exactly the way a canvas 2D context is stateful —
 * `applyStyle` then `measureText` — because that is the contract the shipped
 * wrapper calls it through. A style-independent stub would collapse every mixed
 * run onto one width and quietly delete the reason ADR 0039 runs exist.
 */
export function createLabTextMeasurerV1(): LabTextMeasurerV1 {
  let style: ResolvedRunStyle | null = null;
  const metricFor = (): LabFontMetricV1 =>
    LAB_FONT_METRICS_V1[style ? labFontClassForStackV1(style.fontFamily) : 'grotesque'];
  const measureText = (value: string): TextMetrics => {
    const metric = metricFor();
    const size = style && Number.isFinite(style.fontSize) ? style.fontSize : 16;
    const factor = weightWidthFactor(style?.fontWeight ?? 400);
    let width = 0;
    for (const character of value) width += advanceEm(character, metric) * size * factor;
    // Italic in a real face is a different cut with its own (usually slightly
    // narrower) advances. Modelled as a small narrowing rather than ignored, so
    // an italic run does not measure identically to its roman.
    if (style?.italic) width *= 0.98;
    return {
      width,
      actualBoundingBoxAscent: (metric.capHeightEm + metric.ascenderEm) * size,
      actualBoundingBoxDescent: metric.descenderEm * size,
      fontBoundingBoxAscent: (metric.capHeightEm + metric.ascenderEm) * size,
      fontBoundingBoxDescent: metric.descenderEm * size,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: width,
      alphabeticBaseline: 0,
      emHeightAscent: metric.capHeightEm * size,
      emHeightDescent: metric.descenderEm * size,
      hangingBaseline: metric.capHeightEm * size,
      ideographicBaseline: -metric.descenderEm * size,
    } as TextMetrics;
  };
  return Object.freeze({
    measure: Object.freeze({ measureText }),
    applyStyle: (next: ResolvedRunStyle) => { style = next; },
    currentStyle: () => style,
    currentMetric: metricFor,
  });
}

/**
 * How wide the rasterizer paints one character's ink, in pixels: the
 * character's TOTAL ink as one solid bar of equivalent area,
 * `LAB_GLYPH_INK_FACTOR_V1` stems wide.
 *
 * NOT one stem. A lowercase `n` is two stems and an arch, an `o` a closed bowl,
 * so one stem per character models ~17 % coverage over the x-height band where
 * real Latin lowercase runs nearer 35 %. That gap is measured directly by the
 * `small-size-legibility` evaluator, which asks how much contrast survives a 4x
 * and an 8x downsample: under-inking by half makes every candidate lose that
 * contrast and reports a concern about the model rather than the design.
 *
 * The one-pixel floor is not a repair. It states that a stroke thinner than a
 * device pixel still leaves a mark — the fact `small-size-legibility` exists to
 * measure the loss of. Returning zero deletes the text from the render and
 * takes the contrast finding with it.
 */
export const LAB_GLYPH_INK_FACTOR_V1 = 2;

export function labStemWidthPxV1(sizePx: number, weight: number, metric: LabFontMetricV1): number {
  const factor = 0.55 + (Math.min(900, Math.max(100, weight)) / 400) * 0.45;
  return Math.max(1, Math.round(metric.stemEm * sizePx * factor * LAB_GLYPH_INK_FACTOR_V1));
}
