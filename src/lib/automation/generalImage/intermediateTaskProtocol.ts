/** Wire parsing admits shape and binding only; live issuance remains with the paired task host. */
import { GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA } from './compositeOutputTypes';
import { parseGeneralImageWorkingOutputProof } from './workingInputProtocol';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAsset, parseGeneralImagePixels, parseGeneralImageProgramReport } from './protocol';
import { parseGeneralImageModelReceipt } from './modelRouting';
import { parseGeneralImageIntermediateArtifact, parseGeneralImageIntermediateFinalReceipt } from './intermediateArtifactProtocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset } from './types';
import {
  GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA as SCHEMA, GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION as REVISION,
  GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS as MAX_PIXELS,
  type GeneralImageIntermediateTaskAdmission, type GeneralImageIntermediateTaskCapability, type GeneralImageIntermediateTaskSummary,
  type GeneralImageIntermediateTaskProposal, type GeneralImageIntermediateTaskAccounting,
  type GeneralImageIntermediateGenerateRequest, type GeneralImageIntermediateReviewRequest, type GeneralImageIntermediateComposeRequest,
  type GeneralImageIntermediateGenerateResult, type GeneralImageIntermediateReviewResult, type GeneralImageIntermediateComposeResult,
} from './intermediateTaskTypes';

