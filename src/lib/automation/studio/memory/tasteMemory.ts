/**
 * Taste memory (DT4 of the Designer Team program, ADR 0042).
 *
 * The Studio forgets every choice the moment a session ends, so the third brief
 * of an evening is served exactly as naively as the first. This module records
 * what was chosen over what, and summarises a history into **closed preference
 * facts** a council prompt can carry ("prefers high-contrast type"; "rejected
 * centred layouts 4 of 5").
 *
 * The hard rules, from ADR 0042:
 *
 * - **Never free text about the person.** No note, no summary sentence, no
 *   inferred trait. Only closed ids with counts.
 * - **Never a design value.** The memory records WHICH BOUNDED OPTION WON, not
 *   a colour, a size, or a coordinate. It cannot become a value channel because
 *   it has no field a value could sit in.
 * - **Never model-writable.** Attributes are projected here, from a parsed
 *   specification and harness-computed findings. A provider cannot write a
 *   preference any more than it can write a finding.
 *
 * The attribute projection is the part the recorded shape implies but does not
 * state: "rejected centred layouts 4 of 5" cannot be derived from two digests.
 * So both specifications are projected into a closed vocabulary at record time,
 * and the summariser counts ids rather than inspecting designs.
 *
 * It extends `project/memory`'s ranking precedent rather than replacing it:
 * same retention window, same expiry re-checked on parse, same
 * closed-classification-only inputs, same deterministic tie-breaks, same
 * digest-recomputed-on-verify integrity. It does not share that store, because
 * `OutcomeExemplarV1` is Agent-Run-shaped end to end — `taskPack`,
 * `assetClass`, `capabilityId`, `mutationBand` — and none of those describe a
 * design choice.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import {
  DESIGN_LAYOUT_UNITS_V2,
  DESIGN_SYSTEM_COLORS_V2,
  type DesignCandidateSpecV2,
  type DesignFontCatalogIdV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DESIGN_FINDING_SEVERITIES_V1,
  DESIGN_METRIC_IDS_V1,
  type DesignFindingSeverityV1,
  type DesignFindingV1,
  type DesignMetricIdV1,
} from '@/lib/automation/studio/evaluators/evaluatorPort';

export const STUDIO_TASTE_V1 = 'studio-taste-v1' as const;

/** Ninety days, matching `project/memory`'s outcome exemplars exactly. */
export const TASTE_MEMORY_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

export const TASTE_MEMORY_BUDGETS_V1 = Object.freeze({
  maxFindings: 16,
  maxObservedFindings: 1_024,
  maxEvents: 128,
  maxFacts: 6,
  /** Below this many events an attribute is an anecdote, not a preference. */
  minEvidence: 3,
  /** The dominant side must hold at least 60 % of the evidence (3 of 5). */
  marginNumerator: 3,
  marginDenominator: 5,
  /** Evidence past this count stops adding rank weight. */
  maxFactWeight: 8,
});

export type TasteAttributeIdV1 =
  | 'brand-palette-only'
  | 'centred-headline'
  | 'dark-ground'
  | 'dense-composition'
  | 'full-bleed-image'
  | 'gradient-fill'
  | 'grid-declared'
  | 'high-text-contrast'
  | 'high-type-size-contrast'
  | 'left-aligned-headline'
  | 'light-ground'
  | 'low-text-contrast'
  | 'low-type-size-contrast'
  | 'no-ground'
  | 'no-image'
  | 'reference-derived-colour'
  | 'serif-display'
  | 'sans-display'
  | 'sparse-composition';

const ATTRIBUTE_IDS = [
  'brand-palette-only', 'centred-headline', 'dark-ground', 'dense-composition',
  'full-bleed-image', 'gradient-fill', 'grid-declared', 'high-text-contrast',
  'high-type-size-contrast', 'left-aligned-headline', 'light-ground', 'low-text-contrast',
  'low-type-size-contrast', 'no-ground', 'no-image', 'reference-derived-colour',
  'serif-display', 'sans-display', 'sparse-composition',
] as const;

