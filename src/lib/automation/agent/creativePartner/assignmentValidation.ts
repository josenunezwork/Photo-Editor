import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 as MODEL_PARAMS } from '@/lib/automation/core/modelOperationRanges';
import { PRODUCT_FRAME_MAX_SIDE_V1 } from './productFramingIntent';
import { COLOR_FIELDS } from './colorRanges';
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { CreativeAssignmentInputV1 } from './assignmentEvents';
import type {
  CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1, CreativeAssignmentDemonstrationV1, CreativeAssignmentDraftV1,
  CreativeAssignmentEvaluationV1, CreativeAssignmentEvidenceV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentInputContextV1,
  CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1,
  ProjectContextManifestV1, ProjectContextMaterialV1, ProjectContextPayloadV1, SeriesPreparationScopeV1, SeriesWorkBudgetV1, SeriesPreparationStateV1, SeriesDraftManifestV1, SeriesKeepReviewV1, SeriesPublicationJournalV1, SeriesTargetColorIntentV1,
} from './assignmentTypes';

export const CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 = Object.freeze({ maxDepth: 16, maxNodes: 4096, maxStringCodeUnits: 32768, maxUtf8Bytes: 131072 });
/**
 * Eight clauses in one submission plus up to eight unmet clauses
 * carried from earlier submissions, retained until explicitly withdrawn. This is the bound of the
 * brief's canonical clause LIST; every projection that reads that list shares it, so none can stop
 * at the per-submission eight and erase dispositions a legitimate brief really has (R111).
 */
