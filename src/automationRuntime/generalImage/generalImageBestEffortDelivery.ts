import type { GeneralImageCandidate, GeneralImageDeliveryGateResult, GeneralImageInspectionRect, GeneralImagePixels, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import type { GeneralImageQualityBox, GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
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

/** Summary/unmet reason when every candidate failed the host delivery gate and nothing can be delivered. */
export const GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY = 'No candidate passed the host identity check.';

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

/** A single finding whose normalized bbox covers at least half the frame is global in scope. */
export const GENERAL_IMAGE_GLOBAL_FINDING_BOX_COVERAGE = 0.5;
/** Open findings whose union normalized bbox covers at least 60% of the frame are global in scope. */
export const GENERAL_IMAGE_GLOBAL_FINDINGS_UNION_COVERAGE = 0.6;

export interface GeneralImageFindingScopeOptions {
  /** True when the measured multi-pane streak/repetition check flags repeated streaks or uniform haze. */
  readonly streakFlagged?: boolean;
}

function normalizedClampedBox(bbox: GeneralImageQualityBox): Readonly<{ x0: number; y0: number; x1: number; y1: number }> | null {
  const { x, y, width, height } = bbox;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 0 || height < 0 || width > 1 || height > 1 || x < -0.01 || y < -0.01 || x > 1.01 || y > 1.01) return null;
  const x0 = Math.max(0, Math.min(1, x));
  const y0 = Math.max(0, Math.min(1, y));
  const x1 = Math.max(x0, Math.min(1, x + width));
  const y1 = Math.max(y0, Math.min(1, y + height));
  return { x0, y0, x1, y1 };
}

/** Normalized frame area covered by a finding's bbox (in [0, 1]); unnormalized or non-finite boxes fail closed as 1. */
export function generalImageFindingBoxCoverage(bbox: GeneralImageQualityBox): number {
  const box = normalizedClampedBox(bbox);
  return box === null ? 1 : (box.x1 - box.x0) * (box.y1 - box.y0);
}

/** Exact union frame coverage (in [0, 1]) of normalized finding boxes; any unnormalized or non-finite box fails closed as 1. */
export function generalImageFindingsUnionCoverage(findings: readonly GeneralImageQualityFinding[]): number {
  if (findings.length === 0) return 0;
  const boxes: Array<Readonly<{ x0: number; y0: number; x1: number; y1: number }>> = [];
  const xs: number[] = [];
  for (const finding of findings) {
    const box = normalizedClampedBox(finding.bbox);
    if (box === null) return 1;
    if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
    boxes.push(box);
    xs.push(box.x0, box.x1);
  }
  if (boxes.length === 0) return 0;
  xs.sort((a, b) => a - b);
  let unionArea = 0;
  for (let index = 1; index < xs.length; index += 1) {
    const left = xs[index - 1]!;
    const right = xs[index]!;
    if (right <= left) continue;
    const intervals: Array<readonly [number, number]> = [];
    for (const box of boxes) {
      if (box.x0 <= left && box.x1 >= right) intervals.push([box.y0, box.y1]);
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let coveredY = 0;
    let curStart = intervals[0]![0];
    let curEnd = intervals[0]![1];
    for (let i = 1; i < intervals.length; i += 1) {
      const [start, end] = intervals[i]!;
      if (start <= curEnd) curEnd = Math.max(curEnd, end);
      else { coveredY += curEnd - curStart; curStart = start; curEnd = end; }
    }
    coveredY += curEnd - curStart;
    unionArea += (right - left) * coveredY;
  }
  return Math.max(0, Math.min(1, unionArea));
}

/**
 * Classifies a finding as global from measured scope — the candidate's streak/repetition measurement and the finding's
 * normalized box coverage — rather than words in the critic's prose.
 */
export function isGlobalScopeFinding(finding: GeneralImageQualityFinding, options?: GeneralImageFindingScopeOptions): boolean {
  return options?.streakFlagged === true || generalImageFindingBoxCoverage(finding.bbox) >= GENERAL_IMAGE_GLOBAL_FINDING_BOX_COVERAGE;
}

/** True when a non-critical finding is local in measured scope and describes a local rim, border, or edge compositing issue. */
export function isLocalEdgeOrRimFinding(finding: GeneralImageQualityFinding, options?: GeneralImageFindingScopeOptions): boolean {
  if (finding.severity === 'critical') return false;
  if (finding.suggestedIntervention === 'regenerate') return false;
  if (isGlobalScopeFinding(finding, options)) return false;
  if (finding.category === 'matte-edge') return true;
  if (finding.category !== 'lighting' && finding.category !== 'contact' && finding.category !== 'other') return false;
  if (finding.suggestedIntervention === 'local-compositing') return true;
  const text = `${finding.candidateObservation} ${finding.sourceObservation}`;
  return LOCAL_EDGE_OR_RIM_TEXT_RE.test(text);
}

/** True when every open finding on `candidate` is local in measured scope (not streak-flagged and bounded box union), or none exist. */
export function hasOnlyLocalEdgeOrRimFindings(candidate: GeneralImageCandidate, options?: GeneralImageFindingScopeOptions): boolean {
  if (options?.streakFlagged === true) return false;
  const open = openFindings(candidate);
  if (open.length === 0) return true;
  if (generalImageFindingsUnionCoverage(open) >= GENERAL_IMAGE_GLOBAL_FINDINGS_UNION_COVERAGE) return false;
  return open.every(finding => isLocalEdgeOrRimFinding(finding, options));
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
      && hasOnlyLocalEdgeOrRimFindings(candidate, { streakFlagged: false });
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
        && hasOnlyLocalEdgeOrRimFindings(candidate, { streakFlagged: flagged });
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
  // If the best statically eligible candidate is flagged for repeated streaks — or every candidate was statically
  // excluded while at least one competitor is streak-flagged — prefer any gated clean candidate whose findings are
  // local in measured scope even when the critic marked that local rim as introduced.
  const hasStreakCompetitor = (best !== null && options.streakFlagged?.(best.candidate) === true)
    || (best === null && candidates.some(candidate => options.streakFlagged?.(candidate) === true));
  if (hasStreakCompetitor) {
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

/**
 * Ranking key for gate-passing candidates across a task (including when strict best-effort returns null because every
 * candidate carries an introduced severe finding). Returns null if hard checks, verified facts, or the delivery gate fail.
 * Deliberately omits review order so a later candidate replaces an earlier running best only when strictly better on
 * critic severity, measured scope, and finding count.
 */
export function generalImageGatePassingRank(
  candidate: GeneralImageCandidate,
  intentRevision: number,
  gate?: GeneralImageDeliveryGate | null,
  options?: Pick<GeneralImageDeliveryRankOptions, 'streakFlagged'>,
): GeneralImageDeliveryRank | null {
  if (candidate.hardChecks !== 'passed' || failedFact(candidate)) return null;
  if (!generalImageDeliveryGateResult(candidate, gate).pass) return null;
  const open = openFindings(candidate);
  const streakFlagged = options?.streakFlagged === true;
  const count = (predicate: (finding: GeneralImageQualityFinding) => boolean) => open.filter(predicate).length;
  const hasSevereIntroduced = open.some(finding => finding.origin === 'introduced' && severe(finding));
  const onlyLocalRim = hasOnlyLocalEdgeOrRimFindings(candidate, { streakFlagged });
  const baseTier = verdictTier(candidate, intentRevision, open);
  const effectiveTier = streakFlagged
    ? 6
    : baseTier < 3
      ? baseTier
      : baseTier === 3
        ? (!hasSevereIntroduced || onlyLocalRim ? 3 : 4)
        : 5;
  const globalMajor = count(finding => finding.severity === 'major' && isGlobalScopeFinding(finding, { streakFlagged }));
  const scopeCoverage = Math.round(generalImageFindingsUnionCoverage(open) * 10_000) / 10_000;
  return Object.freeze([
    effectiveTier,
    count(finding => finding.severity === 'critical'),
    globalMajor,
    count(finding => finding.severity === 'major'),
    count(finding => finding.origin === 'introduced' && severe(finding)),
    onlyLocalRim ? 0 : 1,
    regressedFromParent(candidate) ? 1 : 0,
    parseGeneralImageCollateralBoxes(candidate.summary, 'strong').length,
    open.length,
    scopeCoverage,
    count(finding => finding.origin === 'introduced'),
  ]);
}

/**
 * Updates a running best with `candidate` only when `candidate` passes hard checks, verified facts, and the delivery
 * gate AND is strictly better than `currentBest` on critic severity, measured scope, and count.
 */
export function generalImageUpdateRunningBest(
  currentBest: GeneralImageBestEffortPick | null,
  candidate: GeneralImageCandidate,
  intentRevision: number,
  options: Readonly<{ gate?: GeneralImageDeliveryGate | null; streakFlagged?: (candidate: GeneralImageCandidate) => boolean }> = {},
): GeneralImageBestEffortPick | null {
  if (candidate.hardChecks !== 'passed' || failedFact(candidate)) return currentBest;
  const gate = generalImageDeliveryGateResult(candidate, options.gate);
  const rank = generalImageGatePassingRank(candidate, intentRevision, gate, {
    streakFlagged: options.streakFlagged?.(candidate) === true,
  });
  if (rank === null) return currentBest;
  if (currentBest === null || compareRanks(rank, currentBest.rank) < 0) {
    return Object.freeze({ candidate, rank, gate });
  }
  return currentBest;
}

/**
 * Deterministic best gate-passing candidate folded in chronological review order (`candidate-1`, `candidate-2`, …),
 * replacing the running best only on strict improvement. Returns null when no candidate passes hard checks, verified
 * facts, and the delivery gate.
 */
export function generalImageBestGatePassingPick(
  candidates: readonly GeneralImageCandidate[],
  intentRevision: number,
  options: Readonly<{ gate?: GeneralImageDeliveryGate | null; streakFlagged?: (candidate: GeneralImageCandidate) => boolean }> = {},
): GeneralImageBestEffortPick | null {
  const ordered = [...candidates].sort((left, right) => {
    const diff = reviewOrder(left) - reviewOrder(right);
    return diff !== 0 ? diff : left.id.localeCompare(right.id);
  });
  let best: GeneralImageBestEffortPick | null = null;
  for (const candidate of ordered) {
    best = generalImageUpdateRunningBest(best, candidate, intentRevision, options);
  }
  return best;
}

// ── Relaxed accept ──────────────────────────────────────────────────
/** Mean ΔE76 at or above this inside the cited area counts as a change. */
export const GENERAL_IMAGE_RELAXED_MEAN_DELTA_E = 2;
/** Or at least this share of cited pixels moving by more than GENERAL_IMAGE_RELAXED_PIXEL_DELTA_E. */
export const GENERAL_IMAGE_RELAXED_CHANGED_SHARE = 0.05;
export const GENERAL_IMAGE_RELAXED_PIXEL_DELTA_E = 5;
/** Minimum completed repair rounds on revise before relaxed-accept may end the task (unless repair budget is exhausted). */
export const GENERAL_IMAGE_RELAXED_MIN_REPAIR_ATTEMPTS = 2;

/** Text signals of an explicit visible artifact cited in a critic revise finding or issue. */
const VISIBLE_ARTIFACT_TEXT_RE = /\b(?:artifact|artefact|smudge|smudges|smudged|smear|smears|smeared|ghost|ghosting|residue|remnant|remnants|blotch|blotchy|streak|streaks|streaky|streaking|stain|stains|haze|hazy|patching|patchy|slab|blur|blurred|blurring|bleed|bleeding|halo|halos|fringe|fringes|whisker|whiskers|broken border|erased|clipped|warped|distorted|discoloration|speckle|speckled)\b/i;

/**
 * True when an open finding cites a visible artifact: any introduced finding (even minor), any critical/major finding,
 * or an open defect whose observation describes a visible artifact (smudge, smear, ghost, residue, blur, bleed, etc.).
 */
export function isVisibleArtifactFinding(finding: GeneralImageQualityFinding): boolean {
  if (finding.disposition === 'nonissue' || finding.severity === 'none') return false;
  if (finding.origin === 'introduced' || severe(finding)) return true;
  return finding.disposition === 'defect' && VISIBLE_ARTIFACT_TEXT_RE.test(finding.candidateObservation);
}

/** True when a candidate carries an open visible-artifact finding or an explicit revise issue citing a visible artifact. */
export function hasOpenVisibleArtifactFinding(candidate: GeneralImageCandidate, criticIssues?: readonly string[]): boolean {
  if (openFindings(candidate).some(isVisibleArtifactFinding)) return true;
  if (candidate.review === 'revise' && criticIssues && criticIssues.some(issue => VISIBLE_ARTIFACT_TEXT_RE.test(issue))) return true;
  return false;
}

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
  /** Explicit issue strings from the critic's verdict; prevents relaxed-accept when any issue cites a visible artifact. */
  readonly criticIssues?: readonly string[];
}

/**
 * Opt-in relaxed accept: a current-intent revise (or reject) verdict with no open visible-artifact finding (including any
 * introduced defect, any critical/major finding, or any issue/finding citing smudges, smears, ghosts, blur, or bleed),
 * deliverable under the best-effort checks, that visibly CHANGED the cited area against its parent (or source for a first
 * candidate). On a revise verdict, at least two repair rounds must be attempted unless time or the repair budget is
 * exhausted. Never overrides an explicit critic revise that cites a visible artifact, and never replaces a cleaner on-device
 * incumbent with a later candidate flagged as repeated/hazy.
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
  if (hasOpenVisibleArtifactFinding(candidate, options?.criticIssues)) return false;
  if (
    candidate.review === 'revise'
    && options?.repairAttempts !== undefined
    && options.repairAttempts < GENERAL_IMAGE_RELAXED_MIN_REPAIR_ATTEMPTS
    && options.repairBudgetExhausted !== true
  ) return false;
  if (openFindings(candidate).some(severe)) return false;
  if (generalImageDeliveryRank(candidate, intentRevision, gate, { streakFlagged: options?.streakFlagged === true }) === null) return false;
  return generalImageCitedAreaChange(parent, candidate.pixels, citedBoxes)?.changed === true;
}
