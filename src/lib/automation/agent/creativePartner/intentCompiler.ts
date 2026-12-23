import { noirCurveEndpoints, subjectVignettePlacement } from './lookPhotoAnalysis';
import { colourCastOperations, photoComplaintCorrectionWords, readColourCastRequest, readMeasuredWish, readPhotoComplaint, readPhotoStatement } from './namedProblems';
import { measuredEnhancement } from './measuredEnhancement';
import { MARK_REMOVAL_INITIAL_PERMILLE, readMarkRemovalRequest } from './markRemovalRequest';
import { isNoiseReductionRequest } from '@/lib/command/commandAliases';
import { CONVERSATIONAL_EDGE_FILLER_V1, stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { consolidateCreativeAssignmentClausesV1, foldCompatibleCarriedOperationsV1, pruneNeutralCarriedOperationsV1 } from './clauseLedger';
import { repairAskSpellingV1 } from './spellingRepair';
import { bisectSteeringIntervalV1, readComparativeSteeringV1, readSteeringFollowUpPhraseV1, stepSteeringValueV1 } from './steeringPhrases';
import { readCreativeAssignmentEarlierReferenceV1, withoutCreativeAssignmentEarlierReferenceV1 } from './earlierKeepWords';
import { readWholeFrameLook } from './lightBackgroundProduct';
import { COLOR_RANGES, readColorTreatment } from './colorTreatments';
import { issueSubjectBackgroundCapabilityV1, subjectBackgroundCapabilityAdmitsV1 } from './regions/subjectBackgroundCapability';
import { stripCreativeAssignmentAreaPointingWordsV1 } from './regions/areaPointingWords';
import { readCreativeAssignmentAreaPrivacyWordsV1 } from './regions/areaPrivacyWords';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { SUBJECT_NOUN_RE } from './regions/subjectNouns';
import { autoCorrectionKind } from './autoCorrectionRequest';
import { isCompositeIntegrationRequestV1 } from './compositeRequest';
import { isSizedProductFrameV1, productCropRectV1, readProductCropIntentV1, readProductFramingIntentV1, stepProductFramingV1 } from './productFramingIntent';
import { asksToRemoveShadowV1, isContactShadowV1, readContactShadowIntentV1, SHADOW_SOFTNESS_STEP_V1, stepContactShadowV1 } from './regions/contactShadowIntent';
import {
  safeTemperaturePermille, safeTintPermille, type PhotoStatistics,
} from './photoStatistics';
import {
  linearToSrgbUnit,
  srgbByteToLinear,
  isStudioLightBackground,
  safeNegativeExposureMilliEv,
  safePositiveExposureMilliEv,
  solveSafeContrast,
  autoCorrection,
  estimateWhiteBalance,
} from './photoCorrection';
import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentClauseV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentOperationV1, CreativeAssignmentRefusedV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1, creativeAssignmentFieldRangesV1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentCp2OperationValueV1, parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { describeCreativeAssignmentProgramV1, isAdmittedCreativeAssignmentProgramV1, readCreativeAssignmentProgramV1, updateCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1, type CreativeAssignmentLayerProgramV1 } from './assignmentProgram';
import { creativeAssignmentOperationSupportV1 } from './capabilityRelease';
import { creativeAssignmentLookV1, type CreativeAssignmentLookV1 } from './treatmentMapping';
import {
  applyCropIntentV1, applyDenoiseIntentV1, cropOperationFromRectV1, cropToAreaOperationV1, readCropIntentV1, readCropToAreaIntentV1,
  readDenoiseIntentV1, readStraightenIntentV1, stepStraightenFollowUpV1,
  type CreativeAssignmentStraightenProposalV1, type CreativeAssignmentSubjectBoundsV1,
} from './geometryAndNoise';
export { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Submission Contract and Order — Clause budget, submitted clause ids, scope keys, and operation order define one submission.
//   2. Property Steps and Vocabulary — Step sizes, adjective and phrase tables, follow-up scale, and neutral values are one worded surface.
//   3. Operation Values and Field Changes — Origin-clamped values, slot lookup, field diffs, edge filler, and look-alike graphs share value semantics.
//   4. Wording and Follow-up Reading — Tokenised readings (after bounded spelling repair) classify bare, steering, and contextual follow-ups before any clause is parsed.
//   5. Follow-up and Look Resolution — Follow-up kinds (including crop framing and 0.25° straighten steps) and named looks resolve against the live graph into parsed items.
//   6. Photo-aware Value Planning — Measured photo statistics choose safe exposure, contrast, colour, and look values.
//   7. Clause Parsing — Token scanning, already-satisfied readings, clause parsing, whole-photo crop/straighten/denoise drafts, and named treatments read one clause.
//   8. Submission Splitting and Exploration — Held connectives, clause splitting, exploration directions, and inspection questions shape the submission.
//   9. Interpretation — Clause combination, refusals, the clause ledger's consolidation and over-budget split, and the local and model interpreters produce the submitted result.
//   10. Applying and Scaling Values — Inert value application and strength scaling reuse the same scope and slot semantics.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Submission Contract and Order ─────────────────────────────────────────

type Result = Awaited<ReturnType<CreativeAssignmentStagePortsV1['interpret']>>;
type OperationKind = CreativeAssignmentOperationValueV1['kind'];
type Parsed = Readonly<{ operation: CreativeAssignmentOperationValueV1 | null; scope: CreativeAssignmentScopeV1; support: CreativeAssignmentSupportV1 }>;
/**
 * `.codex/cp0-contracts-and-decisions.md` § 35 as amended (R101): the clauses ONE submission may carry.
 * Spent here, on the words a
 * person just wrote, and separately on the clauses carried in beside them; the brief's own list
 * bound is twice this, so that carried clauses stay listed rather than being evicted.
 */
export const CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1 = 8;
/**
 * R112: the clause ids one submission asked for, stated by the interpretation that decided them.
 * Nothing downstream can recover this set from the brief: a carried clause and a current one are
 * both listed and identical in shape, and a carried *executable* clause is not even unmet, so
 * subtracting the carried-unmet ids leaves it inside a subset it was never part of. Stated here,
 * where the budget above is spent, it is bounded by that budget by construction.
 */
export type CreativeAssignmentSubmittedInterpretationV1 =
  Extract<Result, { code: 'interpreted' }> & Readonly<{
    submittedClauseIds: readonly string[];
    clauseBudgetExceeded?: boolean;
    appliedWordings?: readonly string[];
    overflowWordings?: readonly string[];
  }>;
/** Reads a stated submitted set. A set that is unreadable or over budget is no statement at all. */
export function creativeAssignmentSubmittedClauseIdsV1(value: unknown): readonly string[] | null {
  const stated = (value as Readonly<{ submittedClauseIds?: unknown }> | null | undefined)?.submittedClauseIds;
  return Array.isArray(stated) && stated.length > 0 && stated.length <= CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1
    && stated.every((id): id is string => typeof id === 'string' && id.length > 0)
    && new Set(stated).size === stated.length ? Object.freeze([...stated]) : null;
}
/** Reads the overflow wordings left out when an over-budget request applied its fitting prefix. */
export function creativeAssignmentClauseBudgetOverflowV1(value: unknown): readonly string[] | null {
  const candidate = value as Readonly<{ clauseBudgetExceeded?: unknown; overflowWordings?: unknown }> | null | undefined;
  if (candidate?.clauseBudgetExceeded !== true) return null;
  const overflow = candidate.overflowWordings;
  return Array.isArray(overflow) && overflow.every((item): item is string => typeof item === 'string')
    ? Object.freeze([...overflow])
    : Object.freeze([]);
}
const sameScope = (a: CreativeAssignmentScopeV1, b: CreativeAssignmentScopeV1): boolean => a.kind === b.kind && (a.kind === 'whole-photo' || b.kind === 'region' && a.regionId === b.regionId);
const scopeKey = (scope: CreativeAssignmentScopeV1): string => scope.kind === 'whole-photo' ? 'global' : `region:${scope.regionId}`;
const order: readonly string[] = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
const sortOperations = (graph: Pick<CreativeAssignmentGraphV1, 'regions'>, operations: CreativeAssignmentOperationV1[]): void => {
  const rank = (scope: CreativeAssignmentScopeV1): number => scope.kind === 'whole-photo' ? -1 : graph.regions.findIndex(region => region.regionId === scope.regionId);
  operations.sort((a, b) => rank(a.scope) - rank(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
};

/**
 * MAGIC1 L1: what the conversation has done so far, as the coordinator records it, carried on the
 * stage request beside the words. An absent or unreadable record reads as "nothing has changed yet".
 * - `lastChange` is the last request that named what to change ("Make it warmer", "make it pop"): the
 *   graphs either side of it at the strength its words asked for, and the distinct wordings that asked.
 *   "Less", "more", "half as much" refer to it, so "a bit less" then "more" means more warmth again,
 *   and it survives a Keep, so after a Keep "a bit less" starts a new draft from the kept value.
 * - `lastStep` is the newest change still unkept in the draft — what "undo that" steps back. Null once
 *   it is kept: the interpreter never steps a kept change back. Ask's host does, when "undo that" refers
 *   to the Keep: it runs the one History Undo of that Keep and puts the kept edit back as the draft.
 * - `firstStep` is the earliest unkept change in the draft, which "go back to the first one" restores.
 * - `baselineGraph` is the kept graph before unkept draft steps, which "start over" restores.
 * - `earlierKeep` is what an earlier visit kept on this photo, read from the photo's edit memory. It
 *   answers "than last time", "same as before" and "undo the warm look" only while this visit has
 *   made no change of its own: once it has, those words refer to that change instead.
 */
export type CreativeAssignmentConversationV1<Snapshot = CreativeAssignmentGraphV1> = Readonly<{
  lastChange: Readonly<{ before: Snapshot; after: Snapshot; wordings: readonly string[] }> | null;
  lastStep: Readonly<{ before: Snapshot; after: Snapshot }> | null;
  firstStep?: Readonly<{ before: Snapshot; after: Snapshot }> | null;
  baselineGraph?: Snapshot | null;
  triedDirections?: readonly string[];
  steeringTrail?: readonly Readonly<{ text: string; before: Snapshot; after: Snapshot }>[];
  earlierKeep?: CreativeAssignmentEarlierKeepV1 | null;
}>;
/**
 * The whole-photo operations an earlier visit kept, at their kept values. `onPhoto` says whether
 * the photo still carries them exactly as they were kept: then a new draft stacks on top of them,
 * and otherwise it starts again from the kept values.
 */
export type CreativeAssignmentEarlierKeepV1 = Readonly<{
  operations: readonly CreativeAssignmentOperationValueV1[];
  wordings: readonly string[];
  onPhoto: boolean;
  /** History retired some of this Keep's nodes with a pixel change. */
  baked?: true;
}>;
type InterpretInput = CreativeAssignmentStageRequestV1 & Readonly<{
  text: string;
  conversation?: CreativeAssignmentConversationV1 | null;
  photoStatistics?: PhotoStatistics | null;
  regionPhotoStatistics?: PhotoStatistics | null;
  hasMarkedTarget?: boolean;
  requireRegionalAdjustment?: boolean;
  subjectBounds?: CreativeAssignmentSubjectBoundsV1 | null;
  /** The marked area's bounding box in source pixels, read only by “crop to this” and “pixelate this”; the mask itself stays in the host. */
  markedAreaBounds?: CreativeAssignmentSubjectBoundsV1 | null;
  straightenProposal?: CreativeAssignmentStraightenProposalV1 | null;
  markRemovalReady?: boolean;
  markRemovalInMarkedArea?: boolean;
  stepOffset?: number;
}>;

type ProgramConversation = CreativeAssignmentConversationV1<CreativeAssignmentLayerProgramV1>;
type ProgramInput = Omit<InterpretInput, 'graph' | 'conversation'> & Readonly<{
  program: CreativeAssignmentLayerProgramV1;
  conversation?: ProgramConversation | null;
}>;
type PlanSnapshot = CreativeAssignmentGraphV1 | CreativeAssignmentLayerProgramV1;
type ProgramInterpretation = Omit<CreativeAssignmentSubmittedInterpretationV1, 'graph'> & Readonly<{
  program: CreativeAssignmentLayerProgramV1;
}>;

function readProgramConversation(conversation: CreativeAssignmentConversationV1 | null | undefined): ProgramConversation | null {
  if (!conversation) return null;
  const readStep = (step: CreativeAssignmentConversationV1['lastStep'] | undefined) => {
    const before = step ? readCreativeAssignmentProgramV1(step.before) : null;
    const after = step ? readCreativeAssignmentProgramV1(step.after) : null;
    return before && after ? { before, after } : null;
  };
  const last = readStep(conversation.lastChange);
  return {
    ...conversation,
    lastChange: last ? { ...last, wordings: conversation.lastChange!.wordings } : null,
    lastStep: readStep(conversation.lastStep),
    firstStep: readStep(conversation.firstStep),
    steeringTrail: conversation.steeringTrail?.flatMap(step => {
      const graphs = readStep(step);
      return graphs ? [{ ...graphs, text: step.text }] : [];
    }),
    baselineGraph: conversation.baselineGraph ? readCreativeAssignmentProgramV1(conversation.baselineGraph) : null,
  };
}

function readProgramInput(input: InterpretInput): ProgramInput | null {
  const { graph, conversation, ...request } = input;
  const program = readCreativeAssignmentProgramV1(graph);
  return program ? { ...request, program, conversation: readProgramConversation(conversation) } : null;
}

const operationsOf = (snapshot: PlanSnapshot) =>
  'pre' in snapshot ? snapshot.pre.map(layer => layer.operation) : snapshot.operations;

// ── 2. Property Steps and Vocabulary ─────────────────────────────────────────

/** The qualities a person can name. Each moves fields of the admitted native operations. */
export type CreativeAssignmentPropertyV1 = 'temperature' | 'exposure' | 'brightness' | 'contrast' | 'vibrance' | 'saturation' | 'vivid'
  | 'colourPop' | 'clarity' | 'cleaner' | 'natural' | 'blur' | 'sharpen' | 'whiten' | 'pop' | 'moody' | 'vintage' | 'cinematic' | 'softer' | 'monochrome'
  | 'tint' | 'goldenHour' | 'winter' | 'autumn' | 'pastel' | 'night' | 'highKey' | 'lowKey' | 'noir'
  | 'vignette' | 'grain' | 'sepia' | 'glow' | 'dreamy' | 'shadows' | 'highlights' | 'dynamicRange'
  | 'film' | 'appetizing';
type Step = readonly [kind: OperationKind, field: string, step: number, small: number];
/** `absolute`: the steps are values to set, not amounts to add — "black and white" is a place, not a direction. */
type PropertySpec = Readonly<{ steps: readonly Step[]; numbers: 'permille' | 'ev' | 'pixels' | 'none'; label: string | null; absolute?: true }>;

const K_EX = 'exposure', K_CU = 'curves', K_BC = 'brightness-contrast', K_TE = 'temperature', K_VI = 'vibrance', K_CL = 'clarity';
const K_SH = 'shadows-highlights', K_VG = 'vignette', K_ST = 'split-tone';
const F_EX = 'exposureMilliEv', F_BR = 'brightnessPermille', F_CO = 'contrastPermille', F_TE = 'temperaturePermille', F_TI = 'tintPermille';
const F_VI = 'vibrancePermille', F_SA = 'saturationPermille', F_CL = 'amountPermille', F_SH = 'shadowsPermille', F_HI = 'highlightsPermille';
const F_BK = 'blackPermille', F_TO = 'toePermille', F_MD = 'midPermille', F_SL = 'shoulderPermille', F_WH = 'whitePermille';
const prop = (steps: readonly Step[], numbers: PropertySpec['numbers'] = 'none', label: string | null = null, absolute?: true): PropertySpec =>
  absolute ? { steps, numbers, label, absolute } : { steps, numbers, label };
const p1 = (kind: OperationKind, field: string, step: number, small: number, numbers: PropertySpec['numbers'] = 'permille'): PropertySpec =>
  prop([[kind, field, step, small]], numbers);

/**
 * MAGIC1 L3: the step a bare request takes, chosen by eye on the flattened sample and by the mean
 * pixel change it produces there (each starting point at least 6 of 255 on a 24×24 downsample,
 * without tipping into garish). "A bit", "slightly" and "less" take the small step, about a third.
 * A recipe ("make it pop") is a fixed set of these slider steps, never a model and never a look the
 * native graph cannot express.
 */
export const CREATIVE_ASSIGNMENT_STEPS_V1: Readonly<Record<CreativeAssignmentPropertyV1, PropertySpec>> = Object.freeze({
  shadows: p1(K_SH, F_SH, 350, 120),
  highlights: p1(K_SH, F_HI, 350, 120),
  dynamicRange: prop([[K_SH, F_SH, 350, 120], [K_SH, F_HI, -350, -120]], 'none', 'Lifted shadows and recovered highlights'),
  glow: p1('glow', 'glowPermille', 500, 170),
  dreamy: p1('glow', 'glowPermille', 170, 60),
  sepia: p1('sepia', 'sepiaPermille', 700, 230),
  grain: p1('film-grain', 'grainPermille', 200, 70),
  vignette: p1(K_VG, 'vignettePermille', -350, -120),
  temperature: p1(K_TE, F_TE, 480, 160),
  exposure: p1(K_EX, F_EX, 350, 120, 'ev'),
  brightness: p1(K_BC, F_BR, 150, 50),
  contrast: p1(K_BC, F_CO, 150, 50),
  vibrance: p1(K_VI, F_VI, 250, 80),
  saturation: p1(K_VI, F_SA, 150, 50),
  vivid: prop([[K_VI, F_VI, 300, 100], [K_VI, F_SA, 120, 40]], 'permille'),
  colourPop: p1(K_VI, F_VI, 320, 105),
  clarity: p1(K_CL, F_CL, 150, 50),
  cleaner: prop([[K_CL, F_CL, 140, 45], [K_SH, F_SH, 120, 40]], 'none', 'Cleaner'),
  natural: prop([[K_VI, F_SA, -105, -35], [K_BC, F_CO, -60, -20]], 'none', 'More natural'),
  blur: p1('gaussian-blur', 'stdDevMilliPixels', 1500, 500, 'pixels'),
  sharpen: p1('sharpen', 'scalePermille', 900, 300),
  whiten: prop([[K_EX, F_EX, 240, 80], [K_VI, F_SA, -350, -120]], 'none', 'Whiter'),
  pop: prop([[K_BC, F_CO, 120, 40], [K_VI, F_VI, 250, 80]], 'none', 'More pop'),
  moody: prop([
    [K_CU, F_BK, 16, 6], [K_CU, F_TO, -68, -24], [K_CU, F_MD, -106, -35], [K_CU, F_SL, -98, -32], [K_CU, F_WH, -82, -28],
    [K_VI, F_VI, 70, 25], [K_VI, F_SA, -195, -65], [K_VG, 'vignettePermille', -200, -65],
  ], 'none', 'Moodier'),
  vintage: prop([[K_BC, F_BR, 40, 15], [K_BC, F_CO, -120, -40], [K_TE, F_TE, 250, 80], [K_VI, F_SA, -150, -50]], 'none', 'Vintage feel'),
  cinematic: prop([
    [K_CU, F_BK, 24, 8], [K_CU, F_TO, -96, -32], [K_CU, F_MD, -34, -12], [K_CU, F_SL, 28, 10], [K_CU, F_WH, -72, -24],
    [K_TE, F_TE, -85, -30], [K_VI, F_VI, 85, 30], [K_VI, F_SA, -175, -60], [K_VG, 'vignettePermille', -280, -95], [K_ST, 'splitTonePermille', 350, 115],
  ], 'none', 'Cinematic feel'),
  softer: prop([[K_BC, F_CO, -80, -25], [K_CL, F_CL, -200, -70]], 'none', 'Softer'),
  // MAGIC1 L3 (ADR 0099): full desaturation on the native vibrance effect, which reaches grey at
  // saturation −1 only with vibrance 0 (`amt = saturation + vibrance × (1 − sat)`). Reachable on the
  // device only; the model route keeps CP2 § 2 and so cannot propose it.
  monochrome: prop([[K_VI, F_SA, -1000, -1000], [K_VI, F_VI, 0, 0]], 'none', 'Black and white', true),
  // Everyday recipes share the same native slots and steering as the original recipes.
  tint: p1(K_TE, F_TI, 150, 50),
  goldenHour: prop([[K_EX, F_EX, 150, 50], [K_TE, F_TE, 400, 130], [K_TE, F_TI, 60, 20], [K_VI, F_VI, 150, 50]], 'none', 'Golden hour'),
  winter: prop([[K_EX, F_EX, 200, 65], [K_TE, F_TE, -350, -115], [K_VI, F_SA, -120, -40]], 'none', 'Winter tones'),
  autumn: prop([[K_TE, F_TE, 350, 115], [K_VI, F_VI, 200, 65]], 'none', 'Autumn tones'),
  pastel: prop([[K_BC, F_BR, 80, 25], [K_BC, F_CO, -150, -50], [K_VI, F_SA, -200, -65]], 'none', 'Pastel'),
  night: prop([[K_EX, F_EX, -600, -200], [K_TE, F_TE, -250, -80], [K_VI, F_SA, -150, -50]], 'none', 'Night look'),
  highKey: prop([[K_EX, F_EX, 600, 200], [K_BC, F_CO, -120, -40]], 'none', 'High key'),
  lowKey: prop([[K_EX, F_EX, -600, -200], [K_BC, F_CO, 180, 60]], 'none', 'Low key'),
  noir: prop([[K_BC, F_CO, 250, 80], [K_VI, F_SA, -1000, -1000], [K_VI, F_VI, 0, 0]], 'none', 'Noir: black and white, more contrast', true),
  film: prop([
    [K_CU, F_BK, 24, 8], [K_CU, F_TO, -48, -16], [K_CU, F_MD, 15, 5], [K_CU, F_SL, 21, 7], [K_CU, F_WH, -54, -18],
    [K_TE, F_TE, 150, 50], [K_VI, F_VI, 90, 30], [K_VI, F_SA, -90, -30],
    ['film-grain', 'grainPermille', 180, 60], [K_VG, 'vignettePermille', -180, -60],
  ], 'none', 'Film look'),
  appetizing: prop([[K_BC, F_CO, 105, 35], [K_CL, F_CL, 120, 40], [K_VI, F_VI, 240, 80], [K_SH, F_SH, 150, 50]], 'none', 'More appetizing'),
} satisfies Record<CreativeAssignmentPropertyV1, PropertySpec>);

/** Which way a property word points on its own: +1/−1, or 0 for a noun that needs "more", "less" or a number. */
type Implied = 1 | -1 | 0;
function adjTable(rows: readonly (readonly [string, CreativeAssignmentPropertyV1, Implied])[]): Readonly<Record<string, readonly [CreativeAssignmentPropertyV1, Implied]>> {
  const out: Record<string, readonly [CreativeAssignmentPropertyV1, Implied]> = {};
  for (const [keys, property, implied] of rows) {
    const pair = [property, implied] as const;
    for (const key of keys.split('|')) out[key] = pair;
  }
  return Object.freeze(out);
}
function phraseTable(rows: readonly (readonly [string, string])[]): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [keys, target] of rows) for (const key of keys.split('|')) out[key] = target;
  return Object.freeze(out);
}
const verbObj = (verbs: string, objs: string): string => verbs.split('|').flatMap(v => objs.split('|').flatMap(obj => [`${v} the ${obj}`, `${v} ${obj}`])).join('|');
const GLARE_VERB_PHRASES = verbObj('reduce|tone down|dial back|tame|soften|calm|lower|fix|remove', 'glare');
/**
 * The glare wordings Ask drafts on the device as recovered highlights (the phrase table below joins exactly these).
 * That draft only pulls the highlights down, so `glareHonesty.ts` reads this list to say the glare itself is still
 * there and to offer the engine's glare repair.
 */
export const CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1: readonly string[] = Object.freeze([...GLARE_VERB_PHRASES.split('|'), 'less glare', 'too much glare']);
/**
 * MAGIC1 L4: every word Ask reads, in one table. A property word names what to change and the
 * direction it implies by itself; nouns ("contrast", "temperature") take "up"/"down" as direction,
 * adjectives and verbs ("warmer", "cool it down") do not. Phrases of several words are joined before
 * reading, and the follow-up phrases below are matched on the whole clause.
 */
export const CREATIVE_ASSIGNMENT_VOCABULARY_V1 = Object.freeze({
  adjectives: adjTable([
    ['lifted-shadows', 'shadows', 1], ['deepened-shadows', 'shadows', -1],
    ['recovered-highlights', 'highlights', -1], ['brighter-highlights|glaring', 'highlights', 1],
    ['hdr', 'dynamicRange', 1], ['glow', 'glow', 1], ['dreamy', 'dreamy', 1], ['sepia', 'sepia', 1],
    ['grain|grainy', 'grain', 1], ['vignette', 'vignette', 1], ['white-vignette', 'vignette', -1],
    ['warm|warmer|warmth|warming|warmed|yellow|orange', 'temperature', 1],
    ['cool|cooler|cooling|colder|cold|blue', 'temperature', -1],
    ['bright|brighter|brighten|lighter|lighten|overexpose', 'exposure', 1],
    ['dark|darker|darken|underexpose|dim', 'exposure', -1],
    ['vivid|vivider|vibrant|colorful|colourful', 'vivid', 1],
    ['saturated', 'saturation', 1], ['muted', 'saturation', -1],
    ['blur|blurry|blurrier|soften', 'blur', 1],
    ['sharpen|sharper|sharp|crisper|crisp|crispen|unsharp', 'sharpen', 1],
    ['whiten|whiter', 'whiten', 1],
    ['pop|punchier|punchy|punch|pops|dull', 'pop', 1],
    ['moody|moodier', 'moody', 1], ['vintage|retro', 'vintage', 1], ['cinematic|filmic', 'cinematic', 1],
    ['softer|gentler|smooth|smoother', 'softer', 1], ['harsh', 'softer', -1],
    ['monochrome|grayscale|greyscale|desaturate|desaturated', 'monochrome', 1],
    ['green', 'tint', -1], ['magenta|pink', 'tint', 1],
    ['flat|flatter', 'contrast', -1], ['contrasty', 'contrast', 1],
    ['richer', 'vibrance', 1], ['colour-pop', 'colourPop', 1], ['cleaner', 'cleaner', 1], ['natural', 'natural', 1],
    ['muddy', 'clarity', -1], ['goldenhour', 'goldenHour', 1], ['winter', 'winter', 1], ['autumn', 'autumn', 1],
    ['pastel', 'pastel', 1], ['night', 'night', 1], ['highkey|airy', 'highKey', 1], ['lowkey', 'lowKey', 1], ['noir', 'noir', 1],
    ['film-look|analog|analogue|35mm', 'film', 1], ['appetizing|appetising|mouthwatering|delicious', 'appetizing', 1],
  ]),
  nouns: adjTable([
    ['shadows', 'shadows', 1], ['highlights', 'highlights', -1],
    ['temperature', 'temperature', 0], ['exposure', 'exposure', 0], ['brightness', 'brightness', 1], ['contrast', 'contrast', 1],
    ['vibrance', 'vibrance', 1], ['saturation', 'saturation', 1], ['colour|color|colours|colors', 'saturation', 0], ['clarity', 'clarity', 1], ['sharpness', 'sharpen', 1],
  ]),
  increase: Object.freeze('more|increase|raise|boost|add|up|higher|stronger|extra'.split('|')),
  decrease: Object.freeze('less|decrease|reduce|lower|down|weaker|fewer'.split('|')),
  /** Words that make the step the small one. "less" does too: it corrects rather than reverses. */
  small: Object.freeze('bit|little|slightly|touch|tad|smidge|smidgen|tiny|less|subtle|subtly|gently|soft|gentle|slight|mild'.split('|')),
  /** With a number, these make it a change from the current value instead of a value to set. */
  relative: Object.freeze('by|increase|decrease|reduce|raise|lower|add|boost'.split('|')),
  filler: Object.freeze("please|make|it|its|it's|is|the|this|that|photo|image|picture|area|region|selection|selected|whole|entire|globally|overall|a|an|some|much|to|set|again|further|even|just|give|look|looks|feel|style|tone|tones|turn|bring|get|convert|change|switch|room|scene|shot|space|detail|details|fur|can|you|could|would|ev|stop|stops|px|pixels|way|lot|lots|very|super|really|bit|of|more".split('|')),
  /** Several words read as one before anything else, so "black and white" is not split on its "and". */
  phrases: phraseTable([
    [`${verbObj('lift|brighten|lighten|open|open up', 'shadows|dark areas|dark parts|darks')}|lifted shadows|more shadow detail|shadow detail|less harsh shadows|harsh shadows|soften the shadows|soften shadows`, 'lifted-shadows'],
    [`${verbObj('deepen|darken|crush', 'shadows')}|deeper shadows`, 'deepened-shadows'],
    [`${verbObj('recover|darken|tame|calm down|calm|soften|pull back|bring back|save', 'highlights')}|${verbObj('bring out|bring back|recover|show', 'clouds|cloud detail')}|${GLARE_VERB_PHRASES}|more cloud detail|less glare|too much glare|the sky is blown out|too bright in the highlights`, 'recovered-highlights'],
    ['brighter highlights|brighten the whites|whiter whites', 'brighter-highlights'],
    ['more dynamic range|dynamic range', 'hdr'], ['film grain', 'grain'],
    ['gaussian blur', 'blur'], ['unsharp mask', 'sharpen'],
    ['darken the edges|darken the corners', 'vignette'], ['white vignette', 'white-vignette'],
    ['black and white|black & white|b&w|b & w', 'monochrome'], ['teal and orange|teal & orange', 'teal-orange'],
    ['not so|not as|not too|too much|tone down|dial back|ease off', 'less'], ['too', 'overly'], ['a lot', 'lot'],
    ['colour back', 'more colour'], ['color back', 'more color'],
    ['golden hour|sunset glow|golden sunset|sunset look', 'goldenhour'],
    ['high key|feel airy and bright|airy and bright|bright and airy|light and airy', 'highkey'],
    ['low key', 'lowkey'],
    ['high contrast black and white|black and white high contrast|bw high contrast|high contrast monochrome|monochrome high contrast', 'noir'],
    ['faded vintage|faded retro|washed out vintage', 'vintage'],
    ['look like film|looks like film|like film|analog film|analogue film|35mm film', 'film-look'],
    ['softer light', 'softer'], ['more dramatic|deeper blacks|more punch', 'more contrast'],
    ['the colours pop|the colors pop|colours pop|colors pop|pop the colours|pop the colors|boost the colours|boost the colors', 'colour-pop'],
    ['make it washed out', 'matte-fade'], ['less washed out|less dull', 'a bit pop'], ['too washed out|washed out|too dull', 'pop'],
    ['liven it up|liven up|perk it up|perk up|jazz it up|spice it up|livelier|more lively|more life', 'pop'], ['clean it up', 'cleaner'], ['natural colours|natural colors', 'natural'],
    ['mute the colours|mute the colors|mute it', 'muted'], ['richer colors|richer colours|colors richer|colours richer', 'richer'],
    ['warm tones', 'warm'], ['cool tones', 'cool'], ['autumn tones', 'autumn'], ['look like winter', 'winter'],
    ['pink tint|tint it pink', 'pink'], ['green tint|tint it green', 'green'], ['magenta tint|tint it magenta', 'magenta'],
  ]),
  /** Whole-clause follow-ups (CP1 § 5). Matched after the joins above and with "please"/"just" removed. */
  followUps: Object.freeze([
    [/^(?:undo|revert|reverse)(?: (?:that|it|this|the last(?: change| one)?|last change))?$/u, 'undo'],
    [/^(?:(?:go|step) back(?: one(?: step)?)?|(?:no,? )?(?:take|put|change|switch) (?:it|that|this) back)$/u, 'undo'],
    [/^(?:back|back to how it was|back to before|go back to before|(?:no,? )?not that(?: one)?)$/u, 'undo'],
    [/^(?:scrap|forget|cancel|ditch) (?:that|it|this)$|^never ?mind(?: that)?$/u, 'undo'],
    // A named look ("undo the warm look") is read in context: see `readNamedUndoV1`.
    [/^(?:undo|remove|drop|lose|reverse|revert|take off|get rid of) (?:the|that|my|this) (?:look|edit|change)$/u, 'undo'],
    // With an open draft "undo everything" clears it (`clearsDraft`); after a Keep there is that one change to undo.
    [/^undo (?:what (?:i|you|we) did|everything(?: (?:i|you|we) did)?)$/u, 'undo'],
    [/^(?:(?:go |step |take it )?back to (?:the )?first(?: one| draft| edit| look)?|(?:the )?first (?:one|draft))$/u, 'first'],
    [/^(?:start (?:over|again|from scratch)|reset(?: (?:it|that|this|all|everything))?|(?:go )?back to (?:the )?original(?: photo)?)$/u, 'reset'],
    [/^(?:half (?:as much|(?:of )?(?:that|it|this))|cut (?:that|it|this) in half|halve (?:it|that))$/u, 'half'],
    [/^(?:twice (?:as much|that)|double (?:it|that|this))$/u, 'double'],
    [/^(?:crank|turn) (?:it|that) way up$|^crank (?:it|that) up$/u, 'much-more'],
    [/^(?:again|once more|one more time)$/u, 'more'],
    [/^(?:push|take) (?:it|that) further$|^go further$|^(?:bump|turn|bring) (?:it|that) up$/u, 'more'],
    [/^(?:dial|pull|take|bring|turn) (?:it|that) (?:back|down)(?: a (?:bit|little|touch|tad))?$/u, 'less'],
    [/^(?:ease|back) off(?: on (?:it|that))?(?: a (?:bit|little|touch|tad))?$/u, 'less'],
    [/^(?:not (?:quite )?(?:that|so) strong|less strong|(?:make it )?(?:a (?:bit|little) )?subtler|(?:make it )?more subtle)$/u, 'less'],
  ] as const),
  /** Other names the shipped looks go by. A look resolves only through the Looks registry. */
  lookAliases: phraseTable([['faded|fade|matte|washed-out', 'matte-fade'], ['teal-orange', 'teal-orange']]),
});
/** MAGIC1 L1: how far a bare follow-up moves each field of the last change, as a fraction of that change. */
export const CREATIVE_ASSIGNMENT_FOLLOW_UP_SCALE_V1 = Object.freeze({
  muchMore: 1, more: 0.5, littleMore: 0.25, littleLess: -1 / 6, less: -1 / 3, muchLess: -0.6,
});

export type CreativeAssignmentFollowUpKindV1 = 'undo' | 'first' | 'reset' | 'half' | 'double' | 'more' | 'less' | 'much-more' | 'much-less';
/** The fields that say how much an operation does; the others (radius, threshold) only shape it. */
export const CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 = Object.freeze(Object.fromEntries(
  Object.entries(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1).map(([kind, params]) => [
    kind,
    Object.freeze(params.map(([f]) => f).filter(f => f !== 'radiusPixels'
      && !(kind === 'sharpen' && f !== 'scalePermille')
      && !(kind === 'crop' && (f === 'aspectWidth' || f === 'aspectHeight'))
      && !(kind === 'color-fill' && f !== 'opacityPermille')
      // A recolour's colour and measured luma say what it paints; only its amount steps.
      && !(kind === 'recolor' && f !== 'amountPermille')
      // Lift or copy is a choice, not an amount: “a bit less” must never turn a lift into a copy.
      && kind !== 'layer-from-area')),
  ]),
)) as Readonly<Record<OperationKind, readonly string[]>>;
/**
 * Neutral values for a kind: an operation present at these values changes nothing it amounts to.
 * MAGIC1 L2 item 6: Ask's sharpening radius is 1.5 px (`stdDevMilliPixels: 1500`), plainly crisper
 * at fit-to-screen with no visible halo; shape only, not amount.
 */
const NEUTRAL = Object.freeze(Object.fromEntries(
  Object.entries(CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1).map(([kind, fields]) => [
    kind,
    Object.freeze({
      ...Object.fromEntries(fields.map(f => [f, 0])),
      ...(kind === K_CL ? { radiusPixels: 8 }
        : kind === 'sharpen' ? { stdDevMilliPixels: 1500, thresholdPermille: 0 }
          : kind === 'crop' ? { aspectWidth: 0, aspectHeight: 0 }
            : kind === 'color-fill' ? { redByte: 255, greenByte: 255, blueByte: 255, transparentPermille: 0 }
              : kind === 'recolor' ? { redByte: 0, greenByte: 0, blueByte: 0, referenceLumaPermille: 500 } : {}),
    }),
  ]),
)) as Readonly<Record<OperationKind, Readonly<Record<string, number>>>>;
/** Neutral values, shared with regional draft relocation. */
export const CREATIVE_ASSIGNMENT_NEUTRAL_VALUES_V1 = NEUTRAL;

// ── 3. Operation Values and Field Changes ────────────────────────────────────

type Values = Record<string, number>;
const valuesOf = (operation: CreativeAssignmentOperationValueV1 | CreativeAssignmentOperationV1 | undefined | null): Values | null => {
  if (!operation) return null;
  const { kind: _kind, instanceId: _instance, scope: _scope, ...rest } = operation as CreativeAssignmentOperationV1;
  return { ...rest } as Values;
};
type Origin = CreativeAssignmentStageRequestV1['attempt']['origin'];
/**
 * ADR 0099: a stepped value is held inside the ranges its origin may set — the native effect's own
 * range for what a person types on the device, CP2 § 2 for the model route's inert intent values.
 */
function clampField(origin: Origin, kind: OperationKind, field: string, value: number): number {
  const range = creativeAssignmentFieldRangesV1(origin)[kind]?.find(([name]) => name === field);
  const rounded = Math.round(value);
  const clamped = range ? Math.min(range[2], Math.max(range[1], rounded)) : rounded;
  return Object.is(clamped, -0) ? 0 : clamped;
}
const parseValueFor = (origin: Origin, value: unknown): CreativeAssignmentOperationValueV1 | null =>
  origin === 'model' ? parseCreativeAssignmentCp2OperationValueV1(value) : parseCreativeAssignmentOperationValueV1(value);
const operationOf = (origin: Origin, kind: OperationKind, values: Values): CreativeAssignmentOperationValueV1 | null => parseValueFor(origin, { kind, ...values });
const findOperation = (graph: PlanSnapshot, kind: OperationKind, scope: CreativeAssignmentScopeV1) =>
  operationsOf(graph).find(operation => operation.kind === kind && sameScope(operation.scope, scope));
const inversionEnabled = (graph: PlanSnapshot, scope: CreativeAssignmentScopeV1): boolean => {
  const operation = findOperation(graph, 'invert', scope);
  return operation?.kind === 'invert' && operation.enabled !== false;
};

/** One field a change moved: from its value before the change to its value after. */
export type CreativeAssignmentFieldChangeV1 = Readonly<{ scope: CreativeAssignmentScopeV1; kind: OperationKind; field: string; from: number; to: number }>;
/** Amount fields and toggle presence that differ between graphs, in canonical operation order. */
export function creativeAssignmentFieldChangesV1(before: PlanSnapshot, after: PlanSnapshot): readonly CreativeAssignmentFieldChangeV1[] {
  const changes: CreativeAssignmentFieldChangeV1[] = [];
  const keys = new Set<string>();
  for (const operation of [...operationsOf(after), ...operationsOf(before)]) {
    const key = `${scopeKey(operation.scope)}:${operation.kind}`;
    if (keys.has(key)) continue;
    keys.add(key);
    if (operation.kind === 'invert') {
      const from = Number(inversionEnabled(before, operation.scope));
      const to = Number(inversionEnabled(after, operation.scope));
      if (from !== to) changes.push(Object.freeze({ scope: operation.scope, kind: 'invert', field: 'present', from, to }));
      continue;
    }
    const from = valuesOf(findOperation(before, operation.kind, operation.scope)) ?? NEUTRAL[operation.kind];
    const to = valuesOf(findOperation(after, operation.kind, operation.scope)) ?? NEUTRAL[operation.kind];
    const amounts = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind];
    const fields = operation.kind === 'frame-subject' ? [...amounts, 'squarePixels']
      : operation.kind === 'floor-shadow' ? [...amounts, 'softnessPermille'] : amounts;
    for (const field of fields) {
      if ((from[field] ?? 0) !== (to[field] ?? 0)) changes.push(Object.freeze({ scope: operation.scope, kind: operation.kind, field, from: from[field] ?? 0, to: to[field] ?? 0 }));
    }
    if (operation.kind === 'color-fill' && (from.opacityPermille ?? 0) > 0 && (to.opacityPermille ?? 0) > 0 && from.opacityPermille === to.opacityPermille) {
      for (const field of ['redByte', 'greenByte', 'blueByte', 'transparentPermille'] as const) {
        if ((from[field] ?? 0) !== (to[field] ?? 0)) {
          changes.push(Object.freeze({ scope: operation.scope, kind: 'color-fill', field, from: from[field] ?? 0, to: to[field] ?? 0 }));
        }
      }
    }
    if (operation.kind === 'recolor' && (from.amountPermille ?? 0) > 0 && (to.amountPermille ?? 0) > 0 && from.amountPermille === to.amountPermille) {
      for (const field of ['redByte', 'greenByte', 'blueByte', 'referenceLumaPermille', 'sourceFinishRgb24', 'finishLayers'] as const) {
        if ((from[field] ?? 0) !== (to[field] ?? 0)) {
          changes.push(Object.freeze({ scope: operation.scope, kind: 'recolor', field, from: from[field] ?? 0, to: to[field] ?? 0 }));
        }
      }
    }
  }
  return Object.freeze(changes.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)));
}