export const CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1 = 16;
export const CREATIVE_ASSIGNMENT_GRAPH_OPERATION_LIMIT_V1 = 8;
export const CREATIVE_ASSIGNMENT_GRAPH_REGION_LIMIT_V1 = 3;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const DIGEST = /^[a-f0-9]{64}$/;
type Data = Record<string, unknown>;
function fields(value: unknown, keys: string, optionalKeys = ''): value is Data {
  if (!isExactDataRecord(value)) return false;
  const expected = keys.split(' ');
  const allowed = new Set([...expected, ...(optionalKeys ? optionalKeys.split(' ') : [])]);
  return expected.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => allowed.has(key));
}
const unique = (items: readonly unknown[]): boolean => new Set(items).size === items.length;
function id(value: unknown): value is string { return typeof value === 'string' && ID.test(value); }
function digest(value: unknown): value is string { return typeof value === 'string' && DIGEST.test(value); }
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER - 1): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0) && value >= min && value <= max; }
function oneOf(value: unknown, values: string): boolean { return typeof value === 'string' && values.split('|').includes(value); }
function text(value: unknown, max: number): value is string { return typeof value === 'string' && value.trim().length > 0 && value.length <= max; }
function optionalId(value: unknown): boolean { return value === null || id(value); }
function list(value: unknown, max: number, check: (item: unknown) => boolean): value is unknown[] { return Array.isArray(value) && value.length <= max && value.every(check); }
function ids(value: unknown, max: number): value is string[] { return list(value, max, id) && unique(value); }
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') { for (const item of Object.values(value)) freeze(item); Object.freeze(value); }
  return value;
}
/** Snapshot before inspecting fields: getters, aliases, cycles and hidden properties are rejected. */
function parse<T>(value: unknown, check: (data: unknown) => boolean): T | null {
  try {
    const canonical = canonicalStableJson(value, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
    // Canonical JSON normalizes signed zero. Check the already descriptor-validated original
    // as well, so the finite integer grammar rejects -0 instead of silently rewriting it.
    if (!check(value)) return null;
    const detached: unknown = JSON.parse(canonical);
    return check(detached) ? freeze(detached as T) : null;
  } catch { return null; }
}
function source(value: unknown): boolean {
  return fields(value, 'documentId revision replacementEpoch historyEpoch resourceGeneration rendererGeneration width height sourceDigest sourceDigestAlgorithm sourceTier')
    && id(value.documentId) && 'revision replacementEpoch historyEpoch resourceGeneration rendererGeneration'.split(' ').every(key => integer(value[key]))
    && integer(value.width, 1, 65536) && integer(value.height, 1, 65536) && digest(value.sourceDigest)
    && value.sourceDigestAlgorithm === 'sha256-native-source-v1' && oneOf(value.sourceTier, 'S0|S1|S2|S3|S4');
}
function scope(value: unknown): boolean { return fields(value, 'kind') && value.kind === 'whole-photo' || fields(value, 'kind regionId') && value.kind === 'region' && id(value.regionId); }
type FieldRanges = Readonly<Record<string, readonly (readonly [string, number, number])[]>>;
/**
 * ADR 0099: what a person may ask for on the device, and therefore what the graph wire admits. The
 * amount fields Ask names take the native effect's own slider range (`src/engine/ops/registry.ts`:
 * exposure −8…8 stops, brightness/contrast, temperature, tint, vibrance, saturation and clarity −1…1);
 * every other field keeps its CP2 value. Each widened range was qualified on the native pipeline at its
 * extremes; `treatmentMapping.ts` still checks every mapped
 * value against the live registry, so this table can never exceed what the effect accepts.
 */
const pm = (field: string) => [field, -1000, 1000] as const;
/** Only haze with a color of its own has them; a step whose value is 0 is written without, as it always was. */
const CHANNEL_BLACKS = ['redBlackPermille', 'blueBlackPermille'] as const;
const OP_PARAMS: FieldRanges = Object.freeze({
  exposure: [['exposureMilliEv', -8000, 8000]],
  curves: ['blackPermille', 'toePermille', 'midPermille', 'shoulderPermille', 'whitePermille', ...CHANNEL_BLACKS].map(pm),
  'brightness-contrast': [pm('brightnessPermille'), pm('contrastPermille')],
  temperature: [pm('temperaturePermille'), pm('tintPermille')],
  vibrance: [pm('vibrancePermille'), pm('saturationPermille')],
  clarity: [pm('amountPermille'), ['radiusPixels', 1, 64]],
  'gaussian-blur': MODEL_PARAMS['gaussian-blur']!,
  sharpen: MODEL_PARAMS.sharpen!,
  vignette: [pm('vignettePermille')],
  'film-grain': [['grainPermille', 0, 1000]],
  sepia: [['sepiaPermille', 0, 1000]],
  glow: [['glowPermille', 0, 2000]],
  invert: [],
  'shadows-highlights': [pm('shadowsPermille'), pm('highlightsPermille')],
  'color-range': COLOR_FIELDS.map(pm),
  recolor: [['redByte', 0, 255], ['greenByte', 0, 255], ['blueByte', 0, 255], ['referenceLumaPermille', 1, 1000], ['amountPermille', 0, 1000]],
  'split-tone': [pm('splitTonePermille')],
  crop: [['leftPixels', 0, 65535], ['topPixels', 0, 65535], ['rightPixels', 0, 65535], ['bottomPixels', 0, 65535], ['aspectWidth', 0, 65535], ['aspectHeight', 0, 65535], ['outputSquarePixels', 0, MAX_PROJECT_DIMENSION], ['outputHeightPixels', 0, MAX_PROJECT_DIMENSION]],
  straighten: [['angleMillidegrees', -45000, 45000], ['tipMillidegrees', -25000, 25000]],
  denoise: [['denoisePermille', 0, 1000]],
  'frame-subject': [['marginPermille', 20, 350], ['square', 0, 1]],
  'floor-shadow': [['strengthPermille', 100, 1000]],
  'color-fill': [
    ['redByte', 0, 255],
    ['greenByte', 0, 255],
    ['blueByte', 0, 255],
    ['opacityPermille', 0, 1000],
    ['transparentPermille', 0, 1000],
  ],
  'mark-removal': [['retouchPermille', 0, 1000]],
  // Last, so every older kind keeps its canonical rank; 96 is the native Pixelize block ceiling.
  pixelate: [['blockPixels', 0, 96]],
  // Last, like pixelate: 1 lifts the area onto its own layer, 0 duplicates it there.
  'layer-from-area': [['cut', 0, 1]],
});
/** MAGIC1 L1/L2: the on-device field ranges, read by the local grammar to hold a stepped value inside them. */
export const CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1 = OP_PARAMS;
/** CP2 § 2, unchanged: the field ranges a model-backed route may propose (ADR 0099). */
export const CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 = MODEL_PARAMS;
/** The ranges a request of this origin may set: native on the device, CP2 § 2 for a model. */
export function creativeAssignmentFieldRangesV1(origin: CreativeAssignmentAttemptV1['origin']): FieldRanges {
  return origin === 'model' ? MODEL_PARAMS : OP_PARAMS;
}
const OP_ORDER = Object.keys(OP_PARAMS);
/** Optional numeric fields whose omission means zero or none, so saved drafts stay readable. */
const OPTIONAL_PARAM_FIELDS: ReadonlySet<string> = new Set(['outputSquarePixels', 'outputHeightPixels', 'tipMillidegrees', ...CHANNEL_BLACKS]);
function operation(value: unknown, scoped: boolean, ranges: FieldRanges = OP_PARAMS): boolean {
  if (!isExactDataRecord(value) || typeof value.kind !== 'string' || !Object.prototype.hasOwnProperty.call(ranges, value.kind)) return false;
  const params = ranges[value.kind]!;
  const requiredParams = params.map(([key]) => key).filter(key => !OPTIONAL_PARAM_FIELDS.has(key));
  const optional = value.kind === 'invert' ? 'enabled' : ranges !== OP_PARAMS ? ''
    : value.kind === 'vignette' ? 'centerXPermille centerYPermille radiusXPermille radiusYPermille'
      : value.kind === 'frame-subject' ? 'squarePixels' : value.kind === 'floor-shadow' ? 'softnessPermille'
        : value.kind === 'crop' ? 'outputSquarePixels outputHeightPixels' : value.kind === 'straighten' ? 'tipMillidegrees' : value.kind === 'curves' ? 'redBlackPermille blueBlackPermille'
          : value.kind === 'recolor' ? 'sourceFinishRgb24 finishLayers'
            : value.kind === 'sharpen' ? 'blurMilliPixels blurDegrees blurHeldBack' : '';
  return fields(value, ['kind', ...requiredParams, ...(scoped ? ['instanceId', 'scope'] : [])].join(' '), optional)
    && (!Object.hasOwn(value, 'squarePixels') || value.square === 1 && integer(value.squarePixels, 1, PRODUCT_FRAME_MAX_SIDE_V1))
    && (!Object.hasOwn(value, 'softnessPermille') || integer(value.softnessPermille, 500, 2200))
    && (!Object.hasOwn(value, 'sourceFinishRgb24') || integer(value.sourceFinishRgb24, 1, 0xffffff))
    && (!Object.hasOwn(value, 'finishLayers') || value.finishLayers === 1 && Object.hasOwn(value, 'sourceFinishRgb24'))
    && (!Object.hasOwn(value, 'blurMilliPixels') || integer(value.blurMilliPixels, 500, 20_000))
    && (!Object.hasOwn(value, 'blurDegrees') || integer(value.blurDegrees, 0, 179) && Object.hasOwn(value, 'blurMilliPixels'))
    && (!Object.hasOwn(value, 'blurHeldBack') || value.blurHeldBack === 1 && Object.hasOwn(value, 'blurMilliPixels'))
    && (value.kind !== 'invert' || value.enabled === undefined || typeof value.enabled === 'boolean')
    && (value.kind !== 'vignette' || !Object.hasOwn(value, 'centerXPermille') && !Object.hasOwn(value, 'centerYPermille') && !Object.hasOwn(value, 'radiusXPermille') && !Object.hasOwn(value, 'radiusYPermille')
      || integer(value.centerXPermille, 0, 1000) && integer(value.centerYPermille, 0, 1000) && integer(value.radiusXPermille, 1, 2000) && integer(value.radiusYPermille, 1, 2000))
    && params.every(([key, min, max]) => OPTIONAL_PARAM_FIELDS.has(key) && !Object.hasOwn(value, key) || integer(value[key], min, max))
    && (!scoped || id(value.instanceId) && scope(value.scope));
}
function region(value: unknown): boolean {
  if (!fields(value, 'regionId acceptanceId source referenceBranchId referenceFrameId width height mapping maskGeneration maskDigest provenance polarity')
    || !id(value.regionId) || !id(value.acceptanceId) || !source(value.source) || !id(value.referenceBranchId) || !id(value.referenceFrameId)
    || !integer(value.width, 1, 65536) || !integer(value.height, 1, 65536) || value.mapping !== 'identity-v1' || !integer(value.maskGeneration)
    || !oneOf(value.provenance, 'drawn|local-match|refined') || !oneOf(value.polarity, 'edit-inside|protect-inside')) return false;
  const origin = value.source as Data;
  if (value.width !== origin.width || value.height !== origin.height || typeof value.maskDigest !== 'string') return false;
  const match = /^a8:([1-9][0-9]*)x([1-9][0-9]*):([1-9][0-9]*):([0-9]+):([0-9]+)$/.exec(value.maskDigest);
  return match !== null && match[1] === String(value.width) && match[2] === String(value.height) && match[3] === String(value.width * value.height)
    && [match[4], match[5]].every(part => part !== undefined && String(Number(part)) === part && integer(Number(part), 0, 0xffffffff));
}
type CreativeAssignmentPlanInputV1 = Omit<CreativeAssignmentGraphV1, 'version' | 'sourceDigest'> & Readonly<{ sourceSha256: string }>;
function planFields(value: Data, sourceSha256: unknown): boolean {
  if (!digest(sourceSha256)
    || (value.operationOrder !== undefined && value.operationOrder !== 'request')
    || !list(value.operations, CREATIVE_ASSIGNMENT_GRAPH_OPERATION_LIMIT_V1, item => operation(item, true))
    || !list(value.regions, CREATIVE_ASSIGNMENT_GRAPH_REGION_LIMIT_V1, region)) return false;
  const regions = value.regions as Data[];
  const operations = value.operations as Data[];
  if (new Set(regions.map(item => item.regionId)).size !== regions.length || new Set(regions.map(item => item.acceptanceId)).size !== regions.length
    || new Set(operations.map(item => item.instanceId)).size !== operations.length) return false;
  // Region references may be accepted against a later kept live anchor. The immutable graph base stays fixed.
  if (regions.length > 0 && !regions.every(item => item.width === regions[0]!.width && item.height === regions[0]!.height && (item.source as Data).documentId === (regions[0]!.source as Data).documentId)) return false;
  let previousScope = -1;
  let previousKind = -1;
  const used = new Set<string>();
  for (const op of operations) {
    const target = op.scope as Data;
    const scopeIndex = target.kind === 'whole-photo' ? -1 : regions.findIndex(item => item.regionId === target.regionId);
    if (target.kind === 'region' && (scopeIndex < 0 || regions[scopeIndex]!.polarity !== 'edit-inside')) return false;
    const rank = OP_ORDER.indexOf(op.kind as string);
    if (value.operationOrder !== 'request' && (scopeIndex < previousScope || scopeIndex === previousScope && rank <= previousKind)) return false;
    if (scopeIndex !== previousScope) previousKind = -1;
    previousScope = scopeIndex; previousKind = rank;
    const key = `${scopeIndex}:${String(op.kind)}`;
    if (used.has(key) || op.kind === 'sharpen' && used.has(`${scopeIndex}:gaussian-blur`)
      || op.kind === 'gaussian-blur' && used.has(`${scopeIndex}:sharpen`)) return false;
    used.add(key);
  }
  if (value.protection === null) return regions.every(item => item.polarity === 'edit-inside');
  if (!fields(value.protection, 'regionId referenceBranchId referenceFrameId referenceGraphDigest')) return false;
  const p = value.protection;
  const target = regions.find(item => item.regionId === p.regionId);
  // Reusing a treated area's mask preserves its earlier local stack. Protection names a
  // separately inspected frozen frame, not necessarily the frame used to accept that mask.
  return target !== undefined && id(p.referenceBranchId) && id(p.referenceFrameId) && digest(p.referenceGraphDigest)
    && regions.every(item => item.polarity !== 'protect-inside' || item.regionId === p.regionId);
}
function graph(value: unknown): boolean {
  return fields(value, 'version sourceDigest operations regions protection', 'operationOrder')
    && value.version === 'creative-assignment-graph-v1' && planFields(value, value.sourceDigest);
}
function contextDependency(value: unknown): boolean {
  return fields(value, 'kind id revision digest') && oneOf(value.kind, 'project-brief|direction|preference|veto|unresolved-choice') && id(value.id) && integer(value.revision) && digest(value.digest);
}
function dependencyKey(value: Data): string { return `${String(value.kind)}:${String(value.id)}`; }
function dependencyMatches(left: Data, right: Data): boolean {
  return left.kind === right.kind && left.id === right.id && left.revision === right.revision && left.digest === right.digest;
}
function contextDependencies(value: unknown, max: number): value is Data[] {
  return list(value, max, contextDependency) && new Set((value as Data[]).map(dependencyKey)).size === value.length;
}

function contextManifest(value: unknown): boolean {
  return fields(value, 'version projectId projectRevision lifecycleDigest dependencies manifestDigest') && value.version === 'project-context-manifest-v1'
    && id(value.projectId) && integer(value.projectRevision) && digest(value.lifecycleDigest) && digest(value.manifestDigest)
    && contextDependencies(value.dependencies, 32);
}
function brief(value: unknown): boolean {
  if (!fields(value, 'version assignmentId originalText intentRevision clauses context involvement') || value.version !== 'creative-assignment-v1'
    || !id(value.assignmentId) || !text(value.originalText, 2000) || !integer(value.intentRevision) || !oneOf(value.involvement, 'guide|collaborate|finish-draft')
    // The canonical eight-clause budget is a semantic limit on ONE submission,
    // spent in `intentCompiler`. Clauses carried in from earlier submissions stay listed with
    // their unmet state and have their own eight-clause budget there, so the stored list
    // holds both. The per-submission limit is unchanged; this is storage, not a wider request.
    || !(value.context === null || contextManifest(value.context)) || !list(value.clauses, CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1, item => {
      if (!fields(item, 'clauseId wording operation scope support assessment dependsOn conflictsWith required acceptanceMethod', 'contextDependencies') || !id(item.clauseId) || !text(item.wording, 2000)
        || !(item.operation === null || operation(item.operation, false)) || !scope(item.scope) || typeof item.required !== 'boolean'
        || !oneOf(item.acceptanceMethod, 'mechanical|semantic-advisory|human') || !oneOf(item.support, 'executable|needs-target|needs-clarification|guided|unsupported|already-satisfied')
        || !oneOf(item.assessment, 'unattempted|mechanically-verified|visually-supported|human-confirmed|needs-human-judgment|contradicted|unserved') || !ids(item.dependsOn, 7) || !ids(item.conflictsWith, 7)
        || item.contextDependencies !== undefined && !contextDependencies(item.contextDependencies, 8)) return false;
      if (item.assessment === 'mechanically-verified' && item.acceptanceMethod !== 'mechanical' || item.assessment === 'visually-supported' && item.acceptanceMethod !== 'semantic-advisory' || item.assessment === 'human-confirmed' && item.acceptanceMethod !== 'human') return false;
      return !oneOf(item.support, 'unsupported|guided|needs-target|needs-clarification') || !oneOf(item.assessment, 'mechanically-verified|visually-supported|human-confirmed');
    })) return false;
  const clauses = value.clauses as Data[];
  const byId = new Map(clauses.map(item => [item.clauseId as string, item]));
  if (byId.size !== clauses.length) return false;
  for (const clause of clauses) {
    const dependencies = clause.dependsOn as string[];
    const conflicts = clause.conflictsWith as string[];
    const consumed = (clause.contextDependencies ?? []) as Data[];
    const included = value.context === null ? [] : (value.context as Data).dependencies as Data[];
    if (consumed.some(dependency => !included.some(member => dependencyMatches(dependency, member)))) return false;
    if ([...dependencies, ...conflicts].some(ref => ref === clause.clauseId || !byId.has(ref)) || dependencies.some(ref => conflicts.includes(ref))) return false;
  }
  const complete = new Set<string>(); const active = new Set<string>();
  const visit = (key: string): boolean => {
    if (active.has(key)) return false;
    if (complete.has(key)) return true;
    active.add(key);
    for (const dependency of byId.get(key)!.dependsOn as string[]) if (!visit(dependency)) return false;
    active.delete(key); complete.add(key); return true;
  };
  return [...byId.keys()].every(visit);
}
function draft(value: unknown): boolean {
  return fields(value, 'assignmentId branchId parentBranchId intentRevision sourceDigest graphDigest graph') && id(value.assignmentId) && id(value.branchId)
    && optionalId(value.parentBranchId) && value.parentBranchId !== value.branchId && integer(value.intentRevision) && digest(value.sourceDigest) && digest(value.graphDigest)
    && graph(value.graph) && (value.graph as Data).sourceDigest === value.sourceDigest;
}
function attempt(value: unknown): boolean {
  return fields(value, 'sessionId assignmentId intentRevision workEpoch attemptId source parentBranchId origin') && id(value.sessionId) && id(value.assignmentId)
    && integer(value.intentRevision) && integer(value.workEpoch) && id(value.attemptId) && source(value.source) && optionalId(value.parentBranchId) && oneOf(value.origin, 'local|model');
}
function frame(value: unknown): boolean {
  return fields(value, 'frameId branchId graphDigest attempt renderGeneration quality') && id(value.frameId) && id(value.branchId) && digest(value.graphDigest)
    && attempt(value.attempt) && integer(value.renderGeneration) && oneOf(value.quality, 'progressive|exact');
}
function inputContext(value: unknown): boolean {
  return fields(value, 'sourceDigest intentRevision workEpoch parentBranchId decisionId') && digest(value.sourceDigest) && integer(value.intentRevision)
    && integer(value.workEpoch) && optionalId(value.parentBranchId) && optionalId(value.decisionId);
}
function input(value: unknown): boolean {
  if (!isExactDataRecord(value)) return false;
  const withDecision = (keys: string, key = 'decisionId'): boolean =>
    fields(value, keys) && id(value[key]) && inputContext(value.context) && (value.context as Data).decisionId === value[key];
  switch (value.type) {
    case 'submit': return fields(value, 'type text context') && text(value.text, 2000) && (value.context === null || inputContext(value.context));
    case 'steer': return fields(value, 'type text context') && text(value.text, 2000) && inputContext(value.context);
    case 'accept-demonstration': return withDecision('type reviewId context', 'reviewId');
    case 'view-taste': case 'choose-direction': return withDecision('type decisionId branchId context') && id(value.branchId);
    case 'finish-taste': return withDecision('type decisionId context');
    case 'start-taste': return fields(value, 'type context', 'instanceId') && inputContext(value.context)
      && (!Object.hasOwn(value, 'instanceId') || id(value.instanceId));
    case 'answer-taste': return withDecision('type decisionId answer context') && oneOf(value.answer, 'prefer-a|prefer-b|neither|too-similar');
    case 'accept-region': return fields(value, 'type region context') && region(value.region) && inputContext(value.context);
    case 'set-scope': return fields(value, 'type scope context') && scope(value.scope) && inputContext(value.context);
    case 'set-involvement': return fields(value, 'type involvement') && oneOf(value.involvement, 'guide|collaborate|finish-draft');
    case 'withdraw-clause': return fields(value, 'type clauseId context') && id(value.clauseId) && inputContext(value.context);
    case 'set-strength': return fields(value, 'type percent context') && integer(value.percent, 0, 200) && inputContext(value.context);
    case 'dismiss-preview': case 'pause': case 'continue': case 'stop': return fields(value, 'type');
    case 'reconcile-source': return fields(value, 'type source') && source(value.source);
    default: return false;
  }
}

const REFUSALS = 'invalid-input|unsupported|mark-removal-not-isolated|mask-hides-photo|turn-hides-backdrop|needs-source|needs-target|needs-clarification|stale-source|stale-attempt|stale-frame|stale-region|stale-context|ownership-changed|proof-unavailable|capacity|clause-budget|cancelled|busy|permission-required|allowance-exhausted|provider-unavailable|recovery-required|publication-refused';
export const CREATIVE_ASSIGNMENT_REFUSALS_V1: readonly CreativeAssignmentRefusalV1[] = Object.freeze(REFUSALS.split('|') as CreativeAssignmentRefusalV1[]);

function evidence(value: unknown): boolean {
  if (!isExactDataRecord(value)) return false;
  const shared = 'evidenceId binding clauseIds';
  const suffix = value.channel === 'mechanical' ? 'channel kind status proofDigest reason' : value.channel === 'semantic' ? 'channel requestId verdict inspectedPartIds observation' : value.channel === 'human' ? 'channel decisionId kind scope' : null;
  if (!suffix || !fields(value, `${shared} ${suffix}`) || !id(value.evidenceId) || !ids(value.clauseIds, 8)
    || !fields(value.binding, 'attempt branchId graphDigest frameId renderGeneration quality contextManifestDigest')) return false;
  const binding = value.binding;
  if (!attempt(binding.attempt) || !id(binding.branchId) || !digest(binding.graphDigest) || !id(binding.frameId) || !integer(binding.renderGeneration)
    || !oneOf(binding.quality, 'exact|progressive') || !(binding.contextManifestDigest === null || digest(binding.contextManifestDigest))) return false;
  switch (value.channel) {
    case 'mechanical':
      return oneOf(value.kind, 'native-operations|whole-photo-exact|preserve-complement|protected-reference|resource-currentness|source-currentness|alpha|declared-numerical')
        && oneOf(value.status, 'proven|failed|unavailable') && (value.proofDigest === null || digest(value.proofDigest))
        && (value.reason === null || oneOf(value.reason, REFUSALS))
        && (value.status !== 'proven' || binding.quality === 'exact' && digest(value.proofDigest) && value.reason === null);
    case 'semantic': return id(value.requestId) && oneOf(value.verdict, 'supports|tradeoff|uncertain') && ids(value.inspectedPartIds, 32) && value.inspectedPartIds.length > 0 && text(value.observation, 2000);
    case 'human': return id(value.decisionId) && oneOf(value.kind, 'selected|rejected|neither|too-similar|correction|veto') && oneOf(value.scope, 'assignment|project');
    default: return false;
  }
}

function review(value: unknown): boolean {
  return fields(value, 'reviewId branchId graphDigest source finalFrameId proofDigests destination count') && id(value.reviewId) && id(value.branchId) && digest(value.graphDigest)
    && source(value.source) && id(value.finalFrameId) && list(value.proofDigests, 16, digest) && value.proofDigests.length > 0
    && new Set(value.proofDigests).size === value.proofDigests.length && value.destination === 'active-document' && value.count === 1;
}
function evaluation(value: unknown): boolean {
  if (!isExactDataRecord(value) || !list(value.evidence, 64, evidence)) return false;
  if (value.disposition === 'ask') {
    if (!fields(value, 'disposition decision evidence') || !fields(value.decision, 'decisionId kind attempt branchIds clauseIds delegatedResolutionAllowed')) return false;
    const decision = value.decision;
    return id(decision.decisionId) && oneOf(decision.kind, 'demonstration|revision-choice|meaningful-local|taste|clarification|permission|target|constraint|keep-review|partial|no-change|recovery')
      && attempt(decision.attempt) && ids(decision.branchIds, 3) && ids(decision.clauseIds, 8) && typeof decision.delegatedResolutionAllowed === 'boolean'
      && (!decision.delegatedResolutionAllowed || oneOf(decision.kind, 'revision-choice|meaningful-local|taste'))
      && (decision.kind !== 'revision-choice' || decision.branchIds.length === 1 && decision.clauseIds.length === 1);
  }
  if (value.disposition === 'revise') return fields(value, 'disposition branchId clauseIds graph evidence') && id(value.branchId) && ids(value.clauseIds, 8) && value.clauseIds.length > 0 && graph(value.graph);
  return fields(value, 'disposition branchId clauseIds evidence') && oneOf(value.disposition, 'present|no-change|stop') && optionalId(value.branchId) && ids(value.clauseIds, 8);
}

function contextReference(value: unknown): boolean { return fields(value, 'exampleId previewDigest') && id(value.exampleId) && digest(value.previewDigest); }
function contextPayload(value: unknown): boolean {
  if (!isExactDataRecord(value) || value.version !== 'project-context-payload-v1' || value.scope !== 'project') return false;
  const base = 'version scope kind';
  if (value.kind === 'direction') return fields(value, `${base} name property reference`) && text(value.name, 80) && value.property === 'temperature' && contextReference(value.reference);
  if ((value.kind === 'preference' || value.kind === 'veto') && value.origin === 'compared') return fields(value, `${base} origin property reference eventId settlementId sourceDigest`)
    && value.property === 'temperature' && contextReference(value.reference) && id(value.eventId) && id(value.settlementId) && digest(value.sourceDigest);
  if (value.kind === 'veto' && value.origin === 'written') return fields(value, `${base} origin text reference`) && text(value.text, 240) && (value.reference === null || contextReference(value.reference));
  return value.kind === 'unresolved-choice' && fields(value, `${base} text reference status`) && text(value.text, 240)
    && (value.reference === null || contextReference(value.reference)) && oneOf(value.status, 'unresolved|resolved');
}
function seriesScope(value: unknown): boolean {
  return fields(value, 'version seriesId assignmentId scopeRevision projectId exampleRefId targetRefIds') && value.version === 'series-preparation-scope-v1'
    && id(value.seriesId) && id(value.assignmentId) && integer(value.scopeRevision) && id(value.projectId) && id(value.exampleRefId)
    && ids(value.targetRefIds, 23) && value.targetRefIds.length > 0 && !value.targetRefIds.includes(value.exampleRefId);
}
function seriesBudget(value: unknown): boolean {
  if (!fields(value, 'version seriesId scopeRevision allowanceId previousAllowanceId providerAllowanceId initialAttemptsLimit rebuildAttemptsLimit targetActiveMillisecondsLimit setActiveMillisecondsLimit activeMillisecondsSpent targets')
    || value.version !== 'series-work-budget-v1' || !id(value.seriesId) || !integer(value.scopeRevision) || !id(value.allowanceId) || !optionalId(value.previousAllowanceId)
    || value.previousAllowanceId === value.allowanceId || !optionalId(value.providerAllowanceId) || value.initialAttemptsLimit !== 1 || value.rebuildAttemptsLimit !== 1
    || value.targetActiveMillisecondsLimit !== 60000 || value.setActiveMillisecondsLimit !== 1200000 || !integer(value.activeMillisecondsSpent)
    || !list(value.targets, 23, item => fields(item, 'documentRefId initialAttemptsSpent rebuildAttemptsSpent activeMillisecondsSpent') && id(item.documentRefId)
      && integer(item.initialAttemptsSpent, 0, 1) && integer(item.rebuildAttemptsSpent, 0, 1) && item.rebuildAttemptsSpent <= item.initialAttemptsSpent && integer(item.activeMillisecondsSpent)
      && (item.initialAttemptsSpent !== 0 || item.activeMillisecondsSpent === 0))) return false;
  const targets = value.targets as Data[];
  return targets.length > 0 && new Set(targets.map(item => item.documentRefId)).size === targets.length
    && targets.reduce((sum, item) => sum + (item.activeMillisecondsSpent as number), 0) === value.activeMillisecondsSpent;
}
function seriesPreparedEvidence(value: unknown): boolean {
  return fields(value, 'draftId graphDigest outputDigest proofDigest sourceDigest') && id(value.draftId) && 'graphDigest outputDigest proofDigest sourceDigest'.split(' ').every(key => digest(value[key]));
}
function seriesNoPublication(value: unknown): boolean {
  return fields(value, 'version seriesId scopeRevision documentRefId attemptId disposition') && value.version === 'series-no-publication-v1' && id(value.seriesId)
    && integer(value.scopeRevision) && id(value.documentRefId) && id(value.attemptId) && value.disposition === 'not-dispatched';
}
function seriesTarget(value: unknown): boolean {
  if (!isExactDataRecord(value) || !id(value.documentRefId)) return false;
  const base = 'documentRefId phase';
  switch (value.phase) {
    case 'not-started': case 'excluded': return fields(value, base);
    case 'preparing': return fields(value, `${base} attemptId kind retainedEvidence`) && id(value.attemptId)
      && (value.kind === 'initial' && value.retainedEvidence === null || value.kind === 'exact-rebuild' && seriesPreparedEvidence(value.retainedEvidence));
    case 'ready': case 'unchanged': return fields(value, `${base} evidence`) && seriesPreparedEvidence(value.evidence);
    case 'unavailable': case 'needs-decision': return fields(value, `${base} reason`) && oneOf(value.reason, REFUSALS);
    case 'failed': return fields(value, `${base} reason noPublication`) && oneOf(value.reason, REFUSALS) && seriesNoPublication(value.noPublication) && (value.noPublication as Data).documentRefId === value.documentRefId;
    default: return false;
  }
}
function seriesState(value: unknown): boolean {
  if (!fields(value, 'version scope budget status targets') || value.version !== 'series-preparation-state-v1' || !seriesScope(value.scope) || !seriesBudget(value.budget)
    || !oneOf(value.status, 'idle|preparing|stopping|stopped|settled') || !list(value.targets, 23, seriesTarget)) return false;
  const scopeData = value.scope as Data; const budget = value.budget as Data;
  const refs = scopeData.targetRefIds as string[]; const targets = value.targets as Data[]; const costs = budget.targets as Data[];
  if (budget.seriesId !== scopeData.seriesId || budget.scopeRevision !== scopeData.scopeRevision || targets.length !== refs.length || costs.length !== refs.length) return false;
  for (let index = 0; index < refs.length; index += 1) {
    const target = targets[index]!; const cost = costs[index]!;
    if (target.documentRefId !== refs[index] || cost.documentRefId !== refs[index]) return false;
    if (target.phase === 'preparing' && (cost.initialAttemptsSpent !== 1 || target.kind === 'exact-rebuild' && cost.rebuildAttemptsSpent !== 1)) return false;
    if (target.phase === 'not-started' && cost.initialAttemptsSpent !== 0) return false;
    if (oneOf(target.phase, 'ready|unchanged|failed') && cost.initialAttemptsSpent !== 1) return false;
    if (target.phase === 'failed') {
      const noPublication = target.noPublication as Data;
      if (noPublication.seriesId !== scopeData.seriesId || noPublication.scopeRevision !== scopeData.scopeRevision) return false;
    }
  }
  const preparing = targets.filter(target => target.phase === 'preparing').length;
  if (preparing > 1 || value.status === 'preparing' && preparing !== 1 || oneOf(value.status, 'idle|stopped|settled') && preparing !== 0) return false;
  return value.status !== 'settled' || targets.every(target => target.phase !== 'not-started');
}

function seriesSourceHead(value: unknown): boolean {
  return fields(value, 'documentRefId headTileDocumentId headRevisionAtAdd versionCount') && id(value.documentRefId) && text(value.headTileDocumentId, 512)
    && !/[\u0000-\u001f\u007f]/.test(value.headTileDocumentId) && (value.headRevisionAtAdd === null || integer(value.headRevisionAtAdd)) && integer(value.versionCount, 0, 5);
}
function seriesTargetColorIntent(value: unknown): boolean {
  if (!isExactDataRecord(value)) return false;
  if (oneOf(value.kind, 'match-kept|preserve-mood')) return fields(value, 'kind');
  if (!fields(value, 'kind sourceHead sourceDigest rect') || value.kind !== 'neutral-patch' || !seriesSourceHead(value.sourceHead)
    || !digest(value.sourceDigest) || !fields(value.rect, 'x y width height')) return false;
  const rect = value.rect;
  // Metadata cap only. The admitted native source supplies the actual extent.
  return integer(rect.x, 0, 3000000) && integer(rect.y, 0, 3000000) && integer(rect.width, 1, 3000000) && integer(rect.height, 1, 3000000)
    && rect.x + rect.width <= 3000000 && rect.y + rect.height <= 3000000;
}
function seriesManifest(value: unknown): boolean {
  if (!fields(value, 'version manifestId scope projectIncarnation projectUpdatedAt exampleSourceHead context templateDigest groups targets manifestDigest')
    || value.version !== 'series-draft-manifest-v1' || !id(value.manifestId) || !seriesScope(value.scope) || !id(value.projectIncarnation) || !integer(value.projectUpdatedAt)
    || !seriesSourceHead(value.exampleSourceHead) || !(value.context === null || contextManifest(value.context)) || !digest(value.templateDigest) || !digest(value.manifestDigest)
    || !list(value.groups, 3, item => fields(item, 'groupId anchorRefId targetRefIds') && id(item.groupId) && id(item.anchorRefId) && ids(item.targetRefIds, 23) && item.targetRefIds.length > 0 && item.targetRefIds.includes(item.anchorRefId))
    || !list(value.targets, 23, item => {
      if (!fields(item, 'documentRefId groupId disposition sourceHead evidence', 'colorIntent') || !id(item.documentRefId) || !id(item.groupId)
        || item.colorIntent !== undefined && !seriesTargetColorIntent(item.colorIntent)) return false;
      const intent = item.colorIntent as Data | undefined;
      if (intent?.kind === 'neutral-patch' && (intent.sourceHead as Data).documentRefId !== item.documentRefId) return false;
      if (oneOf(item.disposition, 'ready|unchanged')) {
        if (!seriesSourceHead(item.sourceHead) || !seriesPreparedEvidence(item.evidence)) return false;
        return intent?.kind !== 'neutral-patch' || intent.sourceDigest === (item.evidence as Data).sourceDigest
          && 'documentRefId headTileDocumentId headRevisionAtAdd versionCount'.split(' ').every(key => (intent.sourceHead as Data)[key] === (item.sourceHead as Data)[key]);
      }
      return oneOf(item.disposition, 'excluded|unavailable|needs-decision|failed|not-started') && (item.sourceHead === null || seriesSourceHead(item.sourceHead)) && item.evidence === null;
    })) return false;
  const scopeData = value.scope as Data; const refs = scopeData.targetRefIds as string[]; const groups = value.groups as Data[]; const targets = value.targets as Data[];
  if ((value.exampleSourceHead as Data).documentRefId !== scopeData.exampleRefId || value.context !== null && (value.context as Data).projectId !== scopeData.projectId
    || targets.length !== refs.length || groups.length === 0 || new Set(groups.map(group => group.groupId)).size !== groups.length) return false;
  const partition = new Map<string, string>(); let firstIndex = -1;
  for (const group of groups) {
    let previousIndex = -1;
    const groupRefs = group.targetRefIds as string[];
    if (refs.indexOf(groupRefs[0]!) <= firstIndex) return false;
    firstIndex = refs.indexOf(groupRefs[0]!);
    for (const ref of groupRefs) {
      const index = refs.indexOf(ref);
      if (index < 0 || index <= previousIndex || partition.has(ref)) return false;
      previousIndex = index; partition.set(ref, group.groupId as string);
    }
  }
  return partition.size === refs.length && targets.every((target, index) => target.documentRefId === refs[index] && target.groupId === partition.get(refs[index]!)
    && (target.sourceHead === null || (target.sourceHead as Data).documentRefId === target.documentRefId));
}
function seriesReview(value: unknown): boolean {
  return fields(value, 'version reviewId manifestId manifestDigest seriesId scopeRevision selectedRefIds reviewDigest') && value.version === 'series-keep-review-v1'
    && id(value.reviewId) && id(value.manifestId) && digest(value.manifestDigest) && id(value.seriesId) && integer(value.scopeRevision)
    && ids(value.selectedRefIds, 23) && value.selectedRefIds.length > 0 && digest(value.reviewDigest);
}

function seriesPublicationTarget(value: unknown): boolean {
  if (!isExactDataRecord(value) || !id(value.documentRefId) || !id(value.publicationId) || !id(value.versionId)
    || !text(value.nextHeadTileDocumentId, 512) || /[\u0000-\u001f\u007f]/.test(value.nextHeadTileDocumentId)) return false;
  const base = 'documentRefId publicationId versionId nextHeadTileDocumentId status';
  switch (value.status) {
    case 'not-dispatched': return fields(value, base);
    case 'dispatching': return fields(value, `${base} expectedProjectUpdatedAt startedAt`) && integer(value.expectedProjectUpdatedAt) && integer(value.startedAt);
    case 'committed': return fields(value, `${base} projectUpdatedAtAfter savedAt`) && integer(value.projectUpdatedAtAfter) && integer(value.savedAt);
    case 'refused': return fields(value, `${base} reason publicationDisposition`) && oneOf(value.reason, REFUSALS) && value.publicationDisposition === 'not-committed';
    case 'uncertain': return fields(value, `${base} reason`) && value.reason === 'recovery-required';
    default: return false;
  }
}
function seriesJournal(value: unknown): boolean {
  if (!fields(value, 'version jobId manifest review createdAt updatedAt status targets') || value.version !== 'series-publication-journal-v1' || !id(value.jobId)
    || !seriesManifest(value.manifest) || !seriesReview(value.review) || !integer(value.createdAt) || !integer(value.updatedAt)
    || !oneOf(value.status, 'running|stopping|stopped|settled|uncertain') || !list(value.targets, 23, seriesPublicationTarget)) return false;
  const manifest = value.manifest as Data; const reviewData = value.review as Data; const scopeData = manifest.scope as Data;
  const selected = reviewData.selectedRefIds as string[]; const targets = value.targets as Data[]; const manifestTargets = manifest.targets as Data[];
  if (reviewData.manifestId !== manifest.manifestId || reviewData.manifestDigest !== manifest.manifestDigest || reviewData.seriesId !== scopeData.seriesId
    || reviewData.scopeRevision !== scopeData.scopeRevision || targets.length !== selected.length) return false;
  const expected = manifestTargets.filter(target => selected.includes(target.documentRefId as string));
  if (expected.length !== selected.length || expected.some((target, index) => target.disposition !== 'ready' || target.documentRefId !== selected[index])) return false;
  const reservedIds = new Set<unknown>([value.jobId, reviewData.reviewId, manifest.manifestId, ...manifestTargets.flatMap(target => target.evidence === null ? [] : [(target.evidence as Data).draftId])]);
  const outputIds = new Set<unknown>([(manifest.exampleSourceHead as Data).headTileDocumentId, ...manifestTargets.flatMap(target => target.sourceHead === null ? [] : [(target.sourceHead as Data).headTileDocumentId])]);
  let encounteredPending = false; let expectedProjectUpdatedAt = manifest.projectUpdatedAt;
  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index]!;
    if (target.documentRefId !== selected[index] || reservedIds.has(target.publicationId) || reservedIds.has(target.versionId)
      || target.publicationId === target.versionId || outputIds.has(target.nextHeadTileDocumentId)) return false;
    reservedIds.add(target.publicationId); reservedIds.add(target.versionId); outputIds.add(target.nextHeadTileDocumentId);
    if (oneOf(target.status, 'committed|refused')) { if (encounteredPending) return false; }
    else { if (encounteredPending && target.status !== 'not-dispatched') return false; encounteredPending = true; }
    if (target.status === 'dispatching' && target.expectedProjectUpdatedAt !== expectedProjectUpdatedAt) return false;
    if (target.status === 'committed') expectedProjectUpdatedAt = target.projectUpdatedAtAfter;
  }
  const active = targets.filter(target => target.status === 'dispatching').length;
  const uncertain = targets.filter(target => target.status === 'uncertain').length;
  if (active > 1 || uncertain > 1 || active + uncertain > 1) return false;
  if (value.status === 'uncertain') return uncertain === 1 && active === 0;
  if (uncertain > 0) return false;
  if (value.status === 'stopped') return active === 0;
  if (value.status === 'settled') return targets.every(target => oneOf(target.status, 'committed|refused'));
  return true;
}

