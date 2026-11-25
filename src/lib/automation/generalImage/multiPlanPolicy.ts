import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_QUALITY_CATEGORIES,
  GENERAL_IMAGE_QUALITY_CONFIDENCES,
  GENERAL_IMAGE_QUALITY_DISPOSITIONS,
  GENERAL_IMAGE_QUALITY_INTERVENTIONS,
  GENERAL_IMAGE_QUALITY_ORIGINS,
  GENERAL_IMAGE_QUALITY_SEVERITIES,
} from './qualityEvidenceTypes';
import {
  GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
  GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
  GENERAL_IMAGE_HARD_TASK_INTENTS,
  GENERAL_IMAGE_MULTI_PLAN_LABELS,
  GENERAL_IMAGE_MULTI_PLAN_LIMITS,
  GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
  type GeneralImageBatchCandidateFinding,
  type GeneralImageBatchCandidateReview,
  type GeneralImageBatchCritiqueProposal,
  type GeneralImageBatchReviewCandidateInfo,
  type GeneralImageBatchReviewContext,
  type GeneralImageBranchingTrigger,
  type GeneralImageComplementaryMergeHint,
  type GeneralImageHardTaskIntent,
  type GeneralImageMultiPlanBranch,
  type GeneralImageMultiPlanBranchAction,
  type GeneralImageMultiPlanLabel,
  type GeneralImageMultiPlanPlanningContext,
  type GeneralImageMultiPlanProposal,
  type GeneralImageTaskDifficulty,
} from './multiPlanTypes';
import type {
  GeneralImageCandidate,
  GeneralImageDeliveryGateResult,
  GeneralImageProposal,
  GeneralImageRequirementInfo,
} from './types';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset } from './types';
import { bytesToBase64, decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';

const ERASE_BACKGROUND_RE = /\b(?:remove|erase|delete|strip|clear)\s+(?:the\s+|all\s+)?(?:white\s+|grey\s+|gray\s+)?background\b/i;
const ERASE_RECONSTRUCT_RE = /\b(?:remove|erase|delete|strip|wipe|clear)\b.{0,80}\b(?:text|lettering|words?|promo(?:tional)?|badge|logo|seal|sticker|label|watermark|stamp|banner|caption|overlay|mark|tag|sign|object|stain|spot|blemish)\b/i;
const UPSCALE_DETAIL_RE = /\b(?:upscale|enlarge|super[- ]?res(?:olution)?|higher[- ]resolution|high[- ]res)\b|\b\d{3,5}\s*[×x]\s*\d{3,5}\b/i;
const RECOLOR_INTENT_RE = /\b(?:recolou?r|change\s+(?:the\s+)?colou?r|repaint)\b|\bmake\s+(?:this|the)\s+(?:[\w-]+\s+){1,4}(?:dark\s+|light\s+|deep\s+|bright\s+|matte\s+|glossy\s+|navy\s+|royal\s+|forest\s+|hunter\s+|slate\s+|charcoal\s+)?(?:red|blue|green|yellow|orange|purple|violet|pink|black|white|grey|gray|tan|beige|brown|bronze|silver|gold|navy|teal|maroon|burgundy|olive|cream|ivory)\b/i;
const COMPOSITE_GROUNDING_RE = /\b(?:sit\s+in\s+the\s+room|pasted\s+onto\s+the\s+floor|touch\s+the\s+floor|on\s+the\s+floor|floor\s+(?:contact\s+)?shadows?|contact\s+shadows?|ground(?:ed|ing)?\s+(?:in|on|to)\s+the\s+(?:room|floor|scene)|badly\s+photoshopped|look\s+like\s+one\s+real\s+photo|cut[- ]?out\s+edges?)\b/i;
const COMPOSITE_REALISM_INTENT_RE = /\b(?:through\s+the\s+(?:\w+\s+)?glass|behind\s+(?:the\s+)?glass|pasted[- ]?(?:in|on)|composite|make\s+(?:it|this|what\s+you\s+see.{0,40})\s+look\s+(?:real|natural|cohesive)|match\s+.{0,60}(?:lighting|colour|color))\b/i;

const GLOBAL_DEFECT_TEXT_RE = /\b(?:uniform[- ]haze|milky[- ]glass|across\s+all\s+panes|bank[- ]wide|whole[- ](?:object|subject|bank|image|scene)|global(?:ly)?\s+(?:drift|shift|haze|veil|cast|mismatch)|entire\s+(?:subject|object|locker|cabinet|bank|surface))\b/i;

// Serial planner feedback keeps the original helper vocabulary so retries preserve the same request bytes.
const SERIAL_PYTHON_HELPER_PATTERN = /\b(unmix_overlay_text|refine_overlay_residue|harmonize_subject_to_scene|add_contact_shadow|defringe_subject_edges|match_border_tone|matte_foreground|inpaint_region|remove_overlay_text|level_flat_panel|feather_mask|gaussian_filter|distance_transform_edt|binary_dilation|binary_erosion)\b/g;
const BATCH_PYTHON_HELPER_PATTERN = /\b(glass_recess|recolor_to_target|merge_candidate_regions|composite_floor_shadow|refine_mask_edges|measure_product_frame|fit_product_to_frame)\b/g;
const ALL_PYTHON_HELPER_PATTERN = new RegExp(SERIAL_PYTHON_HELPER_PATTERN.source + '|' + BATCH_PYTHON_HELPER_PATTERN.source, 'g');

const text = (v: unknown, max = 4000, empty = false): v is string => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const strings = (v: unknown, max = 12, maxCharacters = 2000): readonly string[] | null => {
  const values = readDenseDataArray(v, max);
  return values && values.every((item): item is string => text(item, maxCharacters)) ? Object.freeze([...values]) : null;
};
const requirementIds = (value: unknown): readonly string[] | null => value === undefined || value === null
  ? Object.freeze([])
  : strings(value, GENERAL_IMAGE_LIMITS.maxRequirements, 80)?.every(id)
    ? strings(value, GENERAL_IMAGE_LIMITS.maxRequirements, 80)
    : null;
const maskRegionIds = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length >= 1 && v.length <= 5 && v.every(id) && new Set(v).size === v.length;

function classifyIntentText(raw: string): GeneralImageHardTaskIntent {
  const trimmed = raw.trim();
  if (!trimmed) return 'general';
  if (ERASE_RECONSTRUCT_RE.test(trimmed) && !ERASE_BACKGROUND_RE.test(trimmed)) return 'erase-reconstruct';
  if (UPSCALE_DETAIL_RE.test(trimmed)) return 'upscale-detail';
  if (RECOLOR_INTENT_RE.test(trimmed)) return 'recolor';
  if (COMPOSITE_GROUNDING_RE.test(trimmed)) return 'composite-grounding';
  if (COMPOSITE_REALISM_INTENT_RE.test(trimmed)) return 'composite-realism';
  return 'general';
}

/** Classifies a task goal and newest steering directions into its canonical intent class. */
export function classifyGeneralImageHardTaskIntent(goal: string, userDirections: readonly string[] = []): GeneralImageHardTaskIntent {
  for (let index = userDirections.length - 1; index >= 0; index -= 1) {
    const direction = userDirections[index] ?? '';
    const intent = classifyIntentText(direction);
    if (intent !== 'general') return intent;
  }
  return classifyIntentText(goal);
}

/** True when the classified intent belongs to the reviewed hard-task intent constant. */
export function isHardTaskIntent(intent: GeneralImageHardTaskIntent): boolean {
  return GENERAL_IMAGE_HARD_TASK_INTENTS.includes(intent);
}

export interface HardTaskTriggerInput {
  readonly goal: string;
  readonly userDirections?: readonly string[];
  readonly plannerDifficulty?: GeneralImageTaskDifficulty | null;
  readonly firstReviewedCandidate?: Pick<GeneralImageCandidate, 'hardChecks' | 'review' | 'reviewSummary' | 'qualityEvidence'> | null;
  readonly firstCandidateGate?: GeneralImageDeliveryGateResult | null;
}

export type HardTaskTriggerDecision =
  | Readonly<{ branching: true; trigger: GeneralImageBranchingTrigger; intent: GeneralImageHardTaskIntent; reason: string }>
  | Readonly<{ branching: false; trigger: null; intent: GeneralImageHardTaskIntent; reason: null }>;

/**
 * Decides whether a task enters multi-plan branching:
 * 1. Intent is in GENERAL_IMAGE_HARD_TASK_INTENTS (see-through glass, composite realism/grounding), OR
 * 2. Planner rated the task `hard` in its first plan, OR
 * 3. The first reviewed candidate failed hard checks, failed the delivery gate, or received a critic
 *    `revise`/`reject` with a major/critical or global finding.
 */
export function evaluateHardTaskTrigger(input: HardTaskTriggerInput): HardTaskTriggerDecision {
  const intent = classifyGeneralImageHardTaskIntent(input.goal, input.userDirections);
  if (isHardTaskIntent(intent)) {
    return Object.freeze({
      branching: true,
      trigger: 'hard-intent',
      intent,
      reason: `Task intent "${intent}" is in the hard-task branching set.`,
    });
  }
  if (input.plannerDifficulty === 'hard') {
    return Object.freeze({
      branching: true,
      trigger: 'planner-rated-hard',
      intent,
      reason: 'Planner rated this task hard in its first plan.',
    });
  }
  const first = input.firstReviewedCandidate ?? null;
  if (first !== null) {
    if (first.hardChecks !== 'passed') {
      return Object.freeze({
        branching: true,
        trigger: 'first-candidate-hard-fail',
        intent,
        reason: 'First reviewed candidate failed hard checks.',
      });
    }
    if (input.firstCandidateGate && !input.firstCandidateGate.pass) {
      return Object.freeze({
        branching: true,
        trigger: 'first-candidate-gate-fail',
        intent,
        reason: 'First reviewed candidate failed the delivery gate.',
      });
    }
    if (first.review === 'revise' || first.review === 'rejected') {
      const openFindings = (first.qualityEvidence?.findings ?? []).filter(
        finding => finding.disposition !== 'nonissue' && finding.severity !== 'none',
      );
      const hasMajorOrCritical = openFindings.some(
        finding => finding.severity === 'major' || finding.severity === 'critical',
      );
      const totalArea = openFindings.reduce(
        (sum, finding) => sum + (Number.isFinite(finding.bbox.width * finding.bbox.height) ? finding.bbox.width * finding.bbox.height : 0),
        0,
      );
      const hasGlobalFinding = totalArea >= GENERAL_IMAGE_MULTI_PLAN_LIMITS.globalFindingAreaFloor
        || GLOBAL_DEFECT_TEXT_RE.test(first.reviewSummary ?? '')
        || openFindings.some(finding => GLOBAL_DEFECT_TEXT_RE.test(finding.candidateObservation));
      if (hasMajorOrCritical || hasGlobalFinding) {
        return Object.freeze({
          branching: true,
          trigger: 'first-candidate-major-or-global-revise',
          intent,
          reason: hasMajorOrCritical
            ? 'First reviewed candidate received a revise with a major or critical finding.'
            : 'First reviewed candidate received a revise with a global finding.',
        });
      }
    }
  }
  return Object.freeze({ branching: false, trigger: null, intent, reason: null });
}

/** Extracts unique shipped/scientific Python helper names referenced by a program. */
export function extractGeneralImageProgramHelpers(program: string | null | undefined, max: number = GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxHelpersPerBranch, scope: 'serial' | 'all' = 'all'): readonly string[] {
  if (!program || program.length === 0) return Object.freeze([]);
  const found: string[] = [];
  for (const [name] of program.matchAll(scope === 'serial' ? SERIAL_PYTHON_HELPER_PATTERN : ALL_PYTHON_HELPER_PATTERN)) {
    if (!found.includes(name)) {
      found.push(name);
      if (found.length >= max) break;
    }
  }
  return Object.freeze(found);
}

function normalizedHelpersForBranch(branch: Pick<GeneralImageMultiPlanBranch, 'helpers' | 'action'>): readonly string[] {
  const combined = new Set<string>();
  for (const helper of branch.helpers) {
    const normalized = helper.trim().toLowerCase();
    if (normalized.length > 0) combined.add(normalized);
  }
  for (const extracted of extractGeneralImageProgramHelpers(branch.action.program, 16)) {
    combined.add(extracted.toLowerCase());
  }
  return Object.freeze([...combined].sort());
}

/**
 * Returns the indices `[firstIndex, duplicateIndex]` of the first pair of near-duplicate
 * branches (same normalized base AND same normalized helper set, or duplicate strategy label),
 * or `null` when all branches are clearly distinct.
 */
export function findNearDuplicateMultiPlanBranches(
  plans: readonly GeneralImageMultiPlanBranch[],
): Readonly<{ firstIndex: number; duplicateIndex: number; reason: 'same-helpers-and-base' | 'duplicate-strategy' | 'duplicate-id' }> | null {
  for (let i = 0; i < plans.length; i += 1) {
    const left = plans[i]!;
    const leftHelpers = normalizedHelpersForBranch(left).join(',');
    const leftStrategy = left.strategy.trim().toLowerCase();
    for (let j = i + 1; j < plans.length; j += 1) {
      const right = plans[j]!;
      if (left.id === right.id) {
        return Object.freeze({ firstIndex: i, duplicateIndex: j, reason: 'duplicate-id' as const });
      }
      if (leftStrategy === right.strategy.trim().toLowerCase()) {
        return Object.freeze({ firstIndex: i, duplicateIndex: j, reason: 'duplicate-strategy' as const });
      }
      if (left.base === right.base) {
        const rightHelpers = normalizedHelpersForBranch(right).join(',');
        if (leftHelpers === rightHelpers) {
          return Object.freeze({ firstIndex: i, duplicateIndex: j, reason: 'same-helpers-and-base' as const });
        }
      }
    }
  }
  return null;
}

function parseMultiPlanBranchAction(value: unknown): GeneralImageMultiPlanBranchAction | null {
  const v = readExactDataRecord(value, {
    required: ['kind', 'program', 'explanation'],
    optional: ['requirementIds', 'targetRegionId', 'maskRegionIds'],
  });
  if (!v || v.kind !== 'experiment' || !text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters) || !text(v.explanation)
    || !(v.targetRegionId == null || id(v.targetRegionId))) return null;
  const ids = requirementIds(v.requirementIds);
  if (!ids || v.maskRegionIds !== undefined && !maskRegionIds(v.maskRegionIds)) return null;
  return Object.freeze({
    kind: 'experiment',
    program: v.program,
    explanation: v.explanation,
    ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}),
    ...(maskRegionIds(v.maskRegionIds) ? { maskRegionIds: Object.freeze([...v.maskRegionIds]) } : {}),
    requirementIds: ids,
  });
}

