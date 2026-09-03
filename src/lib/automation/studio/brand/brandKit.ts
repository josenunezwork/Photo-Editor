/**
 * Brand kit grammar (DT4 of the Designer Team program, ADR 0042).
 *
 * The Studio's brief has carried `brandPolicy: null` since it shipped, so every
 * candidate has been measured against a two-colour system fallback rather than
 * against a brand. This module is what a person types about their brand, in the
 * same closed/bounded/refusing discipline as the rest of the Studio grammar.
 *
 * Three properties are load-bearing:
 *
 * 1. **A kit is human-written.** It is the ONE place in the Designer Team where
 *    literal colour and font values are lawful, because the operator typed them
 *    — the same standing as a value typed into Agent Run. No provider path may
 *    reach a writer of this grammar; that is asserted by a boundary test rather
 *    than left to review.
 * 2. **Colour and font slots are addressed by POSITION.** `DesignColorSourceV2`
 *    names `{ source: 'brand', index }`, so the array order is the contract: a
 *    kit with its slots reordered is a different kit, and an already-authored
 *    spec would silently change meaning. That is why every list here must be in
 *    canonical id order, and why a spec pins `brandKitDigest`.
 * 3. **Units are V2 units, exactly.** `sizePm` is permille of the canvas min
 *    edge (`DESIGN_TYPE_SIZE_REFERENCE_V2`), `lineHeightBp` is bp of the size,
 *    `weight` is 100…900 in steps of 100 — so DT1 can lift a kit step into a
 *    `DesignTypeStepV2` without a conversion that could drift.
 *
 * Refusal, never repair: an uppercase hex is refused rather than lowered, an
 * unordered scale is refused rather than sorted, a duplicate slot is refused
 * rather than deduplicated.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import {
  DESIGN_LAYOUT_QUANTUM_V2,
  DESIGN_LAYOUT_UNITS_V2,
  DESIGN_PALETTE_TOKEN_IDS_V2,
  DESIGN_SPEC_BUDGETS_V2,
  DESIGN_TYPE_STEP_IDS_V2,
  type DesignPaletteTokenIdV2,
  type DesignTypeStepIdV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import type { BrandKitFactsV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';

export const BRAND_KIT_V1 = 'brand-kit-v1' as const;

/**
 * Slot counts are pinned to the grammar rather than restated. A kit with more
 * colour slots than `DESIGN_SPEC_BUDGETS_V2.maxBrandSlots` would hold values no
 * `DesignColorSourceV2` could ever name.
 */
export const BRAND_KIT_BUDGETS_V1 = Object.freeze({
  maxColorSlots: DESIGN_SPEC_BUDGETS_V2.maxBrandSlots,
  maxFontSlots: 4,
  maxTypeSteps: DESIGN_SPEC_BUDGETS_V2.maxTypeSteps,
  maxSpacingSteps: 6,
  maxVoiceRules: 6,
  maxDoNotRules: 6,
  maxName: 64,
  maxFamily: 64,
});

/** A colour slot is named with the same vocabulary a V2 palette token uses. */
export type BrandColorSlotIdV1 = DesignPaletteTokenIdV2;
export type BrandFontSlotIdV1 = 'display' | 'text' | 'accent' | 'mono';
export type BrandSpacingStepIdV1 = 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl';
/**
 * Voice and do-not rules are closed ids, not prose. A brand kit is human
 * written, so free text would be lawful — but it would then be un-measurable
 * prose riding into a council prompt, and the program's whole discipline is
 * that a model receives facts it cannot argue with. A closed id can be checked
 * by an evaluator; "keep it friendly but not too friendly" cannot.
 */
export type BrandVoiceRuleIdV1 =
  | 'plain-language' | 'confident' | 'warm' | 'formal'
  | 'playful' | 'technical' | 'concise' | 'no-jargon';
export type BrandDoNotRuleIdV1 =
  | 'no-centred-body' | 'no-all-caps-body' | 'no-drop-shadow' | 'no-gradient-fill'
  | 'no-stretched-type' | 'no-text-over-faces' | 'no-more-than-two-families'
  | 'no-tight-body-tracking';

