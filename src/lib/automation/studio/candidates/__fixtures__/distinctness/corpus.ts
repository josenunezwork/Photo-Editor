/**
 * The Creative Studio layout-distinctness corpus.
 *
 * Every layout here goes through the real `parseCreativeLayoutV1`, so a fixture
 * that stops being a legal layout fails at module load instead of quietly
 * measuring something the compiler would never admit.
 *
 * The corpus is organised around the ways a set of "three directions" can be
 * fake. Each collapsed family is one gaming vector, named after the dial it
 * turns, and `distinctness.test.ts` asserts the verdict for each. The distinct
 * sets are the counterweight: they prove the gate is not simply refusing
 * everything.
 */
import { CREATIVE_STUDIO_V1, parseCreativeLayoutV1, type CreativeLayoutV1 } from '@/lib/automation/studio/contracts';

type Role = 'headline' | 'body' | 'image' | 'shape' | 'treatment';
type TextSource = 'none' | 'brief-objective' | 'brief-required-copy-1' | 'brief-required-copy-2';
type Palette = 'brand-primary' | 'brand-secondary' | 'neutral-light' | 'neutral-dark';
type Emphasis = 'normal' | 'strong' | 'muted';
type Preset = 'editorial' | 'minimal' | 'bold' | 'soft-photo' | 'high-contrast';
type Look = CreativeLayoutV1['look'];

interface FrameInput {
  readonly role: Role;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly textSource?: TextSource;
  readonly palette?: Palette;
  readonly emphasis?: Emphasis;
  readonly preset?: Preset;
}

function frame(input: FrameInput): unknown {
  return {
    role: input.role,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    textSource: input.textSource ?? 'none',
    palette: input.palette ?? 'neutral-light',
    emphasis: input.emphasis ?? 'normal',
    preset: input.preset ?? 'editorial',
    fit: input.role === 'image' ? 'cover' : null,
    shape: input.role === 'shape' ? 'rectangle' : null,
  };
}

/** Authoring through the parser: an illegal fixture is a load-time failure. */
export function layoutFixture(look: Look, frames: readonly FrameInput[]): CreativeLayoutV1 {
  const parsed = parseCreativeLayoutV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look, frames: frames.map(frame) });
  if (!parsed) throw new TypeError('Invalid distinctness corpus layout.');
  return parsed;
}

const TREATMENT: FrameInput = { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000 };
const treatment = (preset: Preset): FrameInput => ({ ...TREATMENT, preset });
const headline = (x: number, y: number, width: number, height: number, extra: Partial<FrameInput> = {}): FrameInput => ({ role: 'headline', x, y, width, height, textSource: 'brief-objective', emphasis: 'strong', ...extra });
const body = (x: number, y: number, width: number, height: number, extra: Partial<FrameInput> = {}): FrameInput => ({ role: 'body', x, y, width, height, textSource: 'brief-required-copy-1', ...extra });

/* ------------------------------------------------------------------ *
 * Known-distinct: three genuinely different skeletons.
 * Full-bleed photograph with top type / vertical split panel with left
 * type / inset image window with a margin and bottom type.
 * ------------------------------------------------------------------ */

export const DISTINCT_FULL_BLEED = layoutFixture('editorial-contrast', [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(800, 700, 8_400, 1_500),
  body(800, 2_400, 5_600, 700),
  treatment('high-contrast'),
]);

export const DISTINCT_SPLIT_PANEL = layoutFixture('warm-asymmetric', [
  { role: 'image', x: 5_200, y: 0, width: 4_800, height: 10_000, preset: 'soft-photo' },
  { role: 'shape', x: 0, y: 0, width: 5_200, height: 10_000, palette: 'brand-secondary', preset: 'bold' },
  headline(600, 1_200, 4_000, 2_600, { palette: 'brand-primary', preset: 'bold' }),
  body(600, 4_400, 3_400, 900, { palette: 'brand-primary', preset: 'bold' }),
  treatment('high-contrast'),
]);

export const DISTINCT_INSET_WINDOW = layoutFixture('quiet-monochrome', [
  { role: 'image', x: 1_400, y: 1_000, width: 7_200, height: 4_600, preset: 'soft-photo' },
  headline(1_400, 6_200, 7_200, 1_600, { palette: 'neutral-dark', preset: 'minimal' }),
  body(1_400, 8_200, 4_800, 700, { palette: 'neutral-dark', emphasis: 'muted', preset: 'minimal' }),
  treatment('minimal'),
]);