/** Reads the shape separately so the model can be told which duplicate check failed. */
export function readGeneralImageMultiPlanProposal(value: unknown): GeneralImageMultiPlanProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'explanation', 'plans'] });
  if (!v || v.kind !== 'multi-plan' || !text(v.explanation)) return null;
  const rawPlans = readDenseDataArray(v.plans, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  if (!rawPlans || rawPlans.length < GENERAL_IMAGE_MULTI_PLAN_LIMITS.minPlans) return null;
  const plans: GeneralImageMultiPlanBranch[] = [];
  for (const item of rawPlans) {
    const entry = readExactDataRecord(item, { required: ['id', 'strategy', 'base', 'helpers', 'action'] });
    if (!entry || !id(entry.id) || !text(entry.strategy, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxStrategyCharacters)) return null;
    if (entry.base !== 'source') return null;
    const rawHelpers = readDenseDataArray(entry.helpers, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxHelpersPerBranch);
    if (!rawHelpers || !rawHelpers.every((h): h is string => typeof h === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(h))) return null;
    const action = parseMultiPlanBranchAction(entry.action);
    if (!action) return null;
    plans.push(Object.freeze({
      id: entry.id,
      strategy: entry.strategy,
      base: entry.base,
      helpers: Object.freeze([...rawHelpers]),
      action,
    }));
  }
  return Object.freeze({
    kind: 'multi-plan' as const,
    explanation: v.explanation,
    plans: Object.freeze(plans),
  });
}