export const TASTE_ATTRIBUTE_IDS_V1: readonly TasteAttributeIdV1[] = Object.freeze([...ATTRIBUTE_IDS]);

/**
 * System-authored labels. A preference fact is rendered through this frozen
 * table and never through a sentence assembled at run time, so the text a model
 * receives is reviewable in the diff that introduced it.
 */
export const TASTE_ATTRIBUTE_LABELS_V1: Readonly<Record<TasteAttributeIdV1, string>> = Object.freeze({
  'brand-palette-only': 'palettes drawn only from the brand kit',
  'centred-headline': 'centred headlines',
  'dark-ground': 'dark backgrounds',
  'dense-composition': 'dense compositions',
  'full-bleed-image': 'full-bleed imagery',
  'gradient-fill': 'gradient fills',
  'grid-declared': 'layouts on a declared grid',
  'high-text-contrast': 'high-contrast text',
  'high-type-size-contrast': 'high-contrast type scales',
  'left-aligned-headline': 'left-aligned headlines',
  'light-ground': 'light backgrounds',
  'low-text-contrast': 'low-contrast text',
  'low-type-size-contrast': 'flat type scales',
  'no-ground': 'compositions with no background fill',
  'no-image': 'type-only compositions',
  'reference-derived-colour': 'colours taken from a reference image',
  'serif-display': 'serif display type',
  'sans-display': 'sans display type',
  'sparse-composition': 'sparse compositions',
});

/** Every catalog family classified once, exhaustively, so no id can drift. */
const FONT_CLASS_V1: Readonly<Record<DesignFontCatalogIdV2, 'serif' | 'sans' | 'mono'>> = Object.freeze({
  inter: 'sans', 'system-ui': 'sans', arial: 'sans', 'helvetica-neue': 'sans',
  verdana: 'sans', trebuchet: 'sans', impact: 'sans', 'arial-black': 'sans',
  georgia: 'serif', times: 'serif', palatino: 'serif', garamond: 'serif',
  'jetbrains-mono': 'mono', 'system-mono': 'mono', 'courier-new': 'mono',
});

export interface TasteFindingSnapshotV1 {
  readonly metric: DesignMetricIdV1;
  readonly severity: DesignFindingSeverityV1;
  readonly observedBp: number;
}

export interface TasteEventV1 {
  readonly version: typeof STUDIO_TASTE_V1;
  readonly kind: 'studio-taste-event';
  readonly eventDigest: Sha256Hex;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly briefDigest: Sha256Hex;
  readonly chosenSpecDigest: Sha256Hex;
  readonly rejectedSpecDigest: Sha256Hex;
  readonly chosenAttributes: readonly TasteAttributeIdV1[];
  readonly rejectedAttributes: readonly TasteAttributeIdV1[];
  /** The chosen candidate's findings, most severe first, bounded. */
  readonly findingsSnapshot: readonly TasteFindingSnapshotV1[];
  /**
   * How many findings the chosen candidate actually had. Stored because the
   * snapshot is bounded: without it, a truncated snapshot would look like a
   * complete one, and "no blocker recorded" would read as "no blocker".
   */
  readonly findingsObserved: number;
}

export interface TasteSideDraftV1 {
  readonly specDigest: Sha256Hex;
  readonly attributes: readonly TasteAttributeIdV1[];
  readonly findings: readonly DesignFindingV1[];
}

export interface TasteEventDraftV1 {
  readonly briefDigest: Sha256Hex;
  readonly chosen: TasteSideDraftV1;
  readonly rejected: TasteSideDraftV1;
}

export type TasteDispositionV1 = 'prefers' | 'rejects';

export interface TastePreferenceFactV1 {
  readonly attribute: TasteAttributeIdV1;
  readonly disposition: TasteDispositionV1;
  readonly chosenCount: number;
  readonly rejectedCount: number;
  readonly sampleCount: number;
}

export interface TasteRankedSpecV1 {
  readonly specDigest: Sha256Hex;
  readonly score: number;
}

const DIGEST = /^[a-f0-9]{64}$/u;
const SEVERITY_RANK: Readonly<Record<DesignFindingSeverityV1, number>> = Object.freeze({
  blocker: 0, concern: 1, advisory: 2, pass: 3,
});