const stages = ['available', 'generating', 'ready', 'reviewing', 'usable', 'consuming', 'consumed', 'rejected', 'failed', 'retired'] as const;
function id(v: unknown): v is string { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v); }
function digest(v: unknown): v is string { return typeof v === 'string' && /^[a-f0-9]{64}$/.test(v); }
function integer(v: unknown, max = Number.MAX_SAFE_INTEGER, min = 0): v is number { return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max; }
function bit(v: unknown): v is 0 | 1 { return v === 0 || v === 1; }
function text(v: unknown, max: number = GENERAL_IMAGE_LIMITS.maxGoalCharacters, min = 1): v is string { return typeof v === 'string' && v.length <= max && v.trim().length >= min; }
function ids(value: unknown): readonly string[] | null {
  const items = readDenseDataArray(value, GENERAL_IMAGE_LIMITS.maxRequirements);
  return items && items.every(id) && new Set(items).size === items.length ? Object.freeze(items as string[]) : null;
}
function requirements(value: unknown): readonly string[] | null {
  const items = readDenseDataArray(value, GENERAL_IMAGE_LIMITS.maxRequirements);
  return items && items.length > 0 && items.every(item => text(item, GENERAL_IMAGE_LIMITS.maxRequirementCharacters)) ? Object.freeze(items as string[]) : null;
}
export function parseGeneralImageIntermediateTaskCapability(value: unknown): GeneralImageIntermediateTaskCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready', 'maxSourcePixels', 'reviewerModel', 'reviewCeilingMicros'] });
  return v?.version === SCHEMA && v.executionRevision === REVISION && typeof v.ready === 'boolean' && v.maxSourcePixels === MAX_PIXELS
    && text(v.reviewerModel, 200) && integer(v.reviewCeilingMicros, 100_000_000, 1)
    ? Object.freeze({ version: SCHEMA, executionRevision: REVISION, ready: v.ready, maxSourcePixels: MAX_PIXELS, reviewerModel: v.reviewerModel, reviewCeilingMicros: v.reviewCeilingMicros }) : null;
}
export function parseGeneralImageIntermediateTaskAdmission(value: unknown): GeneralImageIntermediateTaskAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'auxiliaryScope', 'sourceSha256', 'auxiliaryEnvelopeSha256', 'finalSupportSha256'] });
  return v?.version === SCHEMA && v.auxiliaryScope === 'source-extent' && digest(v.sourceSha256) && digest(v.auxiliaryEnvelopeSha256) && digest(v.finalSupportSha256)
    ? Object.freeze({ version: SCHEMA, auxiliaryScope: 'source-extent', sourceSha256: v.sourceSha256, auxiliaryEnvelopeSha256: v.auxiliaryEnvelopeSha256, finalSupportSha256: v.finalSupportSha256 }) : null;
}
/** Canonical full-extent masks are opaque white RGBA; selected final masks retain their exact bytes. */
export async function createGeneralImageIntermediateTaskAdmission(sourceValue: GeneralImageAsset, maskValue: GeneralImageAsset | null): Promise<GeneralImageIntermediateTaskAdmission | null> {
  const source = parseGeneralImageAsset(sourceValue), mask = maskValue === null ? null : parseGeneralImageAsset(maskValue);
  if (!source || source.role !== 'source' || source.width * source.height > MAX_PIXELS || maskValue !== null && (!mask || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height)) return null;
  const bytes = decodeGeneralImagePixels(source), support = mask ? decodeGeneralImagePixels(mask) : null;
  if (!bytes || mask && !support) { bytes?.fill(0); support?.fill(0); return null; }
  const envelope = new Uint8Array(bytes.length).fill(255);
  try {
    const [sourceSha256, auxiliaryEnvelopeSha256, finalSupportSha256] = await Promise.all([sha256Bytes(bytes), sha256Bytes(envelope), sha256Bytes(support ?? envelope)]);
    return Object.freeze({ version: SCHEMA, auxiliaryScope: 'source-extent', sourceSha256, auxiliaryEnvelopeSha256, finalSupportSha256 });
  } finally { bytes.fill(0); support?.fill(0); envelope.fill(0); }
}
export function parseGeneralImageIntermediateTaskSummary(value: unknown): GeneralImageIntermediateTaskSummary | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'stage', 'artifactId', 'useId', 'width', 'height', 'remainingGenerations', 'remainingReviews', 'remainingConsumptions', 'detail'] });
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !integer(v.intentEpoch) || typeof v.stage !== 'string' || !stages.some(stage => stage === v.stage)
    || !(v.artifactId === null || id(v.artifactId)) || !(v.useId === null || id(v.useId)) || !integer(v.width, MAX_PIXELS, 1) || !integer(v.height, MAX_PIXELS, 1)
    || v.width * v.height > MAX_PIXELS || !bit(v.remainingGenerations) || !bit(v.remainingReviews) || !bit(v.remainingConsumptions) || !text(v.detail, 1000, 0)) return null;
  if (v.useId !== null && v.artifactId === null || v.stage === 'available' && (v.artifactId !== null || v.useId !== null || v.remainingGenerations !== 1 || v.remainingReviews !== 1 || v.remainingConsumptions !== 1)
    || v.stage === 'generating' && v.artifactId !== null || v.stage === 'usable' && v.remainingConsumptions !== 1
    || v.stage !== 'available' && v.remainingGenerations !== 0 || ['ready', 'reviewing', 'usable', 'consuming', 'consumed'].includes(v.stage) && v.artifactId === null
    || ['available', 'generating', 'ready', 'reviewing'].includes(v.stage) && v.useId !== null
    || v.stage === 'ready' && (v.remainingReviews !== 1 || v.remainingConsumptions !== 1)
    || ['usable', 'consuming', 'consumed'].includes(v.stage) && v.useId === null
    || ['reviewing', 'usable', 'consuming', 'consumed', 'rejected', 'failed', 'retired'].includes(v.stage) && v.remainingReviews !== 0
    || ['consuming', 'consumed', 'rejected', 'failed', 'retired'].includes(v.stage) && v.remainingConsumptions !== 0) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, stage: v.stage as GeneralImageIntermediateTaskSummary['stage'], artifactId: v.artifactId, useId: v.useId,
    width: v.width, height: v.height, remainingGenerations: v.remainingGenerations, remainingReviews: v.remainingReviews, remainingConsumptions: v.remainingConsumptions, detail: v.detail });
}
export function parseGeneralImageIntermediateTaskProposal(value: unknown): GeneralImageIntermediateTaskProposal | null {
  const generate = readExactDataRecord(value, { required: ['kind', 'sourceAssetId', 'synthesisRegionId', 'prompt', 'explanation', 'requirementIds'] });
  const attributed = generate ? ids(generate.requirementIds) : null;
  if (generate?.kind === 'intermediate-generate' && id(generate.sourceAssetId) && id(generate.synthesisRegionId) && text(generate.prompt) && text(generate.explanation) && attributed)
    return Object.freeze({ kind: 'intermediate-generate', sourceAssetId: generate.sourceAssetId, synthesisRegionId: generate.synthesisRegionId, prompt: generate.prompt, explanation: generate.explanation, requirementIds: attributed });
  const review = readExactDataRecord(value, { required: ['kind', 'artifactId', 'intendedUse', 'requirements', 'program'] });
  const criteria = review ? requirements(review.requirements) : null;
  if (review?.kind === 'intermediate-review' && id(review.artifactId) && text(review.intendedUse) && criteria && text(review.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters))
    return Object.freeze({ kind: 'intermediate-review', artifactId: review.artifactId, intendedUse: review.intendedUse, requirements: criteria, program: review.program });
  const compose = readExactDataRecord(value, { required: ['kind', 'artifactId', 'useId'] });
  return compose?.kind === 'intermediate-compose' && id(compose.artifactId) && id(compose.useId) ? Object.freeze({ kind: 'intermediate-compose', artifactId: compose.artifactId, useId: compose.useId }) : null;
}
export function parseGeneralImageIntermediateGenerateRequest(value: unknown): GeneralImageIntermediateGenerateRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'source', 'mask', 'synthesisRegionId', 'prompt'] });
  const source = v ? parseGeneralImageAsset(v.source) : null, mask = v?.mask === null ? null : parseGeneralImageAsset(v?.mask);
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !integer(v.intentEpoch) || !source || source.role !== 'source' || source.width * source.height > MAX_PIXELS
    || v.mask !== null && (!mask || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height) || !id(v.synthesisRegionId) || !text(v.prompt)) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, source: Object.freeze(source), mask: mask ? Object.freeze(mask) : null, synthesisRegionId: v.synthesisRegionId, prompt: v.prompt });
}
export function parseGeneralImageIntermediateReviewRequest(value: unknown): GeneralImageIntermediateReviewRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'artifactId', 'intendedUse', 'requirements', 'program'] });
  const criteria = v ? requirements(v.requirements) : null;
  return v?.version === SCHEMA && id(v.taskId) && integer(v.intentEpoch) && id(v.artifactId) && text(v.intendedUse) && criteria && text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters)
    ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, artifactId: v.artifactId, intendedUse: v.intendedUse, requirements: criteria, program: v.program }) : null;
}
export function parseGeneralImageIntermediateComposeRequest(value: unknown): GeneralImageIntermediateComposeRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'artifactId', 'useId'], optional: ['compositeOutputVersion'] });
  return v?.version === SCHEMA && id(v.taskId) && integer(v.intentEpoch) && id(v.artifactId) && id(v.useId) && (v.compositeOutputVersion === undefined || v.compositeOutputVersion === GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA)
    ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, artifactId: v.artifactId, useId: v.useId, ...(v.compositeOutputVersion === GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA ? { compositeOutputVersion: GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA } : {}) }) : null;
}
export function parseGeneralImageIntermediateTaskAccounting(value: unknown): GeneralImageIntermediateTaskAccounting | null {
  const v = readExactDataRecord(value, { required: ['imageReservedMicros', 'modelReservedMicros', 'imageCalls', 'modelCalls', 'experiments', 'heldModelMicros', 'heldModelCalls'] });
  if (!v || !integer(v.imageReservedMicros, 100_000_000) || !integer(v.modelReservedMicros, 100_000_000) || !bit(v.imageCalls) || !bit(v.modelCalls) || !bit(v.experiments)
    || !integer(v.heldModelMicros, 100_000_000) || (v.heldModelCalls !== 0 && v.heldModelCalls !== 1 && v.heldModelCalls !== 2)
    || (v.imageCalls === 0) !== (v.imageReservedMicros === 0) || (v.modelCalls === 0) !== (v.modelReservedMicros === 0) || (v.heldModelCalls === 0) !== (v.heldModelMicros === 0)
    || v.modelReservedMicros + v.heldModelMicros > 100_000_000) return null;
  return Object.freeze({ imageReservedMicros: v.imageReservedMicros, modelReservedMicros: v.modelReservedMicros, imageCalls: v.imageCalls, modelCalls: v.modelCalls, experiments: v.experiments, heldModelMicros: v.heldModelMicros, heldModelCalls: v.heldModelCalls });
}
export function parseGeneralImageIntermediateGenerateResult(value: unknown): GeneralImageIntermediateGenerateResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'state', 'accounting', 'artifact', 'preview', 'chargedMicros', 'costStatus'] });
  const state = v ? parseGeneralImageIntermediateTaskSummary(v.state) : null, accounting = v ? parseGeneralImageIntermediateTaskAccounting(v.accounting) : null;
  const artifact = v ? parseGeneralImageIntermediateArtifact(v.artifact) : null;
  const preview = v ? readExactDataRecord(v.preview, { required: ['assetId', 'role', 'dataUrl', 'width', 'height'] }) : null;
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !integer(v.intentEpoch) || !state || state.taskId !== v.taskId || state.intentEpoch !== v.intentEpoch || state.stage !== 'ready'
    || !accounting || accounting.imageCalls !== 1 || accounting.modelCalls !== 0 || accounting.experiments !== 0 || !artifact || artifact.taskId !== v.taskId || artifact.intentEpoch !== v.intentEpoch
    || artifact.artifactId !== state.artifactId || artifact.width !== state.width || artifact.height !== state.height || !preview || preview.assetId !== artifact.artifactId || preview.role !== 'reference'
    || !integer(preview.width, 512, 1) || !integer(preview.height, 512, 1) || typeof preview.dataUrl !== 'string' || preview.dataUrl.length > 1_500_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.dataUrl)
    || !integer(v.chargedMicros, accounting.imageReservedMicros) || (v.costStatus !== 'upper-bound' && v.costStatus !== 'reported')) return null;
  const scale = Math.min(1, 512 / Math.max(artifact.width, artifact.height));
  if (preview.width !== Math.max(1, Math.round(artifact.width * scale)) || preview.height !== Math.max(1, Math.round(artifact.height * scale))) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, state, accounting, artifact,
    preview: Object.freeze({ assetId: artifact.artifactId, role: 'reference', dataUrl: preview.dataUrl, width: preview.width, height: preview.height }), chargedMicros: v.chargedMicros, costStatus: v.costStatus });
}
export function parseGeneralImageIntermediateReviewResult(value: unknown): GeneralImageIntermediateReviewResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'state', 'accounting', 'artifactId', 'useId', 'verdict', 'summary', 'receipt'] });
  const state = v ? parseGeneralImageIntermediateTaskSummary(v.state) : null, accounting = v ? parseGeneralImageIntermediateTaskAccounting(v.accounting) : null;
  const receipt = v ? parseGeneralImageModelReceipt(v.receipt) : null;
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !integer(v.intentEpoch) || !id(v.artifactId) || !(v.useId === null || id(v.useId)) || !text(v.summary, 1000)
    || (v.verdict !== 'usable' && v.verdict !== 'unusable' && v.verdict !== 'uncertain') || !state || state.taskId !== v.taskId || state.intentEpoch !== v.intentEpoch
    || state.artifactId !== v.artifactId || state.useId !== v.useId || (v.verdict === 'usable' ? state.stage !== 'usable' || v.useId === null : state.stage !== 'rejected' || v.useId !== null)
    || !accounting || accounting.imageCalls !== 1 || accounting.modelCalls !== 1 || accounting.experiments !== 0 || !receipt || receipt.taskId !== v.taskId || receipt.intentEpoch !== v.intentEpoch
    || receipt.route !== 'expert-critic' || receipt.reservedMicros > accounting.modelReservedMicros) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, state, accounting, artifactId: v.artifactId, useId: v.useId, verdict: v.verdict, summary: v.summary, receipt });
}
export function parseGeneralImageIntermediateComposeResult(value: unknown): GeneralImageIntermediateComposeResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'state', 'accounting', 'kind', 'pixels', 'summary', 'measurements', 'lineage', 'requiresIndependentFinalReview'], optional: ['workingOutput'] });
  const state = v ? parseGeneralImageIntermediateTaskSummary(v.state) : null, accounting = v ? parseGeneralImageIntermediateTaskAccounting(v.accounting) : null;
  const pixels = v ? parseGeneralImagePixels(v.pixels) : null, lineage = v ? parseGeneralImageIntermediateFinalReceipt(v.lineage) : null;
  const workingOutput = v?.workingOutput === undefined ? null : parseGeneralImageWorkingOutputProof(v.workingOutput);
  const report = v ? parseGeneralImageProgramReport({ summary: v.summary, measurements: v.measurements }) : null;
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !integer(v.intentEpoch) || v.kind !== 'intermediate-final' || v.requiresIndependentFinalReview !== true
    || !state || state.taskId !== v.taskId || state.intentEpoch !== v.intentEpoch || state.stage !== 'consumed' || !accounting || accounting.imageCalls !== 1 || accounting.modelCalls !== 1 || accounting.experiments !== 1
    || !pixels || pixels.width !== state.width || pixels.height !== state.height || !lineage || lineage.artifactId !== state.artifactId || lineage.imageReservationMicros !== accounting.imageReservedMicros || !report) return null;
  if (v.workingOutput !== undefined && (!workingOutput || workingOutput.kind !== 'image-derived-composition' || workingOutput.taskId !== v.taskId || workingOutput.intentEpoch !== v.intentEpoch || workingOutput.width !== pixels.width || workingOutput.height !== pixels.height || workingOutput.candidatePixelDigest !== lineage.finalPixelDigest || workingOutput.effectiveMaskSha256 !== workingOutput.protectionMaskSha256 || workingOutput.effectiveMaskSha256 !== null && workingOutput.effectiveMaskSha256 !== lineage.finalSupportSha256)) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, state, accounting, kind: 'intermediate-final', ...(workingOutput ? { workingOutput } : {}), pixels: Object.freeze(pixels), ...report, lineage, requiresIndependentFinalReview: true });
}