/**
 * MAGIC1 L2 (item 1): conversational words at the EDGES of a clause, which never change what it
 * asks. People type the way they talk — "and warmer", "ok, a bit less", "can you make it pop please".
 * Stripped repeatedly from the start and the end of each clause, as whole words, before anything else
 * reads it; never from the middle, so a content word that happens to be one of these keeps its place.
 * "A bit" is deliberately absent: at either edge it asks for the small step, which is meaning.
 */
export const CREATIVE_ASSIGNMENT_CLAUSE_EDGE_FILLER_V1 = CONVERSATIONAL_EDGE_FILLER_V1;
/** Lower-cased text without its edge filler. Punctuation that separated the filler goes with it. */
function stripClauseEdges(text: string): string {
  return stripConversationalEdgesV1(text);
}

/**
 * MAGIC1 L2 item 3: whether two graphs make the same photo — every treatment present in either, read
 * at its neutral values when absent, has the same amounts, and the same shape wherever it does
 * anything. A treatment at zero amount changes nothing whatever its radius. (An explicit zero
 * temperature still clamps HDR input natively; on the editor's 8-bit sources that is no change.)
 * An area counts only while something works in it; a different held protection is never alike.
 */
export function creativeAssignmentGraphsLookAlikeV1(left: CreativeAssignmentGraphV1, right: CreativeAssignmentGraphV1): boolean {
  // "Undo that" leaves an area behind with every look in it at zero: the photo is the same without it.
  const working = (graph: CreativeAssignmentGraphV1) => graph.operations.filter(op => op.kind === 'layer-from-area' || !isNeutralOperationValue(op));
  const bindings = (graph: CreativeAssignmentGraphV1) => {
    const areas = new Set([graph.protection?.regionId, ...working(graph).map(op => op.scope.kind === 'region' ? op.scope.regionId : undefined)]);
    return canonicalStableJson({ regions: graph.regions.filter(region => areas.has(region.regionId)), protection: graph.protection }, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  };
  if (bindings(left) !== bindings(right)) return false;
  if (left.operationOrder === 'request' || right.operationOrder === 'request') {
    const active = (graph: CreativeAssignmentGraphV1) => working(graph).map(op => `${scopeKey(op.scope)}:${op.kind}`).join('|');
    if (active(left) !== active(right)) return false;
  }
  for (const operation of [...left.operations, ...right.operations]) {
    if (operation.kind === 'invert' && inversionEnabled(left, operation.scope) !== inversionEnabled(right, operation.scope)) return false;
    const a = valuesOf(findOperation(left, operation.kind, operation.scope)) ?? NEUTRAL[operation.kind];
    const b = valuesOf(findOperation(right, operation.kind, operation.scope)) ?? NEUTRAL[operation.kind];
    if (operation.kind === 'layer-from-area' && a.cut !== b.cut) return false;
    const amounts = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind];
    if (amounts.some(field => (a[field] ?? 0) !== (b[field] ?? 0))) return false;
    if (amounts.every(field => (a[field] ?? 0) === 0)) continue;
    if (Object.keys({ ...a, ...b }).some(field => a[field] !== b[field])) return false;
  }
  return true;
}

// ── 4. Wording and Follow-up Reading ─────────────────────────────────────────

/** Lower-cased, joined and tokenised wording. Numbers are lifted out; everything else is a token. */
type Reading = Readonly<{ text: string; tokens: readonly string[]; numbers: readonly string[] }>;
const NUMBER = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?/gu;
const CLEAN_UP_TARGET_RE = /\b(?:clean (?:(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)) )?up|clean up(?: (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)))?)\b/gu;
const FOR_SHOP_SUFFIX_RE = / for (?:(?:my|the|our|a|an) )?(?:(?:online|web|product|e-?commerce) )?(?:shop|store|listings?|website|site|catalog(?:ue)?)\b/gu;

export function namesCreativeAssignmentSelectedAreaV1(text: string): boolean {
  return /\b(?:this (?:selected )?|selected )(?:area|region|selection)\b/iu.test(text);
}

export function namesCreativeAssignmentWholePhotoV1(text: string): boolean {
  return /\b(?:whole|entire)\s+(?:photo|image)\b|\b(?:globally|overall)\b/iu.test(text);
}