function digestValue(value: unknown): value is Sha256Hex {
  return typeof value === 'string' && DIGEST.test(value);
}
function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

function attributeRank(id: TasteAttributeIdV1): number { return ATTRIBUTE_IDS.indexOf(id); }
function metricRank(id: DesignMetricIdV1): number { return DESIGN_METRIC_IDS_V1.indexOf(id); }

/** Relative luminance of a shipped system colour, for the ground classifier. */
function systemLuminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/**
 * Project a specification and its measured findings into the closed attribute
 * vocabulary.
 *
 * Only facts that are *structurally* legible are emitted. A background token
 * that resolves to a brand slot has no known lightness here — the kit is not an
 * input — so no ground attribute is emitted at all rather than a guessed one.
 * Silence is the honest output for an unknown, and the summariser treats an
 * absent attribute as no evidence rather than as evidence against.
 */
export function projectTasteAttributesV1(
  spec: DesignCandidateSpecV2,
  findings: readonly DesignFindingV1[] = [],
): readonly TasteAttributeIdV1[] {
  const attributes = new Set<TasteAttributeIdV1>();

  const headline = spec.elements.find((element) => element.kind === 'text' && element.role === 'headline');
  if (headline?.kind === 'text') {
    if (headline.align === 'center') attributes.add('centred-headline');
    if (headline.align === 'left') attributes.add('left-aligned-headline');
  }

  const sizes = spec.typeScale.steps.map((step) => step.sizePm);
  const ratio = Math.max(...sizes) / Math.min(...sizes);
  if (ratio >= 3) attributes.add('high-type-size-contrast');
  if (ratio <= 1.5) attributes.add('low-type-size-contrast');

  const background = spec.background;
  if (background.kind === 'none') attributes.add('no-ground');
  else {
    const ground = spec.palette.tokens.find((token) => token.id === background.token);
    if (ground?.from.source === 'system') {
      const luminance = systemLuminance(DESIGN_SYSTEM_COLORS_V2[ground.from.id]);
      attributes.add(luminance < 0.2 ? 'dark-ground' : 'light-ground');
    }
  }

  const images = spec.elements.filter((element) => element.kind === 'image');
  if (images.length === 0) attributes.add('no-image');
  if (images.some((element) => element.frame.x === 0 && element.frame.y === 0
    && element.frame.width === DESIGN_LAYOUT_UNITS_V2 && element.frame.height === DESIGN_LAYOUT_UNITS_V2)) {
    attributes.add('full-bleed-image');
  }
  if (spec.elements.some((element) => element.kind === 'shape' && element.fill.kind !== 'solid')) {
    attributes.add('gradient-fill');
  }
  if (spec.grid) attributes.add('grid-declared');

  if (spec.palette.tokens.every((token) => token.from.source === 'brand')) attributes.add('brand-palette-only');
  if (spec.palette.tokens.some((token) => token.from.source === 'reference')) attributes.add('reference-derived-colour');

  const display = spec.typeScale.steps.find((step) => step.id === 'display')
    ?? spec.typeScale.steps.find((step) => step.id === 'headline');
  if (display?.font.source === 'catalog') {
    const family = FONT_CLASS_V1[display.font.id];
    if (family === 'serif') attributes.add('serif-display');
    if (family === 'sans') attributes.add('sans-display');
  }

  if (spec.elements.length >= 12) attributes.add('dense-composition');
  if (spec.elements.length <= 5) attributes.add('sparse-composition');

  const contrast = findings
    .filter((finding) => finding.metric === 'wcag-contrast-ratio')
    .map((finding) => finding.observedBp);
  if (contrast.length > 0) {
    const worst = Math.min(...contrast);
    if (worst >= 700) attributes.add('high-text-contrast');
    if (worst < 450) attributes.add('low-text-contrast');
  }

  return Object.freeze(ATTRIBUTE_IDS.filter((id) => attributes.has(id)));
}

/**
 * Reduce a findings list to the bounded snapshot. Most severe first, so a
 * truncated snapshot loses the least important evidence rather than an
 * arbitrary tail; the full count travels beside it so nothing is silent.
 */