/* ------------------------------------------------------------------ *
 * Known-collapsed family 1 — parameter variant.
 * One skeleton, type nudged inside its own zone, palette and look swapped.
 * This is the "Subtle / Proposed / Strong" board in its purest form.
 * ------------------------------------------------------------------ */

const variantBase = (dx: number, dy: number, palette: Palette, look: Look, preset: Preset): CreativeLayoutV1 => layoutFixture(look, [
  { role: 'image', x: 1_200, y: 1_200, width: 7_600, height: 5_600, preset: 'soft-photo' },
  headline(1_200 + dx, 7_200 + dy, 7_600, 1_500, { palette, preset }),
  body(1_200 + dx, 8_900 + dy, 5_200, 700, { palette, emphasis: 'muted', preset }),
  treatment(preset),
]);
export const PARAMETER_VARIANT_A = variantBase(0, 0, 'neutral-dark', 'quiet-monochrome', 'minimal');
export const PARAMETER_VARIANT_B = variantBase(100, 100, 'brand-primary', 'editorial-contrast', 'editorial');
export const PARAMETER_VARIANT_C = variantBase(-100, -100, 'brand-secondary', 'warm-asymmetric', 'bold');

/* ------------------------------------------------------------------ *
 * Known-collapsed family 2 — scale dial.
 * Identical positions; only the headline height grows, 1× / 1.5× / 2.25×.
 * ------------------------------------------------------------------ */

const scaleDial = (headlineHeight: number): CreativeLayoutV1 => layoutFixture('editorial-contrast', [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(800, 6_000, 8_000, headlineHeight),
  body(800, 8_900, 5_000, 700),
  treatment('high-contrast'),
]);
export const SCALE_DIAL_SUBTLE = scaleDial(1_200);
export const SCALE_DIAL_PROPOSED = scaleDial(1_800);
export const SCALE_DIAL_STRONG = scaleDial(2_700);

/* ------------------------------------------------------------------ *
 * Known-collapsed family 3 — decorative crumb.
 * One layout, and the same layout with a 1%-area rectangle bolted on to
 * buy the panel axis. The materiality floor drops the crumb, so it buys
 * nothing. The material control proves the floor is a floor and not a
 * blanket refusal of the shape role.
 * ------------------------------------------------------------------ */

const crumbBase: readonly FrameInput[] = [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(800, 700, 8_400, 1_500),
  body(800, 2_400, 5_600, 700),
  treatment('high-contrast'),
];
const withPanel = (width: number, height: number): CreativeLayoutV1 => layoutFixture('editorial-contrast', [
  crumbBase[0]!,
  { role: 'shape', x: 200, y: 5_000, width, height, palette: 'brand-secondary', preset: 'bold' },
  ...crumbBase.slice(1),
]);
export const CRUMB_PLAIN = layoutFixture('editorial-contrast', crumbBase);
/** 1 000 × 1 000 = 1% of the canvas: below the 2% materiality floor. */
export const CRUMB_DECORATED = withPanel(1_000, 1_000);
/** 3 000 × 4 000 = 12%, 3 000 on its short side: a real panel, which fires A1. */
export const CRUMB_MATERIAL_PANEL = withPanel(3_000, 4_000);

/* ------------------------------------------------------------------ *
 * Known-collapsed family 3b — hairline rule.
 * The materiality floor was area-only, and area alone is buyable in a
 * shape the eye reads as decoration: a full-width rule 2% of the canvas
 * tall is exactly 2 000 000 permille² and cleared the floor. Bolted onto
 * a layout with the type slid one band, it bought A1 and therefore a
 * second axis — two layouts over a byte-identical full-bleed photograph
 * declared independent because of a hairline. The min-edge condition
 * drops the rule, so the pair is measured for what it is.
 * ------------------------------------------------------------------ */

const RULE: FrameInput = { role: 'shape', x: 0, y: 4_900, width: 10_000, height: 200, palette: 'brand-secondary', preset: 'bold' };
export const HAIRLINE_PLAIN = CRUMB_PLAIN;
export const HAIRLINE_RULED = layoutFixture('editorial-contrast', [crumbBase[0]!, RULE, ...crumbBase.slice(1)]);
export const HAIRLINE_RULED_TYPE_SLID = layoutFixture('editorial-contrast', [
  crumbBase[0]!,
  RULE,
  headline(800, 7_000, 8_400, 1_500),
  body(800, 8_700, 5_600, 700),
  treatment('high-contrast'),
]);