function read(wording: string): Reading {
  const repaired = repairAskSpellingV1(wording).text;
  let cleaned = stripClauseEdges(repaired.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ').trim());
  if (/\bclean\b.*\bup\b/u.test(cleaned)) {
    cleaned = cleaned.replace(CLEAN_UP_TARGET_RE, 'clean it up').replace(FOR_SHOP_SUFFIX_RE, '');
  }
  let text = ` ${cleaned} `;
  const joins = Object.entries(CREATIVE_ASSIGNMENT_VOCABULARY_V1.phrases).sort((a, b) => b[0].length - a[0].length);
  for (const [phrase, joined] of joins) text = text.split(` ${phrase} `).join(` ${joined} `);
  // Partial desaturation is a direction; an unqualified request still means monochrome.
  if (/\b(?:bit|little|slightly|touch|tad|less|more)\b/u.test(text)) text = text.replace(/\bdesaturat(?:e|ed)\b/gu, 'less saturated');
  text = text.trim();
  const numbers = text.match(NUMBER) ?? [];
  const tokens = text.replace(NUMBER, ' ').split(/\s+/u).filter(Boolean);
  return { text, tokens, numbers };
}
const FOLLOW_UP_POLITE = new Set('please|just|ok|okay|now'.split('|'));
const FOLLOW_UP_SMALL = new Set('bit|little|slightly|touch|tad|smidge|smidgen|tiny'.split('|'));
const FOLLOW_UP_FILLER = new Set('a|an|much|even|again|still|of|that|it|some|tone|down|way|lot|same|but|thing|the'.split('|'));
/**
 * MAGIC1 L1: reads a clause as a follow-up that refers to the last change, or null. "less", "a bit
 * more", "too much", "not so much", "more please", "undo that", "go back", "half as much". A clause
 * that names a property ("less warm") is not one: it says what to change itself.
 */
export function creativeAssignmentFollowUpV1(wording: string): Readonly<{ kind: CreativeAssignmentFollowUpKindV1; small: boolean }> | null {
  // "A bit more than last time" steers like "a bit more"; what it refers to is the interpreter's to resolve.
  wording = withoutCreativeAssignmentEarlierReferenceV1(wording);
  const reading = read(photoComplaintCorrectionWords(wording));
  if (reading.numbers.length > 0) return null;
  const core = reading.tokens.filter(token => !FOLLOW_UP_POLITE.has(token));
  const smallWord = core.some(token => FOLLOW_UP_SMALL.has(token));
  const joined = core.join(' ');
  for (const [pattern, kind] of CREATIVE_ASSIGNMENT_VOCABULARY_V1.followUps) {
    if (pattern.test(joined)) return { kind, small: (kind === 'less' || kind === 'more') && smallWord };
  }
  const directPhrase = readSteeringFollowUpPhraseV1(wording);
  if (directPhrase) return directPhrase;
  const vocabulary = CREATIVE_ASSIGNMENT_VOCABULARY_V1;
  let more = false, less = false, small = false, large = false;
  for (const token of core) {
    if (token === 'less') { less = true; continue; }
    if (token === 'more' || token === 'stronger' || token === 'extra') { more = true; continue; }
    if (FOLLOW_UP_SMALL.has(token)) { small = true; continue; }
    if (token === 'much') { if (!more && !less) large = true; continue; }
    if (token === 'way' || token === 'lot' || token === 'far') { large = true; continue; }
    if (FOLLOW_UP_FILLER.has(token)) {
      if (token === 'down') less = true;
      continue;
    }
    if (vocabulary.adjectives[token] || vocabulary.nouns[token]) return null;
    return null;
  }
  if (more === less) return null;
  if (large && !small) return { kind: more ? 'much-more' : 'much-less', small: false };
  return { kind: more ? 'more' : 'less', small };
}

const NAMED_UNDO_RE = /^(?:undo|remove|drop|lose|reverse|revert|take off|get rid of) (?:the|that|my|this) ([a-z]+(?: [a-z]+)?) (?:look|edit|change|effect|filter|adjustment|grade)$/u;

/** The operation kinds a quality word or look name moves ("warm" moves temperature), or null for an unknown word. */
function namedOperationKinds(words: string): ReadonlySet<OperationKind> | null {
  const look = creativeAssignmentLookV1(CREATIVE_ASSIGNMENT_VOCABULARY_V1.lookAliases[words] ?? words);
  if (look?.operations) return new Set(look.operations.map(operation => operation.kind));
  const kinds = new Set<OperationKind>();
  for (const token of read(words).tokens) {
    const known = CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[token] ?? CREATIVE_ASSIGNMENT_VOCABULARY_V1.nouns[token];
    if (!known) return null;
    for (const [kind] of CREATIVE_ASSIGNMENT_STEPS_V1[known[0]].steps) kinds.add(kind);
  }
  return kinds.size > 0 ? kinds : null;
}

/**
 * "Undo the warm look", "get rid of the vignette effect": an undo only when the named quality is one the
 * change it would undo actually moved. Otherwise the words keep their ordinary reading, so asking to remove
 * one effect never takes back a different one.
 */
function readNamedUndoV1(wording: string, conversation: CreativeAssignmentConversationV1<PlanSnapshot> | null | undefined): boolean {
  const named = NAMED_UNDO_RE.exec(stripClauseEdges(withoutCreativeAssignmentEarlierReferenceV1(wording).toLowerCase().trim()));
  const kinds = named ? namedOperationKinds(named[1]!) : null;
  if (!kinds) return false;
  const referent = conversation?.lastStep ?? conversation?.lastChange ?? null;
  const moved: OperationKind[] = referent
    ? creativeAssignmentFieldChangesV1(referent.before, referent.after).map(change => change.kind)
    : conversation?.earlierKeep ? earlierKeptOperations(conversation.earlierKeep).map(operation => operation.kind) : [];
  return moved.some(kind => kinds.has(kind));
}
/** Whether these words take back the newest change, reading a named look ("undo the warm look") against it. */
export function creativeAssignmentUndoWordsV1(wording: string, conversation: CreativeAssignmentConversationV1 | null): boolean {
  if (creativeAssignmentFollowUpV1(wording)?.kind === 'undo') return true;
  return readNamedUndoV1(wording, conversation);
}

const UNDO_ALL_RE = /^(?:(?:undo|revert|reverse|clear) (?:it all|all|everything|all of (?:it|that|this|them)|all (?:my|the|your|these|those) (?:changes|edits|looks))|undo everything (?:i|you|we) did|take (?:everything|it all|all of it) (?:off|back))$/u;
const UNDO_BOTH_RE = /^(?:undo|revert|reverse|take (?:off|back)) (?:both|both of (?:them|those|these)|both (?:changes|edits|looks))$/u;

/** "Undo everything" clears the open draft; "undo both" does too, but only while the draft holds no third change. */
function clearsDraft(wording: string, conversation: ProgramConversation | null | undefined): boolean {
  const last = conversation?.lastStep;
  if (!last) return false;
  const words = stripClauseEdges(wording.toLowerCase());
  if (UNDO_ALL_RE.test(words)) return true;
  const first = conversation.firstStep;
  return UNDO_BOTH_RE.test(words) && !!first && (creativeAssignmentFieldChangesV1(first.after, last.before).length === 0
    || creativeAssignmentFieldChangesV1(first.after, last.after).length === 0);
}

const NAMED_CHANGE_RE = /^(undo|revert|reverse|cancel|remove|drop|lose|take off|get rid of) (?:(?:the|that|my|this) )?([a-z]+(?: [a-z]+){0,2}?)( (?:look|edit|change|effect|filter|adjustment|grade))?$/u;
/** Names of an effect rather than of something in the photo: "remove the shadow", "the glare" or "the yellow" stay removals. */
const EFFECT_NAMES: ReadonlySet<string> = new Set('warmth|coolness|brightness|darkness|contrast|saturation|vibrance|clarity|sharpness|sharpening|grain|film grain|vignette|sepia|glow|blur'.split('|'));
const UNDO_VERB_RE = /^(?:undo|revert|reverse|cancel|remove|drop|lose|take off|get rid of)\b/u;
const BARE_EFFECT_RE = /^((?:the|that|my|this) )?([a-z]+(?: [a-z]+)?)( (?:look|edit|change|effect|filter|adjustment|grade))?$/u;
const LIST_JOIN_RE = /^(?:\s*,\s*(?:and\s+)?|\s+and\s+)$/iu;
const CHANGE_NAMES: Readonly<Record<string, string>> = Object.freeze({ coolness: 'cool', darkness: 'dark', brightening: 'bright', darkening: 'dark',
  sharpening: 'sharpen', blurring: 'blur', whitening: 'whiten' });

/** Bare effect name joined to an undo list ("the brightness", "vignette"); refuses leading/trailing qualifiers ("add", "try", "instead"). */
function bareUndoEffect(wording: string): Readonly<{ text: string; definite: boolean }> | null {
  const cleaned = wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ')
    .replace(/^[\s,.!?;:]+|[\s,.!?;:]+$/gu, '')
    .replace(/(?:[\s,]+(?:please|thanks|thank you|thx|too|as well))+$/u, '')
    .replace(/[\s,.!?;:]+$/gu, '');
  const match = BARE_EFFECT_RE.exec(cleaned);
  if (!match || !EFFECT_NAMES.has(match[2]!)) return null;
  // "Blur" with no article is as likely a request to blur.
  if (!match[1] && match[2] === 'blur') return null;
  return { text: cleaned, definite: Boolean(match[1] || match[3]) };
}

/** Whether `named` is currently kept on the photo (even if not changed in the unkept draft). */
function effectPresentAsKept(named: Readonly<{ property: CreativeAssignmentPropertyV1; implied: Implied }>, request: ProgramInput): boolean {
  const steps = named.property === 'exposure' || named.property === 'brightness'
    ? [...CREATIVE_ASSIGNMENT_STEPS_V1.exposure.steps, ...CREATIVE_ASSIGNMENT_STEPS_V1.brightness.steps]
    : CREATIVE_ASSIGNMENT_STEPS_V1[named.property].steps;
  const ops: readonly CreativeAssignmentOperationValueV1[] = [
    ...operationsOf(request.program),
    ...(request.conversation?.baselineGraph ? operationsOf(request.conversation.baselineGraph) : []),
    ...(request.conversation?.earlierKeep ? earlierKeptOperations(request.conversation.earlierKeep) : []),
  ];
  return ops.some(op => {
    const vals = valuesOf(op);
    if (!vals) return false;
    return steps.some(([kind, field, step]) => {
      if (op.kind !== kind) return false;
      const value = vals[field] ?? 0;
      return value !== 0 && (named.implied === 0 || step === 0 || value * step * named.implied > 0);
    });
  });
}

/** Marks clauses joined directly to the previous clause as a list ("and" or ",") in the raw text. */
function listJoinedClauses(words: readonly string[], rawText: string | undefined): readonly boolean[] {
  const joined = words.map(() => false);
  if (!rawText || words.length < 2) return joined;
  const lower = rawText.toLowerCase();
  let cursor = 0;
  let prevEnd = -1;
  for (let i = 0; i < words.length; i += 1) {
    const piece = words[i]!.toLowerCase();
    const at = lower.indexOf(piece, cursor);
    if (at < 0) { prevEnd = -1; continue; }
    if (i > 0 && prevEnd >= 0 && LIST_JOIN_RE.test(rawText.slice(prevEnd, at))) joined[i] = true;
    prevEnd = at + piece.length;
    cursor = prevEnd;
  }
  return joined;
}

/** The quality a clause asks to take back out ("undo the warmth" is temperature), or null when it names none. */
function readNamedChange(wording: string): Readonly<{ property: CreativeAssignmentPropertyV1; implied: Implied }> | null {
  const match = NAMED_CHANGE_RE.exec(stripClauseEdges(repairAskSpellingV1(wording).text.toLowerCase()));
  if (!match) return null;
  const [, verb, name, suffix] = match;
  if (!/^(?:undo|revert|reverse|cancel)$/u.test(verb!) && !suffix && !EFFECT_NAMES.has(name!)) return null;
  const tokens = read(CHANGE_NAMES[name!] ?? name!).tokens;
  const vocabulary = CREATIVE_ASSIGNMENT_VOCABULARY_V1;
  const known = tokens.length === 1 ? vocabulary.adjectives[tokens[0]!] ?? vocabulary.nouns[tokens[0]!] : undefined;
  // A noun such as "contrast" names the change whichever way it went.
  return known ? { property: known[0], implied: vocabulary.adjectives[tokens[0]!] ? known[1] : 0 } : null;
}
/** Whether the words name one change to take out of a draft, for the reply that says it was undone. */
export const namesCreativeAssignmentChangeToUndoV1 = (wording: string): boolean => readNamedChange(wording) !== null;

/**
 * "Undo the warmth": takes the named change out of the open draft, back to what is kept beneath it, and leaves the
 * others. Null when the draft holds no such change, so the words keep their ordinary reading and nothing is guessed.
 */
function namedChangeRemoval(wording: string, request: ProgramInput): readonly ParsedItem[] | null {
  const named = request.conversation?.lastStep && !readNamedUndoV1(wording, request.conversation) ? readNamedChange(wording) : null;
  if (!named) return null;
  const baseline = request.conversation?.baselineGraph ?? request.conversation?.firstStep?.before ?? null;
  if (!baseline) return null;
  const changes = creativeAssignmentFieldChangesV1(baseline, request.program);
  const { property } = named;
  const steps = property === 'exposure' || property === 'brightness'
    ? [...CREATIVE_ASSIGNMENT_STEPS_V1.exposure.steps, ...CREATIVE_ASSIGNMENT_STEPS_V1.brightness.steps] : CREATIVE_ASSIGNMENT_STEPS_V1[property].steps;
  const isNamed = (change: CreativeAssignmentFieldChangeV1) => steps.some(([kind, field, step]) => change.kind === kind && change.field === field
    && (named.implied === 0 || step === 0 || (change.to - change.from) * step * named.implied > 0));
  // One request can move several controls (a warmer photo may be darkened a little to keep its highlights). Those its
  // clauses recorded under words naming the same quality go too.
  const clauses = request.brief.clauses.filter(clause => clause.operation !== null && scanTokens(read(clause.wording).tokens).properties.has(property));
  const isCompanion = (change: CreativeAssignmentFieldChangeV1) => clauses.some(clause => clause.operation!.kind === change.kind && sameScope(clause.scope, change.scope));
  const recipe = CREATIVE_ASSIGNMENT_STEPS_V1[property].label !== null;
  if (!changes.some(change => isNamed(change) || recipe && isCompanion(change))) return null;
  // A later request moved one of the recipe's own controls: its share can no longer be told apart, so nothing is guessed.
  if (recipe && changes.some(change => isNamed(change) && !isCompanion(change))) return null;
  const slots = new Map<string, { change: CreativeAssignmentFieldChangeV1; values: Values }>();
  for (const change of changes.filter(item => isNamed(item) || isCompanion(item))) {
    const key = `${scopeKey(change.scope)}:${change.kind}`;
    const slot = slots.get(key) ?? { change, values: { ...valuesOf(findOperation(request.program, change.kind, change.scope))! } };
    slot.values[change.field] = change.from;
    slots.set(key, slot);
  }
  return [...slots.values()].map(({ change: { kind, scope }, values }) => {
    const operation = operationOf('local', kind, values);
    if (!operation) return { operation: null, scope, support: 'needs-clarification' };
    return { operation, scope, support: supportAt(request, operation, scope),
      ...(isNeutralOperationValue(operation) && !findOperation(baseline, kind, scope) ? { remove: true } : {}) };
  });
}

/** Interpret intensity words only for the private background blur they continue. */
function contextualFollowUp(wording: string, request: ProgramInput): Readonly<{ kind: CreativeAssignmentFollowUpKindV1; small: boolean }> | null {
  if (request.attempt.origin === 'local' && clearsDraft(wording, request.conversation)) return { kind: 'reset', small: false };
  const ordinary = creativeAssignmentFollowUpV1(wording);
  if (ordinary) return ordinary;
  if (readNamedUndoV1(wording, request.conversation)) return { kind: 'undo', small: false };
  if (request.attempt.origin !== 'local' || !/^(?:strong|a lot)$/u.test(stripClauseEdges(wording))) return null;
  const last = request.conversation?.lastChange;
  if (!last || !last.wordings.some(words => readSubjectBackgroundRequest(words, 'local')?.some(item => item.target === 'background' && item.operations.some(operation => operation.kind === 'gaussian-blur')))) return null;
  const changes = creativeAssignmentFieldChangesV1(last.before, last.after);
  if (!changes.some(change => change.kind === 'gaussian-blur' && change.scope.kind === 'region' && operationsOf(request.program).some(operation => operation.kind === 'gaussian-blur' && sameScope(operation.scope, change.scope))
    && subjectBackgroundCapabilityAdmitsV1(request.subjectBackgroundCapability, request.attempt.origin, request.program.regions.find(region => change.scope.kind === 'region' && region.regionId === change.scope.regionId)))) return null;
  return { kind: 'double', small: false };
}

// ── 5. Follow-up and Look Resolution ─────────────────────────────────────────

type ParsedItem = Parsed & Readonly<{ look?: CreativeAssignmentLookV1; remove?: boolean; requestedDirections?: Readonly<Record<string, number>> }>;
const one = (item: ParsedItem): readonly ParsedItem[] => [item];
const supportAt = (request: ProgramInput, operation: CreativeAssignmentOperationValueV1, scope: CreativeAssignmentScopeV1): CreativeAssignmentSupportV1 =>
  creativeAssignmentOperationSupportV1({ operation, scope, source: request.attempt.source, graph: request.program, subjectBackgroundCapability: request.subjectBackgroundCapability, attemptOrigin: request.attempt.origin });

function continuedDraftScope(request: ProgramInput): CreativeAssignmentScopeV1 | null {
  const change = request.conversation?.lastChange;
  if (!change || !request.conversation?.lastStep) return null;
  const changes = creativeAssignmentFieldChangesV1(change.before, change.after);
  const scope = changes[0]?.scope;
  // A replacement backdrop occupies its own layer. Tone words edit the photograph beneath it.
  if (scope?.kind !== 'region' || !changes.every(item => sameScope(item.scope, scope) && item.kind !== 'color-fill')
    || !operationsOf(request.program).some(operation => sameScope(operation.scope, scope))) return null;
  return scope;
}

/** A follow-up applied to the last change: every field it moved, moved again by a fraction of that move. */
function followUp(kind: CreativeAssignmentFollowUpKindV1, small: boolean, request: ProgramInput, scope: CreativeAssignmentScopeV1, target?: readonly Step[]): readonly ParsedItem[] {
  const failure = (support: CreativeAssignmentSupportV1): readonly ParsedItem[] => one({ operation: null, scope, support });
  const conversation = request.conversation;
  if (kind === 'first' || kind === 'reset') {
    if (!conversation?.lastStep) return failure('unsupported');
    const targetRaw = kind === 'first' ? conversation.firstStep?.after : conversation.baselineGraph ?? conversation.firstStep?.before;
    const target = targetRaw ?? null;
    if (!target) return failure('unsupported');
    const diffs = creativeAssignmentFieldChangesV1(request.program, target);
    if (diffs.length === 0) {
      const dummy = operationsOf(request.program)[0] ?? operationsOf(target)[0];
      if (!dummy) return failure('unsupported');
      const op = valuesOf(dummy) ? operationOf(request.attempt.origin, dummy.kind, valuesOf(dummy)!) : dummy;
      return op ? one({ operation: op, scope: dummy.scope, support: supportAt(request, op, dummy.scope) }) : failure('unsupported');
    }
    const items: ParsedItem[] = diffs.filter(c => c.kind === 'invert').map(c => ({
      operation: { kind: 'invert', enabled: c.to === 1 }, scope: c.scope,
      support: request.attempt.origin === 'local' ? 'executable' : 'unsupported', remove: !findOperation(target, 'invert', c.scope),
    }));
    const grouped = new Map<string, { kind: OperationKind; scope: CreativeAssignmentScopeV1; values: Values; remove: boolean }>();
    for (const c of diffs.filter(item => item.kind !== 'invert')) {
      const key = `${scopeKey(c.scope)}:${c.kind}`;
      const targetOp = findOperation(target, c.kind, c.scope);
      const entry = grouped.get(key) ?? { kind: c.kind, scope: c.scope, values: { ...(valuesOf(targetOp) ?? NEUTRAL[c.kind]) }, remove: !targetOp };
      if (c.field !== 'squarePixels' && c.field !== 'softnessPermille') {
        entry.values[c.field] = clampField(request.attempt.origin, c.kind, c.field, c.to);
      }
      if (entry.remove && (c.kind === 'frame-subject' || c.kind === 'floor-shadow')) {
        entry.values = valuesOf(findOperation(request.program, c.kind, c.scope)) ?? entry.values;
      }
      grouped.set(key, entry);
    }
    for (const entry of grouped.values()) {
      const operation = operationOf(request.attempt.origin, entry.kind, entry.values);
      if (!operation) return failure('needs-clarification');
      items.push({ operation, scope: entry.scope, support: supportAt(request, operation, entry.scope), ...(entry.remove ? { remove: true } : {}) });
    }
    return items;
  }
  // "Undo that" steps back the newest unkept change; the others refer to the last named change.
  const prior = kind === 'undo' ? conversation?.lastStep : conversation?.lastChange;
  const matchesTarget = (change: CreativeAssignmentFieldChangeV1) =>
    !target || (target.some(([kind, field]) => change.kind === kind && change.field === field)
      && (scope.kind === 'whole-photo' || sameScope(scope, change.scope)));
  const targetChanged = prior && creativeAssignmentFieldChangesV1(prior.before, prior.after).some(matchesTarget);
  const referent = target && !targetChanged && conversation?.baselineGraph && request.currentDraft
    ? { before: conversation.baselineGraph, after: request.program } : prior;
  // Nothing changed on this visit yet: the words refer to what an earlier visit kept, if the photo remembers one.
  if (!referent && !conversation?.lastChange && conversation?.earlierKeep) return target && scope.kind !== 'whole-photo'
    ? failure('unsupported') : earlierFollowUp(kind, small, request, conversation.earlierKeep, target);
  const before = referent?.before ?? null;
  const after = referent?.after ?? null;
  // Nothing to refer to, or only a kept change to undo: the reply says what to ask instead (`replyLine.ts`).
  if (!before || !after) return failure('unsupported');
  const rawChanges = creativeAssignmentFieldChangesV1(before, after).filter(matchesTarget);
  if (target && new Set(rawChanges.map(change => scopeKey(change.scope))).size > 1) return failure('needs-clarification');
  if (rawChanges.length === 0) return failure('unsupported');
  // Steering words scale all adjustments changed by the last request together so compound requests stay steerable.
  const wordings = conversation?.lastChange?.wordings ?? [];
  const scale = CREATIVE_ASSIGNMENT_FOLLOW_UP_SCALE_V1;
  // Subordinate highlight headroom pre-pulls stay steady when scaling a single-intent colour change.
  const keepColourFocus = kind !== 'undo' && wordings.length === 1
    && rawChanges.some(c => c.kind === 'temperature' || c.kind === 'vibrance')
    && !/\b(?:bright|dark|light|dim|exposure|contrast|flat|pop|punch|vintage|retro|cinematic|filmic|moody|moodier|golden|sunset|winter|pastel|noir|key|soft|softer|natural|matte|fade)\b/iu.test(wordings[0]!);
  // "A bit less" is the Strength slider in words: on a change with a look it leaves the crop, level and framing alone.
  const looks = kind !== 'undo' && !target && rawChanges.some(isStrengthChange);
  const changes = rawChanges.filter(change => {
    if (kind === 'undo') return true;
    if (looks && GEOMETRY_KINDS.has(change.kind)) return false;
    if (change.kind === 'color-fill') return change.field === 'opacityPermille';
    if (change.kind === 'recolor') return change.field === 'amountPermille';
    return !(keepColourFocus && change.kind === 'brightness-contrast' && change.from === 0 && change.to <= 0);
  });
  if (kind !== 'undo') {
    // A palette-only revision has no amount delta. Its strength is measured from the uncoloured photo.
    for (const change of rawChanges) {
      if (change.kind !== 'recolor' || changes.some(item => item.kind === 'recolor' && sameScope(item.scope, change.scope))) continue;
      const operation = findOperation(after, 'recolor', change.scope);
      if (operation?.kind === 'recolor') {
        changes.push({ kind: 'recolor', scope: change.scope, field: 'amountPermille', from: 0, to: operation.amountPermille });
      }
    }
  }
  const toggles: ParsedItem[] = changes.filter(change => change.kind === 'invert').map(change => ({
    operation: { kind: 'invert', enabled: kind === 'undo' ? change.from === 1 : inversionEnabled(request.program, change.scope) }, scope: change.scope,
    support: request.attempt.origin === 'local' ? 'executable' : 'unsupported',
  }));
  const byOperation = new Map<string, { kind: OperationKind; scope: CreativeAssignmentScopeV1; values: Values }>();
  const handledCropScopes = new Set<string>();
  const handledProductScopes = new Set<string>();
  for (const change of changes.filter(change => change.kind !== 'invert')) {
    const key = `${scopeKey(change.scope)}:${change.kind}`;
    if (change.kind === 'crop') {
      if (handledCropScopes.has(key)) continue;
      handledCropScopes.add(key);
      if (kind === 'undo') {
        const prior = valuesOf(findOperation(before, 'crop', change.scope)) ?? { ...NEUTRAL.crop };
        byOperation.set(key, { kind: 'crop', scope: change.scope, values: { ...prior } });
      } else {
        const tighten = kind === 'more' || kind === 'much-more' || kind === 'double';
        const scaleMode = kind === 'much-more' || kind === 'much-less' || kind === 'double' || kind === 'half'
          ? 'large' : small ? 'small' : 'normal';
        const applied = applyCropIntentV1(
          { kind: tighten ? 'tighter' : 'wider', scale: scaleMode },
          request.attempt.source,
          wholePhotoCrop(request.program) ?? wholePhotoCrop(after),
          request.subjectBounds,
        );
        const nextValues = applied.operation ? valuesOf(applied.operation)! : (valuesOf(findOperation(request.program, 'crop', change.scope)) ?? { ...NEUTRAL.crop });
        byOperation.set(key, { kind: 'crop', scope: change.scope, values: { ...nextValues } });
      }
      continue;
    }
    if (change.kind === 'frame-subject' || change.kind === 'floor-shadow') {
      const current = findOperation(request.program, change.kind, change.scope);
      const previous = findOperation(before, change.kind, change.scope);
      if (kind === 'undo' && (isSizedProductFrameV1(current) || isContactShadowV1(current)
        || isSizedProductFrameV1(previous) || isContactShadowV1(previous))) {
        if (!handledProductScopes.has(key)) {
          handledProductScopes.add(key);
          const operation = previous ?? current;
          const values = valuesOf(operation);
          if (values) byOperation.set(key, { kind: change.kind, scope: change.scope, values });
        }
        continue;
      }
      if (change.field === 'squarePixels' || change.field === 'softnessPermille'
        || change.field === 'square' && isSizedProductFrameV1(current)) continue;
    }
    const current = valuesOf(findOperation(request.program, change.kind, change.scope)) ?? valuesOf(findOperation(after, change.kind, change.scope)) ?? { ...NEUTRAL[change.kind] };
    const prior = kind === 'undo' ? valuesOf(findOperation(before, change.kind, change.scope)) : null;
    const entry = byOperation.get(key) ?? { kind: change.kind, scope: change.scope, values: { ...(prior ?? current) } };
    if (change.field === 'sourceFinishRgb24' || change.field === 'finishLayers') {
      if (change.from === 0) delete entry.values[change.field];
      else entry.values[change.field] = change.from;
      byOperation.set(key, entry);
      continue;
    }
    const delta = change.to - change.from;
    if (change.kind === 'straighten') {
      entry.values[change.field] = clampField(request.attempt.origin, 'straighten', change.field, stepStraightenFollowUpV1(kind, change.from, delta, current[change.field] ?? 0));
      byOperation.set(key, entry);
      continue;
    }
    const factor = kind === 'much-more' ? scale.muchMore : kind === 'much-less' ? scale.muchLess
      : kind === 'more' ? small ? scale.littleMore : scale.more : small ? scale.littleLess : scale.less;
    const curVal = current[change.field] ?? 0;
    let next = kind === 'undo' ? change.from
      : kind === 'half' ? change.from + delta / 2
        : kind === 'double' ? change.from + delta * 2
          : curVal + delta * factor;
    if (factor < 0 && kind !== 'undo' && kind !== 'half' && kind !== 'double'
      && (curVal - change.from) * delta >= 0 && (next - change.from) * delta < 0) {
      next = change.from;
    }
    entry.values[change.field] = clampField(request.attempt.origin, change.kind, change.field, next);
    byOperation.set(key, entry);
  }
  const items: ParsedItem[] = [...toggles];
  for (const entry of byOperation.values()) {
    const operation = operationOf(request.attempt.origin, entry.kind, entry.values);
    if (!operation) return failure('needs-clarification');
    const remove = kind === 'undo' && (entry.scope.kind === 'region' || handledProductScopes.has(`${scopeKey(entry.scope)}:${entry.kind}`))
      && !findOperation(before, entry.kind, entry.scope);
    items.push({ operation, scope: entry.scope, support: supportAt(request, operation, entry.scope), ...(remove ? { remove: true } : {}) });
  }
  return items;
}

const EARLIER_KEEP_EXCLUDED_KINDS: ReadonlySet<OperationKind> = new Set<OperationKind>(['crop', 'straighten', 'denoise', 'invert', 'mark-removal']);
// A fresh scope each time: validation refuses one object shared by two operations.
const wholePhoto = (): CreativeAssignmentScopeV1 => ({ kind: 'whole-photo' });

/** The kept operations memory may answer for: whole-photo amounts, never a crop or a pixel-writing step it already baked in. */
function earlierKeptOperations(earlier: CreativeAssignmentEarlierKeepV1): readonly CreativeAssignmentOperationValueV1[] {
  return earlier.operations.filter(operation => !EARLIER_KEEP_EXCLUDED_KINDS.has(operation.kind)
    && CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind]?.some(field => (valuesOf(operation)?.[field] ?? 0) !== (NEUTRAL[operation.kind][field] ?? 0)));
}

/**
 * A follow-up to what an earlier visit kept. The aim is the kept look moved by the follow-up's
 * share of it ("a bit more" is a quarter again, "half that" is half of it). When the photo still
 * carries the kept look, the draft stacks only the difference on top of it; when it does not,
 * the draft carries the whole aimed-for value.
 */
function earlierFollowUp(kind: CreativeAssignmentFollowUpKindV1, small: boolean, request: ProgramInput, earlier: CreativeAssignmentEarlierKeepV1, target?: readonly Step[]): readonly ParsedItem[] {
  const kept = earlierKeptOperations(earlier);
  if (kept.length === 0) return one({ operation: null, scope: wholePhoto(), support: 'unsupported' });
  if (kind === 'undo' && !earlier.onPhoto) return one({ operation: null, scope: wholePhoto(), support: 'already-satisfied' });
  // A counter-adjustment stacked on the kept nodes would not restore the photo (brightness, saturation and curves do
  // not cancel). Ask's host takes the kept nodes off exactly instead; the planner never pretends to.
  if (kind === 'undo') return one({ operation: null, scope: wholePhoto(), support: 'unsupported' });
  const scale = CREATIVE_ASSIGNMENT_FOLLOW_UP_SCALE_V1;
  const factor = kind === 'much-more' ? scale.muchMore : kind === 'much-less' ? scale.muchLess
    : kind === 'more' ? small ? scale.littleMore : scale.more : small ? scale.littleLess : scale.less;
  const items: ParsedItem[] = [];
  for (const operation of kept) {
    const keptValues = valuesOf(operation)!;
    const neutral = NEUTRAL[operation.kind];
    const amounts = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind];
    const fields = target ? amounts.filter(field => target.some(([kind, name]) => operation.kind === kind && field === name)) : amounts;
    if (fields.length === 0) continue;
    // Shape fields (a radius, a threshold) stay as kept; only the amounts start from no change.
    const neutralAmounts = Object.fromEntries(amounts.map(field => [field, neutral[field] ?? 0]));
    const values: Values = { ...(valuesOf(findOperation(request.program, operation.kind, wholePhoto())) ?? { ...neutral, ...keptValues, ...neutralAmounts }) };
    for (const field of fields) {
      const from = neutral[field] ?? 0, to = keptValues[field] ?? from, delta = to - from;
      if (delta === 0) continue;
      let aim = kind === 'half' ? from + delta / 2 : kind === 'double' ? from + delta * 2 : to + delta * factor;
      // Less never crosses past no change into the opposite look.
      if ((aim - from) * delta < 0) aim = from;
      const stacked = (values[field] ?? 0) + aim - (earlier.onPhoto ? to : from);
      values[field] = clampField(request.attempt.origin, operation.kind, field, stacked);
    }
    const value = operationOf(request.attempt.origin, operation.kind, values);
    if (!value) { items.push({ operation: null, scope: wholePhoto(), support: 'unsupported' }); continue; }
    items.push({ operation: value, scope: wholePhoto(), support: supportAt(request, value, wholePhoto()) });
  }
  return items.length > 0 ? items : one({ operation: null, scope: wholePhoto(), support: 'unsupported' });
}

/**
 * "Warmer than last time", "same as before but brighter". With nothing changed on this visit yet and
 * an earlier Keep remembered, the clause builds on the kept values; otherwise the backward reference
 * is only emphasis and the clause reads as if it were not there.
 */
