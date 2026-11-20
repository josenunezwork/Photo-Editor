import type { GeneralImageCandidate, GeneralImageDeliveryGateResult, GeneralImageInspectionRect, GeneralImagePixels, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import type { GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';

/**
 * Always-deliver selection. When a task stops before an accepted or minor-only result, the controller still hands over the best
 * candidate that shows no obvious failure: hard checks passed, every verified fact held, the injected gate (product identity and
 * lettering drift) passed, and no visible new artifact (an introduced critical or major finding). Pure and deterministic: the same
 * candidates in any order give the same pick. The runner and the offline replay import this module, so it stays free of controller state.
 */

/** Stop causes a best-effort delivery names; the controller maps its terminal points onto these. */
export type GeneralImageBestEffortCause = 'uncertain-stopped' | 'stalled-no-progress' | 'deadline' | 'budget' | 'repair-limit' | 'model-call-limit' | 'model-allowance' | 'inspection-limit' | 'planner-complete' | 'provider-unavailable' | 'variants-partial';
/** Summary copy for a best-effort delivery, one line per stop cause; the runner and summarize mirror these strings byte for byte. */
export const GENERAL_IMAGE_BEST_EFFORT_COPY: Readonly<Record<GeneralImageBestEffortCause, string>> = Object.freeze({
  'uncertain-stopped': 'Best effort: the critic could not reach a verdict, so the best result that passed the host checks is delivered without an accepted review.',
  'stalled-no-progress': 'Stopped early after consecutive revise rounds made no measurable progress.',
  deadline: 'Best effort: little task time remains, so the best result that passed the host checks is delivered without an accepted review.',
  budget: 'Best effort: the task model-call budget is nearly spent, so the best result that passed the host checks is delivered without an accepted review.',
  'repair-limit': 'Best effort: the repair-route call limit was reached, so the best result that passed the host checks is delivered without an accepted review.',
  'model-call-limit': 'Best effort: the task model-call limit was reached, so the best result that passed the host checks is delivered without an accepted review.',
  'model-allowance': 'Best effort: the model cost allowance ran out, so the best result that passed the host checks is delivered without an accepted review.',
  'inspection-limit': 'Best effort: the close-up allowance ran out, so the best result that passed the host checks is delivered without an accepted review.',
  'planner-complete': 'Best effort: the planner ended the task before an accepted result, so the best result that passed the host checks is delivered without an accepted review.',
  'provider-unavailable': 'Best effort: the worker or a model provider became unavailable, so the best result that passed the host checks is delivered without an accepted review.',
  'variants-partial': 'Best effort: no rendering in the batch was accepted, so the best result that passed the host checks is delivered without an accepted review.',
});

/** The gate result recorded when no gate is configured. */
export const GENERAL_IMAGE_DELIVERY_NO_GATE: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured: Object.freeze([]) });
/** A gate that throws or rejects fails the candidate; it never passes one. */
export const generalImageDeliveryGateError = (error: unknown): GeneralImageDeliveryGateResult => Object.freeze({ pass: false, failures: Object.freeze([`gate-error: ${error instanceof Error ? error.message : String(error)}`]), measured: Object.freeze([]) });