function demonstration(value: unknown): boolean {
  if (!fields(value, 'reviewId previousSource currentSource graph baseBranchId commandIds selectionId') || !id(value.reviewId) || !source(value.previousSource)
    || !source(value.currentSource) || !graph(value.graph) || !id(value.baseBranchId) || !ids(value.commandIds, 8) || value.commandIds.length === 0 || !id(value.selectionId)) return false;
  const before = value.previousSource as Data; const after = value.currentSource as Data;
  // No digest equality with graph.sourceDigest: a later kept live anchor is distinct from S0.
  return before.documentId === after.documentId && before.width === after.width && before.height === after.height;
}

function standingBrief(value: unknown): boolean {
  return fields(value, 'objective keep avoid successChecks updatedAt') && typeof value.objective === 'string' && value.objective.length <= 400 && integer(value.updatedAt)
    && 'keep avoid successChecks'.split(' ').every(key => list(value[key], 6, item => typeof item === 'string' && item.length <= 240));
}
function contextMaterial(value: unknown, manifest: ProjectContextManifestV1): boolean {
  if (!fields(value, 'version manifestDigest standingBrief entries') || value.version !== 'project-context-material-v1' || value.manifestDigest !== manifest.manifestDigest
    || !list(value.entries, 24, item => {
      if (!fields(item, 'dependency payload temperaturePermille') || !contextDependency(item.dependency) || !contextPayload(item.payload)
        || !(item.temperaturePermille === null || integer(item.temperaturePermille, -600, 600))) return false;
      const payload = item.payload as Data;
      if ((item.dependency as Data).kind !== payload.kind) return false;
      return !((payload.kind === 'veto' && payload.origin === 'written') || payload.kind === 'unresolved-choice') || item.temperaturePermille === null;
    })) return false;
  const covered = (value.entries as Data[]).map(entry => entry.dependency as Data);
  if (value.standingBrief !== null) {
    if (!fields(value.standingBrief, 'dependency brief') || !contextDependency(value.standingBrief.dependency) || !standingBrief(value.standingBrief.brief)) return false;
    const dependency = value.standingBrief.dependency as Data; const briefData = value.standingBrief.brief as Data;
    if (dependency.kind !== 'project-brief' || dependency.id !== manifest.projectId || dependency.revision !== briefData.updatedAt) return false;
    covered.push(dependency);
  }
  return covered.length === manifest.dependencies.length && new Set(covered.map(dependencyKey)).size === covered.length
    && covered.every(dependency => manifest.dependencies.some(member => dependencyMatches(dependency, member as unknown as Data)));
}