/** Batch branches use only the original source and must pass the batch diversity check. */
export function parseGeneralImageMultiPlanProposal(value: unknown): GeneralImageMultiPlanProposal | null {
  const proposal = readGeneralImageMultiPlanProposal(value);
  return proposal && findNearDuplicateMultiPlanBranches(proposal.plans) === null ? proposal : null;
}

function parseComplementaryMergeHint(value: unknown): GeneralImageComplementaryMergeHint | null {
  const v = readExactDataRecord(value, {
    required: ['primaryCandidateId', 'donorCandidateId', 'primaryAssetId', 'donorAssetId', 'primaryStrengths', 'donorStrengths', 'suggestedHelper'],
  });
  if (!v || !id(v.primaryCandidateId) || !id(v.donorCandidateId) || v.primaryCandidateId === v.donorCandidateId || !id(v.primaryAssetId) || !id(v.donorAssetId) || v.suggestedHelper !== 'merge_candidate_regions') return null;
  const primaryStrengths = strings(v.primaryStrengths, 8, 120);
  const donorStrengths = strings(v.donorStrengths, 8, 120);
  if (!primaryStrengths || primaryStrengths.length === 0 || !donorStrengths || donorStrengths.length === 0) return null;
  return Object.freeze({
    primaryCandidateId: v.primaryCandidateId,
    donorCandidateId: v.donorCandidateId,
    primaryAssetId: v.primaryAssetId,
    donorAssetId: v.donorAssetId,
    primaryStrengths,
    donorStrengths,
    suggestedHelper: 'merge_candidate_regions' as const,
  });
}