/** Lexicographic key; smaller is better. */
export type GeneralImageDeliveryRank = readonly number[];
/** A gate is either a result already measured or a synchronous check; a throw counts as a fail. */
export type GeneralImageDeliveryGate = GeneralImageDeliveryGateResult | ((candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult);

const openFindings = (candidate: GeneralImageCandidate): readonly GeneralImageQualityFinding[] =>
  candidate.qualityEvidence?.findings.filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none') ?? [];
const severe = (finding: GeneralImageQualityFinding) => finding.severity === 'critical' || finding.severity === 'major';

const LOCAL_EDGE_OR_RIM_TEXT_RE = /\b(?:rim|rims|border|borders|edge|edges|fringe|fringes|halo|halos|outline|outlines|seam|seams|perimeter|bezel|inset|frame)\b/i;
const GLOBAL_PATTERN_OR_DAMAGE_TEXT_RE = /\b(?:streak|streaks|haze|milky|fog|band|bands|banding|stripe|stripes|diagonal|repeated|repetitive|smear|blur|distort|missing|corrupt|warped|invented|hallucinat|deleted|removed\s+object|person|face|hardware|keypad|handle|lock)\b/i;

/** True when a non-critical finding describes only a local rim, border, or edge issue rather than global streaks or structural damage. */
export function isLocalEdgeOrRimFinding(finding: GeneralImageQualityFinding): boolean {
  if (finding.severity === 'critical') return false;
  const text = `${finding.candidateObservation} ${finding.sourceObservation}`;
  if (GLOBAL_PATTERN_OR_DAMAGE_TEXT_RE.test(text)) return false;
  if (finding.category === 'matte-edge') return true;
  if (finding.suggestedIntervention === 'local-compositing' && LOCAL_EDGE_OR_RIM_TEXT_RE.test(text)) return true;
  return (finding.category === 'lighting' || finding.category === 'contact' || finding.category === 'other')
    && LOCAL_EDGE_OR_RIM_TEXT_RE.test(text);
}

/** True when every open finding on `candidate` is local (rim, border, or edge), or when no open finding exists. */
export function hasOnlyLocalEdgeOrRimFindings(candidate: GeneralImageCandidate): boolean {
  return openFindings(candidate).every(isLocalEdgeOrRimFinding);
}

/** Verified facts are read defensively: a candidate recorded before a fact existed simply passes it. */
function failedFact(candidate: GeneralImageCandidate): boolean {
  const facts = candidate.verifiedFacts as Partial<GeneralImageVerifiedFacts> | undefined;
  return facts?.dimensionsMatchSource === false || facts?.sourceAlphaPreserved === false || facts?.outsidePermissionPreserved === false;
}
function regressedFromParent(candidate: GeneralImageCandidate): boolean {
  const loose = candidate as { readonly preservation?: unknown; readonly regressedFromParent?: unknown };
  const preservation = typeof loose.preservation === 'object' && loose.preservation !== null ? (loose.preservation as { result?: unknown }).result : loose.preservation;
  return preservation === 'regressed' || loose.regressedFromParent === true;
}
/** Review order from the controller's `candidate-N` ids, so the tie-break does not depend on array order. */
const reviewOrder = (candidate: GeneralImageCandidate): number => { const match = /(\d+)$/.exec(candidate.id); return match ? Number(match[1]) : 0; };

/** Why a candidate cannot be delivered before any gate runs, or null when the gate is the only check left. */
export function generalImageDeliveryStaticIneligibility(candidate: GeneralImageCandidate): 'hard-checks' | 'verified-fact' | 'introduced-artifact' | null {
  if (candidate.hardChecks !== 'passed') return 'hard-checks';
  if (failedFact(candidate)) return 'verified-fact';
  if (openFindings(candidate).some(finding => finding.origin === 'introduced' && severe(finding))) return 'introduced-artifact';
  return null;
}
/** Evaluates a gate; a missing gate passes and a throwing gate fails. */
export function generalImageDeliveryGateResult(candidate: GeneralImageCandidate, gate: GeneralImageDeliveryGate | null | undefined): GeneralImageDeliveryGateResult {
  if (gate === null || gate === undefined) return GENERAL_IMAGE_DELIVERY_NO_GATE;
  if (typeof gate !== 'function') return gate;
  try {
    const result = gate(candidate);
    return result && typeof result.pass === 'boolean' ? result : generalImageDeliveryGateError('invalid gate result');
  } catch (error) { return generalImageDeliveryGateError(error); }
}

/**
 * 0 accepted; 1 revise whose open findings are all minor; 2 uncertain (kept as `unreviewed` with this intent's review context) and no
 * open finding; 3 revise with a major finding and no critical one, or a revise that localized nothing; 4 everything else (reject,
 * a critical finding, a stale intent, or no review at all).
 */
function verdictTier(candidate: GeneralImageCandidate, intentRevision: number, open: readonly GeneralImageQualityFinding[]): number {
  const current = candidate.reviewRevision === intentRevision;
  if (candidate.review === 'accepted' && current) return 0;
  if (candidate.review === 'revise' && current) {
    if (open.some(finding => finding.severity === 'critical')) return 4;
    if (open.length > 0 && open.every(finding => finding.severity === 'minor')) return 1;
    return 3;
  }
  if (candidate.review === 'unreviewed' && candidate.qualityReviewContext?.intentEpoch === intentRevision && open.length === 0) return 2;
  return 4;
}

export interface GeneralImageDeliveryRankOptions {
  /** True when the multi-pane glass streak check flags repeated diagonal streaks or uniform haze on this candidate. */
  readonly streakFlagged?: boolean;
  /**
   * When true (only alongside a streak-flagged candidate in best-effort selection), admits a non-streak-flagged
   * candidate whose only static ineligibility is an introduced major local rim/edge finding so it outranks streaks.
   */
  readonly allowLocalEdgeOrRimIntroduced?: boolean;
}

/**
 * The delivery key, or null when the candidate is ineligible. The gate runs only once the static checks pass.
 * A streak-flagged candidate drops to tier 5, below every non-streak-flagged gated candidate (tiers 0..4).
 * Key: [effectiveTier, critical, major, introduced, regressed, streakFlagged, strong collateral boxes, open findings, finding area, -review order].
 */
export function generalImageDeliveryRank(
  candidate: GeneralImageCandidate,
  intentRevision: number,
  gate?: GeneralImageDeliveryGate | null,
  options?: GeneralImageDeliveryRankOptions,
): GeneralImageDeliveryRank | null {
  const ineligibility = generalImageDeliveryStaticIneligibility(candidate);
  if (ineligibility !== null) {
    const localRimFallback = ineligibility === 'introduced-artifact'
      && options?.allowLocalEdgeOrRimIntroduced === true
      && options?.streakFlagged !== true
      && hasOnlyLocalEdgeOrRimFindings(candidate);
    if (!localRimFallback) return null;
  }
  if (!generalImageDeliveryGateResult(candidate, gate).pass) return null;
  const open = openFindings(candidate);
  const count = (predicate: (finding: GeneralImageQualityFinding) => boolean) => open.filter(predicate).length;
  const area = open.reduce((sum, { bbox }) => sum + (Number.isFinite(bbox.width * bbox.height) ? bbox.width * bbox.height : 1), 0);
  const effectiveTier = options?.streakFlagged === true ? 5 : verdictTier(candidate, intentRevision, open);
  return Object.freeze([
    effectiveTier,
    count(finding => finding.severity === 'critical'),
    count(finding => finding.severity === 'major'),
    count(finding => finding.origin === 'introduced'),
    regressedFromParent(candidate) ? 1 : 0,
    options?.streakFlagged === true ? 1 : 0,
    parseGeneralImageCollateralBoxes(candidate.summary, 'strong').length,
    open.length,
    area,
    -reviewOrder(candidate),
  ]);
}
const compareRanks = (left: GeneralImageDeliveryRank, right: GeneralImageDeliveryRank): number => {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

export type GeneralImageBestEffortPick = Readonly<{ candidate: GeneralImageCandidate; rank: GeneralImageDeliveryRank; gate: GeneralImageDeliveryGateResult }>;
/** The minimum-key eligible candidate with its key and gate result; a full tie falls to the smaller id, so input order never matters. */
export function generalImageBestEffortPick(
  candidates: readonly GeneralImageCandidate[],
  intentRevision: number,
  options: Readonly<{ gate?: GeneralImageDeliveryGate | null; streakFlagged?: (candidate: GeneralImageCandidate) => boolean }> = {},
): GeneralImageBestEffortPick | null {
  let best: GeneralImageBestEffortPick | null = null;
  const consider = (
    currentBest: GeneralImageBestEffortPick | null,
    candidate: GeneralImageCandidate,
    allowLocalEdgeOrRimIntroduced: boolean,
  ): GeneralImageBestEffortPick | null => {
    const flagged = options.streakFlagged?.(candidate) === true;
    const ineligibility = generalImageDeliveryStaticIneligibility(candidate);
    if (ineligibility !== null) {
      const localFallback = allowLocalEdgeOrRimIntroduced
        && !flagged
        && ineligibility === 'introduced-artifact'
        && hasOnlyLocalEdgeOrRimFindings(candidate);
      if (!localFallback) return currentBest;
    }
    const gate = generalImageDeliveryGateResult(candidate, options.gate);
    const rank = generalImageDeliveryRank(candidate, intentRevision, gate, {
      streakFlagged: flagged,
      allowLocalEdgeOrRimIntroduced,
    });
    if (rank === null) return currentBest;
    const order = currentBest === null ? -1 : compareRanks(rank, currentBest.rank);
    if (currentBest === null || order < 0 || order === 0 && candidate.id < currentBest.candidate.id) {
      return Object.freeze({ candidate, rank, gate });
    }
    return currentBest;
  };
  for (const candidate of candidates) best = consider(best, candidate, false);
  // If the best statically eligible candidate is flagged for repeated streaks, prefer any gated clean candidate
  // whose findings are only local (rim, border, edge) even when the critic marked that local rim as introduced.
  if (best !== null && options.streakFlagged?.(best.candidate) === true) {
    for (const candidate of candidates) {
      if (generalImageDeliveryStaticIneligibility(candidate) === 'introduced-artifact') {
        best = consider(best, candidate, true);
      }
    }
  }
  return best;
}
/** The best deliverable candidate, or null only when every candidate is ineligible. */
export function generalImageBestEffortDelivery(
  candidates: readonly GeneralImageCandidate[],
  intentRevision: number,
  options: Readonly<{ gate?: GeneralImageDeliveryGate | null; streakFlagged?: (candidate: GeneralImageCandidate) => boolean }> = {},
): GeneralImageCandidate | null {
  return generalImageBestEffortPick(candidates, intentRevision, options)?.candidate ?? null;
}

// ── Relaxed accept ──────────────────────────────────────────────────
/** Mean ΔE76 at or above this inside the cited area counts as a change. */
export const GENERAL_IMAGE_RELAXED_MEAN_DELTA_E = 2;
/** Or at least this share of cited pixels moving by more than GENERAL_IMAGE_RELAXED_PIXEL_DELTA_E. */
export const GENERAL_IMAGE_RELAXED_CHANGED_SHARE = 0.05;
export const GENERAL_IMAGE_RELAXED_PIXEL_DELTA_E = 5;

let linearTable: Float64Array | null = null;
const linear = (): Float64Array => {
  if (linearTable) return linearTable;
  linearTable = new Float64Array(256);
  for (let value = 0; value < 256; value += 1) { const c = value / 255; linearTable[value] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return linearTable;
};
const labF = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
/** sRGB bytes to CIE Lab (D65), written into `out` at `at`. */
function lab(rgba: Uint8Array, index: number, out: Float64Array, at: number): void {
  const table = linear();
  const r = table[rgba[index]!]!, g = table[rgba[index + 1]!]!, b = table[rgba[index + 2]!]!;
  const x = labF((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = labF(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = labF((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  out[at] = 116 * y - 16; out[at + 1] = 500 * (x - y); out[at + 2] = 200 * (y - z);
}

/** The bounding box of a mask's permitted (non-transparent) pixels, or null when none is permitted or the mask does not decode. */
export function generalImageMaskBounds(mask: GeneralImagePixels): GeneralImageInspectionRect | null {
  const bytes = decodeGeneralImagePixels(mask);
  if (!bytes) return null;
  let x0 = mask.width, y0 = mask.height, x1 = -1, y1 = -1;
  for (let y = 0; y < mask.height; y += 1) for (let x = 0; x < mask.width; x += 1) {
    if (bytes[(y * mask.width + x) * 4 + 3] === 0) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : Object.freeze({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
}

export type GeneralImageCitedAreaChange = Readonly<{ pixels: number; meanDeltaE: number; changedShare: number; activePixels: number; activeMeanDeltaE: number; changed: boolean }>;
/**
 * ΔE76 between parent and candidate inside the union of `boxes` (clamped to the frame); an empty or off-frame union measures the
 * whole frame. Changed means mean ΔE76 >= 2 or at least 5% of the area moved by more than ΔE76 5. Null when the rasters differ in size
 * or do not decode.
 */
export function generalImageCitedAreaChange(parent: GeneralImagePixels, candidate: GeneralImagePixels, boxes: readonly GeneralImageInspectionRect[]): GeneralImageCitedAreaChange | null {
  if (parent.width !== candidate.width || parent.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(parent), after = decodeGeneralImagePixels(candidate);
  if (!before || !after) return null;
  const { width, height } = parent;
  const inside = new Uint8Array(width * height);
  let marked = 0;
  for (const box of boxes) {
    const left = Math.max(0, Math.floor(box.x)), top = Math.max(0, Math.floor(box.y));
    const right = Math.min(width, Math.ceil(box.x + box.width)), bottom = Math.min(height, Math.ceil(box.y + box.height));
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const at = y * width + x; if (inside[at] === 0) { inside[at] = 1; marked += 1; } }
  }
  if (marked === 0) { inside.fill(1); marked = width * height; }
  if (marked === 0) return Object.freeze({ pixels: 0, meanDeltaE: 0, changedShare: 0, activePixels: 0, activeMeanDeltaE: 0, changed: false });
  const scratch = new Float64Array(6);
  let total = 0, moved = 0, activePixels = 0, activeTotal = 0;
  for (let at = 0; at < inside.length; at += 1) {
    if (inside[at] === 0) continue;
    const index = at * 4;
    if (before[index] === after[index] && before[index + 1] === after[index + 1] && before[index + 2] === after[index + 2]) continue;
    lab(before, index, scratch, 0); lab(after, index, scratch, 3);
    const delta = Math.hypot(scratch[0]! - scratch[3]!, scratch[1]! - scratch[4]!, scratch[2]! - scratch[5]!);
    total += delta;
    if (delta >= GENERAL_IMAGE_RELAXED_MEAN_DELTA_E) { activePixels += 1; activeTotal += delta; }
    if (delta > GENERAL_IMAGE_RELAXED_PIXEL_DELTA_E) moved += 1;
  }
  const meanDeltaE = total / marked, changedShare = moved / marked;
  const activeMeanDeltaE = activePixels > 0 ? activeTotal / activePixels : 0;
  return Object.freeze({ pixels: marked, meanDeltaE, changedShare, activePixels, activeMeanDeltaE, changed: meanDeltaE >= GENERAL_IMAGE_RELAXED_MEAN_DELTA_E || changedShare >= GENERAL_IMAGE_RELAXED_CHANGED_SHARE });
}

export interface GeneralImageRelaxedAcceptOptions {
  /** Number of repair turns already attempted after a revise verdict in the current intent. */
  readonly repairAttempts?: number;
  /** True when time or the repair budget is exhausted so no free on-device repair turn can run. */
  readonly repairBudgetExhausted?: boolean;
  /** True when the multi-pane glass streak check flags repeated streaks or uniform haze on this candidate. */
  readonly streakFlagged?: boolean;
  /** True when an earlier deliverable on-device candidate in the current intent is clean of repeated streaks/haze. */
  readonly hasCleanerOnDeviceIncumbent?: boolean;
}

/**
 * Opt-in relaxed accept: a current-intent revise (or reject) verdict with no open critical or major finding, deliverable under the
 * best-effort checks, that visibly CHANGED the cited area against its parent (or the source for a first candidate). The cited area is
 * the previous review's finding boxes, else the permission or target region, else the frame (an empty `citedBoxes`).
 * On a revise verdict, at least one free on-device repair turn must be attempted before relaxed acceptance unless time or the repair
 * budget is exhausted. Never replaces a cleaner on-device incumbent with a later candidate flagged as repeated/hazy.
 */
export function generalImageRelaxedAccept(
  candidate: GeneralImageCandidate,
  parent: GeneralImagePixels,
  citedBoxes: readonly GeneralImageInspectionRect[],
  intentRevision: number,
  gate?: GeneralImageDeliveryGate | null,
  options?: GeneralImageRelaxedAcceptOptions,
): boolean {
  if ((candidate.review !== 'revise' && candidate.review !== 'rejected') || candidate.reviewRevision !== intentRevision) return false;
  if (options?.streakFlagged === true && options?.hasCleanerOnDeviceIncumbent === true) return false;
  if (
    candidate.review === 'revise'
    && options?.repairAttempts !== undefined
    && options.repairAttempts < 1
    && options.repairBudgetExhausted !== true
  ) return false;
  if (openFindings(candidate).some(severe)) return false;
  if (generalImageDeliveryRank(candidate, intentRevision, gate, { streakFlagged: options?.streakFlagged === true }) === null) return false;
  return generalImageCitedAreaChange(parent, candidate.pixels, citedBoxes)?.changed === true;
}