const parser = <T>(check: (data: unknown) => boolean) => (value: unknown): T | null => parse<T>(value, check);
export const parseCreativeAssignmentSourceV1 = parser<CreativeAssignmentSourceV1>(source);
const parseOperationValue = parser<CreativeAssignmentOperationValueV1>(item => operation(item, false));
/** Who works a step out field by field also gets a 0 for the black points hardly any step has; those stay unwritten. */
export function parseCreativeAssignmentOperationValueV1(value: unknown): CreativeAssignmentOperationValueV1 | null {
  const step = parseOperationValue(value);
  return step?.kind === 'curves' && CHANNEL_BLACKS.some(field => step[field] === 0)
    ? Object.freeze(Object.fromEntries(Object.entries(step).filter(([field, amount]) => amount !== 0 || !(CHANNEL_BLACKS as readonly string[]).includes(field)))) as unknown as CreativeAssignmentOperationValueV1 : step;
}
/** ADR 0099: an operation value as a model-backed route may propose it — CP2 § 2's ranges, never the native ones. */
export const parseCreativeAssignmentCp2OperationValueV1 = parser<CreativeAssignmentOperationValueV1>(item => operation(item, false, MODEL_PARAMS));
/**
 * ADR 0099: whether a model-origin graph proposes only values inside CP2 § 2. A field is the model's
 * proposal unless it equals the same instance's value in `base`, the graph the request carried in — a
 * value the person set on the device earlier (black and white, say) is carried, not proposed, and
 * stays as it was. Both graphs must already be admitted by `parseCreativeAssignmentGraphV1`.
 */