function snapshotOf(findings: readonly DesignFindingV1[]): readonly TasteFindingSnapshotV1[] {
  return Object.freeze([...findings]
    .map((finding) => frozen({ metric: finding.metric, severity: finding.severity, observedBp: finding.observedBp }))
    .sort((left, right) => SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity]
      || metricRank(left.metric) - metricRank(right.metric)
      || left.observedBp - right.observedBp)
    .slice(0, TASTE_MEMORY_BUDGETS_V1.maxFindings));
}

/** Canonical order, no repeats, nothing outside the vocabulary — or nothing. */
function canonicalAttributes(values: readonly TasteAttributeIdV1[]): readonly TasteAttributeIdV1[] | null {
  const seen = new Set<TasteAttributeIdV1>();
  for (const value of values) {
    if (!(ATTRIBUTE_IDS as readonly string[]).includes(value) || seen.has(value)) return null;
    seen.add(value);
  }
  return Object.freeze(ATTRIBUTE_IDS.filter((id) => seen.has(id)));
}

async function digestEventParts(parts: Omit<TasteEventV1, 'eventDigest'>): Promise<Sha256Hex> {
  return digestCanonicalJson(parts, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_TASTE_V1 });
}

/**
 * Record one pairwise choice. Refused — never partially recorded — when the two
 * sides name the same specification: a choice of a thing over itself carries no
 * preference, and counting it would inflate every attribute it shares.
 */
export async function createTasteEventV1(
  draft: TasteEventDraftV1,
  now = Date.now(),
): Promise<TasteEventV1 | null> {
  if (!digestValue(draft.briefDigest) || !digestValue(draft.chosen.specDigest) || !digestValue(draft.rejected.specDigest)) return null;
  if (draft.chosen.specDigest === draft.rejected.specDigest) return null;
  if (!integer(now, 0, Number.MAX_SAFE_INTEGER)) return null;
  const expiresAt = now + TASTE_MEMORY_RETENTION_MS;
  if (!Number.isSafeInteger(expiresAt)) return null;
  if (draft.chosen.findings.length > TASTE_MEMORY_BUDGETS_V1.maxObservedFindings) return null;
  // Refused rather than filtered: an unknown or repeated attribute means the
  // caller projected with a different vocabulary, and quietly dropping it would
  // record a choice that was never made.
  const chosenAttributes = canonicalAttributes(draft.chosen.attributes);
  const rejectedAttributes = canonicalAttributes(draft.rejected.attributes);
  if (!chosenAttributes || !rejectedAttributes) return null;

  const parts: Omit<TasteEventV1, 'eventDigest'> = frozen({
    version: STUDIO_TASTE_V1,
    kind: 'studio-taste-event' as const,
    createdAt: now,
    expiresAt,
    briefDigest: draft.briefDigest,
    chosenSpecDigest: draft.chosen.specDigest,
    rejectedSpecDigest: draft.rejected.specDigest,
    chosenAttributes,
    rejectedAttributes,
    findingsSnapshot: snapshotOf(draft.chosen.findings),
    findingsObserved: draft.chosen.findings.length,
  });
  try {
    return frozen({ ...parts, eventDigest: await digestEventParts(parts) });
  } catch {
    return null;
  }
}

function attributeList(value: unknown): readonly TasteAttributeIdV1[] | null {
  const values = readDenseDataArray(value, ATTRIBUTE_IDS.length);
  if (!values) return null;
  const entries: TasteAttributeIdV1[] = [];
  let previous = -1;
  for (let index = 0; index < values.length; index += 1) {
    const entry = values[index];
    if (typeof entry !== 'string' || !(ATTRIBUTE_IDS as readonly string[]).includes(entry)) return null;
    const rank = attributeRank(entry as TasteAttributeIdV1);
    // Canonical order with no repeats: one choice has exactly one digest.
    if (rank <= previous) return null;
    previous = rank;
    entries.push(entry as TasteAttributeIdV1);
  }
  return Object.freeze(entries);
}

