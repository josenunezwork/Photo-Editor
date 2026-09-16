import type {
  AgentEditCriticCodeV1,
  AgentEditCriticFindingV1,
  AgentEditCriticReportV1,
} from '@/lib/automation/agent/agentEditCritic';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  agentCriticNonClippingVoicesEnabledV1,
  type AgentCriticCalibrationStateV1,
} from './agentCriticCalibrationV1';

/*
 * CR8 (`.codex/cr8-the-critics-speak.md` § 3.1) — the shared critic projection:
 * evidence before personality. Every bare § below is a section of that spec.
 *
 * Every CR8 surface (the frame voices, the editor Guard line, the Jobs
 * digest) ranks and filters the same eight local findings, and none of them
 * may invent an ordering. This module is that one ordering, and it is pure:
 * it takes a report the evaluator produced, an adapter built from the
 * dynamically imported evaluator, and the build-time calibration state, and it
 * returns rows. It renders nothing, formats nothing, and decides nothing about
 * the document.
 *
 * WHY THIS MODULE HOLDS NO THRESHOLD AND NO EVALUATOR IMPORT.
 * `agentEditCritic.ts` is pinned to the `agent-learn-lazy` chunk and every
 * production consumer reaches it through a literal dynamic import, so that the
 * critic bench never lands in the boot, Canvas, Jobs, Hub, or Review Inbox
 * graph (AX30's M8 failure). A static value import here would defeat that for
 * every consumer at once, so the only edge to the evaluator in this file is
 * `import type`, which `isolatedModules` guarantees emits nothing. The
 * thresholds arrive at runtime on the caller's adapter; duplicating even one of
 * them here would create a second source of truth for a number the evaluator
 * owns.
 *
 * WHY RAW `magnitudeBp` IS NOT A RANK. Clipping share, gray-world ratio
 * movement, mean ΔE00, zone-range loss, gamut share, and emptied histogram
 * span all travel in the same `magnitudeBp` field and measure six different
 * dimensions. Their triggers span 100 bp to 1,000 bp and a zone-range
 * subtraction can validly reach 20,000 bp, so sorting the raw field across
 * codes would rank a 1,001 bp contrast loss above 999 bp of newly clipped
 * highlights for no reason a person could defend. Presentation therefore ranks
 * by class first (clipping is the one class whose literal condition is a
 * physical event), then by how far past its own trigger a finding sits, then by
 * the evaluator's declared order.
 */

/**
 * The clipping class, spelled out rather than derived.
 *
 * It is typed against the evaluator's closed union, so renaming a code there is
 * a compile error here rather than a silently empty class.
 */
export const AGENT_CRITIC_CLIPPING_CODES_V1: readonly AgentEditCriticCodeV1[] = Object.freeze([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
]);

/** The widest magnitude any shipped critic can report (zone-range subtraction). */
export const AGENT_CRITIC_MAX_MAGNITUDE_BP_V1 = 20_000;

/** Salience is a share of a whole, so it saturates at 10,000 bp. */
export const AGENT_CRITIC_MAX_SALIENCE_BP_V1 = 10_000;

/** At most two voices speak for one frame, one Guard line, one candidate. */
export const AGENT_CRITIC_VOICE_ROW_LIMIT_V1 = 2;

export interface AgentCriticProjectionRowV1 {
  readonly code: AgentEditCriticCodeV1;
  readonly magnitudeBp: number;
  readonly salienceBp: number;
  readonly severity: 'note' | 'caution';
}

/**
 * The evaluator's own authority, handed in by whichever consumer loaded it.
 *
 * `codeOrder` is the evaluator's declared code order. It is a member rather
 * than something this module reads off `thresholdBpByCode`, because reading
 * order off an object means `Object.keys`, and object enumeration order is
 * exactly the kind of accidental ranking § 3.1 rule 5 forbids.
 */
export interface AgentCriticRuntimeAdapterV1 {
  readonly codeOrder: readonly AgentEditCriticCodeV1[];
  readonly thresholdBpByCode: Readonly<Record<AgentEditCriticCodeV1, number>>;
  readonly describeFinding: (finding: AgentEditCriticFindingV1) => string;
  readonly describeNotMeasured: (code: AgentEditCriticCodeV1) => string;
}

export interface AgentCriticProjectionV1 {
  /**
   * Every valid finding, ranked. This is the expanded measurement detail and
   * the Jobs receipt ordering: calibration filters what may be *spoken*, never
   * what may be measured.
   */
  readonly rows: readonly AgentCriticProjectionRowV1[];
  /** The at-most-two rows a frame, Guard line, or digest header may speak. */
  readonly voiceRows: readonly AgentCriticProjectionRowV1[];
  /** Critics whose evidence was absent or malformed, in declared order. */
  readonly notMeasured: readonly AgentEditCriticCodeV1[];
}