const BRANCHING_TRIGGERS: readonly GeneralImageBranchingTrigger[] = Object.freeze([
  'hard-intent',
  'planner-rated-hard',
  'first-candidate-hard-fail',
  'first-candidate-gate-fail',
  'first-candidate-major-or-global-revise',
]);

export function parseGeneralImageMultiPlanPlanningContext(value: unknown): GeneralImageMultiPlanPlanningContext | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'trigger', 'minPlans', 'maxPlans', 'maxPaidImageBranches', 'maxConcurrentOnDevice'],
    optional: ['complementaryMerge'],
  });
  if (!v || v.version !== GENERAL_IMAGE_MULTI_PLAN_SCHEMA) return null;
  if (typeof v.trigger !== 'string' || !BRANCHING_TRIGGERS.includes(v.trigger as GeneralImageBranchingTrigger)) return null;
  if (v.minPlans !== 2 || (v.maxPlans !== 2 && v.maxPlans !== 3)) return null;
  if (v.maxPaidImageBranches !== 0) return null;
  if (!count(v.maxConcurrentOnDevice, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxConcurrentOnDevice) || v.maxConcurrentOnDevice < 1) return null;
  const complementaryMerge = v.complementaryMerge === undefined ? undefined : parseComplementaryMergeHint(v.complementaryMerge);
  if (v.complementaryMerge !== undefined && !complementaryMerge) return null;
  return Object.freeze({
    version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
    trigger: v.trigger as GeneralImageBranchingTrigger,
    minPlans: 2 as const,
    maxPlans: v.maxPlans as 2 | 3,
    maxPaidImageBranches: 0,
    maxConcurrentOnDevice: v.maxConcurrentOnDevice,
    ...(complementaryMerge ? { complementaryMerge } : {}),
  });
}