export interface BrandColorSlotV1 {
  readonly slot: BrandColorSlotIdV1;
  /** Lowercase `#rrggbb`. The one lawful literal-value channel in the program. */
  readonly hex: string;
}
export interface BrandFontSlotV1 {
  readonly slot: BrandFontSlotIdV1;
  readonly family: string;
}
export interface BrandTypeStepV1 {
  readonly id: DesignTypeStepIdV2;
  readonly sizePm: number;
  readonly lineHeightBp: number;
  readonly trackingBp: number;
  readonly weight: number;
}
export interface BrandSpacingStepV1 {
  readonly id: BrandSpacingStepIdV1;
  readonly pm: number;
}
export interface BrandKitV1 {
  readonly version: typeof BRAND_KIT_V1;
  readonly kind: 'brand-kit';
  readonly name: string;
  readonly colors: readonly BrandColorSlotV1[];
  readonly fonts: readonly BrandFontSlotV1[];
  readonly typeScale: readonly BrandTypeStepV1[];
  readonly spacingScale: readonly BrandSpacingStepV1[];
  readonly voice: readonly BrandVoiceRuleIdV1[];
  readonly doNot: readonly BrandDoNotRuleIdV1[];
}

const HEX = /^#[a-f0-9]{6}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
/**
 * Two charsets, because the two strings go to different places.
 *
 * A kit name is quoted into a council prompt and rendered in the editor, so it
 * excludes quotes, angle brackets and backslashes and nothing else — a brand
 * genuinely called "Fold (UK)" must be typeable.
 *
 * A family name additionally goes into a CSS font stack and an embedded-font
 * manifest, so it also excludes the characters that terminate or nest in those
 * grammars. The rule is a charset, not an escaper: refusing the character is
 * checkable here, whereas escaping correctly is a promise every future consumer
 * would have to keep.
 */