export function isAgentCriticClippingCodeV1(code: AgentEditCriticCodeV1): boolean {
  return AGENT_CRITIC_CLIPPING_CODES_V1.includes(code);
}

function isValidMagnitudeBp(value: number): boolean {
  return Number.isSafeInteger(value)
    && value >= 0
    && value <= AGENT_CRITIC_MAX_MAGNITUDE_BP_V1;
}

/**
 * How far past its own trigger a finding sits, as a share of that trigger,
 * clamped to 0…10,000 bp.
 *
 * `perceptual-change-negligible` is the one code whose finding fires *below* a
 * ceiling rather than above a floor, so its distance is reversed with the same
 * shape: the closer the measured change is to zero, the more salient the
 * observation that the edit barely moved the pixels.
 *
 * A non-positive threshold yields 0 rather than dividing: a bench that reported
 * no usable trigger for a code ranks that code last, it does not crash a
 * surface or produce Infinity.
 */
export function agentCriticSalienceBpV1(
  code: AgentEditCriticCodeV1,
  magnitudeBp: number,
  thresholdBp: number,
): number {
  if (!isValidMagnitudeBp(magnitudeBp)) return 0;
  if (!Number.isFinite(thresholdBp) || thresholdBp <= 0) return 0;
  const distance = code === 'perceptual-change-negligible'
    ? Math.max(0, thresholdBp - magnitudeBp)
    : Math.max(0, magnitudeBp - thresholdBp);
  const scaled = Math.round((AGENT_CRITIC_MAX_SALIENCE_BP_V1 * distance) / thresholdBp);
  return Math.min(AGENT_CRITIC_MAX_SALIENCE_BP_V1, Math.max(0, scaled));
}

/**
 * Ranks the report's findings and decides which of them may speak.
 *
 * Fail-closed in four places, because a surface that renders a nonsense row is
 * worse than one that renders nothing: a code the adapter does not declare, a
 * code with no positive threshold, a non-integer or out-of-range magnitude, and
 * a duplicate code are all dropped rather than guessed at. `unverifiable`
 * critics never become clean and never reach `voiceRows` — "not measured" is
 * copy the caller renders from `describeNotMeasured`, never a stance.
 */
export function projectAgentCriticReportV1(input: {
  readonly report: AgentEditCriticReportV1;
  readonly runtime: AgentCriticRuntimeAdapterV1;
  readonly calibration: AgentCriticCalibrationStateV1;
}): AgentCriticProjectionV1 {
  const { calibration, report, runtime } = input;
  const ordinalByCode = new Map<AgentEditCriticCodeV1, number>();
  runtime.codeOrder.forEach((code, index) => {
    if (!ordinalByCode.has(code)) ordinalByCode.set(code, index);
  });

  const seen = new Set<AgentEditCriticCodeV1>();
  const rows: AgentCriticProjectionRowV1[] = [];
  for (const finding of report.findings) {
    if (!ordinalByCode.has(finding.code) || seen.has(finding.code)) continue;
    if (!isValidMagnitudeBp(finding.magnitudeBp)) continue;
    if (finding.severity !== 'note' && finding.severity !== 'caution') continue;
    const thresholdBp = runtime.thresholdBpByCode[finding.code];
    if (typeof thresholdBp !== 'number' || !Number.isFinite(thresholdBp) || thresholdBp <= 0) {
      continue;
    }
    seen.add(finding.code);
    rows.push({
      code: finding.code,
      magnitudeBp: finding.magnitudeBp,
      salienceBp: agentCriticSalienceBpV1(finding.code, finding.magnitudeBp, thresholdBp),
      severity: finding.severity,
    });
  }

  rows.sort((left, right) => {
    const leftClipping = isAgentCriticClippingCodeV1(left.code);
    const rightClipping = isAgentCriticClippingCodeV1(right.code);
    if (leftClipping !== rightClipping) return leftClipping ? -1 : 1;
    if (left.salienceBp !== right.salienceBp) return right.salienceBp - left.salienceBp;
    return (ordinalByCode.get(left.code) ?? 0) - (ordinalByCode.get(right.code) ?? 0);
  });

  const nonClippingEnabled = agentCriticNonClippingVoicesEnabledV1(calibration);
  const voiceRows = rows
    .filter((row) => nonClippingEnabled || isAgentCriticClippingCodeV1(row.code))
    .slice(0, AGENT_CRITIC_VOICE_ROW_LIMIT_V1);

  const notMeasuredSeen = new Set<AgentEditCriticCodeV1>();
  const notMeasured: AgentEditCriticCodeV1[] = [];
  for (const code of runtime.codeOrder) {
    if (notMeasuredSeen.has(code)) continue;
    if (!report.unverifiable.includes(code)) continue;
    notMeasuredSeen.add(code);
    notMeasured.push(code);
  }

  return Object.freeze({
    rows: Object.freeze(rows),
    voiceRows: Object.freeze(voiceRows),
    notMeasured: Object.freeze(notMeasured),
  });
}

