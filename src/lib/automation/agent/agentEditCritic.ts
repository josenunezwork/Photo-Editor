import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import {
  ownValue,
  type AgentImageInspectionMetric,
  type AgentImageInspectionV1,
} from './agentImageInspectionProtocol';

/*
 * AX30 — deterministic local edit critics.
 *
 * Pure functions that read receipts the harness already holds — the ADR 0009
 * before/after numeric inspections and the ADR 0031 checkpoint-diff result —
 * and report whether the committed pixels moved in ways a reviewer usually
 * wants to glance at before deciding Keep or Undo. Everything here is
 * computed after the commit, on this device, from local numbers. Nothing is
 * sent anywhere and no budget of any kind is consumed.
 *
 * WHY THIS MODULE MAY READ HISTOGRAM BINS AND CHROMA PERCENTILES.
 * `agentOutcomeAssertion.ts` deliberately excludes histogram bins, clip
 * shares, and chroma percentiles from `AGENT_OUTCOME_METRICS`, with written
 * rationale: "they are diagnosis surfaces, not outcome targets." That
 * exclusion is about *outcome targets* — authority objects the model writes
 * before a mutation, which the harness then grades and which drive the
 * repair and auto-revert paths. A metric admitted there becomes something a
 * model can aim at, and bins and percentiles are gameable, shape-dependent
 * proxies. A critic verdict is the opposite object in every respect: it is
 * computed after the commit, by the harness, from local receipts; the model
 * never sees it, never writes it, and cannot aim at it; and it drives
 * nothing. It is precisely the *diagnosis surface* the exclusion's own
 * wording contemplates — not a loophole around it. This module therefore
 * reads those metrics, and must never widen `AGENT_OUTCOME_METRICS`, never
 * be constructible as an outcome assertion, and never be reachable from
 * `evaluateAgentOutcomeExpectationV1`.
 *
 * WHY A CRITIC VERDICT CARRIES NO AUTHORITY. An advisory verdict that could
 * keep or undo an edit on its own would delete a human decision point, and
 * the tree's written position is that deleting a human decision point is new
 * agent authority needing its own ADR. So: there is no blocking severity, no
 * callback of any kind in this API, and no consumer of this module may route
 * a report into the repair driver, the deferred-milestone path, or any
 * keep/undo path. The next round will want the critic to gate something; it
 * is one `if` away — this paragraph exists so the reason is found before the
 * `if` is written.
 *
 * WHAT A DETERMINISTIC CRITIC MEASURES — AND DOES NOT. Every critic below
 * measures whether pixels moved as claimed: clipping shares, gray-world
 * ratios, zone means, chroma coverage, histogram occupancy, mean ΔE00. None
 * of them measures the photograph itself, and no copy string here may imply
 * taste; `agentEditCritic.test.ts` holds a lexicon test over the emitted
 * copy.
 *
 * FAIL-CLOSED RULES. A null inspection puts every inspection-sourced critic
 * in `unverifiable`; an absent `mean-delta-e` (the pair is optional on the
 * receipt by contract) puts both perceptual critics in `unverifiable`; a
 * metric group missing from an inspection puts only its own critics in
 * `unverifiable`. Missing evidence is never a clean report, and no critic
 * ever throws — malformed input yields `unverifiable`, not an exception.
 */

export const AGENT_EDIT_CRITIC_V1 = 'agent-edit-critic-v1';

export const AGENT_EDIT_CRITIC_CODES_V1 = Object.freeze([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
  'white-balance-drifted',
  'perceptual-change-negligible',
  'perceptual-change-large',
  'zone-contrast-collapsed',
  'chroma-gamut-clipped',
  'tone-banding-suspected',
] as const);
export type AgentEditCriticCodeV1 = typeof AGENT_EDIT_CRITIC_CODES_V1[number];

/**
 * The inspection metric groups the critics read. A capture host unions these
 * with whatever the outcome expectation already requests, so the critics ride
 * the same single readback rather than adding one.
 */