function snapshotList(value: unknown): readonly TasteFindingSnapshotV1[] | null {
  const values = readDenseDataArray(value, TASTE_MEMORY_BUDGETS_V1.maxFindings);
  if (!values) return null;
  const entries: TasteFindingSnapshotV1[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const r = readExactDataRecord(values[index], { required: ['metric', 'severity', 'observedBp'] });
    if (!r || typeof r.metric !== 'string' || !(DESIGN_METRIC_IDS_V1 as readonly string[]).includes(r.metric)) return null;
    if (typeof r.severity !== 'string' || !(DESIGN_FINDING_SEVERITIES_V1 as readonly string[]).includes(r.severity)) return null;
    if (!integer(r.observedBp, -1_000_000, 1_000_000)) return null;
    const entry = frozen({
      metric: r.metric as DesignMetricIdV1,
      severity: r.severity as DesignFindingSeverityV1,
      observedBp: r.observedBp,
    });
    const previous = entries[entries.length - 1];
    if (previous) {
      const order = SEVERITY_RANK[previous.severity] - SEVERITY_RANK[entry.severity]
        || metricRank(previous.metric) - metricRank(entry.metric)
        || previous.observedBp - entry.observedBp;
      // Stored order is part of the digest, so an unsorted snapshot is a
      // different artifact wearing this one's shape.
      if (order > 0) return null;
    }
    entries.push(entry);
  }
  return Object.freeze(entries);
}