export function creativeAssignmentGraphWithinCp2BoundsV1(graph: CreativeAssignmentGraphV1, base: CreativeAssignmentGraphV1): boolean {
  const canon = (v: unknown) => canonicalStableJson(v, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  // Request order belongs to the native draft. A model may carry that graph only if every part still matches.
  if (graph.operationOrder !== base.operationOrder) return false;
  if (graph.operationOrder === 'request') return canon(graph) === canon(base);
  const newKinds = base.operations.filter(item => !Object.hasOwn(MODEL_PARAMS, item.kind));
  if (newKinds.some(item => {
    const index = base.operations.indexOf(item);
    return !graph.operations[index] || canon(graph.operations[index]) !== canon(item);
  })) return false;
  return graph.operations.every(item => {
    if (!Object.hasOwn(MODEL_PARAMS, item.kind)) return newKinds.some(previous => canon(previous) === canon(item));
    const carried = base.operations.find(previous => previous.instanceId === item.instanceId && previous.kind === item.kind) as unknown as Data | undefined;
    const values = item as unknown as Data;
    return (MODEL_PARAMS[item.kind] ?? []).every(([key, min, max]) => integer(values[key], min, max) || carried !== undefined && carried[key] === values[key]);
  });
}
export const parseCreativeAssignmentRegionV1 = parser<CreativeAssignmentRegionV1>(region);
export const parseCreativeAssignmentGraphV1 = parser<CreativeAssignmentGraphV1>(graph);
export const parseCreativeAssignmentPlanInputV1 = parser<CreativeAssignmentPlanInputV1>(value =>
  fields(value, 'sourceSha256 operations regions protection', 'operationOrder') && planFields(value, value.sourceSha256));
export const parseProjectContextManifestV1 = parser<ProjectContextManifestV1>(contextManifest);
export const parseCreativeAssignmentBriefV1 = parser<CreativeAssignmentBriefV1>(brief);
/** Shape and internal correlation only. Use verifyCreativeAssignmentDraftV1 for the graph digest. */
export const parseCreativeAssignmentDraftV1 = parser<CreativeAssignmentDraftV1>(draft);
export const parseCreativeAssignmentAttemptV1 = parser<CreativeAssignmentAttemptV1>(attempt);
export const parseCreativeAssignmentFrameV1 = parser<CreativeAssignmentFrameV1>(frame);
export const parseCreativeAssignmentInputContextV1 = parser<CreativeAssignmentInputContextV1>(inputContext);
export const parseCreativeAssignmentInputV1 = parser<CreativeAssignmentInputV1>(input);
/** A parsed mechanical report still needs its private native proof ticket. */
export const parseCreativeAssignmentEvidenceV1 = parser<CreativeAssignmentEvidenceV1>(evidence);
export const parseCreativeAssignmentPublicationReviewV1 = parser<CreativeAssignmentPublicationReviewV1>(review);
export const parseCreativeAssignmentEvaluationV1 = parser<CreativeAssignmentEvaluationV1>(evaluation);
export const parseProjectContextPayloadV1 = parser<ProjectContextPayloadV1>(contextPayload);
export const parseSeriesPreparationScopeV1 = parser<SeriesPreparationScopeV1>(seriesScope);
export const parseSeriesWorkBudgetV1 = parser<SeriesWorkBudgetV1>(seriesBudget);
export const parseSeriesPreparationStateV1 = parser<SeriesPreparationStateV1>(seriesState);
/** Inert shape only; native admission checks the inspected head, pixels and actual rectangle extent. */
export const parseSeriesTargetColorIntentV1 = parser<SeriesTargetColorIntentV1>(seriesTargetColorIntent);
/** Structural correlation only; verifySeriesDraftManifestV1 also checks canonical digests. */
export const parseSeriesDraftManifestV1 = parser<SeriesDraftManifestV1>(seriesManifest);
/** Shape only. verifySeriesKeepReviewV1 binds this exact subset to a verified manifest. */
export const parseSeriesKeepReviewV1 = parser<SeriesKeepReviewV1>(seriesReview);
/** Shape/factual correlation only. A restored dispatching row is not safe to resume. */
export const parseSeriesPublicationJournalV1 = parser<SeriesPublicationJournalV1>(seriesJournal);
/** Parsing cannot replace the native manual-span witness or create an ownership-reconciliation grant. */
export const parseCreativeAssignmentDemonstrationV1 = parser<CreativeAssignmentDemonstrationV1>(demonstration);

/** Exact membership and shape only. Live value provenance is checked by CP12, not this parser. */
export function parseProjectContextMaterialV1(value: unknown, manifestValue: unknown): ProjectContextMaterialV1 | null {
  const manifest = parseProjectContextManifestV1(manifestValue);
  return manifest ? parse(value, material => contextMaterial(material, manifest)) : null;
}