export const AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1: readonly AgentImageInspectionMetric[] =
  Object.freeze([
    'clipping',
    'white-balance',
    'zone-stats',
    'saturation',
    'luminance-histogram',
  ]);

export interface AgentEditCriticFindingV1 {
  readonly code: AgentEditCriticCodeV1;
  /**
   * 'note' and 'caution' only. There is deliberately no blocking severity: a
   * caution marks a movement a reviewer usually wants to glance at; a note
   * states a magnitude with no direction of concern. Neither gates anything.
   */
  readonly severity: 'note' | 'caution';
  /** Basis points, the same resolution as every other measurement in this tree. */
  readonly magnitudeBp: number;
}

export interface AgentEditCriticReportV1 {
  readonly version: typeof AGENT_EDIT_CRITIC_V1;
  readonly findings: readonly AgentEditCriticFindingV1[];
  /** Critics whose evidence was absent or malformed. Fail-closed, never silently clean. */
  readonly unverifiable: readonly AgentEditCriticCodeV1[];
}

/** One critic's outcome: a finding, a clean pass, or absent evidence. */
export type AgentEditCriticOutcomeV1 =
  | Readonly<{ status: 'finding'; finding: AgentEditCriticFindingV1 }>
  | Readonly<{ status: 'clean' }>
  | Readonly<{ status: 'unverifiable' }>;

// 1% of coverage weight newly clipped is the smallest change worth a glance;
// the stride sampler is deterministic, so anything at or above it is real.
export const HIGHLIGHT_CLIPPING_TRIGGER_BP = 100;
// Same floor as highlights: 1% of coverage weight newly crushed to black.
export const SHADOW_CLIPPING_TRIGGER_BP = 100;
// 250 bp on the gray-world ratio axis (5,000 bp = balanced 1.0) is a 2.5%
// swing of the ratio scale on either axis — a visible cast on neutral content.
export const WHITE_BALANCE_DRIFT_TRIGGER_BP = 250;
// ΔE00 is carried as bp of 100 (1 bp = 0.01 ΔE00). Below 1.0 ΔE00 mean —
// under one just-noticeable difference — the edit's visible effect is tiny.
export const PERCEPTUAL_NEGLIGIBLE_CEILING_BP = 100;
// Above 10 ΔE00 mean the whole image reads as recoloured, worth stating.
export const PERCEPTUAL_LARGE_FLOOR_BP = 1000;
// A 1,000 bp drop in the highlight-zone-to-shadow-zone mean spread is a tenth
// of the luminance domain — tonal separation visibly flattening.
export const ZONE_CONTRAST_COLLAPSE_TRIGGER_BP = 1000;
// 1% of coverage weight newly pinned to a gamut edge while still chromatic.
export const CHROMA_GAMUT_CLIP_TRIGGER_BP = 100;
// Three newly empty interior bins (of the 14 between the endpoint bins) is
// past the one-to-two-bin jitter a strong tone move can cause honestly.
export const TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER = 3;
// Each of the 16 luminance-histogram bins spans 625 bp of the 0..10,000
// domain; banding magnitude is the newly emptied share of that domain.
const LUMINANCE_HISTOGRAM_BIN_SPAN_BP = 625;
/**
 * The tone-banding trigger in the bp domain the other seven thresholds use.
 *
 * Every other critic's trigger is directly comparable to the magnitude it
 * reports, so a presentation surface can say how far past its own trigger a
 * finding sits. This one is not: the trigger counts bins and the magnitude is
 * a bp span. The product of the two factors is exported here, beside them,
 * because the bin span is module-private and a consumer that multiplied its
 * own copy of either number would become a second source of truth for a
 * threshold this module owns. It changes no value, code, order, severity or
 * sentence — it names a product `criticToneBandingSuspectedV1` already
 * computes inline.
 */
export const TONE_BANDING_TRIGGER_BP =
  TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER * LUMINANCE_HISTOGRAM_BIN_SPAN_BP;