function parseEarlierReferenceClause(wording: string, request: ProgramInput, singleClause: boolean, siblingAddsGrain: boolean): readonly ParsedItem[] | null {
  const reference = readCreativeAssignmentEarlierReferenceV1(wording);
  if (!reference) return null;
  const earlier = request.conversation?.lastChange ? null : request.conversation?.earlierKeep ?? null;
  const kept = earlier ? earlierKeptOperations(earlier) : [];
  if (reference.same) {
    // “Same as before but softer” after a change on this visit: the draft already is what came before.
    if (!earlier && request.conversation?.lastChange && !singleClause) return [];
    if (!earlier || kept.length === 0) return one({ operation: null, scope: request.scope, support: 'unsupported' });
    // Already on the photo. Beside other words ("same as before but brighter") it asks nothing more, so it
    // leaves no clause behind to be reported as skipped; alone, the reply says it is already there.
    if (earlier.onPhoto) return singleClause ? one({ operation: null, scope: wholePhoto(), support: 'already-satisfied' }) : [];
    return kept.map(operation => ({ operation, scope: wholePhoto(), support: supportAt(request, operation, wholePhoto()) }));
  }
  if (!reference.text) return one({ operation: null, scope: request.scope, support: 'needs-clarification' });
  if (!earlier || earlier.onPhoto || kept.length === 0 || creativeAssignmentFollowUpV1(reference.text)) {
    return parseClause(reference.text, request, singleClause, siblingAddsGrain);
  }
  // The photo no longer carries the kept look: the step starts from the kept values and keeps the rest of that look.
  const added = kept.flatMap((operation, index) => findOperation(request.program, operation.kind, wholePhoto()) ? []
    : [{ ...operation, instanceId: `earlier-keep-${index}`, scope: wholePhoto() } as CreativeAssignmentOperationV1]);
  // A graph lists whole-photo operations first, in the fixed operation order.
  const operations = [...operationsOf(request.program).filter(operation => operation.scope.kind === 'whole-photo'), ...added]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    .concat(operationsOf(request.program).filter(operation => operation.scope.kind !== 'whole-photo'));
  const program = updateCreativeAssignmentProgramV1(request.program, operations);
  if (!program) return null;
  const stepped = parseClause(reference.text, { ...request, program }, singleClause, siblingAddsGrain);
  if (stepped.some(item => !item.operation)) return stepped;
  const carried = kept.filter(operation => !stepped.some(item => item.operation?.kind === operation.kind && sameScope(item.scope, wholePhoto()))
    && !findOperation(request.program, operation.kind, wholePhoto()));
  return [...carried.map(operation => ({ operation, scope: wholePhoto(), support: supportAt(request, operation, wholePhoto()) })), ...stepped];
}

/** A shipped look the native graph can express, applied as the values it sets. */
function look(entry: CreativeAssignmentLookV1, request: ProgramInput, scope: CreativeAssignmentScopeV1): readonly ParsedItem[] {
  // A look the seven native operations cannot express is not approximated: the reply names it in Looks.
  // ADR 0099: a look is projected on the native ranges; the model route still may not set past CP2 § 2.
  if (!entry.operations || entry.operations.some(operation => !parseValueFor(request.attempt.origin, operation))) return one({ operation: null, scope, support: 'unsupported', look: entry });
  // On photos with a neutral border, Matte Fade lifts blacks and softens contrast/saturation without staining borders yellow-pink.
  const operations = entry.id === 'matte-fade' && request.attempt.origin === 'local' && scope.kind === 'whole-photo'
    && ((request.photoStatistics?.borderLightNeutralFraction ?? 0) >= 0.5 || (request.photoStatistics?.borderNeutralFraction ?? 0) >= 0.55)
    ? entry.operations.filter(operation => operation.kind !== 'temperature')
    : entry.operations;
  return operations.map(operation => ({ operation, scope, look: entry, support: supportAt(request, operation, scope) }));
}

// ── 6. Photo-aware Value Planning ────────────────────────────────────────────

const opBc = (b: number, c = 0): [OperationKind, Values] => [K_BC, { [F_BR]: b, [F_CO]: c }];
const opEx = (ev: number): [OperationKind, Values] => [K_EX, { [F_EX]: ev }];
const opTe = (t: number, ti = 0): [OperationKind, Values] => [K_TE, { [F_TE]: t, [F_TI]: ti }];
const opVi = (v: number, sa = 0): [OperationKind, Values] => [K_VI, { [F_VI]: v, [F_SA]: sa }];
const opSh = (sh: number, hi = 0): [OperationKind, Values] => [K_SH, { [F_SH]: sh, [F_HI]: hi }];
const pushPrePull = (out: [OperationKind, Values][], k: number, minB = -220, cPerm = 0): void => {
  const bPerm = k < 1 ? Math.max(minB, Math.floor((k - 1) * 2000)) : 0;
  if (bPerm < 0 || cPerm !== 0) out.push(opBc(bPerm, cPerm));
};

/**
 * Moderates mirrored complaints on photos already in the opposite state and rolls tone, colour
 * and mood steps off before pushing more than 2% of unclipped pixels into tonal blowout or crush.
 */
function planPhotoAwareValues(
  property: CreativeAssignmentPropertyV1,
  direction: number,
  flags: Readonly<{ small: boolean; complaint: boolean; strong: boolean; large: boolean; singleClause: boolean }>,
  stats: PhotoStatistics,
): readonly Readonly<[OperationKind, Values]>[] | 'already-satisfied' | null {
  const { small, complaint, strong, large, singleClause } = flags;
  const studio = isStudioLightBackground(stats);
  const boost = strong || complaint && large ? 2 : 1;

  const effectiveMedianLuminance = stats.subjectMedianLuminance ?? stats.medianLuminance;

  if (singleClause) {
    if ((property === 'exposure' || property === 'brightness') && direction > 0
      && effectiveMedianLuminance >= 0.78 && stats.lowLuminance >= 0.14
      && (stats.darkFraction ?? 0) < 0.025 && (stats.safeHighlightByte ?? 0) >= 238) {
      return 'already-satisfied';
    }
    if ((property === 'exposure' || property === 'brightness') && direction < 0
      && stats.medianLuminance <= 0.015 && stats.highLuminance <= 0.1
      && (stats.safeShadowByte ?? 255) <= 4) {
      return 'already-satisfied';
    }
  }

  if (complaint && !large && singleClause) {
    if (property === 'exposure' && direction > 0 && (stats.medianLuminance > 0.42 || studio)) {
      const canLiftShadows = ((stats.darkFraction ?? 0) >= 0.01 || studio) && (stats.gamutEdgeShadowFraction ?? 0) < 0.012;
      const hiGuard = (stats.safeHighlightByte ?? 0) >= 251 ? -8 : 0;
      const out: [OperationKind, Values][] = [opBc(canLiftShadows ? 185 : 215, hiGuard)];
      if (canLiftShadows) out.push(opSh(200));
      return out;
    }
    if (property === 'exposure' && direction < 0 && stats.medianLuminance < 0.08) {
      return [opBc(-180), opSh(0, -260)];
    }
    if (property === 'contrast' && direction > 0 && stats.highLuminance - stats.lowLuminance > 0.78) {
      const sol = solveSafeContrast(stats, 85);
      return sol.contrastPermille >= 42 && sol.gain >= 1.035 ? [opBc(sol.brightnessPermille, sol.contrastPermille)] : 'already-satisfied';
    }
  }

  if (property === 'exposure' && direction > 0) {
    const wanted = small ? 120 : 350 * boost;
    const ev = safePositiveExposureMilliEv(stats.safeHighlightByte, wanted);
    const studioWhiteLift = singleClause && !small && studio
      && effectiveMedianLuminance < 0.35
      && (stats.gamutEdgeShadowFraction ?? 0) < 0.012;
    if (ev >= wanted) return studioWhiteLift ? [opEx(Math.min(wanted, 180 * boost)), opSh(200)] : null;
    if (!singleClause) {
      return ev >= (small ? 80 : 180)
        ? [opEx(ev)]
        : [opBc(Math.max(small ? 75 : 155, Math.min(230, Math.round((wanted - ev) * 0.65))), 0)];
    }
    const out: [OperationKind, Values][] = [];
    if (ev >= 60) out.push(opEx(ev));
    const rem = wanted - (ev >= 60 ? ev : 0);
    const canLiftShadows = !small && (stats.lowLuminance < 0.12 || studio) && (stats.gamutEdgeShadowFraction ?? 0) < 0.012;
    const bCap = canLiftShadows ? 225 : 280;
    const bScale = canLiftShadows ? 0.65 : 0.8;
    const hiGuard = (stats.safeHighlightByte ?? 0) >= 251 || ev >= 60 ? -8 : 0;
    out.push(opBc(Math.max(small ? 80 : 160, Math.min(bCap, Math.round(rem * bScale))), hiGuard));
    if (canLiftShadows) out.push(opSh(200));
    return out;
  }

  if (property === 'exposure' && direction < 0) {
    const wanted = -(small ? 120 : 350 * boost);
    const ev = safeNegativeExposureMilliEv(stats.safeShadowByte, wanted);
    if (ev <= wanted) return null;
    return [singleClause ? opBc(Math.max(-360, Math.round(wanted * 0.85))) : opEx(Math.min(-40, ev))];
  }

  if (property === 'temperature') {
    const alreadyOpposite = complaint && !large
      && ((direction < 0 && stats.neutralCount >= 8 && stats.neutralMean[2] > stats.neutralMean[0] * 1.06)
        || (direction > 0 && stats.neutralCount >= 8 && stats.neutralMean[0] > stats.neutralMean[2] * 1.06));
    const neutralBorder = !alreadyOpposite && !small && !studio && (stats.borderLightNeutralFraction ?? 0) >= 0.5;
    const wanted = (alreadyOpposite ? 200 : small ? 160 : (neutralBorder ? 260 : 480) * boost) * direction;
    const safeT = safeTemperaturePermille(stats, wanted, 0);
    // Near-zero shadow channels (1..6) need a tiny mid-pivot slope relaxation so negative brightness and
    // warm blue attenuation never round positive shadow bytes down to 0.
    const shadowGuard = singleClause && (wanted > 0
      ? ((stats.safeShadowByte ?? 255) <= 6 || (stats.safeBlueShadowByte ?? 255) <= 8)
      : (stats.safeShadowByte ?? 255) <= 6);
    if (!shadowGuard && Math.abs(safeT) >= Math.min(220, Math.abs(wanted))) {
      return safeT === wanted && !alreadyOpposite && !neutralBorder ? null : [opTe(safeT)];
    }
    if (!singleClause) return [opTe(Math.abs(safeT) >= 40 ? safeT : 40 * direction)];
    const targetMag = Math.abs(safeT) >= Math.min(220, Math.abs(wanted))
      ? Math.abs(safeT)
      : Math.min(Math.abs(wanted), studio ? 140 : 260);
    const targetT = targetMag * Math.sign(wanted);
    const cPerm = shadowGuard ? -12 : 0;
    const slant = cPerm < 0 ? Math.tan(((cPerm / 1000) + 1) * Math.PI / 4) : 1;
    const floorOffset = 0.5 * (1 - slant);
    const peakByte = wanted > 0 ? (stats.safeRedHighlightByte ?? 0) : (stats.safeBlueHighlightByte ?? 0);
    const maxPostBc = peakByte > 0 ? ((253.0 / 255) / (1 + 0.3 * (targetMag / 1000)) - floorOffset) / slant : 2;
    const k = peakByte > 0 ? maxPostBc / (peakByte / 255) : 2;
    const out: [OperationKind, Values][] = [];
    pushPrePull(out, k, -350, cPerm);
    out.push(opTe(targetT));
    return out;
  }

  if (property === 'tint' && direction !== 0) {
    const wanted = (small ? 50 : 150 * boost) * direction;
    const safeTi = safeTintPermille(stats, wanted);
    if (Math.abs(safeTi) >= Math.abs(wanted)) return null;
    if (Math.abs(safeTi) >= 45 || !singleClause) {
      return [opTe(0, Math.abs(safeTi) >= 30 ? safeTi : 30 * direction)];
    }
    const targetMag = Math.min(Math.abs(wanted), studio ? 90 : 120);
    const targetTi = targetMag * direction;
    const peakByte = direction > 0
      ? Math.max(stats.safeRedHighlightByte ?? 0, stats.safeBlueHighlightByte ?? 0)
      : (stats.safeHighlightByte ?? 0);
    const channelGain = 1 + (direction > 0 ? 0.06 : 0.12) * (targetMag / 1000);
    const out: [OperationKind, Values][] = [];
    pushPrePull(out, peakByte > 0 ? (253.8 / peakByte) / channelGain : 1, -260);
    out.push(opTe(0, targetTi));
    return out;
  }

  if (property === 'contrast' && direction > 0) {
    const wanted = small ? 50 : 150 * boost;
    const sol = solveSafeContrast(stats, wanted);
    if (sol.brightnessPermille === 0 && sol.contrastPermille === wanted) return null;
    if (sol.contrastPermille >= (small ? 25 : 42) && sol.gain >= (small ? 1.025 : 1.035)) {
      return [opBc(singleClause ? sol.brightnessPermille : 0, sol.contrastPermille)];
    }
    return singleClause ? 'already-satisfied' : [opBc(0, Math.max(25, sol.contrastPermille))];
  }

  if ((property === 'colourPop' || property === 'vibrance' || property === 'saturation' || property === 'vivid') && direction > 0 && singleClause) {
    if (((stats.meanChroma ?? 0.1) < 0.045 && stats.colourfulFraction < 0.05)
      || (studio && (stats.nearWhiteNeutralFraction ?? 0) >= 0.55 && (stats.meanChroma ?? 0.1) < 0.09)
      || (stats.safeVibranceFloorPermille ?? 1000) < 140
      || ((stats.safeVibrancePermille ?? 1000) < 65 && stats.colourfulFraction >= 0.2)) {
      return 'already-satisfied';
    }
  }

  const pushVibPull = (out: [OperationKind, Values][], amt: number): void => {
    if ((stats.safeHighlightByte ?? 0) > 0) pushPrePull(out, (253.6 / stats.safeHighlightByte!) / (1 + 0.28 * (amt / 1000)));
  };
  const hiPeak = (ch: number | undefined): number => Math.max(ch ?? 0, (stats.safeHighlightByte ?? 0) * 0.98);
  const postEv = (peak: number, ev: number): number => peak > 0 ? linearToSrgbUnit(Math.min(1, srgbByteToLinear(peak) * 2 ** (ev / 1000))) * 255 : 0;

  if (property === 'colourPop' && direction > 0) {
    const wanted = small ? 105 : 320 * boost;
    const vibBoth = Math.min(wanted, Math.floor((stats.safeVibrancePermille ?? 1000) * 0.88));
    if (vibBoth >= wanted && (stats.meanChroma ?? 0.1) >= 0.07) return null;
    if (!singleClause || (vibBoth >= (small ? 80 : 200) && (stats.meanChroma ?? 0.1) >= 0.07)) {
      return [opVi(Math.max(40, vibBoth))];
    }
    const vibFloor = Math.min(wanted, Math.floor((stats.safeVibranceFloorPermille ?? 1000) * 0.82));
    const vibUse = Math.max(vibBoth, Math.min(small ? 95 : 280, vibFloor));
    const satUse = !small && (stats.meanChroma ?? 0.1) < 0.08 && (stats.safeVibranceFloorPermille ?? 1000) >= 260 ? 65 : 0;
    if ((stats.meanChroma ?? 0.1) * ((vibUse * 0.7 + satUse) / 1000) < 0.011) return 'already-satisfied';
    const out: [OperationKind, Values][] = [];
    if (vibUse + satUse > vibBoth) pushVibPull(out, vibUse + satUse);
    out.push(opVi(Math.max(40, vibUse), satUse));
    return out;
  }

  if ((property === 'vibrance' || property === 'vivid') && direction > 0) {
    const safeCeil = Math.floor((stats.safeVibrancePermille ?? 1000) * 0.88);
    const safeFloor = Math.floor((stats.safeVibranceFloorPermille ?? 1000) * 0.82);
    if (property === 'vibrance') {
      const wanted = small ? 80 : 250 * boost;
      if (safeCeil >= wanted) return null;
      if (!singleClause) return [opVi(Math.max(30, safeCeil))];
      const vibUse = Math.max(safeCeil, Math.min(wanted, safeFloor));
      const out: [OperationKind, Values][] = [];
      if (vibUse > safeCeil) pushVibPull(out, vibUse);
      out.push(opVi(Math.max(35, vibUse)));
      return out;
    }
    const wantedVib = small ? 100 : 300 * boost;
    const wantedSat = small ? 40 : 120 * boost;
    if (safeCeil >= wantedVib + wantedSat) return null;
    const cap = singleClause ? Math.max(safeCeil, Math.min(wantedVib + wantedSat, safeFloor)) : safeCeil;
    const scale = Math.max(0.15, Math.min(1, cap / (wantedVib + wantedSat)));
    const vibUse = Math.floor(wantedVib * scale);
    const satUse = Math.floor(wantedSat * scale);
    const out: [OperationKind, Values][] = [];
    if (singleClause && vibUse + satUse > safeCeil) pushVibPull(out, vibUse + satUse);
    out.push(opVi(vibUse, satUse));
    return out;
  }

  if (property === 'pop' && direction > 0) {
    const wantedC = small ? 40 : 120 * boost;
    const wantedV = small ? 80 : 250 * boost;
    const sol = solveSafeContrast(stats, wantedC);
    const vib = Math.min(wantedV, Math.floor((stats.safeVibrancePermille ?? 1000) * 0.75));
    if (sol.brightnessPermille === 0 && sol.contrastPermille === wantedC && vib === wantedV) return null;
    return [opBc(singleClause ? sol.brightnessPermille : 0, Math.max(20, sol.contrastPermille)), opVi(Math.max(30, vib))];
  }

  if ((property === 'goldenHour' || property === 'autumn') && direction > 0 && singleClause) {
    const golden = property === 'goldenHour';
    const evWanted = golden ? (small ? 50 : 150) : 0;
    const ev = golden ? safePositiveExposureMilliEv(stats.safeHighlightByte, evWanted) : 0;
    const wantedT = golden ? (small ? 130 : 400) : (small ? 115 : 350);
    const wantedTi = golden ? (small ? 20 : 60) : 0;
    const safeT = safeTemperaturePermille(stats, wantedT, wantedTi);
    const finalT = safeT >= Math.min(golden ? 260 : 240, wantedT)
      ? Math.min(wantedT, Math.floor(safeT * 0.88))
      : Math.min(wantedT, studio ? (golden ? 160 : 150) : (golden ? 300 : 260));
    const ti = golden ? Math.round(wantedTi * (finalT / wantedT)) : 0;
    const vibLim = golden ? (small ? 50 : 150) : (small ? 65 : 200);
    let vib = Math.min(vibLim, Math.floor((stats.safeVibranceFloorPermille ?? stats.safeVibrancePermille ?? 1000) * 0.45));
    if ((stats.safeBlueShadowByte ?? 255) <= 4) vib = Math.min(vib, golden ? 40 : 45);
    if (ev === evWanted && finalT === wantedT && vib === vibLim && (stats.safeVibrancePermille ?? 1000) >= (golden ? 300 : 400)) return null;
    const peak = golden ? postEv(hiPeak(stats.safeRedHighlightByte), ev) : hiPeak(stats.safeRedHighlightByte);
    const tempVibGain = (1 + 0.3 * (finalT / 1000) + 0.06 * (ti / 1000)) * (1 + 0.32 * (vib / 1000));
    const out: [OperationKind, Values][] = golden ? [opEx(ev)] : [];
    pushPrePull(out, peak > 0 ? (253.0 / peak) / tempVibGain : 1, -340);
    out.push(opTe(finalT, ti), opVi(Math.max(0, vib)));
    return out;
  }

  if (property === 'winter' && direction > 0 && singleClause) {
    const ev = safePositiveExposureMilliEv(stats.safeHighlightByte, small ? 65 : 200);
    const wantedT = small ? -115 : -350;
    const safeT = safeTemperaturePermille(stats, wantedT, 0);
    const finalT = Math.abs(safeT) >= Math.min(220, Math.abs(wantedT)) ? safeT : Math.max(wantedT, studio ? -150 : -260);
    if (ev === (small ? 65 : 200) && finalT === wantedT) return null;
    const postEvBlue = postEv(hiPeak(stats.safeBlueHighlightByte), ev);
    const out: [OperationKind, Values][] = [opEx(ev)];
    pushPrePull(out, postEvBlue > 0 ? (253.2 / postEvBlue) / (1 - 0.3 * (finalT / 1000)) : 1, -340);
    out.push(opTe(finalT), opVi(0, small ? -40 : -120));
    return out;
  }

  if (property === 'vintage' && direction > 0 && singleClause && studio) {
    return [opBc(small ? 15 : 40, small ? -40 : -120), opTe(small ? 45 : 110), opVi(0, small ? -50 : -150)];
  }

  if (property === 'lowKey' && direction > 0 && singleClause) {
    const dark = (stats.subjectDarkFraction ?? stats.darkFraction ?? 0) > .5 || stats.medianLuminance < .06;
    const scale = small ? 1 / 3 : 1;
    const s = (value: number) => Math.round(value * scale);
    return [[K_CU, { [F_BK]: s(12), [F_TO]: s(dark ? -12 : -35), [F_MD]: s(dark ? -28 : -75),
      [F_SL]: s(-35), [F_WH]: s(-12) }]];
  }

  if (property === 'highKey' && direction > 0 && singleClause) {
    const wantedEv = small ? 200 : 600;
    const ev = safePositiveExposureMilliEv(stats.safeHighlightByte, wantedEv);
    if (ev >= wantedEv) return null;
    const appliedEv = Math.max(small ? 25 : 50, ev);
    const rem = wantedEv - appliedEv;
    const bLift = Math.max(small ? 75 : 190, Math.min(270, Math.round(rem * 0.45)));
    const out: [OperationKind, Values][] = [opEx(appliedEv), opBc(bLift, small ? -40 : -120)];
    if (!small && (stats.lowLuminance < 0.12 || (stats.darkFraction ?? 0) >= 0.05) && (stats.gamutEdgeShadowFraction ?? 0) < 0.015) {
      out.push(opSh(220, (stats.safeHighlightByte ?? 0) >= 250 ? -150 : 0));
    }
    return out;
  }

  if (property === 'film' && direction > 0 && singleClause && studio) {
    const scale = small ? 1 / 3 : 1;
    const s = (v: number): number => Math.round(v * scale) || 0;
    return [
      [K_CU, { [F_BK]: s(24), [F_TO]: s(-48), [F_MD]: s(15), [F_SL]: s(21), [F_WH]: s(-54) }],
      opTe(s(75)),
      opVi(s(90), s(-90)),
      ['film-grain', { grainPermille: s(180) }],
      [K_VG, { vignettePermille: s(-120) }],
    ];
  }

  if (property === 'appetizing' && direction > 0 && singleClause) {
    const wantedC = small ? 35 : 105;
    const wantedV = small ? 80 : 240;
    const sol = solveSafeContrast(stats, wantedC);
    const vib = Math.min(wantedV, Math.floor((stats.safeVibrancePermille ?? 1000) * 0.78));
    if (sol.brightnessPermille === 0 && sol.contrastPermille === wantedC && vib === wantedV) return null;
    return [
      opBc(sol.brightnessPermille, Math.max(20, sol.contrastPermille)),
      [K_CL, { [F_CL]: small ? 40 : 120 }],
      opVi(Math.max(30, vib)),
      opSh(small ? 50 : 150),
    ];
  }

  if ((property === 'cinematic' || property === 'moody') && direction > 0 && singleClause) {
    const scale = small ? 1 / 3 : 1;
    const s = (v: number): number => Math.round(v * scale) || 0;
    const neutralBorder = studio || (stats.borderNeutralFraction ?? 0) >= 0.45 || (stats.borderLightNeutralFraction ?? 0) >= 0.45;
    const veryDark = (stats.darkFraction ?? 0) >= 0.55 || stats.medianLuminance < 0.03;
    if (property === 'cinematic') {
      if (!neutralBorder && !veryDark) return null;
      // Neutral borders moderate warm highlight split-toning so bright studio sweeps stay clean and unclipped;
      // very dark scenes soften the shadow toe so low-key detail stays separated above the lifted black floor.
      return [
        [K_CU, { [F_BK]: s(24), [F_TO]: s(veryDark ? -44 : -96), [F_MD]: s(neutralBorder ? -28 : -24), [F_SL]: s(neutralBorder ? -24 : 24), [F_WH]: s(neutralBorder ? -48 : -72) }],
        opTe(s(neutralBorder ? -165 : -85)),
        opVi(s(85), s(-175)),
        [K_VG, { vignettePermille: s(-280) }],
        [K_ST, { splitTonePermille: s(neutralBorder ? 75 : 350) }],
      ];
    }
    const out: [OperationKind, Values][] = [[K_CU, {
      [F_BK]: s(veryDark ? 8 : 16), [F_TO]: s(veryDark ? -46 : -68), [F_MD]: s(studio ? -96 : veryDark ? -84 : -106),
      [F_SL]: s(studio ? -78 : -98), [F_WH]: s(studio ? -58 : -82),
    }]];
    // Neutral borders omit temperature so grey or white product backdrops take no colour cast.
    if (!neutralBorder) out.push(opTe(s(-80)));
    out.push(opVi(s(70), s(-195)), [K_VG, { vignettePermille: s(studio ? -145 : -200) }]);
    return out;
  }

  return null;
}

// ── 7. Clause Parsing ────────────────────────────────────────────────────────

const LOOK_DECORATION: ReadonlyMap<CreativeAssignmentPropertyV1, readonly (readonly [CreativeAssignmentPropertyV1, Implied])[]> = new Map([
  ['goldenHour', [['temperature', 1], ['glow', 1]]],
  ['winter', [['temperature', -1]]],
  ['autumn', [['temperature', 1]]],
  ['night', [['exposure', -1]]],
]);