/**
 * The evaluator module's shape, described structurally rather than imported.
 *
 * Every production consumer loads `agentEditCritic` through a literal dynamic
 * import and hands the resulting namespace here. Structural typing does the
 * checking — a renamed export or a changed signature is a compile error at the
 * call site — while this module keeps no runtime edge to the evaluator at all.
 * This is also the ONE place that maps a code to its threshold constant, so
 * four consumers cannot drift into four mappings.
 */
export interface AgentEditCriticModuleShapeV1 {
  readonly AGENT_EDIT_CRITIC_CODES_V1: readonly AgentEditCriticCodeV1[];
  readonly AGENT_EDIT_CRITIC_SCOPE_LINE_V1: string;
  readonly HIGHLIGHT_CLIPPING_TRIGGER_BP: number;
  readonly SHADOW_CLIPPING_TRIGGER_BP: number;
  readonly WHITE_BALANCE_DRIFT_TRIGGER_BP: number;
  readonly PERCEPTUAL_NEGLIGIBLE_CEILING_BP: number;
  readonly PERCEPTUAL_LARGE_FLOOR_BP: number;
  readonly ZONE_CONTRAST_COLLAPSE_TRIGGER_BP: number;
  readonly CHROMA_GAMUT_CLIP_TRIGGER_BP: number;
  /**
   * The derived tone-banding trigger: three newly empty interior bins times the
   * 625 bp each bin spans. It is a shipped export rather than a product this
   * module computes, because the bin span is the evaluator's private number and
   * a copy of either factor here would be the second threshold source § 3.1
   * exists to prevent.
   */
  readonly TONE_BANDING_TRIGGER_BP: number;
  readonly evaluateAgentEditCriticsV1: (
    before: AgentImageInspectionV1 | null,
    after: AgentImageInspectionV1 | null,
    diff: AgentCheckpointDiffResultV1 | null,
  ) => AgentEditCriticReportV1;
  readonly describeAgentEditCriticFindingV1: (finding: AgentEditCriticFindingV1) => string;
  readonly describeAgentEditCriticUnverifiableV1: (code: AgentEditCriticCodeV1) => string;
}

export interface AgentCriticRuntimeV1 {
  readonly adapter: AgentCriticRuntimeAdapterV1;
  readonly evaluate: AgentEditCriticModuleShapeV1['evaluateAgentEditCriticsV1'];
  /** The evaluator's own standing scope sentence, rendered verbatim beside output. */
  readonly scopeLine: string;
}

export function agentCriticRuntimeFromModuleV1(
  module: AgentEditCriticModuleShapeV1,
): AgentCriticRuntimeV1 {
  const adapter: AgentCriticRuntimeAdapterV1 = Object.freeze({
    codeOrder: module.AGENT_EDIT_CRITIC_CODES_V1,
    thresholdBpByCode: Object.freeze({
      'highlight-clipping-introduced': module.HIGHLIGHT_CLIPPING_TRIGGER_BP,
      'shadow-clipping-introduced': module.SHADOW_CLIPPING_TRIGGER_BP,
      'white-balance-drifted': module.WHITE_BALANCE_DRIFT_TRIGGER_BP,
      'perceptual-change-negligible': module.PERCEPTUAL_NEGLIGIBLE_CEILING_BP,
      'perceptual-change-large': module.PERCEPTUAL_LARGE_FLOOR_BP,
      'zone-contrast-collapsed': module.ZONE_CONTRAST_COLLAPSE_TRIGGER_BP,
      'chroma-gamut-clipped': module.CHROMA_GAMUT_CLIP_TRIGGER_BP,
      'tone-banding-suspected': module.TONE_BANDING_TRIGGER_BP,
    }),
    describeFinding: (finding: AgentEditCriticFindingV1) =>
      module.describeAgentEditCriticFindingV1(finding),
    describeNotMeasured: (code: AgentEditCriticCodeV1) =>
      module.describeAgentEditCriticUnverifiableV1(code),
  });
  return Object.freeze({
    adapter,
    evaluate: module.evaluateAgentEditCriticsV1,
    scopeLine: module.AGENT_EDIT_CRITIC_SCOPE_LINE_V1,
  });
}