const CLEAN: AgentEditCriticOutcomeV1 = Object.freeze({ status: 'clean' } as const);
const UNVERIFIABLE: AgentEditCriticOutcomeV1 = Object.freeze({ status: 'unverifiable' } as const);

function finding(
  code: AgentEditCriticCodeV1,
  severity: 'note' | 'caution',
  magnitudeBp: number,
): AgentEditCriticOutcomeV1 {
  return Object.freeze({
    status: 'finding',
    finding: Object.freeze({ code, severity, magnitudeBp }),
  } as const);
}

function bpValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000
    ? value
    : null;
}

/** Reads one bounded bp scalar from an inspection metric group, or null. */
function inspectionBp(
  inspection: AgentImageInspectionV1 | null,
  group: string,
  field: string,
): number | null {
  if (!inspection) return null;
  return bpValue(ownValue(ownValue(ownValue(inspection, 'metrics'), group), field));
}

/**
 * The optional ΔE00 pair on the diff receipt, read fail-closed: an absent
 * `mean-delta-e` is null, never zero — the receipt contract makes the pair
 * an all-or-nothing extension, so absence means "not measured".
 */
function diffMeanDeltaEBp(diff: AgentCheckpointDiffResultV1 | null): number | null {
  if (!diff) return null;
  return bpValue(ownValue(ownValue(diff, 'metrics'), 'mean-delta-e'));
}

function clippingIntroduced(
  code: AgentEditCriticCodeV1,
  field: 'highlights' | 'shadows',
  triggerBp: number,
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  const beforeBp = inspectionBp(before, 'clipping', field);
  const afterBp = inspectionBp(after, 'clipping', field);
  if (beforeBp === null || afterBp === null) return UNVERIFIABLE;
  const introduced = afterBp - beforeBp;
  return introduced >= triggerBp ? finding(code, 'caution', introduced) : CLEAN;
}

export function criticHighlightClippingIntroducedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  return clippingIntroduced(
    'highlight-clipping-introduced', 'highlights', HIGHLIGHT_CLIPPING_TRIGGER_BP, before, after,
  );
}

export function criticShadowClippingIntroducedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  return clippingIntroduced(
    'shadow-clipping-introduced', 'shadows', SHADOW_CLIPPING_TRIGGER_BP, before, after,
  );
}

export function criticWhiteBalanceDriftedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  const beforeRed = inspectionBp(before, 'white-balance', 'redGreen');
  const beforeBlue = inspectionBp(before, 'white-balance', 'blueGreen');
  const afterRed = inspectionBp(after, 'white-balance', 'redGreen');
  const afterBlue = inspectionBp(after, 'white-balance', 'blueGreen');
  if (beforeRed === null || beforeBlue === null || afterRed === null || afterBlue === null) {
    return UNVERIFIABLE;
  }
  const drift = Math.max(Math.abs(afterRed - beforeRed), Math.abs(afterBlue - beforeBlue));
  return drift >= WHITE_BALANCE_DRIFT_TRIGGER_BP
    ? finding('white-balance-drifted', 'caution', drift)
    : CLEAN;
}

export function criticPerceptualChangeNegligibleV1(
  diff: AgentCheckpointDiffResultV1 | null,
): AgentEditCriticOutcomeV1 {
  const meanDeltaE = diffMeanDeltaEBp(diff);
  if (meanDeltaE === null) return UNVERIFIABLE;
  return meanDeltaE < PERCEPTUAL_NEGLIGIBLE_CEILING_BP
    ? finding('perceptual-change-negligible', 'note', meanDeltaE)
    : CLEAN;
}

export function criticPerceptualChangeLargeV1(
  diff: AgentCheckpointDiffResultV1 | null,
): AgentEditCriticOutcomeV1 {
  const meanDeltaE = diffMeanDeltaEBp(diff);
  if (meanDeltaE === null) return UNVERIFIABLE;
  return meanDeltaE > PERCEPTUAL_LARGE_FLOOR_BP
    ? finding('perceptual-change-large', 'note', meanDeltaE)
    : CLEAN;
}

export function criticZoneContrastCollapsedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  const beforeHighlights = inspectionBp(before, 'zone-stats', 'highlightsMean');
  const beforeShadows = inspectionBp(before, 'zone-stats', 'shadowsMean');
  const afterHighlights = inspectionBp(after, 'zone-stats', 'highlightsMean');
  const afterShadows = inspectionBp(after, 'zone-stats', 'shadowsMean');
  if (beforeHighlights === null || beforeShadows === null
    || afterHighlights === null || afterShadows === null) {
    return UNVERIFIABLE;
  }
  const collapse = (beforeHighlights - beforeShadows) - (afterHighlights - afterShadows);
  return collapse >= ZONE_CONTRAST_COLLAPSE_TRIGGER_BP
    ? finding('zone-contrast-collapsed', 'caution', collapse)
    : CLEAN;
}

export function criticChromaGamutClippedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  const beforeBp = inspectionBp(before, 'saturation', 'gamutClipped');
  const afterBp = inspectionBp(after, 'saturation', 'gamutClipped');
  if (beforeBp === null || afterBp === null) return UNVERIFIABLE;
  const introduced = afterBp - beforeBp;
  return introduced >= CHROMA_GAMUT_CLIP_TRIGGER_BP
    ? finding('chroma-gamut-clipped', 'caution', introduced)
    : CLEAN;
}

/** Counts the empty bins among the 14 interior luminance-histogram bins. */
function emptyInteriorBins(inspection: AgentImageInspectionV1 | null): number | null {
  let empty = 0;
  for (let bin = 1; bin <= 14; bin += 1) {
    const share = inspectionBp(
      inspection, 'luminance-histogram', `bin${String(bin).padStart(2, '0')}`,
    );
    if (share === null) return null;
    if (share === 0) empty += 1;
  }
  return empty;
}

export function criticToneBandingSuspectedV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
): AgentEditCriticOutcomeV1 {
  const beforeEmpty = emptyInteriorBins(before);
  const afterEmpty = emptyInteriorBins(after);
  if (beforeEmpty === null || afterEmpty === null) return UNVERIFIABLE;
  const newlyEmpty = afterEmpty - beforeEmpty;
  if (newlyEmpty < TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER) return CLEAN;
  const magnitudeBp = Math.min(10_000, newlyEmpty * LUMINANCE_HISTOGRAM_BIN_SPAN_BP);
  return finding('tone-banding-suspected', 'caution', magnitudeBp);
}

type AgentEditCriticEvaluatorV1 = (
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
  diff: AgentCheckpointDiffResultV1 | null,
) => AgentEditCriticOutcomeV1;

const CRITICS_V1: Readonly<Record<AgentEditCriticCodeV1, AgentEditCriticEvaluatorV1>> =
  Object.freeze({
    'highlight-clipping-introduced': (before, after) =>
      criticHighlightClippingIntroducedV1(before, after),
    'shadow-clipping-introduced': (before, after) =>
      criticShadowClippingIntroducedV1(before, after),
    'white-balance-drifted': (before, after) => criticWhiteBalanceDriftedV1(before, after),
    'perceptual-change-negligible': (_before, _after, diff) =>
      criticPerceptualChangeNegligibleV1(diff),
    'perceptual-change-large': (_before, _after, diff) => criticPerceptualChangeLargeV1(diff),
    'zone-contrast-collapsed': (before, after) => criticZoneContrastCollapsedV1(before, after),
    'chroma-gamut-clipped': (before, after) => criticChromaGamutClippedV1(before, after),
    'tone-banding-suspected': (before, after) => criticToneBandingSuspectedV1(before, after),
  });

/**
 * Runs every critic in declared order over the local receipts. Pure and
 * total: null or malformed evidence lands the affected critics in
 * `unverifiable`, and nothing here can throw.
 */