function scanTokens(tokens: readonly string[], hasMarkedTarget = false) {
  const vocabulary = CREATIVE_ASSIGNMENT_VOCABULARY_V1;
  const properties = new Map<CreativeAssignmentPropertyV1, Implied>();
  const looks = new Map<string, CreativeAssignmentLookV1>();
  let adjective = false, increase = false, decrease = false, down = false, small = false, relative = false, unknown = false, film = false, complaint = false, large = false, emphatic = false, strong = false, conflict = false;
  // “Much brighter”, “brighten it a lot”: twice the ordinary step.
  if (/(?:^| )(?:much (?!too\b|overly\b)|lot\b|loads\b|heaps\b|far (?!too\b|overly\b))/u.test(tokens.join(' '))) emphatic = true;
  for (const token of tokens) {
    if (token === 'overly') { complaint = true; continue; }
    if (token === 'way' || token === 'super') large = true;
    if (token === 'strong' || token === 'heavy' || token === 'intense' || token === 'deep') { strong = true; continue; }
    // "Black and white film": the film look is in Looks; the words still ask for black and white.
    if (token === 'film') { film = true; continue; }
    if (hasMarkedTarget && (CREATIVE_ASSIGNMENT_PART_TOKEN_RE_V1.test(token) || CREATIVE_ASSIGNMENT_PART_MODIFIER_RE_V1.test(token))) continue;
    const describing = vocabulary.adjectives[token];
    const known = describing ?? vocabulary.nouns[token];
    if (known) {
      const previous = properties.get(known[0]);
      // "Warmer or cooler": the same property pulled both ways asks rather than guesses.
      if (previous !== undefined && previous !== 0 && known[1] !== 0 && previous !== known[1]) conflict = true;
      properties.set(known[0], describing ? known[1] : previous ?? known[1]);
      if (describing) adjective = true;
      continue;
    }
    const lookEntry = creativeAssignmentLookV1(vocabulary.lookAliases[token] ?? token);
    if (lookEntry && !vocabulary.filler.includes(token)) { looks.set(lookEntry.id, lookEntry); continue; }
    if (vocabulary.relative.includes(token)) { relative = true; if (token === 'by') continue; }
    // "Cool it down", "warm it up": with a word that already has a direction, up and down are only emphasis.
    if (token === 'down' || token === 'up') { if (token === 'down') down = true; else increase = true; continue; }
    if (vocabulary.decrease.includes(token)) { decrease = true; if (token === 'less') small = true; continue; }
    if (vocabulary.increase.includes(token)) { increase = true; continue; }
    if (vocabulary.small.includes(token)) { small = true; continue; }
    if (vocabulary.filler.includes(token)) continue;
    unknown = true;
  }
  // "A warm golden hour glow": a look's own words, said again as modifiers, are decoration. Only the
  // companions that point the way the look already does are dropped; a different property still asks.
  for (const [head, companions] of LOOK_DECORATION) {
    if (!properties.has(head)) continue;
    for (const [property, direction] of companions) if (properties.get(property) === direction) properties.delete(property);
  }
  if (film && properties.size === 0 && looks.size === 0 && !unknown) {
    properties.set('film', 1);
    adjective = true;
    film = false;
  }
  return { properties, looks, adjective, increase, decrease, down, small, relative, unknown, film, complaint, large, emphatic, strong, conflict };
}

const CREATIVE_ASSIGNMENT_PART_TARGET_NOUNS_V1 = Object.freeze([
  'sky', 'face', 'faces', 'skin', 'complexion', 'cheeks', 'forehead',
  'background', 'foreground', 'subject',
  'eyes', 'eye', 'pupils', 'irises', 'eyebrows', 'brows', 'eyelashes', 'lashes',
  'hair', 'beard', 'mustache', 'moustache',
  'teeth', 'tooth', 'smile', 'lips', 'mouth',
  'hands', 'hand', 'arms', 'arm',
  'sign', 'signs', 'plate', 'car', 'cars',
  'handle', 'handles', 'lid', 'rim', 'spout', 'strap', 'straps', 'sole', 'laces', 'sleeve', 'sleeves', 'collar', 'zip', 'zipper', 'buckle',
  'dress', 'shirt', 'jacket', 'coat', 'hat', 'glasses', 'sunglasses',
] as const);
const CREATIVE_ASSIGNMENT_PART_NOUN_SOURCE_V1 = CREATIVE_ASSIGNMENT_PART_TARGET_NOUNS_V1.join('|');
/** Printed parts of a product. Only a look on one asks for its area: adding, removing or moving one is another job. */
const PRINTED_PART_SOURCE = 'labels?|logos?|lettering';
const PRINTED_PART_TOKEN_RE = new RegExp(`^(?:${PRINTED_PART_SOURCE})$`, 'u');
const CREATIVE_ASSIGNMENT_PART_TOKEN_RE_V1 = new RegExp(`^(?:${CREATIVE_ASSIGNMENT_PART_NOUN_SOURCE_V1}|${PRINTED_PART_SOURCE})$`, 'u');
const CREATIVE_ASSIGNMENT_PART_TARGET_RE_V1 = new RegExp(`\\b(?:${CREATIVE_ASSIGNMENT_PART_NOUN_SOURCE_V1})\\b`, 'u');
const CREATIVE_ASSIGNMENT_PART_MODIFIER_RE_V1 = /^(?:her|his|their|theirs|my|your|our|them|they|left|right|upper|lower)$/u;
const CREATIVE_ASSIGNMENT_PART_PHRASE_RE_V1 = new RegExp(
  `\\b(?:(the|this|that|these|those|her|his|their|my|your|our|a|an)\\s+)?(?:(left|right|upper|lower)\\s+)?(${CREATIVE_ASSIGNMENT_PART_NOUN_SOURCE_V1}|${PRINTED_PART_SOURCE})\\b`,
  'iu',
);