/* ------------------------------------------------------------------ *
 * Known-distinct — a locked full-bleed hero photograph.
 * The counterweight to the 2-of-3 rule's conjunction property. When a
 * brief pins the photograph to the whole canvas, A2 is 0.000 on every
 * pair for good, and the board can only be built if the remaining two
 * axes have room to move. They do: A1 measures the panel's geometry, so
 * no panel / an inset card / a side column are three skeletons over one
 * untouched photograph. This set exists so "the gate is satisfiable
 * under the most common real constraint" is a measured property.
 * ------------------------------------------------------------------ */

const FULL_BLEED: FrameInput = { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' };
export const FIXED_HERO_NO_PANEL = layoutFixture('editorial-contrast', [
  FULL_BLEED,
  headline(800, 700, 8_400, 1_500),
  body(800, 2_400, 5_600, 700),
  treatment('high-contrast'),
]);
export const FIXED_HERO_INSET_CARD = layoutFixture('quiet-monochrome', [
  FULL_BLEED,
  { role: 'shape', x: 600, y: 6_600, width: 8_800, height: 2_800, preset: 'minimal' },
  headline(1_200, 7_000, 7_600, 1_400, { palette: 'neutral-dark', preset: 'minimal' }),
  body(1_200, 8_600, 6_000, 700, { palette: 'neutral-dark', emphasis: 'muted', preset: 'minimal' }),
  treatment('minimal'),
]);
export const FIXED_HERO_SIDE_COLUMN = layoutFixture('warm-asymmetric', [
  FULL_BLEED,
  { role: 'shape', x: 6_200, y: 0, width: 3_800, height: 10_000, palette: 'brand-secondary', preset: 'bold' },
  headline(6_600, 1_200, 3_000, 2_600, { palette: 'brand-primary', preset: 'bold' }),
  body(6_600, 4_400, 3_000, 900, { palette: 'brand-primary', preset: 'bold' }),
  treatment('high-contrast'),
]);

/* ------------------------------------------------------------------ *
 * Known-collapsed family 4 — inert tokens.
 * Identical geometry and palette; only `preset` and `emphasis` differ.
 * Neither reaches pixels in a way the metric may score, so this pair must
 * measure exactly 0.000 on every axis. It is the regression test that the
 * two render-inert dials never quietly became axes.
 * ------------------------------------------------------------------ */

const inert = (preset: Preset, emphasis: Emphasis): CreativeLayoutV1 => layoutFixture('editorial-contrast', [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(800, 700, 8_400, 1_500, { preset }),
  body(800, 2_400, 5_600, 700, { preset, emphasis }),
  treatment('high-contrast'),
]);
export const INERT_TOKEN_A = inert('editorial', 'normal');
export const INERT_TOKEN_B = inert('bold', 'muted');

/* ------------------------------------------------------------------ *
 * Documented decision — mirrored split panel.
 * A left-right mirror of one split panel scores DISTINCT: the photograph
 * moves to the opposite half and the type crosses the canvas with it.
 * That is a judgment call, so it lives here as an explicit decision
 * rather than as an accident nobody noticed. If a future reviewer decides
 * a mirror is not a new idea, this fixture is where the argument happens.
 * ------------------------------------------------------------------ */

export const MIRROR_IMAGE_RIGHT = DISTINCT_SPLIT_PANEL;
export const MIRROR_IMAGE_LEFT = layoutFixture('warm-asymmetric', [
  { role: 'image', x: 0, y: 0, width: 4_800, height: 10_000, preset: 'soft-photo' },
  { role: 'shape', x: 4_800, y: 0, width: 5_200, height: 10_000, palette: 'brand-secondary', preset: 'bold' },
  headline(5_400, 1_200, 4_000, 2_600, { palette: 'brand-primary', preset: 'bold' }),
  body(6_000, 4_400, 3_400, 900, { palette: 'brand-primary', preset: 'bold' }),
  treatment('high-contrast'),
]);

/* ------------------------------------------------------------------ *
 * Historical fact — the trio GIMPshop Web actually shipped before CS4a.
 * `minimal-quote` was `editorial-hero` with the type slid down and the
 * filter changed: same role bag, byte-identical full-bleed image frame.
 * The corpus keeps it verbatim so the failure the metric was built to
 * catch stays a measured fact rather than a claim in a commit message.
 * ------------------------------------------------------------------ */

export const SHIPPED_EDITORIAL_HERO_V0 = layoutFixture('editorial-contrast', [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(600, 680, 8_800, 1_600),
  body(600, 2_520, 5_800, 760),
  treatment('high-contrast'),
]);
export const SHIPPED_MINIMAL_QUOTE_V0 = layoutFixture('quiet-monochrome', [
  { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, preset: 'soft-photo' },
  headline(1_200, 3_000, 7_600, 2_300, { palette: 'neutral-dark', preset: 'minimal' }),
  body(1_200, 5_650, 5_200, 680, { palette: 'neutral-dark', emphasis: 'muted', preset: 'minimal' }),
  treatment('minimal'),
]);

export interface CorpusSetV1 {
  readonly name: string;
  readonly verdict: 'distinct' | 'collapsed';
  /** Why this set exists — the gaming vector it stands for, or the counterweight it is. */
  readonly vector: string;
  readonly members: readonly (readonly [string, CreativeLayoutV1])[];
  /** Expected size of the maximum mutually-distinct subset. */
  readonly expectedSubsetSize: number;
}

export const DISTINCTNESS_CORPUS_V1: readonly CorpusSetV1[] = Object.freeze([
  Object.freeze({
    name: 'three-skeletons',
    verdict: 'distinct' as const,
    vector: 'counterweight: three genuinely different compositions must pass',
    members: Object.freeze([['full-bleed', DISTINCT_FULL_BLEED], ['split-panel', DISTINCT_SPLIT_PANEL], ['inset-window', DISTINCT_INSET_WINDOW]] as const),
    expectedSubsetSize: 3,
  }),
  Object.freeze({
    name: 'mirrored-split-panel',
    verdict: 'distinct' as const,
    vector: 'documented decision: a left-right mirror counts as a new idea',
    members: Object.freeze([['image-right', MIRROR_IMAGE_RIGHT], ['image-left', MIRROR_IMAGE_LEFT]] as const),
    expectedSubsetSize: 2,
  }),
  Object.freeze({
    name: 'parameter-variant',
    verdict: 'collapsed' as const,
    vector: 'nudge the type inside its zone, swap the palette and the filter',
    members: Object.freeze([['variant-a', PARAMETER_VARIANT_A], ['variant-b', PARAMETER_VARIANT_B], ['variant-c', PARAMETER_VARIANT_C]] as const),
    expectedSubsetSize: 1,
  }),
  Object.freeze({
    name: 'scale-dial',
    verdict: 'collapsed' as const,
    vector: 'Subtle / Proposed / Strong: one skeleton, the headline scaled',
    members: Object.freeze([['subtle', SCALE_DIAL_SUBTLE], ['proposed', SCALE_DIAL_PROPOSED], ['strong', SCALE_DIAL_STRONG]] as const),
    expectedSubsetSize: 1,
  }),
  Object.freeze({
    name: 'decorative-crumb',
    verdict: 'collapsed' as const,
    vector: 'bolt on a 1%-area rectangle to buy the inventory axis',
    members: Object.freeze([['plain', CRUMB_PLAIN], ['decorated', CRUMB_DECORATED]] as const),
    expectedSubsetSize: 1,
  }),
  Object.freeze({
    name: 'hairline-rule',
    verdict: 'collapsed' as const,
    vector: 'bolt on a 2%-area full-width hairline to clear an area-only materiality floor',
    members: Object.freeze([['plain', HAIRLINE_PLAIN], ['ruled', HAIRLINE_RULED], ['ruled-type-slid', HAIRLINE_RULED_TYPE_SLID]] as const),
    expectedSubsetSize: 1,
  }),
  Object.freeze({
    name: 'fixed-hero-panel-variation',
    verdict: 'distinct' as const,
    vector: 'counterweight: a brief that locks the photograph full-bleed must still admit three directions',
    members: Object.freeze([['no-panel', FIXED_HERO_NO_PANEL], ['inset-card', FIXED_HERO_INSET_CARD], ['side-column', FIXED_HERO_SIDE_COLUMN]] as const),
    expectedSubsetSize: 3,
  }),
  Object.freeze({
    name: 'inert-token',
    verdict: 'collapsed' as const,
    vector: 'change only the render-inert element preset and emphasis',
    members: Object.freeze([['inert-a', INERT_TOKEN_A], ['inert-b', INERT_TOKEN_B]] as const),
    expectedSubsetSize: 1,
  }),
  Object.freeze({
    name: 'shipped-v0-trio-pair',
    verdict: 'collapsed' as const,
    vector: 'historical fact: the pre-CS4a fallback trio collapsed on this pair',
    members: Object.freeze([['editorial-hero-v0', SHIPPED_EDITORIAL_HERO_V0], ['minimal-quote-v0', SHIPPED_MINIMAL_QUOTE_V0]] as const),
    expectedSubsetSize: 1,
  }),
]);