export function evaluateAgentEditCriticsV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
  diff: AgentCheckpointDiffResultV1 | null,
): AgentEditCriticReportV1 {
  const findings: AgentEditCriticFindingV1[] = [];
  const unverifiable: AgentEditCriticCodeV1[] = [];
  for (const code of AGENT_EDIT_CRITIC_CODES_V1) {
    let outcome: AgentEditCriticOutcomeV1;
    try {
      outcome = CRITICS_V1[code](before, after, diff);
    } catch {
      outcome = UNVERIFIABLE;
    }
    if (outcome.status === 'finding') findings.push(outcome.finding);
    else if (outcome.status === 'unverifiable') unverifiable.push(code);
  }
  return Object.freeze({
    version: AGENT_EDIT_CRITIC_V1,
    findings: Object.freeze(findings),
    unverifiable: Object.freeze(unverifiable),
  });
}

/**
 * The standing scope line a rendering surface must carry beside any critic
 * output. Measurement voice only — the lexicon test in the sibling test file
 * holds every string below to it.
 */
export const AGENT_EDIT_CRITIC_SCOPE_LINE_V1 =
  'These checks measure whether the pixels moved as the run claimed. They do not measure the photograph.';

/** Basis points of coverage or scale, spoken as a percentage for humans. */
function percentCopy(magnitudeBp: number): string {
  return `${(magnitudeBp / 100).toFixed(1)}%`;
}

/** Basis points of ΔE00 = 100, spoken in ΔE00 units for humans. */
function deltaECopy(magnitudeBp: number): string {
  return (magnitudeBp / 100).toFixed(2);
}

/**
 * One observation with a number per finding. System voice, measurement only;
 * severity and raw bp belong in `data-*` attributes, not in the sentence.
 */
export function describeAgentEditCriticFindingV1(finding: AgentEditCriticFindingV1): string {
  switch (finding.code) {
    case 'highlight-clipping-introduced':
      return `Highlight clipping increased ${percentCopy(finding.magnitudeBp)}.`;
    case 'shadow-clipping-introduced':
      return `Shadow clipping increased ${percentCopy(finding.magnitudeBp)}.`;
    case 'white-balance-drifted':
      return `The gray-world white-balance ratio moved ${percentCopy(finding.magnitudeBp)} of its scale.`;
    case 'perceptual-change-negligible':
      return `Mean perceptual change measured ${deltaECopy(finding.magnitudeBp)} ΔE00, below one just-noticeable difference.`;
    case 'perceptual-change-large':
      return `Mean perceptual change measured ${deltaECopy(finding.magnitudeBp)} ΔE00 across the image.`;
    case 'zone-contrast-collapsed':
      return `The highlight-to-shadow zone spread narrowed ${percentCopy(finding.magnitudeBp)}.`;
    case 'chroma-gamut-clipped':
      return `Chromatic pixels pinned at a gamut edge increased ${percentCopy(finding.magnitudeBp)}.`;
    case 'tone-banding-suspected':
      return `Newly empty tone-histogram bins now span ${percentCopy(finding.magnitudeBp)} of the luminance range.`;
    default: {
      const exhaustive: never = finding.code;
      return exhaustive;
    }
  }
}

/** An `unverifiable` critic is stated, never hidden. */
export function describeAgentEditCriticUnverifiableV1(code: AgentEditCriticCodeV1): string {
  switch (code) {
    case 'highlight-clipping-introduced':
      return 'Highlight clipping: not measured (no before/after inspection).';
    case 'shadow-clipping-introduced':
      return 'Shadow clipping: not measured (no before/after inspection).';
    case 'white-balance-drifted':
      return 'White-balance drift: not measured (no before/after inspection).';
    case 'perceptual-change-negligible':
    case 'perceptual-change-large':
      return 'Perceptual change: not measured (no ΔE receipt).';
    case 'zone-contrast-collapsed':
      return 'Zone contrast: not measured (no before/after inspection).';
    case 'chroma-gamut-clipped':
      return 'Gamut clipping: not measured (no before/after inspection).';
    case 'tone-banding-suspected':
      return 'Tone histogram: not measured (no before/after inspection).';
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}