const NAME_FORBIDDEN = /["'`<>\\]/u;
const FAMILY_FORBIDDEN = /["'`;{}()<>\\/]/u;
const COLOR_SLOT_IDS = DESIGN_PALETTE_TOKEN_IDS_V2;
const FONT_SLOT_IDS = ['display', 'text', 'accent', 'mono'] as const;
const TYPE_STEP_IDS = DESIGN_TYPE_STEP_IDS_V2;
const SPACING_STEP_IDS = ['xxs', 'xs', 'sm', 'md', 'lg', 'xl'] as const;
const VOICE_RULE_IDS = [
  'plain-language', 'confident', 'warm', 'formal',
  'playful', 'technical', 'concise', 'no-jargon',
] as const;
const DO_NOT_RULE_IDS = [
  'no-centred-body', 'no-all-caps-body', 'no-drop-shadow', 'no-gradient-fill',
  'no-stretched-type', 'no-text-over-faces', 'no-more-than-two-families',
  'no-tight-body-tracking',
] as const;

export const BRAND_COLOR_SLOT_IDS_V1: readonly BrandColorSlotIdV1[] = COLOR_SLOT_IDS;
export const BRAND_FONT_SLOT_IDS_V1: readonly BrandFontSlotIdV1[] = Object.freeze([...FONT_SLOT_IDS]);
export const BRAND_SPACING_STEP_IDS_V1: readonly BrandSpacingStepIdV1[] = Object.freeze([...SPACING_STEP_IDS]);
export const BRAND_VOICE_RULE_IDS_V1: readonly BrandVoiceRuleIdV1[] = Object.freeze([...VOICE_RULE_IDS]);
export const BRAND_DO_NOT_RULE_IDS_V1: readonly BrandDoNotRuleIdV1[] = Object.freeze([...DO_NOT_RULE_IDS]);

/** The legend that must accompany any model-facing rendering of a kit. */
export const BRAND_KIT_LEGEND_V1 = Object.freeze({
  colorIndex: 'array position; DesignColorSourceV2 names {source:"brand", index}',
  fontIndex: 'array position; DesignFontRefV2 names {source:"brand", index}',
  sizePm: 'permille of the canvas min edge, quantum 10',
  lineHeightBp: 'bp of the type size; 10000 = 1.0em',
  trackingBp: 'signed bp of an em',
  spacingPm: 'permille of the canvas min edge, quantum 10',
});

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}
function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function unit(value: unknown, minimum: number): value is number {
  return integer(value, minimum, DESIGN_LAYOUT_UNITS_V2) && value % DESIGN_LAYOUT_QUANTUM_V2 === 0;
}
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

/**
 * Human text that will be quoted into a prompt and into a CSS stack. NFKC is
 * required rather than applied, because normalising here would let two visually
 * identical kits carry two digests depending on which one was typed first.
 */
function safeText(value: unknown, maximum: number, forbidden: RegExp): value is string {
  return typeof value === 'string'
    && value.length > 0 && value.length <= maximum
    && value === value.normalize('NFKC')
    && !CONTROL.test(value)
    && !forbidden.test(value)
    && value.trim() === value
    && !/\s{2}/u.test(value);
}

/**
 * Admits a bounded list whose entries appear in canonical id order with no
 * repeats — the rule that makes a positional index legible from the set alone.
 * A caller cannot pass a comparator: order is always the shipped id order.
 */
function orderedById<Entry>(
  value: unknown,
  maximum: number,
  parse: (entry: unknown) => Entry | null,
  rankOf: (entry: Entry) => number,
): readonly Entry[] | null {
  const values = readDenseDataArray(value, maximum);
  if (!values) return null;
  const entries: Entry[] = [];
  let previousRank = -1;
  for (let index = 0; index < values.length; index += 1) {
    const parsed = parse(values[index]);
    if (!parsed) return null;
    const rank = rankOf(parsed);
    if (rank <= previousRank) return null;
    previousRank = rank;
    entries.push(parsed);
  }
  return Object.freeze(entries);
}

/** A closed-id list under the same canonical-order-and-no-repeats rule. */
function orderedIds<Id extends string>(value: unknown, maximum: number, ids: readonly Id[]): readonly Id[] | null {
  const values = readDenseDataArray(value, maximum);
  if (!values) return null;
  const entries: Id[] = [];
  let previousRank = -1;
  for (let index = 0; index < values.length; index += 1) {
    const entry = values[index];
    if (!oneOf(entry, ids)) return null;
    const rank = ids.indexOf(entry);
    if (rank <= previousRank) return null;
    previousRank = rank;
    entries.push(entry);
  }
  return Object.freeze(entries);
}

function colorSlot(value: unknown): BrandColorSlotV1 | null {
  const r = readExactDataRecord(value, { required: ['slot', 'hex'] });
  return r && oneOf(r.slot, COLOR_SLOT_IDS) && typeof r.hex === 'string' && HEX.test(r.hex)
    ? frozen({ slot: r.slot, hex: r.hex }) : null;
}

function fontSlot(value: unknown): BrandFontSlotV1 | null {
  const r = readExactDataRecord(value, { required: ['slot', 'family'] });
  return r && oneOf(r.slot, FONT_SLOT_IDS) && safeText(r.family, BRAND_KIT_BUDGETS_V1.maxFamily, FAMILY_FORBIDDEN)
    ? frozen({ slot: r.slot, family: r.family }) : null;
}

function typeStep(value: unknown): BrandTypeStepV1 | null {
  const r = readExactDataRecord(value, { required: ['id', 'sizePm', 'lineHeightBp', 'trackingBp', 'weight'] });
  return r && oneOf(r.id, TYPE_STEP_IDS) && unit(r.sizePm, DESIGN_LAYOUT_QUANTUM_V2)
    && integer(r.lineHeightBp, 5_000, 30_000) && integer(r.trackingBp, -2_000, 2_000)
    && integer(r.weight, 100, 900) && r.weight % 100 === 0
    ? frozen({ id: r.id, sizePm: r.sizePm, lineHeightBp: r.lineHeightBp, trackingBp: r.trackingBp, weight: r.weight })
    : null;
}

function spacingStep(value: unknown): BrandSpacingStepV1 | null {
  const r = readExactDataRecord(value, { required: ['id', 'pm'] });
  return r && oneOf(r.id, SPACING_STEP_IDS) && unit(r.pm, DESIGN_LAYOUT_QUANTUM_V2)
    ? frozen({ id: r.id, pm: r.pm }) : null;
}

/**
 * A kit is admitted only when it is internally coherent:
 *
 * - every list is in canonical id order with no repeats, so one kit has one
 *   digest and a positional brand index is legible from the set;
 * - the type scale is a LADDER — `sizePm` strictly decreases as the canonical
 *   step order descends — because a scale whose steps are unordered is not a
 *   scale, and a hierarchy evaluator comparing against it would be measuring
 *   noise;
 * - the spacing scale strictly increases, for the same reason.
 *
 * Nothing is sorted, deduplicated, lowercased, or defaulted on the way in.
 */
export function parseBrandKitV1(value: unknown): BrandKitV1 | null {
  const r = readExactDataRecord(value, {
    required: ['version', 'kind', 'name', 'colors', 'fonts', 'typeScale', 'spacingScale', 'voice', 'doNot'],
  });
  if (!r || r.version !== BRAND_KIT_V1 || r.kind !== 'brand-kit') return null;
  if (!safeText(r.name, BRAND_KIT_BUDGETS_V1.maxName, NAME_FORBIDDEN)) return null;

  const colors = orderedById(r.colors, BRAND_KIT_BUDGETS_V1.maxColorSlots, colorSlot, (entry) => COLOR_SLOT_IDS.indexOf(entry.slot));
  const fonts = orderedById(r.fonts, BRAND_KIT_BUDGETS_V1.maxFontSlots, fontSlot, (entry) => FONT_SLOT_IDS.indexOf(entry.slot));
  const typeScale = orderedById(r.typeScale, BRAND_KIT_BUDGETS_V1.maxTypeSteps, typeStep, (entry) => TYPE_STEP_IDS.indexOf(entry.id));
  const spacingScale = orderedById(r.spacingScale, BRAND_KIT_BUDGETS_V1.maxSpacingSteps, spacingStep, (entry) => SPACING_STEP_IDS.indexOf(entry.id));
  const voice = orderedIds(r.voice, BRAND_KIT_BUDGETS_V1.maxVoiceRules, VOICE_RULE_IDS);
  const doNot = orderedIds(r.doNot, BRAND_KIT_BUDGETS_V1.maxDoNotRules, DO_NOT_RULE_IDS);
  if (!colors || !fonts || !typeScale || !spacingScale || !voice || !doNot) return null;
  // A kit with no colours names nothing; it would resolve every brand index to
  // null and quietly turn every candidate into a system-palette candidate.
  if (colors.length === 0) return null;

  for (let index = 1; index < typeScale.length; index += 1) {
    if (typeScale[index]!.sizePm >= typeScale[index - 1]!.sizePm) return null;
  }
  for (let index = 1; index < spacingScale.length; index += 1) {
    if (spacingScale[index]!.pm <= spacingScale[index - 1]!.pm) return null;
  }

  return frozen({
    version: BRAND_KIT_V1, kind: 'brand-kit' as const, name: r.name,
    colors, fonts, typeScale, spacingScale, voice, doNot,
  });
}

export function canonicalBrandKitV1(value: unknown): string {
  const parsed = parseBrandKitV1(value);
  if (!parsed) throw new TypeError('Invalid brand kit artifact.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}

export async function digestBrandKitV1(value: unknown): Promise<Sha256Hex> {
  return digestCanonicalJson(
    JSON.parse(canonicalBrandKitV1(value)),
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: BRAND_KIT_V1 },
  );
}

/**
 * The evaluator port's view of a kit: values only, in brand-index order. Kept
 * separate from the kit itself because a spec references brand *slots*, and
 * only the kit knows what value a slot holds.
 */
export function brandKitFactsV1(kit: BrandKitV1): BrandKitFactsV1 {
  return Object.freeze({
    colors: Object.freeze(kit.colors.map((entry) => entry.hex)),
    fontFamilies: Object.freeze(kit.fonts.map((entry) => entry.family)),
  });
}

/**
 * Resolve a `DesignColorSourceV2` brand index. Null — never a fallback colour —
 * when the index does not resolve: a spec authored against a kit that has since
 * lost a slot is stale, and rendering it in some other colour would be a
 * silent repair of exactly the kind V2 exists to prevent.
 */
export function resolveBrandColorV1(kit: BrandKitV1, index: number): string | null {
  return Number.isSafeInteger(index) && index >= 0 && index < kit.colors.length
    ? kit.colors[index]!.hex : null;
}

/** The same rule for `DesignFontRefV2`. */
export function resolveBrandFontV1(kit: BrandKitV1, index: number): string | null {
  return Number.isSafeInteger(index) && index >= 0 && index < kit.fonts.length
    ? kit.fonts[index]!.family : null;
}

/**
 * The deterministic text form a council prompt carries. Indices are stated
 * explicitly because the index is what a model must name to use a colour, and
 * every number keeps its unit inline so the string survives being quoted out of
 * context.
 */
export function describeBrandKitV1(kit: BrandKitV1): string {
  const colors = kit.colors.map((entry, index) => `#${index} ${entry.slot}=${entry.hex}`).join(', ');
  const fonts = kit.fonts.map((entry, index) => `#${index} ${entry.slot}=${entry.family}`).join(', ');
  const type = kit.typeScale
    .map((step) => `${step.id} ${step.sizePm}pm/${step.lineHeightBp}bp w${step.weight} track ${step.trackingBp}bp`)
    .join(', ');
  const spacing = kit.spacingScale.map((step) => `${step.id}=${step.pm}pm`).join(', ');
  return [
    `brand kit "${kit.name}"`,
    `colors=[${colors}]`,
    `fonts=[${fonts || 'none'}]`,
    `typeScale=[${type || 'none'}]`,
    `spacing=[${spacing || 'none'}]`,
    `voice=[${kit.voice.join(', ') || 'none'}]`,
    `doNot=[${kit.doNot.join(', ') || 'none'}]`,
  ].join(' | ');
}