const NAMED_EXPOSURE_REQUEST = /^(brighten|lighten|darken|dim) (?:the|this|that|my|our) ([\p{L}][\p{L}'’-]*(?: [\p{L}][\p{L}'’-]*?)*?)(?: (a little|a bit|slightly|a lot|much|overall))?$/u;
const NAMED_EXPOSURE_COMPARISON = /^make (?:the|this|that|my|our) ((?:[\p{L}][\p{L}'’-]* )*?(?:room|scene|space)) (?:(a little|a bit|slightly|a lot|much|overall) )?(brighter|lighter|darker|dimmer)$/u;
const SHADOW_LIFT_WITH_HIGHLIGHTS = /^(?<lift>(?:lift|open(?: up)?|brighten|lighten) (?:the )?(?:shadows|darks|dark areas|dark parts)(?: a bit| a little| slightly)?),? (?:(?<guard>without (?:blowing out|clipping|overexposing)) (?:the )?highlights|without changing (?:the )?highlights|(?:but )?(?:keep(?:ing)?|leav(?:e|ing)) (?:the )?highlights(?: intact| unchanged| alone)?)$/u;

function readNamedExposureRequest(text: string): string | null {
  const comparison = NAMED_EXPOSURE_COMPARISON.exec(text);
  let request = text;
  if (comparison) {
    const [, scene, amount, direction] = comparison;
    const verb = direction === 'brighter' || direction === 'lighter' ? 'brighten' : 'darken';
    request = [verb, 'the', scene, amount].filter(Boolean).join(' ');
  }
  const match = NAMED_EXPOSURE_REQUEST.exec(request);
  // Scene names can name the whole frame. A known subject or its parts need their own scope to preserve the backdrop.
  if (!match || /\b(?:only|without|except|excluding|while|with|by|in|on|from|less|more|down|up|or|and|but|stops?|ev)\b/u.test(match[2]!)
    || (comparison && /\bof\b/u.test(match[2]!))
    || /^(?:(?:whole|entire) )?(?:left|right|upper|lower|top|bottom|front|back|edges?|corners?)\b/u.test(match[2]!)) return null;
  const target = match[2]!.split(' ');
  if (!/^(?:room|scene|space)$/u.test(target.at(-1)!) && target.some(word => SUBJECT_NOUN_RE.test(word))) return null;
  return [match[1], 'it', match[3]].filter(Boolean).join(' ');
}

function inferredConversationRegionId(request: ProgramInput): string | null {
  const last = request.conversation?.lastChange;
  if (last) {
    const before = last.before;
    const after = last.after;
    if (before && after) {
      const regionIds = [...new Set(
        creativeAssignmentFieldChangesV1(before, after)
          .flatMap(change => change.scope.kind === 'region' ? [change.scope.regionId] : []),
      )];
      if (regionIds.length === 1 && request.program.regions.some(region => region.regionId === regionIds[0])) {
        return regionIds[0]!;
      }
    }
  }
  const graphRegionIds = [...new Set(
    operationsOf(request.program).flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []),
  )];
  if (graphRegionIds.length === 1 && request.program.regions.some(region => region.regionId === graphRegionIds[0])) {
    return graphRegionIds[0]!;
  }
  return null;
}

/** Extracts the named part of the photo or subject from a clause ("the eyes", "her face", "the sign"). */
export function readCreativeAssignmentTargetPartV1(wording: string): string | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const cleaned = wording.trim().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ');
  const match = CREATIVE_ASSIGNMENT_PART_PHRASE_RE_V1.exec(cleaned);
  if (!match) return null;
  const determiner = match[1]?.toLowerCase();
  const side = match[2]?.toLowerCase();
  const noun = match[3]!.toLowerCase();
  const head = side ? `${side} ${noun}` : noun;
  if (determiner && determiner !== 'a' && determiner !== 'an') {
    return `${determiner} ${head}`;
  }
  return `the ${head}`;
}

export type CreativeAssignmentAlreadySatisfiedKindV1 = 'bright' | 'dark' | 'contrast' | 'vivid';
/** Classifies single-clause tone and colour requests that can report the photo already has that quality. */
export function creativeAssignmentAlreadySatisfiedKindV1(text: string): CreativeAssignmentAlreadySatisfiedKindV1 | null {
  if (isCompositeIntegrationRequestV1(text)) return null;
  const clauses = splitCreativeAssignmentSubmissionV1(text);
  if (clauses.length !== 1) return null;
  const wording = clauses[0]!;
  if (readColorTreatment(wording) || autoCorrectionKind(wording) || readSubjectBackgroundRequest(wording, 'local')
    || creativeAssignmentFollowUpV1(wording)) return null;
  const reading = read(photoComplaintCorrectionWords(wording));
  if (reading.numbers.length > 0) return null;
  const core = reading.tokens.filter(token => !CREATIVE_ASSIGNMENT_VOCABULARY_V1.filler.includes(token));
  if (core.length > 1 && creativeAssignmentLookV1(core.join(' '))) return null;
  const s = scanTokens(reading.tokens);
  if (s.conflict || s.looks.size > 0 || s.film || s.unknown || s.properties.size !== 1 || (s.increase && (s.decrease || s.down && !s.adjective))) return null;
  if (s.complaint && (!s.adjective || s.increase || s.decrease || s.down)) return null;
  const [property, implied] = [...s.properties.entries()][0]!;
  const direction = s.complaint ? -implied : s.adjective ? implied * (s.decrease ? -1 : 1)
    : s.decrease || s.down ? -1 : s.increase ? 1 : implied;
  if ((property === 'exposure' || property === 'brightness') && direction > 0) return 'bright';
  if ((property === 'exposure' || property === 'brightness') && direction < 0) return 'dark';
  if (property === 'contrast' && direction > 0) return 'contrast';
  if ((property === 'colourPop' || property === 'vibrance' || property === 'saturation' || property === 'vivid') && direction > 0) return 'vivid';
  return null;
}

/**
 * "Slightly cooler" goes half as far as "cooler", as "back off slightly" does beside "back off", and
 * stops at the photo's own value rather than pass it: a small correction to a warm draft never turns
 * the photo cool.
 */
function smallSteeringStep(current: number, halved: number, baseline: number | undefined): number {
  const half = Math.round(current + (halved - current) / 2);
  const step = half === current ? halved : half;
  return baseline !== undefined && (current - baseline) * (step - baseline) < 0 ? baseline : step;
}

/** The step a first request for this control takes, so "brighter" after "brighten it" moves as far as "brighten it" did. */
function steeringSteps(kind: OperationKind, field: string): Readonly<{ normal: number; small: number }> | null {
  if (kind === 'floor-shadow') return SHADOW_SOFTNESS_STEP_V1;
  for (const { steps: [step, ...others] } of Object.values(CREATIVE_ASSIGNMENT_STEPS_V1)) {
    if (step && others.length === 0 && step[0] === kind && step[1] === field) return { normal: Math.abs(step[2]), small: Math.abs(step[3]) };
  }
  return null;
}

/**
 * What a statement about the photo asks for: "it's a bit dark" becomes "a bit too dark". Null when it states a quality
 * that may be praise ("it's sharp", "it's cinematic"): Ask then asks, and never adds more of what is already there.
 */
function photoStatementRequest(wording: string, request: ProgramInput): string | null {
  const text = repairAskSpellingV1(wording).text, statement = readPhotoStatement(text);
  if (!statement) return wording;
  if (readPhotoComplaint(text)) {
    return photoComplaintCorrectionWords(text, { blur: operationsOf(request.program).some(operation => operation.kind === 'gaussian-blur') });
  }
  const tokens = read(statement.quality).tokens;
  if (tokens.length !== 1 || !CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[tokens[0]!]) return wording;
  // "Still darker" and "look vintage" can be requests.
  if (!statement.tooMuch && !statement.ofPhoto) return wording;
  if (!statement.fault || !statement.tooMuch && /er$/u.test(statement.quality)) return null;
  return `${statement.degree === 'small' ? 'a bit ' : statement.degree === 'large' ? 'way ' : ''}too ${statement.quality}`;
}

function steerComparativeDraft(wording: string, request: ProgramInput): ParsedItem | null {
  const phrase = readComparativeSteeringV1(wording);
  const conversation = request.conversation;
  const trail = conversation?.steeringTrail;
  if (!phrase || !trail || !conversation.lastStep || !conversation.lastChange) return null;
  const lastStep = trail.at(-1);
  const lastMoves = lastStep ? creativeAssignmentFieldChangesV1(lastStep.before, lastStep.after) : [];
  const basis = creativeAssignmentFieldChangesV1(conversation.lastChange.before, conversation.lastChange.after);
  const eligible = (change: CreativeAssignmentFieldChangeV1) => {
    if (request.scope.kind === 'region' && !sameScope(change.scope, request.scope)) return false;
    if (phrase.axis === 'warmth') return change.kind === 'temperature' && change.field === F_TE;
    if (phrase.axis === 'lightness') return change.field === F_EX || change.field === F_BR;
    if (phrase.axis === 'shadow-softness') return change.kind === 'floor-shadow' && change.field === 'softnessPermille';
    return change.field !== 'softnessPermille' || lastMoves.length === 1;
  };
  const axes = lastMoves.some(eligible) ? lastMoves : basis;
  let changes = axes.filter(eligible);
  if (phrase.axis === 'shadow-softness' && changes.length === 0) {
    const shadow = findOperation(request.program, 'floor-shadow', request.scope);
    if (shadow?.kind === 'floor-shadow' && shadow.softnessPermille !== undefined) {
      changes = [{ kind: shadow.kind, field: 'softnessPermille', scope: request.scope, from: shadow.softnessPermille, to: shadow.softnessPermille }];
    }
  }
  if (changes.length !== 1) return null;
  const { kind, field, scope } = changes[0]!;
  const sameAxis = (change: CreativeAssignmentFieldChangeV1) =>
    change.kind === kind && change.field === field && sameScope(change.scope, scope);
  const allowed = kind === 'floor-shadow'
    ? field === 'softnessPermille' ? [field, 500, 2200] as const : [field, 100, 1000] as const
    : creativeAssignmentFieldRangesV1('local')[kind]?.find(([name]) => name === field);
  const values = valuesOf(findOperation(request.program, kind, scope));
  const current = values?.[field];
  // "Undo the warmth" can leave the look at zero. It is off the photo, so asking for it again is a first request.
  if (current === 0 && request.brief.clauses.some(clause => clause.operation?.kind === kind && sameScope(clause.scope, scope)
    && isNeutralOperationValue(clause.operation) && readNamedChange(clause.wording) !== null)) return null;
  if (!allowed || !values || current === undefined || current < allowed[1] || current > allowed[2]) return null;
  const fallback = (phrase.axis === 'reverse' || phrase.axis === 'intensity')
    ? { operation: null, scope, support: 'needs-clarification' as const } : null;
  // The value before the change being steered: what the photo had on this scalar.
  const baseline = basis.find(sameAxis)?.from;
  // Replay only consecutive, settled steps on the same scalar. A scope change, undo, or manual
  // strength change breaks the chain without storing any new fields in projects or recipes.
  // A step taken from the photo's own value is a request, not a comparison of two drafts: it rules
  // nothing out and gives "too far" no direction. Otherwise "Make it warmer" would forbid every value
  // at or below the photo's, and repeated "cooler" would halve towards the photo without reaching it.
  // The draft may differ from where Ask's newest step left it because the person moved it by hand.
  // "Too far" then refers to their change, so it is replayed as the newest step and the reversal stays
  // between Ask's value and theirs; read as a broken chain it would undo more than they did. When no
  // trail step on the same scalar sits under their change, nothing measures "too far": Ask asks.
  const handMoves = phrase.axis === 'reverse'
    ? creativeAssignmentFieldChangesV1(lastStep?.after ?? conversation.lastStep.after, request.program) : [];
  if (handMoves.length > 0
    && (handMoves.length !== 1 || !sameAxis(handMoves[0]!) || lastMoves.length !== 1 || !sameAxis(lastMoves[0]!))) return fallback;
  const trailMove = (step: (typeof trail)[number]) => {
    const moves = creativeAssignmentFieldChangesV1(step.before, step.after);
    return moves.length === 1 && sameAxis(moves[0]!) ? moves[0] : undefined;
  };
  let lo = allowed[1], hi = allowed[2], lastDirection: -1 | 1 | null = null, expected = current;
  for (const move of [...handMoves, ...[...trail].reverse().map(trailMove)]) {
    if (!move || move.to !== expected) break;
    expected = move.from;
    if (move.from === baseline) continue;
    const direction = move.to > move.from ? 1 : -1;
    lastDirection ??= direction;
    if (direction > 0) lo = Math.max(lo, move.from + 1);
    else hi = Math.min(hi, move.from - 1);
  }
  if (lo > current || hi < current) return fallback;
  // With no comparison behind it (the draft came from a request or a taste pick), "too far" can only
  // mean the change itself went too far, so it steps back towards the photo, as "less intense" does.
  const towardPhoto = baseline === undefined || baseline === current ? null : baseline < current ? -1 : 1;
  const direction = 'direction' in phrase ? phrase.direction
    : phrase.axis === 'reverse' && lastDirection !== null ? lastDirection === 1 ? -1 : 1 : towardPhoto;
  if (direction === null) return fallback;
  if ('direction' in phrase && (direction < 0 ? lo === allowed[1] : hi === allowed[2])) {
    const steps = steeringSteps(kind, field);
    const next = steps && stepSteeringValueV1(current, direction, steps, phrase, baseline ?? null, lastDirection === direction);
    const operation = next === null ? null : operationOf('local', kind, { ...values, [field]: Math.min(allowed[2], Math.max(allowed[1], next)) });
    return operation ? { operation, scope, support: supportAt(request, operation, scope) } : fallback;
  }
  if ((phrase.axis === 'intensity' || phrase.axis === 'reverse' && lastDirection === null) && baseline !== undefined) {
    if (direction < 0) lo = Math.max(lo, baseline);
    else hi = Math.min(hi, baseline);
  }
  const halved = bisectSteeringIntervalV1({ lo, hi, cur: current }, direction, true).cur;
  const amount = 'small' in phrase && phrase.small ? smallSteeringStep(current, halved, baseline) : halved;
  const operation = operationOf('local', kind, { ...values, [field]: amount });
  return operation ? { operation, scope, support: supportAt(request, operation, scope) } : fallback;
}

/** The local product operations are whole-photo edits, even when their words name the subject. */
function readShopOperation(wording: string, request: Pick<ProgramInput, 'program' | 'conversation'>) {
  const framing = readProductFramingIntentV1(wording);
  if (framing) return framing;
  const whole = wholePhoto();
  const activeFrame = findOperation(request.program, 'frame-subject', whole);
  if (isSizedProductFrameV1(activeFrame)) {
    const stepped = stepProductFramingV1(wording, activeFrame);
    if (stepped) return stepped;
  }
  const activeShadow = findOperation(request.program, 'floor-shadow', whole);
  if (activeShadow?.kind === 'floor-shadow') {
    const last = request.conversation?.lastChange;
    const wasLast = last ? creativeAssignmentFieldChangesV1(last.before, last.after).some(change => change.kind === 'floor-shadow') : false;
    const stepped = stepContactShadowV1(wording, activeShadow, wasLast);
    if (stepped) return stepped;
  }
  return readContactShadowIntentV1(wording);
}

/** The shadow the open draft added. One that was kept, or that is in the photo itself, is not the draft's to take back. */
function unkeptDraftShadow(request: ProgramInput): CreativeAssignmentOperationValueV1 | null {
  const added = findOperation(request.program, 'floor-shadow', wholePhoto());
  const baseline = request.conversation?.baselineGraph;
  if (!added || baseline && findOperation(baseline, 'floor-shadow', wholePhoto())) return null;
  return operationOf('local', 'floor-shadow', valuesOf(added)!);
}

/** Words that ask a blur to hide what is under it: a face, a plate, a number, a name. */
const PRIVACY_BLUR_RE = /\b(?:faces?|heads?|people|persons?|(?:licen[cs]e |number )?plates?|numbers?|names?|addresses|address|e-?mails?|phone|signatures?|ids?|identity|private|privacy|hide|unreadable|unrecogni[sz]able|anonymi[sz]e)\b/u;
const LARGE_BLUR_RE = /\b(?:a lot|lots|much|heavily|heavy|really|very|fully|completely|totally|way)\b/u;

/**
 * The first blur of a marked area, in milli-pixels, sized to the photo rather than the whole-photo 1.5 px step that
 * is invisible on a product and useless on a face. The mask's own bounds never reach the interpreter, so the photo's
 * short edge stands in. Only the word blur asks for it: an everyday blur is 0.6 % of that edge (at least 6 px), “a
 * lot” doubles it and “a bit” halves it; a blur that should hide something is the 24 px ceiling. Every value stays
 * inside the native 24 px range. (“Hide”, “censor” and “pixelate” are a pixelation, not a blur: `areaPixelateBlockPixelsV1`.)
 */
function areaBlurMilliPixelsV1(text: string, source: Readonly<{ width: number; height: number }>,
  flags: Readonly<{ small: boolean; large: boolean }>): number | null {
  const shortEdge = Math.min(source.width, source.height);
  // “Soften the skin” is a gentle smoothing, not a blur that should be seen: it keeps the 1.5 px step.
  if (!Number.isFinite(shortEdge) || shortEdge <= 0 || !/\b(?:blur|blurry|blurrier|blurred)\b/u.test(text)) return null;
  // A blur that should hide something is the strongest the native blur takes. Local blur values are in units of a
  // 1500 px long edge and scale with the photo, so 24 is about 1.6 % of the long edge on every photo; on a 1200 × 900
  // photo the 2 % rule gave 18 units (14 real px) and a 190 px wide face still showed its eyes and mouth.
  if (PRIVACY_BLUR_RE.test(text)) return 24_000;
  const base = Math.max(6_000, shortEdge * 6);
  const scale = flags.small ? 0.5 : flags.large || LARGE_BLUR_RE.test(text) ? 2 : 1;
  return Math.min(24_000, Math.round(base * scale));
}

/** “Pixelate”, “pixelize it”, “mosaic this”: what the privacy words of a marked area are rewritten to, and typed as is. */
const AREA_PIXELATE_RE = /^(?:pixel(?:l)?ate|pixeli[sz]e|mosaic)(?: (?:it|this|that|(?:the|this) (?:area|part|selection|marked area|selected area)))?$/u;

const AREA_THING = String.raw`(?:it|this|that|(?:the|this|that) (?:marked area|selected area|(?!(?:layers?|photo|image|picture|document|canvas|whole|rest|shadows?|blacks?|whites?|highlights?|mids|midtones?|darks?|lights?|tones?|levels?|colou?rs?|contrast|exposure|brightness|saturation)\b)[a-z]+))`;
const OWN_LAYER = String.raw`(?:(?:its|their) own|a new|a separate|another|new|separate|a) layer`;
/** “Lift this”, “put this on its own layer”, “cut this out onto a layer”: the marked area moves to a new layer. */
const AREA_LIFT_RE = new RegExp(String.raw`^(?:lift ${AREA_THING}(?: out)?(?: (?:on)?to ${OWN_LAYER})?|(?:put|move|place|separate) ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|cut ${AREA_THING}(?: out)? (?:on|onto|to|into) ${OWN_LAYER}|cut out ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|layer via cut)$`, 'u');
/** “Duplicate this”, “copy this to a new layer”: a copy of the marked area on a new layer. */
const AREA_COPY_RE = new RegExp(String.raw`^(?:duplicate ${AREA_THING}(?: (?:on|onto|to|into) ${OWN_LAYER})?|copy ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|(?:make|put) a copy(?: of ${AREA_THING})?(?: (?:on|onto|to|into) ${OWN_LAYER})?|layer via copy)$`, 'u');
/** Whether words ask for the marked area on its own layer: 'lift' clears it from the photo layer, 'copy' leaves it. */
export function readCreativeAssignmentLayerFromAreaV1(wording: string): 'lift' | 'copy' | null {
  const text = stripClauseEdges(wording).toLowerCase().replace(/[.!]+$/u, '').replace(/\s+/gu, ' ').trim();
  return AREA_LIFT_RE.test(text) ? 'lift' : AREA_COPY_RE.test(text) ? 'copy' : null;
}

/** Whether words ask to pixelate a marked area, so the host measures the mark's bounds only for these and “crop to this”. */
export function readsCreativeAssignmentAreaPixelateV1(wording: string): boolean {
  return readCreativeAssignmentAreaPrivacyWordsV1(wording) !== null || AREA_PIXELATE_RE.test(stripClauseEdges(wording).replace(/[.!]+$/u, ''));
}

/**
 * Whether words ask a marked area to stop being readable: any pixelation, or a blur with the privacy words that
 * already size it to the ceiling (“blur the plate”, “blur it so it's unreadable”). The host then covers a Point
 * mark's whole extent instead of the colour it followed. A blur of the background behind something is not one.
 */
export function readsCreativeAssignmentAreaHideV1(wording: string): boolean {
  if (readsCreativeAssignmentAreaPixelateV1(wording)) return true;
  const text = wording.toLowerCase();
  return /\b(?:blur|blurry|blurred)\b/u.test(text) && PRIVACY_BLUR_RE.test(text) && !/\b(?:background|backdrop|behind)\b/u.test(text);
}

/**
 * The mosaic block, in source pixels, that hides a marked area: a sixth of the mark's short edge, so about six blocks
 * cross it whatever its size (a 190 px face gets 32 px blocks and shows no eyes or mouth), never finer than 1/250 of
 * the photo's short edge (at least 4 px) and never above the native Pixelize ceiling of 96 px. Without the mark's
 * bounds, a fortieth of the photo's short edge stands in.
 */
export function areaPixelateBlockPixelsV1(source: Readonly<{ width: number; height: number }>,
  bounds: CreativeAssignmentSubjectBoundsV1 | null | undefined): number {
  const photoShort = Math.min(source.width, source.height);
  const floor = Math.max(4, Math.round(photoShort / 250));
  const areaShort = bounds && Number.isFinite(bounds.width) && Number.isFinite(bounds.height) && bounds.width >= 1 && bounds.height >= 1
    ? Math.min(bounds.width, bounds.height) : null;
  const block = areaShort === null ? Math.round(photoShort / 40) : Math.max(Math.min(floor, Math.round(areaShort / 2)), Math.round(areaShort / 6));
  return Math.max(2, Math.min(96, Number.isFinite(block) ? block : 2));
}

/** A bounded local grammar. Unconsumed meaning is a visible clause, never silently dropped. */
function parseClause(wording: string, request: ProgramInput, singleClause = true, siblingAddsGrain = false): readonly ParsedItem[] {
  if (request.attempt.origin === 'local') {
    const comparative = singleClause ? steerComparativeDraft(wording, request) : null;
    if (comparative) return one(comparative);
    const draftShadow = asksToRemoveShadowV1(wording) ? unkeptDraftShadow(request) : null;
    if (draftShadow) return one({ operation: draftShadow, scope: wholePhoto(), support: supportAt(request, draftShadow, wholePhoto()), remove: true });
    const shopOperation = readShopOperation(wording, request);
    if (shopOperation) {
      const scope = wholePhoto();
      if (shopOperation.kind === 'invalid-product-frame') return one({ operation: null, scope, support: 'needs-clarification' });
      return one({ operation: shopOperation, scope, support: request.scope.kind === 'whole-photo' ? supportAt(request, shopOperation, scope) : 'guided' });
    }
    const named = /^(.*?) (?:on|of) (?:the )?([a-z]+)$/u.exec(stripClauseEdges(wording.toLowerCase()));
    const amount = named ? creativeAssignmentFollowUpV1(named[1]!) : null;
    const quality = named ? CREATIVE_ASSIGNMENT_VOCABULARY_V1.nouns[named[2]!]
      ?? CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[named[2]!] : null;
    if (amount && quality && ['less', 'more', 'much-less', 'much-more', 'half', 'double'].includes(amount.kind)) {
      const steps = quality[0] === 'brightness' ? [...CREATIVE_ASSIGNMENT_STEPS_V1.brightness.steps, ...CREATIVE_ASSIGNMENT_STEPS_V1.exposure.steps]
        : CREATIVE_ASSIGNMENT_STEPS_V1[quality[0]].steps;
      return followUp(amount.kind, amount.small, request, request.scope, steps);
    }
  }
  const undone = request.attempt.origin === 'local' ? namedChangeRemoval(wording, request) : null;
  if (undone) return undone;
  const earlierReference = parseEarlierReferenceClause(wording, request, singleClause, siblingAddsGrain);
  if (earlierReference) return earlierReference;
  const requested = request.attempt.origin === 'local' ? photoStatementRequest(wording, request) : wording;
  const reading = read(requested ?? wording);
  const text = reading.text;
  const explicitWhole = namesCreativeAssignmentWholePhotoV1(text);
  const inherited = request.attempt.origin === 'local' && request.scope.kind === 'whole-photo' && singleClause
    && reading.numbers.length === 0 && reading.tokens.some(token => CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[token])
    && reading.tokens.every(token => CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[token] || FOLLOW_UP_SMALL.has(token) || FOLLOW_UP_FILLER.has(token))
    ? continuedDraftScope(request) : null;
  const scope = explicitWhole ? { kind: 'whole-photo' as const } : inherited ?? request.scope;
  const failure = (support: CreativeAssignmentSupportV1): readonly ParsedItem[] => one({ operation: null, scope, support });
  if (isCompositeIntegrationRequestV1(wording)) return failure('unsupported');
  if (requested === null) return failure('needs-clarification');
  if (request.attempt.origin === 'local' && singleClause && request.markRemovalReady
    && readMarkRemovalRequest(wording, { markedArea: request.markRemovalInMarkedArea === true })?.supported) {
    const operation = { kind: 'mark-removal', retouchPermille: MARK_REMOVAL_INITIAL_PERMILLE } as const;
    return one({ operation, scope, support: supportAt(request, operation, scope) });
  }
  const guardedLift = request.attempt.origin === 'local' ? SHADOW_LIFT_WITH_HIGHLIGHTS.exec(stripClauseEdges(wording))?.groups : undefined;
  if (guardedLift?.lift) {
    return parseClause(guardedLift.lift, request, singleClause, siblingAddsGrain).map(item => {
      if (item.operation?.kind !== 'shadows-highlights' || !guardedLift.guard) return item;
      const operation = { ...item.operation, highlightsPermille: Math.min(item.operation.highlightsPermille, -120) };
      return { ...item, operation, support: supportAt(request, operation, item.scope) };
    });
  }
  // Problem statements and everyday wishes use the same measured, additive native slots as other drafts.
  if (request.attempt.origin === 'local') {
    const cast = readColourCastRequest(wording);
    const wish = readMeasuredWish(wording);
    const statistics = scope.kind === 'region' ? request.regionPhotoStatistics : request.photoStatistics;
    if (statistics && (cast || wish)) {
      const existingTemp = findOperation(request.program, 'temperature', scope);
      const existingWb = existingTemp?.kind === 'temperature'
        ? { temperaturePermille: existingTemp.temperaturePermille, tintPermille: existingTemp.tintPermille }
        : undefined;
      const corrections = cast ? colourCastOperations(statistics, cast, existingWb) : measuredEnhancement(statistics, wish!);
      return corrections.map(correction => {
        const current = valuesOf(findOperation(request.program, correction.kind, scope)) ?? NEUTRAL[correction.kind];
        const values = { ...current };
        for (const field of CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[correction.kind]) {
          const delta = (correction as unknown as Readonly<Record<string, number>>)[field] ?? 0;
          values[field] = clampField('local', correction.kind, field, (current[field] ?? 0) + delta);
        }
        const operation = operationOf('local', correction.kind, values);
        return { operation, scope, support: operation ? supportAt(request, operation, scope) : 'unsupported' };
      });
    }
  }
  const color = readColorTreatment(wording);
  if (color) {
    if (request.attempt.origin !== 'local') return failure('unsupported');
    const current = valuesOf(findOperation(request.program, color.kind, scope)) ?? NEUTRAL[color.kind];
    const values = { ...current };
    for (const [field, delta] of Object.entries(color.deltas)) values[field] = clampField('local', color.kind, field, (current[field] ?? 0) + delta);
    const operation = operationOf('local', color.kind, values);
    if (!operation) return failure('unsupported');
    const fractions = (scope.kind === 'region' ? request.regionPhotoStatistics : request.photoStatistics)?.colorRangeFractions;
    const absent = color.kind === 'color-range' && fractions?.length === 6 && Object.values(fractions).every(value => Number.isFinite(value) && value >= 0 && value <= 1)
      && COLOR_RANGES.some((range, index) => Object.keys(color.deltas).some(field => field.startsWith(range)) && fractions[index]! < 0.005);
    return one({ operation, scope, support: absent ? 'unsupported' : supportAt(request, operation, scope) });
  }
  const correctionKind = autoCorrectionKind(wording);
  if (correctionKind) {
    const statistics = scope.kind === 'region' ? request.regionPhotoStatistics ?? request.photoStatistics : request.photoStatistics;
    if (request.attempt.origin !== 'local') return failure('unsupported');
    let target = scope;
    let corrections: readonly CreativeAssignmentOperationValueV1[];
    if (correctionKind === 'colour') {
      // A cast in the marked area may differ from the whole photo. Never substitute one for the other.
      const regional = scope.kind === 'region';
      const measured = regional ? request.regionPhotoStatistics : request.photoStatistics;
      const balance = measured ? estimateWhiteBalance(measured, 'colour', regional) : null;
      if (balance?.status === 'balanced') return one({ operation: null, scope, support: 'already-satisfied' });
      if (balance?.status !== 'correction') {
        return one({ operation: null, scope, support: regional ? 'guided' : measured ? 'needs-target' : 'unsupported' });
      }
      corrections = [balance.operation];
    } else {
      if (!statistics) return failure('unsupported');
      corrections = autoCorrection(statistics, correctionKind);
    }
    if (correctionKind !== 'colour' && scope.kind === 'region' && (!request.regionPhotoStatistics || corrections.some(operation => supportAt(request, operation, scope) !== 'executable'))) {
      // A marquee supplies a hard edit boundary even when its statistics cannot support an automatic correction.
      if (request.requireRegionalAdjustment) return failure('guided');
      target = { kind: 'whole-photo' };
      if (!request.photoStatistics) return one({ operation: null, scope: target, support: 'unsupported' });
      corrections = autoCorrection(request.photoStatistics, correctionKind);
    }
    if (corrections.length === 0) return one({ operation: null, scope: target, support: 'already-satisfied' });
    return corrections.map(correction => {
      const current = valuesOf(findOperation(request.program, correction.kind, target)) ?? NEUTRAL[correction.kind];
      const values = { ...current };
      for (const field of CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[correction.kind]) {
        const delta = (correction as unknown as Readonly<Record<string, number>>)[field] ?? 0;
        values[field] = clampField(request.attempt.origin, correction.kind, field, (current[field] ?? 0) + delta);
      }
      const operation = operationOf(request.attempt.origin, correction.kind, values);
      return { operation, scope: target, support: operation ? supportAt(request, operation, target) : 'unsupported' };
    });
  }
  if (/^(?:remove|clear) (?:the |my )?vignette$/u.test(text)) {
    const owned = findOperation(request.program, 'vignette', scope);
    if (request.attempt.origin !== 'local' || !owned) return failure('guided');
    return one({ operation: { kind: 'vignette', vignettePermille: 0 }, scope, support: 'executable', remove: true });
  }
  if (/^(?:invert(?: the colo[u]?rs)?|negative)$/u.test(text)) {
    if (request.attempt.origin !== 'local') return failure('unsupported');
    const operation = { kind: 'invert' as const, enabled: !inversionEnabled(request.program, scope) };
    return one({ operation, scope, support: supportAt(request, operation, scope) });
  }
  if (AREA_PIXELATE_RE.test(text)) {
    // A mosaic hides one marked thing; over the whole photo it is a filter, which the Pixelize menu item already is.
    if (request.attempt.origin !== 'local') return failure('unsupported');
    if (scope.kind !== 'region') return failure('needs-target');
    const operation = { kind: 'pixelate' as const, blockPixels: areaPixelateBlockPixelsV1(request.attempt.source, request.markedAreaBounds) };
    return one({ operation, scope, support: supportAt(request, operation, scope) });
  }
  const layerFromArea = readCreativeAssignmentLayerFromAreaV1(text);
  if (layerFromArea) {
    // A new layer holds a marked part; the whole photo on a layer is Duplicate Layer, which the Layer menu already is.
    if (request.attempt.origin !== 'local') return failure('unsupported');
    if (scope.kind !== 'region') return failure('needs-target');
    const operation = { kind: 'layer-from-area' as const, cut: layerFromArea === 'lift' ? 1 as const : 0 as const };
    return one({ operation, scope, support: supportAt(request, operation, scope) });
  }
  if (readCropToAreaIntentV1(wording, Boolean(request.markedAreaBounds))) {
    const wholeScope: CreativeAssignmentScopeV1 = { kind: 'whole-photo' };
    if (request.attempt.origin !== 'local') return one({ operation: null, scope: wholeScope, support: 'guided' });
    if (!request.markedAreaBounds) return failure('needs-target');
    const operation = cropToAreaOperationV1(request.attempt.source, request.markedAreaBounds);
    if (!operation) return one({ operation: null, scope: wholeScope, support: 'guided' });
    return one({ operation, scope: wholeScope, support: supportAt(request, operation, wholeScope) });
  }
  const productCrop = readProductCropIntentV1(wording);
  if (productCrop) {
    // Reframing on the product is a crop draft like any other; with no product bounds it steps in from the centre.
    const wholeScope: CreativeAssignmentScopeV1 = { kind: 'whole-photo' };
    if (request.attempt.origin !== 'local') return one({ operation: null, scope: wholeScope, support: 'guided' });
    const rect = productCropRectV1(productCrop, request.attempt.source, request.subjectBounds);
    const applied = rect
      ? { operation: cropOperationFromRectV1(request.attempt.source, rect, rect.square ? 1 : 0, rect.square ? 1 : 0), support: 'executable' as const }
      : applyCropIntentV1(productCrop.shape === 'square' ? { kind: 'aspect', aspectWidth: 1, aspectHeight: 1 } : { kind: 'tighter', scale: 'normal' },
        request.attempt.source, wholePhotoCrop(request.program), null);
    if (!applied.operation || applied.support !== 'executable') return one({ operation: null, scope: wholeScope, support: applied.support });
    const { leftPixels, topPixels, rightPixels, bottomPixels } = applied.operation;
    if (leftPixels + topPixels + rightPixels + bottomPixels === 0 && !wholePhotoCrop(request.program)) return one({ operation: null, scope: wholeScope, support: 'already-satisfied' });
    return one({ operation: applied.operation, scope: wholeScope, support: supportAt(request, applied.operation, wholeScope) });
  }
  const cropIntent = readCropIntentV1(wording);
  if (cropIntent) {
    const wholeScope: CreativeAssignmentScopeV1 = { kind: 'whole-photo' };
    if (request.attempt.origin !== 'local') return one({ operation: null, scope: wholeScope, support: 'guided' });
    const applied = applyCropIntentV1(cropIntent, request.attempt.source, wholePhotoCrop(request.program), request.subjectBounds);
    if (applied.support === 'already-satisfied') return one({ operation: null, scope: wholeScope, support: 'already-satisfied' });
    if (!applied.operation || applied.support !== 'executable') return one({ operation: null, scope: wholeScope, support: applied.support });
    return one({ operation: applied.operation, scope: wholeScope, support: supportAt(request, applied.operation, wholeScope) });
  }
  // A semantic noun never supplies a mask. The region review owns that identity.
  const hasTarget = scope.kind === 'region' || request.hasMarkedTarget === true;
  if (!hasTarget && /\b(?:sky|face|skin|background|foreground|subject|eyes|hair)\b/u.test(text)) return failure('needs-target');
  const straightenIntent = readStraightenIntentV1(wording);
  if (straightenIntent) {
    const wholeScope: CreativeAssignmentScopeV1 = { kind: 'whole-photo' };
    if (request.attempt.origin !== 'local') return one({ operation: null, scope: wholeScope, support: 'guided' });
    if (straightenIntent.kind === 'explicit') {
      if (straightenIntent.angleMillidegrees === 0 && !findOperation(request.program, 'straighten', wholeScope)) {
        return one({ operation: null, scope: wholeScope, support: 'already-satisfied' });
      }
      const op = { kind: 'straighten' as const, angleMillidegrees: straightenIntent.angleMillidegrees };
      return one({ operation: op, scope: wholeScope, support: supportAt(request, op, wholeScope) });
    }
    const proposal = request.straightenProposal;
    if (!proposal || !proposal.confident) return one({ operation: null, scope: wholeScope, support: 'guided' });
    if (proposal.angleMillidegrees === 0 && !findOperation(request.program, 'straighten', wholeScope)) {
      return one({ operation: null, scope: wholeScope, support: 'already-satisfied' });
    }
    const op = { kind: 'straighten' as const, angleMillidegrees: Math.max(-45000, Math.min(45000, Math.round(proposal.angleMillidegrees))) };
    return one({ operation: op, scope: wholeScope, support: supportAt(request, op, wholeScope) });
  }
  // Every noise phrasing Search Commands knows reaches the same denoise draft; the Denoise tool stays the fallback when no draft can run.
  const denoiseIntent = readDenoiseIntentV1(requested) ?? (isNoiseReductionRequest(wording)
    ? { direction: 1 as const, scale: 'normal' as const, explicitPermille: null, outOfRange: false, fromGrainWording: /\bgrain(?:y)?\b/iu.test(wording) }
    : null);
  if (denoiseIntent) {
    const existingGrain = findOperation(request.program, 'film-grain', scope);
    const activeAddedGrain = existingGrain?.kind === 'film-grain' && existingGrain.grainPermille > 0;
    if (!(denoiseIntent.fromGrainWording && (activeAddedGrain || siblingAddsGrain))) {
      if (request.attempt.origin !== 'local') return failure('guided');
      const curDenoise = findOperation(request.program, 'denoise', scope);
      const curPermille = curDenoise?.kind === 'denoise' ? curDenoise.denoisePermille : 0;
      const applied = applyDenoiseIntentV1(denoiseIntent, curPermille);
      if (applied === 'needs-clarification') return failure('needs-clarification');
      return one({ operation: applied, scope, support: supportAt(request, applied, scope) });
    }
  }
  // CP1 § 5: "keep" is a wish about the photo, never the Keep gesture; it stays guided.
  if (/\b(?:keep|protect|preserve|unchanged|remove|erase|replace|crop|rotate|straighten)\b/u.test(text)) return failure('guided');
  if (namesCreativeAssignmentSelectedAreaV1(text) && scope.kind !== 'region' && !explicitWhole) return failure('needs-target');
  let targetScope = scope;
  let targetReady = hasTarget;
  if (!explicitWhole && targetScope.kind === 'whole-photo' && /\bthem\b/u.test(text)) {
    const inferredRegionId = inferredConversationRegionId(request);
    if (inferredRegionId !== null) {
      targetScope = { kind: 'region', regionId: inferredRegionId };
      targetReady = true;
    }
  }
  const targetFailure = (support: CreativeAssignmentSupportV1): readonly ParsedItem[] =>
    one({ operation: null, scope: targetScope, support });
  if (!targetReady && (CREATIVE_ASSIGNMENT_PART_TARGET_RE_V1.test(text) || /\bthem\b/u.test(text))) {
    return targetFailure('needs-target');
  }
  const follow = contextualFollowUp(wording, request);
  if (follow) {
    if (!request.conversation?.lastChange && /^(?:tone (?:it|that|this) down|tone down)$/u.test(stripClauseEdges(wording))) return parseClause('muted', request, singleClause);
    return followUp(follow.kind, follow.small, request, targetScope);
  }

  const vocabulary = CREATIVE_ASSIGNMENT_VOCABULARY_V1;
  // A multi-word look name ("matte fade", "cool cinematic") is read against the registry as a whole first.
  const core = reading.tokens.filter(token => !vocabulary.filler.includes(token));
  const wholeLook = core.length > 1 && reading.numbers.length === 0 ? creativeAssignmentLookV1(core.join(' ')) : null;
  const modified = reading.tokens.some(token => vocabulary.increase.includes(token) || vocabulary.decrease.includes(token) || vocabulary.small.includes(token));
  // A look is applied as it is: "a bit more Matte Fade" asks something a look cannot say.
  if (wholeLook) return modified ? targetFailure('needs-clarification') : look(wholeLook, request, targetScope);
  if (!targetReady && request.attempt.origin === 'local' && reading.tokens.some(token => PRINTED_PART_TOKEN_RE.test(token))) {
    const rest = scanTokens(reading.tokens.filter(token => !PRINTED_PART_TOKEN_RE.test(token) && token !== 'on'));
    if (rest.properties.size === 1 && rest.looks.size === 0 && !rest.unknown && !rest.conflict) return targetFailure('needs-target');
  }
  const namedExposure = request.attempt.origin === 'local' ? readNamedExposureRequest(text) : null;
  const scanned = scanTokens(namedExposure ? read(namedExposure).tokens : reading.tokens, targetReady);
  if (scanned.conflict) return targetFailure('needs-clarification');
  const { properties, looks, adjective, increase, decrease, down, small, relative, film, complaint, large, emphatic, strong } = scanned;
  let { unknown } = scanned;
  if (looks.size > 0) {
    if (looks.size > 1 || properties.size > 0 || reading.numbers.length > 0 || unknown || increase || decrease || down || small || complaint) return targetFailure(unknown ? 'unsupported' : 'needs-clarification');
    return look([...looks.values()][0]!, request, targetScope);
  }
  if (film && !(properties.size === 1 && properties.has('monochrome'))) unknown = true;
  if (properties.size === 0) return targetFailure('unsupported');
  const [property, implied] = [...properties.entries()][0]!;
  const spec = CREATIVE_ASSIGNMENT_STEPS_V1[property];
  if (strong && !['vignette', 'grain', 'sepia', 'glow', 'dreamy', 'shadows', 'highlights', 'dynamicRange'].includes(property)) return targetFailure('unsupported');
  // "A vintage film look" is a different look, not the vintage recipe with a word left over.
  if (unknown && properties.size === 1 && spec.label !== null) return targetFailure('unsupported');
  if (properties.size > 1 || unknown || reading.numbers.length > 1 || increase && (decrease || down && !adjective)) return targetFailure('needs-clarification');
  // An adjective or verb carries its own direction and is negated only by "less", "reduce", "lower";
  // a noun takes its direction from "more", "up", "less", "down" — or, for contrast and the like, means more.
  if (complaint && (!adjective || increase || decrease || down || reading.numbers.length > 0)) return targetFailure('needs-clarification');
  const direction = complaint ? -implied : adjective ? implied * (decrease ? -1 : 1)
    : decrease || down ? -1 : increase ? 1 : implied;
  const steps = spec.steps;
  const values = new Map<OperationKind, Values>();
  for (const [kind] of steps) {
    const existing = valuesOf(findOperation(request.program, kind, targetScope));
    const base = existing ?? (
      kind === 'sharpen' && targetScope.kind === 'region' && request.attempt.origin === 'local'
        ? { ...NEUTRAL[kind], stdDevMilliPixels: 800, thresholdPermille: 10 }
        : NEUTRAL[kind]
    );
    values.set(kind, { ...base });
  }
  if (reading.numbers.length === 1) {
    if (spec.numbers === 'none' || steps.length === 0) return targetFailure('needs-clarification');
    const numeric = reading.numbers[0]!;
    const percent = numeric.includes('%');
    const pixelWords = /\b(?:px|pixels)\b/u.test(text), evWords = /\b(?:ev|stop|stops)\b/u.test(text);
    if (spec.numbers === 'ev' && (percent || pixelWords) || spec.numbers === 'pixels' && (percent || evWords)
      || spec.numbers === 'permille' && (pixelWords || evWords)) return targetFailure('needs-clarification');
    const amount = Number(numeric.replace('%', '').trim()) * (percent ? 10 : 1000);
    if (!Number.isSafeInteger(amount) || Object.is(amount, -0)) return targetFailure('needs-clarification');
    const [kind, field] = steps[0]!;
    const entry = values.get(kind)!;
    const sign = kind === 'shadows-highlights' ? direction : (implied === -1 ? -1 : 1) * (kind === 'vignette' ? -1 : 1);
    const unsignedDirectionalAmount = (kind === 'vignette' || kind === 'shadows-highlights') && !/^[+-]/u.test(numeric);
    entry[field] = relative ? (entry[field] ?? 0) + amount * sign * (kind !== 'shadows-highlights' && (decrease || down && !adjective) ? -1 : 1)
      : unsignedDirectionalAmount ? amount * sign : amount;
    // An explicit value is the person's own number: out of range asks, it is never clamped.
    const operation = operationOf(request.attempt.origin, kind, entry);
    if (!operation) return targetFailure('needs-clarification');
    return one({ operation, scope: targetScope, support: supportAt(request, operation, targetScope) });
  }
  if (direction === 0) return targetFailure('needs-clarification');
  if (spec.absolute) {
    // A place, not a direction: "a bit more black and white" asks something it cannot say.
    if (increase || decrease || down || small || direction !== 1) return targetFailure('needs-clarification');
    for (const [kind, field, value] of steps) values.get(kind)![field] = value;
    if (property === 'noir' && request.attempt.origin === 'local' && targetScope.kind === 'whole-photo'
      && request.photoStatistics) {
      const bc = values.get('brightness-contrast')!;
      const stats = request.photoStatistics;
      const darkMass = stats.subjectDarkFraction ?? stats.darkFraction ?? 0;
      const low = stats.subjectLowLuminance ?? stats.lowLuminance;
      const dark = darkMass > .5 || stats.medianLuminance < .06;
      bc.brightnessPermille = dark ? 60 : 0;
      bc.contrastPermille = dark ? 120 : 220;
      values.set('curves', { ...noirCurveEndpoints(bc.brightnessPermille, bc.contrastPermille),
        toePermille: dark && low < .03 ? 25 : -25, midPermille: 0, shoulderPermille: 0 });
    }
    const items: ParsedItem[] = [];
    for (const [kind, entry] of [...values].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))) {
      const operation = operationOf(request.attempt.origin, kind, entry);
      // Outside what this origin may set (the model route's CP2 § 2): not approximated.
      if (!operation) return targetFailure('unsupported');
      items.push({ operation, scope: targetScope, support: supportAt(request, operation, targetScope) });
    }
    if ((property === 'monochrome' || property === 'noir') && request.attempt.origin === 'local') {
      if (findOperation(request.program, 'sepia', targetScope)) {
        const neutralSepia = { kind: 'sepia' as const, sepiaPermille: 0 };
        items.push({ operation: neutralSepia, scope: targetScope, support: supportAt(request, neutralSepia, targetScope), remove: true });
      }
      if (findOperation(request.program, 'split-tone', targetScope)) {
        const neutralSplit = { kind: 'split-tone' as const, splitTonePermille: 0 };
        items.push({ operation: neutralSplit, scope: targetScope, support: supportAt(request, neutralSplit, targetScope), remove: true });
      }
    }
    return items;
  }
  // A neutral zeroed operation left by a named undo is off the photo, so photo-aware limits still apply when asked again.
  const activeOperation = (kind: OperationKind): boolean => {
    const existing = findOperation(request.program, kind, targetScope);
    if (!existing) return false;
    return !(isNeutralOperationValue(existing) && request.brief.clauses.some(clause =>
      clause.operation?.kind === kind && sameScope(clause.scope, targetScope)
      && isNeutralOperationValue(clause.operation) && readNamedChange(clause.wording) !== null));
  };
  if (request.attempt.origin === 'local' && targetScope.kind === 'whole-photo' && request.photoStatistics
    && steps.every(([kind]) => !activeOperation(kind))) {
    const planned = planPhotoAwareValues(property, direction, { small, complaint, strong: strong || emphatic && !small, large, singleClause }, request.photoStatistics);
    if (planned === 'already-satisfied') return one({ operation: null, scope: targetScope, support: 'already-satisfied' });
    if (planned && planned.every(([kind]) => !activeOperation(kind))) {
      const items: ParsedItem[] = [];
      for (const [kind, override] of planned) {
        const operation = operationOf(request.attempt.origin, kind, { ...NEUTRAL[kind], ...override });
        if (!operation) return targetFailure('needs-clarification');
        items.push({ operation, scope: targetScope, support: supportAt(request, operation, targetScope) });
      }
      return items;
    }
  }
  for (const [kind, field, step, smallStep] of steps) {
    const entry = values.get(kind)!;
    const cur = entry[field] ?? 0;
    const delta = (decrease || complaint) && Math.abs(cur) >= Math.round(Math.abs(smallStep) / 2) && Math.sign(cur) === -Math.sign(direction) && Math.abs(cur) < Math.abs(step) && !large && !strong
      ? Math.sign(direction) * (small ? Math.min(Math.abs(smallStep), Math.max(1, Math.round(Math.abs(cur) / 2))) : Math.max(1, Math.round(Math.abs(cur) * 2 / 3)))
      : (small ? smallStep : step * (strong || emphatic || complaint && large ? 2 : 1)) * direction;
    entry[field] = clampField(request.attempt.origin, kind, field, cur + delta);
    const areaBlur = kind === 'gaussian-blur' && cur === 0 && direction > 0 && targetScope.kind === 'region' && request.attempt.origin === 'local'
      ? areaBlurMilliPixelsV1(`${text} ${wording.toLowerCase()}`, request.attempt.source, { small, large: large || strong }) : null;
    if (areaBlur !== null) entry[field] = clampField(request.attempt.origin, kind, field, areaBlur);
  }
  const items: ParsedItem[] = [];
  for (const [kind, entry] of values) {
    const operation = operationOf(request.attempt.origin, kind, entry);
    if (!operation) return targetFailure('needs-clarification');
    items.push({ operation, scope: targetScope, support: supportAt(request, operation, targetScope),
      ...(kind === 'shadows-highlights' ? { requestedDirections: Object.fromEntries(steps.map(([, field, step]) => [field, step * direction])) } : {}) });
  }
  return items;
}