export function parseGeneralImageBatchReviewContext(value: unknown): GeneralImageBatchReviewContext | null {
  const v = readExactDataRecord(value, {
    required: ['version', 'candidates', 'maxCropCandidates'],
    optional: ['shortlistedCandidateIds'],
  });
  if (!v || v.version !== GENERAL_IMAGE_BATCH_REVIEW_SCHEMA || v.maxCropCandidates !== 2) return null;
  const rawCandidates = readDenseDataArray(v.candidates, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  if (!rawCandidates || rawCandidates.length < GENERAL_IMAGE_MULTI_PLAN_LIMITS.minPlans) return null;
  const candidates: GeneralImageBatchReviewCandidateInfo[] = [];
  const seenLabels = new Set<string>();
  const seenIds = new Set<string>();
  for (const item of rawCandidates) {
    const entry = readExactDataRecord(item, {
      required: ['label', 'candidateId', 'strategy', 'base', 'helpers', 'changedPixels', 'meanAbsoluteDelta', 'maxOutsideMaskDelta', 'gateSummary'],
    });
    if (!entry) return null;
    if (typeof entry.label !== 'string' || !(GENERAL_IMAGE_MULTI_PLAN_LABELS as readonly string[]).includes(entry.label) || seenLabels.has(entry.label)) return null;
    if (!id(entry.candidateId) || seenIds.has(entry.candidateId)) return null;
    if (!text(entry.strategy, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxStrategyCharacters)) return null;
    if (entry.base !== 'source') return null;
    const helpers = readDenseDataArray(entry.helpers, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxHelpersPerBranch);
    if (!helpers || !helpers.every((h): h is string => typeof h === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(h))) return null;
    if (!count(entry.changedPixels, GENERAL_IMAGE_LIMITS.maxPixels)) return null;
    if (typeof entry.meanAbsoluteDelta !== 'number' || !Number.isFinite(entry.meanAbsoluteDelta) || entry.meanAbsoluteDelta < 0 || entry.meanAbsoluteDelta > 255) return null;
    if (!(entry.maxOutsideMaskDelta === null || count(entry.maxOutsideMaskDelta, 255))) return null;
    if (!text(entry.gateSummary, 240)) return null;
    seenLabels.add(entry.label);
    seenIds.add(entry.candidateId);
    candidates.push(Object.freeze({
      label: entry.label as GeneralImageMultiPlanLabel,
      candidateId: entry.candidateId,
      strategy: entry.strategy,
      base: entry.base,
      helpers: Object.freeze([...helpers]),
      changedPixels: entry.changedPixels,
      meanAbsoluteDelta: entry.meanAbsoluteDelta,
      maxOutsideMaskDelta: entry.maxOutsideMaskDelta,
      gateSummary: entry.gateSummary,
    }));
  }
  const inspected = v.shortlistedCandidateIds === undefined ? undefined : strings(v.shortlistedCandidateIds, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates, 80);
  if (v.shortlistedCandidateIds !== undefined && (!inspected || inspected.length !== GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates || inspected.some(cid => !seenIds.has(cid)) || new Set(inspected).size !== inspected.length)) return null;
  return Object.freeze({
    version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
    candidates: Object.freeze(candidates),
    maxCropCandidates: 2 as const,
    ...(inspected ? { shortlistedCandidateIds: inspected } : {}),
  });
}

/** Authorizes a crop command against the shortlist declared on that overview response. */
export function batchInspectionShortlist(
  batch: GeneralImageBatchReviewContext,
  proposal: Extract<GeneralImageProposal, { kind: 'inspect' }>,
): readonly string[] | null {
  if (batch.shortlistedCandidateIds || proposal.shortlist?.length !== batch.maxCropCandidates || new Set(proposal.shortlist).size !== batch.maxCropCandidates
    || proposal.views.length === 0 || proposal.views.length > GENERAL_IMAGE_LIMITS.maxInspectionViews) return null;
  const ids = batch.candidates.filter(candidate => proposal.shortlist!.includes(candidate.label)).map(candidate => candidate.candidateId);
  return ids.length === batch.maxCropCandidates && proposal.views.every(view => ids.includes(view.assetId)) ? Object.freeze(ids) : null;
}

export function batchRankingMatchesShortlist(batch: GeneralImageBatchReviewContext, ranking: readonly GeneralImageMultiPlanLabel[]): boolean {
  if (!batch.shortlistedCandidateIds) return true;
  const top = ranking.slice(0, batch.maxCropCandidates);
  return batch.shortlistedCandidateIds.every(id => batch.candidates.some(candidate => candidate.candidateId === id && top.includes(candidate.label)));
}

export function encodeBatchSubjectExclusions(allowed: Uint8Array): string | undefined {
  const bits = new Uint8Array(Math.ceil(allowed.length / 8));
  let excluded = false;
  for (let i = 0; i < allowed.length; i += 1) {
    if (allowed[i] !== 0) continue;
    bits[i >> 3] = bits[i >> 3]! | (1 << (i & 7));
    excluded = true;
  }
  return excluded ? bytesToBase64(bits) : undefined;
}

export function decodeBatchSubjectExclusions(encoded: string, pixelCount: number): Uint8Array | null {
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 1 || pixelCount > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  const bits = decodeGeneralImageBytes(encoded, Math.ceil(pixelCount / 8));
  if (!bits || pixelCount % 8 !== 0 && (bits.at(-1)! >> (pixelCount % 8)) !== 0) return null;
  return bits;
}

/** The same compact subject exclusion map narrows the worker clamp and the browser's continuation footprint. */
export function applyBatchSubjectExclusions(mask: GeneralImageAsset, excluded: Uint8Array | null): GeneralImageAsset | null {
  if (!excluded) return mask;
  const bytes = decodeGeneralImagePixels(mask);
  if (!bytes || excluded.length !== Math.ceil(mask.width * mask.height / 8)) return null;
  let changed = false;
  for (let pixel = 0; pixel < mask.width * mask.height; pixel += 1) {
    const alpha = pixel * 4 + 3;
    if ((excluded[pixel >> 3]! & (1 << (pixel & 7))) !== 0 && bytes[alpha] !== 0) {
      bytes[alpha] = 0;
      changed = true;
    }
  }
  if (!changed) return mask;
  const pixels = encodeGeneralImagePixels(mask.width, mask.height, bytes);
  return pixels ? Object.freeze({ ...mask, ...pixels }) : null;
}

function parseBatchFinding(value: unknown): GeneralImageBatchCandidateFinding | null {
  const v = readExactDataRecord(value, {
    required: ['requirementId', 'bbox', 'category', 'sourceObservation', 'candidateObservation', 'origin', 'disposition', 'severity', 'confidence', 'suggestedIntervention'],
  });
  if (!v || !id(v.requirementId)) return null;
  const bbox = readExactDataRecord(v.bbox, { required: ['x', 'y', 'width', 'height'] });
  if (!bbox || !unit(bbox.x) || !unit(bbox.y) || !unit(bbox.width) || !unit(bbox.height) || bbox.width <= 0 || bbox.height <= 0 || bbox.x + bbox.width > 1.0001 || bbox.y + bbox.height > 1.0001) return null;
  if (typeof v.category !== 'string' || !(GENERAL_IMAGE_QUALITY_CATEGORIES as readonly string[]).includes(v.category)) return null;
  if (!text(v.sourceObservation, 400) || !text(v.candidateObservation, 400)) return null;
  if (typeof v.origin !== 'string' || !(GENERAL_IMAGE_QUALITY_ORIGINS as readonly string[]).includes(v.origin)) return null;
  if (typeof v.disposition !== 'string' || !(GENERAL_IMAGE_QUALITY_DISPOSITIONS as readonly string[]).includes(v.disposition)) return null;
  if (typeof v.severity !== 'string' || !(GENERAL_IMAGE_QUALITY_SEVERITIES as readonly string[]).includes(v.severity)) return null;
  if (typeof v.confidence !== 'string' || !(GENERAL_IMAGE_QUALITY_CONFIDENCES as readonly string[]).includes(v.confidence)) return null;
  if (typeof v.suggestedIntervention !== 'string' || !(GENERAL_IMAGE_QUALITY_INTERVENTIONS as readonly string[]).includes(v.suggestedIntervention)) return null;
  if (v.disposition === 'nonissue' && (v.severity !== 'none' || v.suggestedIntervention !== 'none')) return null;
  if (v.origin === 'intentional-or-valid' && v.disposition !== 'nonissue') return null;
  return Object.freeze({
    requirementId: v.requirementId,
    bbox: Object.freeze({
      x: Math.min(1, Math.max(0, bbox.x)),
      y: Math.min(1, Math.max(0, bbox.y)),
      width: Math.min(1 - Math.min(1, Math.max(0, bbox.x)), bbox.width),
      height: Math.min(1 - Math.min(1, Math.max(0, bbox.y)), bbox.height),
    }),
    category: v.category as GeneralImageBatchCandidateFinding['category'],
    sourceObservation: v.sourceObservation,
    candidateObservation: v.candidateObservation,
    origin: v.origin as GeneralImageBatchCandidateFinding['origin'],
    disposition: v.disposition as GeneralImageBatchCandidateFinding['disposition'],
    severity: v.severity as GeneralImageBatchCandidateFinding['severity'],
    confidence: v.confidence as GeneralImageBatchCandidateFinding['confidence'],
    suggestedIntervention: v.suggestedIntervention as GeneralImageBatchCandidateFinding['suggestedIntervention'],
  });
}

/** Parses and validates a closed `batch-critique` proposal returned from ONE multi-candidate review sheet turn. */
export function parseGeneralImageBatchCritiqueProposal(value: unknown): GeneralImageBatchCritiqueProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'ranking', 'winnerLabel', 'summary', 'candidates'] });
  if (!v || v.kind !== 'batch-critique' || !text(v.summary)) return null;
  const rawRanking = readDenseDataArray(v.ranking, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  const rawCandidates = readDenseDataArray(v.candidates, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  if (!rawRanking || !rawCandidates || rawRanking.length < GENERAL_IMAGE_MULTI_PLAN_LIMITS.minPlans || rawRanking.length !== rawCandidates.length) return null;
  if (!rawRanking.every((label): label is GeneralImageMultiPlanLabel => typeof label === 'string' && (GENERAL_IMAGE_MULTI_PLAN_LABELS as readonly string[]).includes(label))) return null;
  if (new Set(rawRanking).size !== rawRanking.length) return null;
  if (v.winnerLabel !== rawRanking[0]) return null;
  const candidates: GeneralImageBatchCandidateReview[] = [];
  const seenLabels = new Set<string>();
  for (const item of rawCandidates) {
    const entry = readExactDataRecord(item, {
      required: ['label', 'verdict', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds', 'findings'],
      optional: ['uncertainReason'],
    });
    if (!entry) return null;
    if (typeof entry.label !== 'string' || !rawRanking.includes(entry.label as GeneralImageMultiPlanLabel) || seenLabels.has(entry.label)) return null;
    if (!['accept', 'revise', 'reject', 'uncertain'].includes(String(entry.verdict))) return null;
    if (entry.verdict === 'uncertain' ? (entry.uncertainReason !== 'insufficient-evidence' && entry.uncertainReason !== 'ambiguous-result') : (entry.uncertainReason !== undefined && entry.uncertainReason !== null)) return null;
    if (!text(entry.summary, 400)) return null;
    const issues = strings(entry.issues, 8, 400);
    const met = requirementIds(entry.metRequirementIds);
    const unmet = requirementIds(entry.unmetRequirementIds);
    const rawFindings = readDenseDataArray(entry.findings, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxFindingsPerCandidate);
    if (!issues || !met || !unmet || !rawFindings) return null;
    const findings = rawFindings.map(parseBatchFinding);
    if (findings.some(f => f === null)) return null;
    seenLabels.add(entry.label);
    candidates.push(Object.freeze({
      label: entry.label as GeneralImageMultiPlanLabel,
      verdict: entry.verdict as GeneralImageBatchCandidateReview['verdict'],
      ...(entry.verdict === 'uncertain' ? { uncertainReason: entry.uncertainReason as 'insufficient-evidence' | 'ambiguous-result' } : {}),
      summary: entry.summary,
      issues,
      metRequirementIds: met,
      unmetRequirementIds: unmet,
      findings: Object.freeze(findings as GeneralImageBatchCandidateFinding[]),
    }));
  }
  if (seenLabels.size !== rawRanking.length) return null;
  return Object.freeze({
    kind: 'batch-critique' as const,
    ranking: Object.freeze([...rawRanking]),
    winnerLabel: v.winnerLabel as GeneralImageMultiPlanLabel,
    summary: v.summary,
    candidates: Object.freeze(candidates),
  });
}

export function batchCandidateReviewCoversRequirements(
  review: Pick<GeneralImageBatchCandidateReview, 'metRequirementIds' | 'unmetRequirementIds'>,
  visualRequirementIds: ReadonlySet<string>,
): boolean {
  const ids = [...review.metRequirementIds, ...review.unmetRequirementIds];
  return ids.length === visualRequirementIds.size
    && new Set(ids).size === ids.length
    && ids.every(id => visualRequirementIds.has(id));
}

export function batchCritiqueHasCompleteVerdicts(proposal: GeneralImageBatchCritiqueProposal, visualRequirementIds: ReadonlySet<string>): boolean {
  return proposal.candidates.every(review => (review.verdict !== 'accept' && review.verdict !== 'revise')
    || batchCandidateReviewCoversRequirements(review, visualRequirementIds));
}

export interface DetectComplementaryCandidatesInput {
  readonly candidates: readonly GeneralImageCandidate[];
  readonly requirements: readonly GeneralImageRequirementInfo[];
  readonly intentRevision: number;
  readonly gatePassed?: (candidate: GeneralImageCandidate) => boolean;
  readonly preferredPrimaryId?: string | null;
}

function openDefectCategories(candidate: GeneralImageCandidate): ReadonlySet<string> {
  const categories = new Set<string>();
  for (const finding of candidate.qualityEvidence?.findings ?? []) {
    if (finding.disposition !== 'nonissue' && finding.severity !== 'none') {
      categories.add(finding.category);
    }
  }
  return categories;
}

/**
 * Detects when two gate-passing candidates in the current intent revision satisfy different
 * requirements (or cleanly solve complementary defect categories), so the next planner turn
 * can be offered `merge_candidate_regions` with both as inputs.
 */
export function detectComplementaryCandidates(
  input: DetectComplementaryCandidatesInput,
): GeneralImageComplementaryMergeHint | null {
  const visualIds = new Set(
    input.requirements
      .filter(req => !req.proof || req.proof.kind === 'visual')
      .map(req => req.id),
  );
  const eligible = input.candidates.filter(candidate =>
    candidate.hardChecks === 'passed'
    && candidate.review !== 'unreviewed'
    && candidate.review !== 'pending'
    && candidate.review !== 'rejected'
    && candidate.reviewRevision === input.intentRevision
    && (input.gatePassed ? input.gatePassed(candidate) : true),
  );
  if (eligible.length < 2) return null;

  let bestPair: {
    score: number;
    primary: GeneralImageCandidate;
    donor: GeneralImageCandidate;
    primaryStrengths: readonly string[];
    donorStrengths: readonly string[];
  } | null = null;

  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      let left = eligible[i]!;
      let right = eligible[j]!;
      if (input.preferredPrimaryId && right.id === input.preferredPrimaryId && left.id !== input.preferredPrimaryId) {
        [left, right] = [right, left];
      }

      // 1. Requirement-level complementarity: each candidate satisfies at least one requirement the other misses.
      const leftMet = new Set(left.metRequirementIds.filter(rid => visualIds.has(rid)));
      const rightMet = new Set(right.metRequirementIds.filter(rid => visualIds.has(rid)));
      const leftOnlyReqs = [...leftMet].filter(rid => !rightMet.has(rid));
      const rightOnlyReqs = [...rightMet].filter(rid => !leftMet.has(rid));

      // 2. Per-candidate critic finding complementarity: each candidate avoids a defect category present on the other.
      const leftDefects = openDefectCategories(left);
      const rightDefects = openDefectCategories(right);
      const leftCleanWhereRightFails = [...rightDefects].filter(cat => !leftDefects.has(cat));
      const rightCleanWhereLeftFails = [...leftDefects].filter(cat => !rightDefects.has(cat));

      const hasReqComplement = leftOnlyReqs.length > 0 && rightOnlyReqs.length > 0;
      const hasFindingComplement = leftDefects.size > 0 && rightDefects.size > 0
        && leftCleanWhereRightFails.length > 0 && rightCleanWhereLeftFails.length > 0;
      if (!hasReqComplement && !hasFindingComplement) continue;

      const primaryStrengths = hasReqComplement
        ? leftOnlyReqs.map(rid => `met:${rid}`)
        : leftCleanWhereRightFails.map(cat => `clean:${cat}`);
      const donorStrengths = hasReqComplement
        ? rightOnlyReqs.map(rid => `met:${rid}`)
        : rightCleanWhereLeftFails.map(cat => `clean:${cat}`);

      const score = (hasReqComplement ? 100 : 0)
        + (leftOnlyReqs.length + rightOnlyReqs.length) * 10
        + leftCleanWhereRightFails.length + rightCleanWhereLeftFails.length
        + (input.preferredPrimaryId && left.id === input.preferredPrimaryId ? 5 : 0);

      if (!bestPair || score > bestPair.score) {
        bestPair = {
          score,
          primary: left,
          donor: right,
          primaryStrengths: Object.freeze(primaryStrengths),
          donorStrengths: Object.freeze(donorStrengths),
        };
      }
    }
  }

  if (!bestPair) return null;
  return Object.freeze({
    primaryCandidateId: bestPair.primary.id,
    donorCandidateId: bestPair.donor.id,
    primaryAssetId: 'previous-candidate',
    donorAssetId: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
    primaryStrengths: bestPair.primaryStrengths,
    donorStrengths: bestPair.donorStrengths,
    suggestedHelper: 'merge_candidate_regions' as const,
  });
}