export function parseTasteEventV1(value: unknown): TasteEventV1 | null {
  const r = readExactDataRecord(value, {
    required: ['version', 'kind', 'eventDigest', 'createdAt', 'expiresAt', 'briefDigest',
      'chosenSpecDigest', 'rejectedSpecDigest', 'chosenAttributes', 'rejectedAttributes',
      'findingsSnapshot', 'findingsObserved'],
  });
  if (!r || r.version !== STUDIO_TASTE_V1 || r.kind !== 'studio-taste-event') return null;
  if (!digestValue(r.eventDigest) || !digestValue(r.briefDigest)
    || !digestValue(r.chosenSpecDigest) || !digestValue(r.rejectedSpecDigest)) return null;
  if (r.chosenSpecDigest === r.rejectedSpecDigest) return null;
  if (!integer(r.createdAt, 0, Number.MAX_SAFE_INTEGER) || !integer(r.expiresAt, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (r.expiresAt !== r.createdAt + TASTE_MEMORY_RETENTION_MS) return null;
  if (!integer(r.findingsObserved, 0, TASTE_MEMORY_BUDGETS_V1.maxObservedFindings)) return null;
  const chosenAttributes = attributeList(r.chosenAttributes);
  const rejectedAttributes = attributeList(r.rejectedAttributes);
  const findingsSnapshot = snapshotList(r.findingsSnapshot);
  if (!chosenAttributes || !rejectedAttributes || !findingsSnapshot) return null;
  // A snapshot longer than the count it claims to sample is incoherent.
  if (findingsSnapshot.length > r.findingsObserved) return null;
  return frozen({
    version: STUDIO_TASTE_V1, kind: 'studio-taste-event' as const, eventDigest: r.eventDigest,
    createdAt: r.createdAt, expiresAt: r.expiresAt, briefDigest: r.briefDigest,
    chosenSpecDigest: r.chosenSpecDigest, rejectedSpecDigest: r.rejectedSpecDigest,
    chosenAttributes, rejectedAttributes, findingsSnapshot, findingsObserved: r.findingsObserved,
  });
}

/** Re-derives the digest, as `verifyOutcomeExemplarV1` does for its exemplars. */
export async function verifyTasteEventV1(value: unknown): Promise<TasteEventV1 | null> {
  const parsed = parseTasteEventV1(value);
  if (!parsed) return null;
  const { eventDigest, ...parts } = parsed;
  try {
    return await digestEventParts(parts) === eventDigest ? parsed : null;
  } catch {
    return null;
  }
}

export function canonicalTasteEventV1(value: unknown): string {
  const parsed = parseTasteEventV1(value);
  if (!parsed) throw new TypeError('Invalid Studio taste event.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}

/**
 * Summarise a history into closed preference facts.
 *
 * Three bounds keep this from manufacturing a personality out of noise: an
 * attribute needs `minEvidence` events before it can be a preference at all, the
 * dominant side needs a stated margin, and an exact tie never emits. Expired
 * events are dropped exactly as the outcome-exemplar ranking drops them, so a
 * preference decays if it stops being exercised.
 */
export function summariseTastePreferencesV1(
  events: readonly TasteEventV1[],
  now = Date.now(),
): readonly TastePreferenceFactV1[] {
  if (!Number.isSafeInteger(now) || now < 0) return Object.freeze([]);
  const live = [...events]
    .filter((event) => event.expiresAt > now)
    .sort((left, right) => right.createdAt - left.createdAt
      || left.eventDigest.localeCompare(right.eventDigest))
    .slice(0, TASTE_MEMORY_BUDGETS_V1.maxEvents);

  const facts: TastePreferenceFactV1[] = [];
  for (const attribute of ATTRIBUTE_IDS) {
    let chosenCount = 0;
    let rejectedCount = 0;
    for (const event of live) {
      if (event.chosenAttributes.includes(attribute)) chosenCount += 1;
      if (event.rejectedAttributes.includes(attribute)) rejectedCount += 1;
    }
    const sampleCount = chosenCount + rejectedCount;
    if (sampleCount < TASTE_MEMORY_BUDGETS_V1.minEvidence || chosenCount === rejectedCount) continue;
    const dominant = Math.max(chosenCount, rejectedCount);
    if (dominant * TASTE_MEMORY_BUDGETS_V1.marginDenominator
      < sampleCount * TASTE_MEMORY_BUDGETS_V1.marginNumerator) continue;
    facts.push(frozen({
      attribute,
      disposition: (chosenCount > rejectedCount ? 'prefers' : 'rejects') as TasteDispositionV1,
      chosenCount,
      rejectedCount,
      sampleCount,
    }));
  }
  facts.sort((left, right) => right.sampleCount - left.sampleCount
    || Math.abs(right.chosenCount - right.rejectedCount) - Math.abs(left.chosenCount - left.rejectedCount)
    || attributeRank(left.attribute) - attributeRank(right.attribute));
  return Object.freeze(facts.slice(0, TASTE_MEMORY_BUDGETS_V1.maxFacts));
}

/**
 * Re-order candidate directions by the preference facts. Weight is the evidence
 * behind a fact, capped, so one strongly-held preference cannot be outvoted by
 * a stack of barely-supported ones and a long history cannot dominate outright.
 * Ties break on digest, never on order of arrival.
 */
export function rankSpecsByTasteV1(
  candidates: readonly { readonly specDigest: Sha256Hex; readonly attributes: readonly TasteAttributeIdV1[] }[],
  facts: readonly TastePreferenceFactV1[],
): readonly TasteRankedSpecV1[] {
  const ranked = candidates.map((candidate) => {
    let score = 0;
    for (const fact of facts) {
      if (!candidate.attributes.includes(fact.attribute)) continue;
      const weight = Math.min(fact.sampleCount, TASTE_MEMORY_BUDGETS_V1.maxFactWeight);
      score += fact.disposition === 'prefers' ? weight : -weight;
    }
    return frozen({ specDigest: candidate.specDigest, score });
  });
  ranked.sort((left, right) => right.score - left.score || left.specDigest.localeCompare(right.specDigest));
  return Object.freeze(ranked);
}

/**
 * The deterministic text a council prompt carries. Every clause comes from the
 * frozen label table with a count attached, so the prompt states evidence
 * rather than asserting a trait.
 */
export function describeTastePreferenceFactsV1(facts: readonly TastePreferenceFactV1[]): string {
  if (facts.length === 0) return 'no recorded preferences';
  return facts
    .map((fact) => {
      const dominant = fact.disposition === 'prefers' ? fact.chosenCount : fact.rejectedCount;
      return `${fact.disposition} ${TASTE_ATTRIBUTE_LABELS_V1[fact.attribute]} (${dominant} of ${fact.sampleCount})`;
    })
    .join('; ');
}