/**
 * What a request names, for the reply line — a recipe, a shipped look, or neither. Reads
 * the same table the grammar does, so the reply can never name something the draft did not do.
 */
export function creativeAssignmentNamedTreatmentV1(wording: string): Readonly<{ kind: 'recipe'; label: string } | { kind: 'look'; look: CreativeAssignmentLookV1 }> | null {
  if (isCompositeIntegrationRequestV1(wording)) return null;
  const words = splitCreativeAssignmentSubmissionV1(wording);
  if (words.length === 2) {
    const ending = read(words[1]!).text.replace(/^(?:add |some |a )+/u, '');
    const finishes: Readonly<Record<string, string>> = { 'lifted-shadows': 'lifted shadows', 'recovered-highlights': 'recovered highlights', vignette: 'a vignette', grain: 'grain', sepia: 'sepia', glow: 'a glow', 'soft glow': 'a soft glow' };
    const finish = finishes[ending];
    const named = creativeAssignmentNamedTreatmentV1(words[0]!);
    const starting = read(words[0]!).text;
    const label = named?.kind === 'look' ? `${named.look.label} look` : named?.label?.split(':')[0]
      ?? (/^(?:make it )?warmer$/u.test(starting) ? 'Warmer' : starting === 'sepia' ? 'Sepia' : null);
    if (finish && label) return { kind: 'recipe', label: `${label}, with ${finish}` };
    const second = creativeAssignmentNamedTreatmentV1(words[1]!);
    if (named?.kind === 'recipe' && second?.kind === 'recipe' && named.label !== second.label) {
      return { kind: 'recipe', label: `${named.label} and ${second.label.charAt(0).toLowerCase()}${second.label.slice(1)}` };
    }
  }
  const reading = read(wording);
  const vocabulary = CREATIVE_ASSIGNMENT_VOCABULARY_V1;
  const core = reading.tokens.filter(token => !vocabulary.filler.includes(token));
  const named = core.length > 1 ? creativeAssignmentLookV1(core.join(' ')) : null;
  if (named) return { kind: 'look', look: named };
  const scanned = scanTokens(reading.tokens);
  if (scanned.properties.size === 1 && !scanned.unknown && !scanned.film && scanned.looks.size === 0) {
    const [property] = [...scanned.properties.keys()];
    const label = property ? CREATIVE_ASSIGNMENT_STEPS_V1[property].label : null;
    if (label) return { kind: 'recipe', label };
  }
  for (const token of reading.tokens) {
    const known = vocabulary.adjectives[token] ?? vocabulary.nouns[token];
    // As in the grammar, a property word is never read as a look ("vivid" is vibrance, not the Vivid look).
    if (known) { const label = CREATIVE_ASSIGNMENT_STEPS_V1[known[0]].label; if (label) return { kind: 'recipe', label }; continue; }
    const entry = creativeAssignmentLookV1(vocabulary.lookAliases[token] ?? token);
    if (entry) return { kind: 'look', look: entry };
  }
  return null;
}

// ── 8. Submission Splitting and Exploration ──────────────────────────────────

/**
 * Words that read as one clause although they contain a connective — "black and white", "same but
 * less" — are held together through the split. Their spaces become a placeholder the split cannot
 * see, and are restored afterwards, so every clause keeps the person's own wording.
 */
const HELD = '\u0000';
const SPLIT = /\s+(?:and|with|plus|but|then)\s+|[;,\n]+/iu;
const ANAPHORIC_CLAUSE_RE = /^(?:(?:the )?same(?: (?:look|thing|edit|one|draft|photo))?|(?:keep|leave) (?:that|this|it)(?: as(?: it)? is)?|like (?:this|that)|as (?:it|this) is|(?:the )?same (?:again|as (?:that|this|it (?:is|was))))$/u;
const TONE_COMPARATIVE = '(?:brighter|lighter|darker|warmer|cooler|colder)';
const GENTLE_TONE_CHAIN = new RegExp(
  '\\b(a (?:bit|little|touch|tad)|slightly)\\s+' + TONE_COMPARATIVE
  + '(?:\\s+and\\s+' + TONE_COMPARATIVE + ')+(?=\\s*(?:$|[.!?,;\\n])|\\s+(?:and|then|but|plus|with)\\b)',
  'giu',
);

export function splitLocalCreativeAssignmentSubmissionV1(text: string, hasDraftContext = false): readonly string[] {
  // A leading amount governs bare comparative siblings. An explicit amount, new target, or "then" starts its own step.
  const qualified = text.replace(GENTLE_TONE_CHAIN, (phrase, amount: string) =>
    phrase.replace(/\s+and\s+/giu, conjunction => conjunction + amount + ' '));
  const pieces = splitCreativeAssignmentSubmissionV1(qualified, hasDraftContext);
  // "It's dark and blurry" says both of the photo: the second fault is no more a request than the first.
  return pieces.map((piece, index) => index > 0 && readPhotoComplaint(pieces[0]!) && !readPhotoComplaint(piece) && readPhotoComplaint(`it's ${piece}`)
    ? `it's ${piece}` : piece);
}

export function splitCreativeAssignmentSubmissionV1(text: string, hasDraftContext = false): readonly string[] {
  if (readProductFramingIntentV1(text) || readContactShadowIntentV1(text)
    || SHADOW_LIFT_WITH_HIGHLIGHTS.test(stripClauseEdges(text))
    || readCropIntentV1(text)
    || readMarkRemovalRequest(text)?.supported) return [text.trim()];
  // “With marble” belongs to the replacement, so the engine receives the complete edit.
  const replacementsHeld = text.replace(/(\breplace\b[^,;\n]+?)(\s+with\s+)/giu,
    (_match, before: string, connective: string) => before + connective.replace(/\s/gu, HELD));
  const productPhrasesHeld = replacementsHeld.replace(
    /\s+(?:with|and)\s+(?:an? )?\d+(?:\.\d+)?\s*% margins?\b|\s+(?:and|with)\s+(?:leave |leaving |add |give it )?(?:[a-z]+ ){0,4}(?:space|room) a?round (?:it|the [a-z]+)\b|\bground (?:it|(?:this|that|the|my) (?:product|subject|item|locker|mailbox)) with\b/giu,
    phrase => phrase.replace(/\s/gu, HELD),
  );
  const held = productPhrasesHeld.replace(/\b(?:black\s*(?:and|&)\s*white|airy\s+and\s+bright|bright\s+and\s+airy|light\s+and\s+airy|(?:teal\s*(?:and|&)\s*orange|orange\s*(?:and|&)\s*teal|warm highlights and cool shadows|cool highlights and warm shadows))\b|^\s*(?:(?:and|also|then|so|now|ok|okay|please|just)[\s,]+)*(?:the\s+)?same(?:\s+thing)?\s*,?\s+but\s+(?:a\s+(?:bit|little)\s+)?(?:less|more)\b/giu,
    phrase => phrase.replace(/\s/gu, HELD).replace(/,/gu, ''));
  // MAGIC1 L2: a piece that is nothing but edge filler ("ok", "thanks", the "please" of "warmer, please")
  // is not a clause; it would otherwise stand as an unmet request of its own.
  // A submission that is nothing but filler ("ok", "thanks") stays one clause: it is still unmet, and answered.
  const pieces = held.split(SPLIT).map(piece => piece.split(HELD).join(' ').trim()).filter(Boolean);
  const meaningful = pieces.filter(piece => stripClauseEdges(piece.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ')).length > 0);
  if (hasDraftContext && meaningful.length >= 2) {
    const lead = stripClauseEdges(meaningful[0]!.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '));
    if (ANAPHORIC_CLAUSE_RE.test(lead)) return meaningful.slice(1);
  }
  return meaningful.length > 0 ? meaningful : pieces;
}

const EXPLORATION_RE = /^(?:(?:try|show(?: me)?|give me|do) )?(?:something (?:else|different|new)|(?:another|a different|different) (?:take|direction|look|vibe|option|idea|style|version)|surprise me)$/u;
const EXPLORATION_DIRECTIONS = ['look like winter', 'noir', 'golden hour', 'pastel', 'make it pop', 'vintage'] as const;

export function isCreativeAssignmentExplorationRequestV1(wording: string): boolean {
  const cleaned = stripClauseEdges(wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '));
  return EXPLORATION_RE.test(cleaned);
}

export function chooseCreativeAssignmentExplorationDirectionV1(
  graph: PlanSnapshot,
  triedDirections: readonly string[] = [],
): string {
  const tried = new Set(triedDirections.map(item => item.toLowerCase().trim()));
  const whole: CreativeAssignmentScopeV1 = { kind: 'whole-photo' };
  const temp = valuesOf(findOperation(graph, 'temperature', whole))?.temperaturePermille ?? 0;
  const vibOp = valuesOf(findOperation(graph, 'vibrance', whole));
  const sat = vibOp?.saturationPermille ?? 0, vib = vibOp?.vibrancePermille ?? 0;
  const con = valuesOf(findOperation(graph, 'brightness-contrast', whole))?.contrastPermille ?? 0;
  const sep = valuesOf(findOperation(graph, 'sepia', whole))?.sepiaPermille ?? 0;
  const sameFamily = (dir: string): boolean => (
    (dir === 'noir' && sat <= -800) ||
    ((dir === 'golden hour' || dir === 'vintage') && (temp > 80 || sep > 50)) ||
    (dir === 'look like winter' && temp < -80) ||
    ((dir === 'pastel' || dir === 'vintage') && con < -60) ||
    (dir === 'make it pop' && con > 100 && (vib > 100 || sat > 50))
  );
  return EXPLORATION_DIRECTIONS.find(dir => !tried.has(dir) && !sameFamily(dir))
    ?? EXPLORATION_DIRECTIONS.find(dir => !tried.has(dir))
    ?? EXPLORATION_DIRECTIONS[tried.size % EXPLORATION_DIRECTIONS.length]!;
}

const INSPECTION_RE = /^(?:what (?:did (?:you|that) (?:change|do|adjust|edit)|(?:have you|was) (?:changed|done|adjusted|applied)|changed|(?:is|'s) (?:changed|different|applied|on (?:the |this )?(?:photo|draft|image))|edits (?:are (?:on|applied)|did you make))|(?:tell|show) me what (?:you )?(?:changed|did)|summary of changes)(?: so far| here| to (?:it|this|the photo))?$/u;

export function isCreativeAssignmentInspectionQuestionV1(wording: string): boolean {
  const cleaned = stripClauseEdges(wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '));
  return INSPECTION_RE.test(cleaned);
}

// ── 9. Interpretation ────────────────────────────────────────────────────────

type WordedItem = ParsedItem & Readonly<{ wording: string }>;

function isNeutralOperationValue(operation: CreativeAssignmentOperationValueV1): boolean {
  if (operation.kind === 'invert') return operation.enabled === false;
  const values = valuesOf(operation);
  return values !== null && CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind].every(field => (values[field] ?? 0) === 0);
}

/** The first treatment these items take off the draft, in its own slot at zero, as "undo that" leaves one. */
function zeroedTreatment(parsed: readonly ParsedItem[], program: PlanSnapshot): CreativeAssignmentOperationV1 | null {
  for (const { operation, scope, remove, support } of parsed) {
    const held = remove && support === 'executable' && operation ? findOperation(program, operation.kind, scope) : undefined;
    const zero = held && operationOf('local', held.kind, NEUTRAL[held.kind]);
    if (held && zero && isNeutralOperationValue(zero)) return { ...zero, scope: { ...held.scope }, instanceId: held.instanceId };
  }
  return null;
}

/** Combine independent fields in a native slot, but never guess between opposite directions. */
function combineClauses(words: readonly string[], request: ProgramInput, allowOverBudget = false, rawText?: string): readonly WordedItem[] {
  const singleClause = words.length === 1;
  const siblingAddsGrain = !singleClause && words.some(w => readDenoiseIntentV1(w) === null && !isNoiseReductionRequest(w) && /\b(?:grain|grainy|film)\b/iu.test(w));
  // Sequential compound step ("undo that and try warmer"): pop the prior step first, then compile the
  // replacement clause against the stepped graph so same-slot replacements never conflict with the undo.
  if (request.attempt.origin === 'local' && words.length >= 2) {
    const leadWording = words[0]!;
    const leadFollow = contextualFollowUp(leadWording, request);
    if (leadFollow && (leadFollow.kind === 'undo' || leadFollow.kind === 'first' || leadFollow.kind === 'reset')) {
      const leadRaw = parseClause(leadWording, request, false, siblingAddsGrain);
      if (leadRaw.length > 0 && leadRaw.every(item => item.support === 'executable' && item.operation !== null)) {
        const targetRaw = leadFollow.kind === 'undo'
          ? request.conversation?.lastStep?.before
          : leadFollow.kind === 'first'
            ? request.conversation?.firstStep?.after
            : request.conversation?.baselineGraph ?? request.conversation?.firstStep?.before;
        const targetGraph = targetRaw ?? null;
        const leadItems: WordedItem[] = leadRaw.map(item => {
          const op = item.operation!;
          const remove = item.remove === true
            || (isNeutralOperationValue(op) && (!targetGraph || !findOperation(targetGraph, op.kind, item.scope)));
          return remove ? { wording: leadWording, ...item, remove: true } : { wording: leadWording, ...item };
        });
        const steppedOps = [...operationsOf(request.program)];
        for (let i = 0; i < leadItems.length; i += 1) {
          const item = leadItems[i]!;
          const op = item.operation!;
          const slot = steppedOps.findIndex(existing => existing.kind === op.kind && sameScope(existing.scope, item.scope));
          if (item.remove || isNeutralOperationValue(op)) {
            if (slot >= 0) steppedOps.splice(slot, 1);
          } else {
            const instanceId = slot >= 0 ? steppedOps[slot]!.instanceId : `stepped-${request.attempt.intentRevision}-${i}`;
            const built: CreativeAssignmentOperationV1 = { ...op, scope: { ...item.scope }, instanceId };
            if (slot >= 0) steppedOps[slot] = built; else steppedOps.push(built);
          }
        }
        const steppedConversation: ProgramConversation | null = request.conversation
          ? {
            ...request.conversation,
            lastStep: null,
            ...(leadFollow.kind === 'reset' ? { lastChange: null } : {}),
          }
          : null;
        const steppedProgram = updateCreativeAssignmentProgramV1(request.program, steppedOps, request.program.regions, 'request');
        if (!steppedProgram) return [];
        const steppedRequest: ProgramInput = {
          ...request,
          program: steppedProgram,
          conversation: steppedConversation,
        };
        const restItems = combineClauses(words.slice(1), steppedRequest, allowOverBudget, rawText);
        const replacedSlots = new Set(
          restItems
            .filter(item => item.support === 'executable' && item.operation !== null)
            .map(item => `${scopeKey(item.scope)}:${item.operation!.kind}`),
        );
        const keptLead = leadItems.filter(item => !replacedSlots.has(`${scopeKey(item.scope)}:${item.operation!.kind}`));
        return [...keptLead, ...restItems];
      }
    }
  }
  // Every item in an undo list ("undo the warmth and the brightness") carries the undo verb until a new verb appears
  // or the list ends, and stores that undo wording on its clause. An unarticled bare name absent from the draft and
  // kept layers with no later undo item ("undo the warmth and sepia") stays a new request so it still adds.
  const listJoined = request.attempt.origin === 'local' ? listJoinedClauses(words, rawText) : [];
  const listContinuesUndo = (from: number, verb: string): boolean => {
    for (let j = from + 1; j < words.length; j += 1) {
      if (!listJoined[j]) return false;
      const nextBare = bareUndoEffect(words[j]!);
      if (!nextBare) return false;
      if (nextBare.definite) return true;
      const nextCandidate = `${verb} ${nextBare.text}`;
      if (namedChangeRemoval(nextCandidate, request)) return true;
      const nextNamed = readNamedChange(nextCandidate);
      if (nextNamed && effectPresentAsKept(nextNamed, request)) return true;
    }
    return false;
  };
  let undoVerb = null as string | null;
  const parsed: WordedItem[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const wording = words[i]!;
    const bare = request.attempt.origin === 'local' && undoVerb && listJoined[i] ? bareUndoEffect(wording) : null;
    let items: readonly ParsedItem[] | null = null;
    let clauseWording = wording;
    if (bare && undoVerb) {
      const candidate = `${undoVerb} ${bare.text}`;
      const undone = namedChangeRemoval(candidate, request);
      if (undone) {
        items = undone;
        clauseWording = candidate;
      } else {
        const named = readNamedChange(candidate);
        if (bare.definite || (named && effectPresentAsKept(named, request)) || listContinuesUndo(i, undoVerb)) {
          items = parseClause(candidate, request, singleClause, siblingAddsGrain);
          clauseWording = candidate;
        }
      }
    }
    if (items === null) {
      items = parseClause(wording.replace(/\bsoft glow\b/giu, 'subtle glow'), request, singleClause, siblingAddsGrain);
      undoVerb = request.attempt.origin === 'local' && readNamedChange(wording) !== null
        ? UNDO_VERB_RE.exec(stripClauseEdges(wording.toLowerCase()))?.[0] ?? null
        : null;
    }
    // Keep a recipe's own native order inside its step, even when several steps are requested.
    for (const item of [...items].sort((a, b) => order.indexOf(a.operation?.kind ?? '') - order.indexOf(b.operation?.kind ?? ''))) {
      parsed.push({ wording: clauseWording, ...item });
    }
  }
  if (!allowOverBudget && parsed.length > CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1) return parsed;
  const groups = new Map<string, WordedItem[]>();
  for (const item of parsed) {
    if (!item.operation || item.support !== 'executable') continue;
    const key = `${scopeKey(item.scope)}:${item.operation.kind}`;
    groups.set(key, [...groups.get(key) ?? [], item]);
  }
  const combined = new Map<WordedItem, WordedItem>();
  const consumed = new Set<WordedItem>();
  for (const group of groups.values()) {
    if (group.length < 2 || group.some(item => read(item.wording).numbers.length > 0)) continue;
    const first = group[0]!, kind = first.operation!.kind;
    const baseline = valuesOf(findOperation(request.program, kind, first.scope)) ?? NEUTRAL[kind];
    const values = { ...valuesOf(first.operation)! };
    let conflict = group.some(item => item.remove) && !group.every(item => item.remove);
    if (kind === 'curves') {
      const toneShifts = group.map(item => {
        const current = valuesOf(item.operation)!;
        return ['toePermille', 'midPermille', 'shoulderPermille', 'whitePermille']
          .reduce((sum, field) => sum + ((current[field] ?? 0) - (baseline[field] ?? 0)), 0);
      });
      if (toneShifts.some(shift => shift > 0) && toneShifts.some(shift => shift < 0)) conflict = true;
      for (const field of CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1.curves) {
        const active = group.map(item => (valuesOf(item.operation)![field] ?? 0) - (baseline[field] ?? 0)).filter(delta => delta !== 0);
        const avg = active.length > 0 ? Math.round(active.reduce((sum, delta) => sum + delta, 0) / active.length) : 0;
        values[field] = clampField(request.attempt.origin, 'curves', field, (baseline[field] ?? 0) + avg);
      }
    } else {
      for (const field of CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[kind]) {
        const deltas = group.map(item => (valuesOf(item.operation)![field] ?? 0) - (baseline[field] ?? 0));
        const directions = deltas.map((delta, index) => {
          if (delta !== 0) return delta;
          if (group[index]!.requestedDirections) return group[index]!.requestedDirections![field] ?? 0;
          const tokens = read(group[index]!.wording).tokens;
          for (const token of tokens) {
            const known = CREATIVE_ASSIGNMENT_VOCABULARY_V1.adjectives[token] ?? CREATIVE_ASSIGNMENT_VOCABULARY_V1.nouns[token];
            if (!known) continue;
            const spec = CREATIVE_ASSIGNMENT_STEPS_V1[known[0]];
            const step = spec.steps.find(([stepKind, stepField]) => stepKind === kind && stepField === field);
            if (step && !spec.absolute) return step[2] * (known[1] || 1)
              * (tokens.some(word => CREATIVE_ASSIGNMENT_VOCABULARY_V1.decrease.includes(word)) ? -1 : 1);
          }
          return 0;
        });
        if (directions.some(delta => delta > 0) && directions.some(delta => delta < 0)) conflict = true;
        values[field] = clampField(request.attempt.origin, kind, field, (baseline[field] ?? 0) + deltas.reduce((sum, delta) => sum + delta, 0));
      }
    }
    if (conflict) return parsed.map(item => ({ ...item, support: 'needs-clarification' }));
    const operation = operationOf(request.attempt.origin, kind, values);
    if (!operation) return parsed.map(item => ({ ...item, support: 'needs-clarification' }));
    combined.set(first, { ...first, operation, wording: [...new Set(group.map(item => item.wording))].join(' and ') });
    for (const item of group.slice(1)) consumed.add(item);
  }
  return parsed.filter(item => !consumed.has(item)).map(item => combined.get(item) ?? item);
}

const refuse = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });

/** Pure interpretation only; no renderer, provider, resource, publication, or mask authority. */
function interpretCreativeAssignmentV1(input: ProgramInput, route: 'local' | 'model'): ProgramInterpretation | CreativeAssignmentRefusedV1 {
  const attempt = parseCreativeAssignmentAttemptV1(input.attempt), brief = parseCreativeAssignmentBriefV1(input.brief);
  const current = input.program;
  let program = current;
  if (!attempt || !brief || typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > 2000
    || attempt.assignmentId !== brief.assignmentId || attempt.intentRevision !== brief.intentRevision) return refuse('invalid-input');
  // A marked area already says where: “here”, “this part” and “in this area” only point at it.
  if (route === 'local' && (input.hasMarkedTarget === true || input.scope?.kind === 'region')) {
    const pointed = stripCreativeAssignmentAreaPointingWordsV1(input.text);
    if (pointed !== input.text) return interpretCreativeAssignmentV1({ ...input, text: pointed }, route);
    // “Hide the face”, “censor the plate” or “pixelate this” in a marked area: a pixelation of the area.
    const hidden = readCreativeAssignmentAreaPrivacyWordsV1(input.text);
    if (hidden !== null && hidden !== input.text) return interpretCreativeAssignmentV1({ ...input, text: hidden }, route);
  }
  // Parsing a graph with the requested scope validates the scope without inventing a parallel wire parser.
  const scopeProbe = parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ clauseId: 'scope-probe', wording: 'scope', required: true, acceptanceMethod: 'human', operation: null,
    scope: input.scope, support: 'needs-clarification', assessment: 'unserved', dependsOn: [], conflictsWith: [] }] });
  if (!scopeProbe || (route === 'model' && attempt.origin !== 'model')) return refuse('invalid-input');
  const readyMarkedRemoval = route === 'local' && input.markRemovalReady && input.markRemovalInMarkedArea
    && readMarkRemovalRequest(input.text, { markedArea: true })?.supported;
  const comparative = route === 'local' && input.conversation?.steeringTrail && readComparativeSteeringV1(input.text);
  const sourceText = route === 'local' ? readWholeFrameLook(input.text).text : input.text;
  const words = readyMarkedRemoval || comparative ? [input.text.trim()] : route === 'local'
    ? splitLocalCreativeAssignmentSubmissionV1(sourceText, true)
    : splitCreativeAssignmentSubmissionV1(input.text);
  if (route === 'local' && attempt.origin === 'local' && words[0]) {
    const direction = clearsDraft(words[0], input.conversation) ? 'reset' : creativeAssignmentFollowUpV1(words[0])?.kind;
    const previous = direction === 'undo' ? input.conversation?.lastStep?.before
      : direction === 'first' ? input.conversation?.firstStep?.after
        : direction === 'reset' ? input.conversation?.baselineGraph : null;
    const missing = previous?.regions.filter(region => !current.regions.some(live => live.regionId === region.regionId)) ?? [];
    if (missing.length) {
      const restored = updateCreativeAssignmentProgramV1(program, operationsOf(program), [...program.regions, ...missing]);
      if (!restored || restored.sourceSha256 !== previous?.sourceSha256) return refuse('stale-region');
      program = restored;
    }
  }
  const request: ProgramInput = { ...input, attempt, brief, program, scope: scopeProbe.clauses[0]!.scope,
    photoStatistics: route === 'local' && attempt.origin === 'local' ? input.photoStatistics : null };
  if (route === 'local' && attempt.origin === 'local' && isCreativeAssignmentExplorationRequestV1(input.text)) {
    const baseProgram = input.conversation?.baselineGraph
      ?? updateCreativeAssignmentProgramV1(program, [], program.regions.filter(region => region.provenance !== 'local-match'));
    if (!baseProgram) return refuse('invalid-input');
    const direction = chooseCreativeAssignmentExplorationDirectionV1(program, input.conversation?.triedDirections ?? []);
    const baseClauses = brief.clauses.filter(c => c.support !== 'executable' || !c.operation
      || operationsOf(baseProgram).some(op => op.kind === c.operation!.kind && sameScope(op.scope, c.scope)));
    return interpretCreativeAssignmentV1({
      ...input, text: direction, program: baseProgram, brief: { ...brief, clauses: baseClauses }, scope: { kind: 'whole-photo' },
    }, 'local');
  }
  // Wording that splits into nothing at all is not a request this grammar can read; it was never
  // a budget question, so it does not borrow a budget's answer either.
  if (words.length === 0) return refuse('invalid-input');
  const isSteeringFollowUp = route === 'local' && words.length === 1 && contextualFollowUp(words[0]!, request) !== null;
  let activeWords = words;
  let parsed = combineClauses(activeWords, request, isSteeringFollowUp, sourceText);
  if (isCompositeIntegrationRequestV1(input.text) && parsed.every(item => item.operation === null)) {
    // Pure compositing requests (matching elements to a scene, adding shadows, or blending cut-out edges)
    // collapse to one clean unsupported clause so the refusal names the whole request and points to the engine.
    const wording = input.text.trim();
    const clauseId = `intent-${attempt.intentRevision}-${request.stepOffset ?? 0}`;
    const clauses: CreativeAssignmentClauseV1[] = [
      ...brief.clauses.filter(clause => clause.support !== 'already-satisfied'),
      {
        clauseId,
        wording,
        required: true,
        acceptanceMethod: route === 'model' ? 'semantic-advisory' : 'mechanical',
        operation: null,
        scope: request.scope,
        support: 'unsupported',
        assessment: 'unserved',
        dependsOn: [],
        conflictsWith: [],
      },
    ];
    const consolidatedClauses = consolidateCreativeAssignmentClausesV1({
      clauses,
      operations: [...operationsOf(program)],
      submittedIds: new Set([clauseId]),
      syncCarriedExecutableToGraph: route === 'local',
    });
    const nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses: consolidatedClauses });
    if (!nextBrief) return refuse('invalid-input');
    return {
      code: 'interpreted',
      brief: nextBrief,
      program,
      submittedClauseIds: Object.freeze([clauseId]),
    };
  }
  let clauseBudgetExceeded = false;
  let appliedWordings: readonly string[] | undefined;
  let overflowWordings: readonly string[] | undefined;
  if (!isSteeringFollowUp && (activeWords.length > CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1 || parsed.length > CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1)) {
    if (route === 'model') return refuse('clause-budget');
    const distinctWordings = new Set(activeWords.map(wording => stripClauseEdges(wording)));
    if (distinctWordings.size <= 1) {
      return refuse('clause-budget');
    }
    const chosenWords: string[] = [];
    const skippedWords: string[] = [];
    for (const candidateWord of activeWords) {
      const candidateSet = [...chosenWords, candidateWord];
      if (candidateSet.length > CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1) {
        skippedWords.push(candidateWord);
        continue;
      }
      const candidateParsed = combineClauses(candidateSet, request, false, sourceText);
      if (
        candidateParsed.length > CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1
        || !candidateParsed.every(item => item.support === 'executable' && item.operation !== null)
      ) {
        skippedWords.push(candidateWord);
        continue;
      }
      const probeOps = [...operationsOf(program)];
      const probeKeys = new Set<string>();
      for (let i = 0; i < candidateParsed.length; i += 1) {
        const item = candidateParsed[i]!;
        const key = `${scopeKey(item.scope)}:${item.operation!.kind}`;
        probeKeys.add(key);
        const slot = probeOps.findIndex(op => op.kind === item.operation!.kind && sameScope(op.scope, item.scope));
        const instanceId = slot >= 0 ? probeOps[slot]!.instanceId : `owned-${attempt.intentRevision}-${i}`;
        const built: CreativeAssignmentOperationV1 = { ...item.operation!, scope: { ...item.scope }, instanceId };
        if (item.remove) { if (slot >= 0) probeOps.splice(slot, 1); }
        else if (slot >= 0) probeOps[slot] = built; else probeOps.push(built);
      }
      pruneNeutralCarriedOperationsV1(probeOps, probeKeys, CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1);
      if (route === 'local') foldCompatibleCarriedOperationsV1(probeOps, probeKeys);
      sortOperations(program, probeOps);
      if (probeOps.length <= 8 && updateCreativeAssignmentProgramV1(program, probeOps)) {
        chosenWords.push(candidateWord);
      } else {
        skippedWords.push(candidateWord);
      }
    }
    if (chosenWords.length === 0) return refuse('clause-budget');
    activeWords = chosenWords;
    parsed = combineClauses(activeWords, request, false, sourceText);
    clauseBudgetExceeded = true;
    appliedWordings = Object.freeze(chosenWords);
    overflowWordings = Object.freeze(skippedWords);
  }
  const counts = new Map<string, number>();
  for (const item of parsed) if (item.operation) { const key = `${scopeKey(item.scope)}:${item.operation.kind}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  const operations = [...operationsOf(program)];
  const clauses: CreativeAssignmentClauseV1[] = brief.clauses.filter(clause => clause.support !== 'already-satisfied');
  const submittedIds = new Set<string>();
  const submittedSlotKeys = new Set<string>();
  for (let index = 0; index < parsed.length; index++) {
    const item = parsed[index]!;
    const duplicate = item.operation !== null && (counts.get(`${scopeKey(item.scope)}:${item.operation.kind}`) ?? 0) > 1;
    const support = duplicate ? 'needs-clarification' : item.support;
    // “Fix” and “remove” can ask the same colour question before the person supplies an area.
    const answersColourQuestion = route === 'local' && autoCorrectionKind(item.wording) === 'colour';
    const previous = clauses.findIndex(clause =>
      (item.operation !== null && clause.operation?.kind === item.operation.kind && sameScope(clause.scope, item.scope))
      || (route === 'local' && clause.support === 'needs-target' && clause.operation === null
        && ((item.operation !== null && stripClauseEdges(clause.wording.toLowerCase()) === stripClauseEdges(item.wording.toLowerCase()))
          || (answersColourQuestion && autoCorrectionKind(clause.wording) === 'colour'))));
    const clauseId = previous >= 0 && !duplicate ? clauses[previous]!.clauseId : `intent-${attempt.intentRevision}-${index + (request.stepOffset ?? 0)}`;
    const acceptanceMethod = route === 'model' && (item.operation === null || !/[0-9]/u.test(item.wording)) ? 'semantic-advisory' as const : 'mechanical' as const;
    const dropNonVignetteRemoval = route === 'local' && item.remove === true && support === 'executable' && item.operation !== null
      && !(item.operation.kind === 'vignette' && item.scope.kind === 'whole-photo');
    if (dropNonVignetteRemoval) {
      if (previous >= 0 && !duplicate) clauses.splice(previous, 1);
    } else {
      const clause: CreativeAssignmentClauseV1 = { clauseId, wording: item.wording, required: true, acceptanceMethod, operation: item.operation, scope: { ...item.scope }, support,
        assessment: support === 'executable' || support === 'already-satisfied' ? 'unattempted' : 'unserved', dependsOn: [], conflictsWith: [] };
      if (previous >= 0 && !duplicate) clauses[previous] = clause; else clauses.push(clause);
      submittedIds.add(clauseId);
    }
    if (route === 'model' || support !== 'executable' || !item.operation) continue;
    submittedSlotKeys.add(`${scopeKey(item.scope)}:${item.operation.kind}`);
    const slot = operations.findIndex(operation => operation.kind === item.operation!.kind && sameScope(operation.scope, item.scope));
    const instanceId = slot >= 0 ? operations[slot]!.instanceId : `owned-${attempt.intentRevision}-${index + (request.stepOffset ?? 0)}`;
    const operation: CreativeAssignmentOperationV1 = { ...item.operation, scope: { ...item.scope }, instanceId };
    if (item.remove) { if (slot >= 0) operations.splice(slot, 1); }
    else if (slot >= 0) operations[slot] = operation; else operations.push(operation);
  }
  const leadFollowKind = route === 'local' && activeWords.length >= 1 ? contextualFollowUp(activeWords[0]!, request)?.kind : undefined;
  const followKind = leadFollowKind !== undefined && !parsed.some(item => item.wording === activeWords[0] && item.support !== 'executable')
    ? leadFollowKind
    : undefined;
  if (followKind === 'first' || followKind === 'reset' || followKind === 'undo') {
    for (let i = clauses.length - 1; i >= 0; i -= 1) {
      const c = clauses[i]!;
      if (!submittedIds.has(c.clauseId) && c.support === 'executable' && c.operation
        && !operations.some(op => op.kind === c.operation!.kind && sameScope(op.scope, c.scope))) {
        clauses.splice(i, 1);
      }
    }
  }
  // Beside a part Ask cannot do ("undo the warmth and remove the logo") the undo still needs its own clause, or the
  // whole message reads as not done and the change stays on.
  const takenOff = route === 'local' && !clauses.some(clause => submittedIds.has(clause.clauseId) && clause.support === 'executable')
    ? parsed.find(item => item.remove && item.support === 'executable') : undefined;
  if (takenOff) {
    const resetId = `intent-${attempt.intentRevision}-${parsed.indexOf(takenOff) + (request.stepOffset ?? 0)}`;
    // The clause stands for "taken off" as a zero vignette, which the check proves by the vignette's absence. While the
    // draft holds a vignette that is false and Keep would never unlock, so there the treatment taken off stays at zero.
    const zeroed = operations.some(op => op.kind === 'vignette' && op.scope.kind === 'whole-photo') ? zeroedTreatment(parsed, program) : null;
    if (zeroed) operations.push(zeroed);
    const vigPrev = zeroed ? -1 : clauses.findIndex(c => c.operation?.kind === 'vignette' && c.scope.kind === 'whole-photo');
    const id = vigPrev >= 0 ? clauses[vigPrev]!.clauseId : resetId;
    const resetClause: CreativeAssignmentClauseV1 = {
      clauseId: id, wording: takenOff.wording, required: true, acceptanceMethod: 'mechanical',
      operation: zeroed ? operationOf('local', zeroed.kind, NEUTRAL[zeroed.kind]) : { kind: 'vignette', vignettePermille: 0 },
      scope: zeroed ? { ...zeroed.scope } : { kind: 'whole-photo' },
      support: 'executable', assessment: 'unattempted', dependsOn: [], conflictsWith: [],
    };
    if (vigPrev >= 0) clauses[vigPrev] = resetClause; else clauses.push(resetClause);
    submittedIds.add(id);
  }
  pruneNeutralCarriedOperationsV1(operations, submittedSlotKeys, CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1);
  const preFoldRegionIds = new Set(operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []));
  if (route === 'local') foldCompatibleCarriedOperationsV1(operations, submittedSlotKeys, clauses, submittedIds);
  if (operations.length > 8) return refuse('capacity');
  // Subject-aware vignette placement lands before the ledger consolidates clauses, so both carry the same values.
  if (route === 'local' && request.photoStatistics?.subjectBounds) {
    const placement = subjectVignettePlacement(request.photoStatistics.subjectBounds);
    for (let i = 0; i < operations.length; i++) {
      const op = operations[i]!;
      if (op.kind === 'vignette' && op.scope.kind === 'whole-photo') operations[i] = { ...op, ...placement };
    }
    for (let i = 0; i < clauses.length; i++) {
      const clause = clauses[i]!;
      if (clause.operation?.kind === 'vignette' && clause.scope.kind === 'whole-photo') {
        clauses[i] = { ...clause, operation: { ...clause.operation, ...placement } };
      }
    }
  }
  const boundedSubmitted = [...submittedIds].slice(0, CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1);
  const consolidatedClauses = consolidateCreativeAssignmentClausesV1({
    clauses,
    operations,
    submittedIds: new Set(boundedSubmitted),
    syncCarriedExecutableToGraph: route === 'local',
  });
  let nextRegions = program.regions;
  const postFoldRegionIds = new Set<string>([
    ...operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []),
    ...(program.protection ? [program.protection.regionId] : []),
  ]);
  if (followKind === 'undo' || followKind === 'first' || followKind === 'reset') {
    const targetRegions = (followKind === 'undo'
      ? input.conversation?.lastStep?.before
      : followKind === 'first'
        ? input.conversation?.firstStep?.after
        : input.conversation?.baselineGraph)?.regions ?? [];
    const usedIds = new Set<string>([
      ...postFoldRegionIds,
      ...targetRegions.map(r => r.regionId),
    ]);
    nextRegions = program.regions.filter(r => usedIds.has(r.regionId));
  } else if (preFoldRegionIds.size > postFoldRegionIds.size) {
    nextRegions = program.regions.filter(
      r => r.provenance !== 'local-match' || !preFoldRegionIds.has(r.regionId) || postFoldRegionIds.has(r.regionId),
    );
  }
  const ordered = route === 'local' && (program.operationOrder === 'request' || request.stepOffset !== undefined
    || (words.length > 1 && operations.length > 1));
  if (!ordered) sortOperations({ regions: nextRegions }, operations);
  const nextProgram = updateCreativeAssignmentProgramV1(program, operations, nextRegions, ordered ? 'request' : undefined);
  const nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses: consolidatedClauses });
  if (!nextProgram || !nextBrief) return refuse('invalid-input');
  return {
    code: 'interpreted',
    brief: nextBrief,
    program: describeCreativeAssignmentProgramV1(nextProgram, nextProgram.pre.flatMap(layer => {
      const clause = nextBrief.clauses.find(item => item.support === 'executable' && item.operation?.kind === layer.operation.kind
        && sameScope(item.scope, layer.operation.scope));
      return clause ? [{ id: clause.clauseId, say: clause.wording, layerId: layer.id }] : [];
    }), attempt.intentRevision),
    submittedClauseIds: Object.freeze(boundedSubmitted),
    ...(clauseBudgetExceeded ? { clauseBudgetExceeded: true, appliedWordings, overflowWordings } : {}),
  };
}

const PROBE_DIGEST_V1 = '0'.repeat(64);
const PROBE_SOURCE_V1: CreativeAssignmentSourceV1 = Object.freeze({
  documentId: 'ask-region-probe',
  revision: 0,
  replacementEpoch: 0,
  historyEpoch: 0,
  resourceGeneration: 1,
  rendererGeneration: 1,
  width: 1500,
  height: 1000,
  sourceDigest: PROBE_DIGEST_V1,
  sourceDigestAlgorithm: 'sha256-native-source-v1',
  sourceTier: 'S0',
});

/**
 * Pure check for whether `wording` compiles to at least one executable regional operation once a
 * region is marked, so Ask invites a one-gesture drag only when the draft will immediately serve it.
 */
export function canDraftCreativeAssignmentInRegionV1(
  wording: string,
  source: CreativeAssignmentSourceV1 = PROBE_SOURCE_V1,
): boolean {
  if (typeof wording !== 'string' || wording.trim().length === 0 || wording.length > 2000) return false;
  const width = Number.isSafeInteger(source.width) && source.width > 0 ? source.width : PROBE_SOURCE_V1.width;
  const height = Number.isSafeInteger(source.height) && source.height > 0 ? source.height : PROBE_SOURCE_V1.height;
  const probeSource: CreativeAssignmentSourceV1 = {
    ...PROBE_SOURCE_V1,
    ...source,
    width,
    height,
    sourceTier: source.sourceTier === 'S4' ? 'S0' : source.sourceTier,
    sourceDigest: /^[a-f0-9]{64}$/u.test(source.sourceDigest) ? source.sourceDigest : PROBE_DIGEST_V1,
  };
  const regionId = 'probe-region';
  const region = {
    regionId,
    acceptanceId: 'probe-acceptance',
    source: probeSource,
    referenceBranchId: 'probe-branch',
    referenceFrameId: 'probe-frame',
    width,
    height,
    mapping: 'identity-v1' as const,
    maskGeneration: 0,
    // An identifier, not copy: the ASCII x is part of the mask digest format.
    maskDigest: `a8:${[width, height].join('x')}:${(width * height).toString()}:1:255`,
    provenance: 'drawn' as const,
    polarity: 'edit-inside' as const,
  };
  const attempt = {
    sessionId: 'probe-session',
    assignmentId: 'probe-assignment',
    intentRevision: 1,
    workEpoch: 1,
    attemptId: 'probe-attempt',
    source: probeSource,
    parentBranchId: null,
    origin: 'local' as const,
  };
  const result = interpretCreativeAssignmentLocallyV1({
    attempt,
    brief: {
      version: 'creative-assignment-v1',
      assignmentId: 'probe-assignment',
      originalText: wording,
      intentRevision: 1,
      involvement: 'collaborate',
      context: null,
      clauses: [],
    },
    graph: {
      version: 'creative-assignment-graph-v1',
      sourceDigest: probeSource.sourceDigest,
      operations: [],
      regions: [region],
      protection: null,
    },
    currentDraft: null,
    scope: { kind: 'region', regionId },
    text: wording,
    hasMarkedTarget: true,
    // This synthetic ticket stays in the probe. Actual drafts must bind their own source and mask.
    subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined,
  });
  return result.code === 'interpreted'
    && result.graph.operations.length > 0
    && result.brief.clauses.length > 0
    && result.brief.clauses.every(clause => clause.support === 'executable');
}

function wholePhotoCrop(program: CreativeAssignmentLayerProgramV1) {
  const operation = findOperation(program, 'crop', wholePhoto());
  if (operation?.kind !== 'crop') return null;
  const { instanceId: _id, scope: _scope, ...crop } = operation;
  return crop;
}

export function creativeAssignmentContextualFollowUpV1(wording: string, request: InterpretInput): Readonly<{ kind: CreativeAssignmentFollowUpKindV1; small: boolean }> | null {
  const input = readProgramInput(request);
  return input ? contextualFollowUp(wording, input) : null;
}

export function readCreativeAssignmentShopOperationV1(wording: string, request: Pick<InterpretInput, 'graph' | 'conversation'>) {
  const program = readCreativeAssignmentProgramV1(request.graph);
  return program ? readShopOperation(wording, { program, conversation: readProgramConversation(request.conversation) }) : null;
}

export function interpretCreativeAssignmentProgramV1(input: ProgramInput): ProgramInterpretation | CreativeAssignmentRefusedV1 {
  return isAdmittedCreativeAssignmentProgramV1(input.program) ? interpretCreativeAssignmentV1(input, 'local') : refuse('invalid-input');
}

function writeProgramInterpretation(input: InterpretInput, route: 'local' | 'model'): CreativeAssignmentSubmittedInterpretationV1 | CreativeAssignmentRefusedV1 {
  const request = readProgramInput(input);
  if (!request) return refuse('invalid-input');
  const result = interpretCreativeAssignmentV1(request, route);
  if (result.code === 'refused') return result;
  const { program, ...interpretation } = result;
  return { ...interpretation, graph: writeCreativeAssignmentGraphV1(program) };
}

export function interpretCreativeAssignmentLocallyV1(input: InterpretInput): CreativeAssignmentSubmittedInterpretationV1 | CreativeAssignmentRefusedV1 {
  return writeProgramInterpretation(input, 'local');
}

/**
 * The explicit model route reuses the bounded photographic vocabulary. Qualitative
 * goals require visual review; numeric instructions retain mechanical acceptance.
 * Operation values are inert intent descriptors here: only a separately reviewed
 * provider proposal can enter the native graph. Unsupported meaning stays visible.
 */
export function interpretCreativeAssignmentForModelV1(input: InterpretInput): CreativeAssignmentSubmittedInterpretationV1 | CreativeAssignmentRefusedV1 {
  return writeProgramInterpretation(input, 'model');
}

// ── 10. Applying and Scaling Values ──────────────────────────────────────────

/** Inert model/template values share local scope and slot semantics; they never claim clause completion. */
export function applyCreativeAssignmentOperationValuesV1(
  request: CreativeAssignmentStageRequestV1,
  values: readonly CreativeAssignmentOperationValueV1[],
  instanceIds: readonly string[],
): CreativeAssignmentGraphV1 | CreativeAssignmentRefusedV1 {
  const program = readCreativeAssignmentProgramV1(request.graph);
  if (!program) return refuse('invalid-input');
  const planned = applyProgramValues(request, program, values, instanceIds);
  return 'code' in planned ? planned : writeCreativeAssignmentGraphV1(planned);
}

function applyProgramValues(
  request: CreativeAssignmentStageRequestV1,
  program: CreativeAssignmentLayerProgramV1,
  values: readonly CreativeAssignmentOperationValueV1[],
  instanceIds: readonly string[],
): CreativeAssignmentLayerProgramV1 | CreativeAssignmentRefusedV1 {
  const attempt = parseCreativeAssignmentAttemptV1(request.attempt);
  const entries = readDenseDataArray(values, 8), ids = readDenseDataArray(instanceIds, 8);
  if (!attempt || !entries || entries.length === 0 || !ids || ids.length !== entries.length
    || ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(id)) || new Set(ids).size !== ids.length) return refuse('invalid-input');
  const operations = [...operationsOf(program)], seen = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const value = parseValueFor(attempt.origin, entries[index]);
    if (!value || seen.has(value.kind)) return refuse('invalid-input');
    seen.add(value.kind);
    const support = creativeAssignmentOperationSupportV1({ operation: value, source: attempt.source, graph: program, scope: request.scope, subjectBackgroundCapability: request.subjectBackgroundCapability, attemptOrigin: attempt.origin });
    if (support !== 'executable') return refuse(support === 'needs-target' ? 'needs-target' : 'unsupported');
    const slot = operations.findIndex(operation => operation.kind === value.kind && sameScope(operation.scope, request.scope));
    const operation: CreativeAssignmentOperationV1 = { ...value, scope: { ...request.scope }, instanceId: slot >= 0 ? operations[slot]!.instanceId : ids[index] as string };
    if (slot >= 0) operations[slot] = operation; else operations.push(operation);
  }
  if (program.operationOrder !== 'request') sortOperations(program, operations);
  return updateCreativeAssignmentProgramV1(program, operations) ?? refuse('invalid-input');
}

/** Where the photo's edges fall and how it is turned: exactly what was asked for, or not at all. */
const GEOMETRY_KINDS: ReadonlySet<OperationKind> = new Set(['crop', 'straighten', 'frame-subject']);
const isStrengthChange = (change: CreativeAssignmentFieldChangeV1): boolean => change.kind !== 'invert' && !GEOMETRY_KINDS.has(change.kind);
/** The part of a request that has a strength: its look. A toggle and a change of geometry have none. */
export const creativeAssignmentStrengthChangesV1 = (before: PlanSnapshot, reference: PlanSnapshot): readonly CreativeAssignmentFieldChangeV1[] =>
  creativeAssignmentFieldChangesV1(before, reference).filter(isStrengthChange);
/** MAGIC1 L2: the strength a draft may be set to, as a percentage of what its request asked. */
export const CREATIVE_ASSIGNMENT_STRENGTH_RANGE_V1 = Object.freeze({ min: 0, max: 200, default: 100 });
/**
 * MAGIC1 L2: the graph a request's change becomes at `percent` of its own values. Every amount of its
 * look (`creativeAssignmentStrengthChangesV1`) goes to `before + (reference − before) × percent / 100`, rounded and held inside
 * its native range; the rest of `request.graph` is untouched. Always computed from the 100 % graph,
 * so repeated strength changes never compound. Applied through the same slot semantics as model and
 * template values (`applyCreativeAssignmentOperationValuesV1`), one scope at a time.
 */
export function scaleCreativeAssignmentChangeV1(
  request: CreativeAssignmentStageRequestV1,
  change: Readonly<{ before: PlanSnapshot; reference: PlanSnapshot }>,
  percent: number,
): CreativeAssignmentGraphV1 | CreativeAssignmentRefusedV1 {
  const read = (snapshot: PlanSnapshot) => isAdmittedCreativeAssignmentProgramV1(snapshot) ? snapshot : readCreativeAssignmentProgramV1(snapshot);
  const before = read(change.before), reference = read(change.reference);
  const current = readCreativeAssignmentProgramV1(request.graph);
  if (!current || !before || !reference || !Number.isSafeInteger(percent) || percent < CREATIVE_ASSIGNMENT_STRENGTH_RANGE_V1.min
    || percent > CREATIVE_ASSIGNMENT_STRENGTH_RANGE_V1.max) return refuse('invalid-input');
  const changes = creativeAssignmentStrengthChangesV1(before, reference);
  if (changes.length === 0) return refuse('invalid-input');
  const groups = new Map<string, { scope: CreativeAssignmentScopeV1; operations: Map<OperationKind, Values> }>();
  for (const item of changes) {
    const group = groups.get(scopeKey(item.scope)) ?? { scope: item.scope, operations: new Map() };
    const values = group.operations.get(item.kind) ?? { ...(valuesOf(findOperation(reference, item.kind, item.scope)) ?? NEUTRAL[item.kind]) };
    const interpolated = item.from + (item.to - item.from) * percent / 100;
    if (item.field === 'softnessPermille' && item.from && item.to) {
      values[item.field] = Math.max(500, Math.min(2200, Math.round(interpolated)));
    } else if (item.field !== 'softnessPermille') {
      values[item.field] = clampField(request.attempt.origin, item.kind, item.field, interpolated);
    }
    group.operations.set(item.kind, values);
    groups.set(scopeKey(item.scope), group);
  }
  let program: CreativeAssignmentLayerProgramV1 | CreativeAssignmentRefusedV1 = current;
  for (const group of groups.values()) {
    if ('code' in program) return program;
    const values = [...group.operations].map(([kind, entry]) => operationOf(request.attempt.origin, kind, entry));
    if (values.some(value => value === null)) return refuse('invalid-input');
    const ids = [...group.operations.keys()].map(kind => findOperation(reference, kind, group.scope)?.instanceId ?? `strength-${scopeKey(group.scope).replace(/[^a-zA-Z0-9]/gu, '-')}-${kind}`);
    program = applyProgramValues({ ...request, scope: group.scope }, program, values as CreativeAssignmentOperationValueV1[], ids);
  }
  if (percent > 0 && !('code' in program) && operationsOf(reference).some(op => op.kind === 'vibrance' && op.saturationPermille === -1000)
    && operationsOf(reference).some(op => op.kind === 'curves') && operationsOf(reference).some(op => op.kind === 'brightness-contrast')) {
    const contrast = operationsOf(program).find(op => op.kind === 'brightness-contrast');
    if (contrast?.kind === 'brightness-contrast') {
      const safe = noirCurveEndpoints(contrast.brightnessPermille, contrast.contrastPermille);
      program = updateCreativeAssignmentProgramV1(program, operationsOf(program).map(op => {
        if (op.kind !== 'curves') return op;
        const blackPermille = Math.max(op.blackPermille, safe.blackPermille), whitePermille = Math.min(op.whitePermille, safe.whitePermille);
        const hold = (value: number) => Math.max(blackPermille, Math.min(1000 + whitePermille, value));
        return { ...op, blackPermille, whitePermille, toePermille: hold(220 + op.toePermille) - 220,
          midPermille: hold(500 + op.midPermille) - 500, shoulderPermille: hold(780 + op.shoulderPermille) - 780 };
      })) ?? refuse('invalid-input');
    }
  }
  return 'code' in program ? program : writeCreativeAssignmentGraphV1(program);
}

// A local spot repair hands the person's next click to Healing Brush.
export { isSpotHealRequest } from '@/lib/command/spotHealRequest';
