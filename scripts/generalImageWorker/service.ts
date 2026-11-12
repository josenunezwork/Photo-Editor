// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Contracts and request helpers — worker interfaces and bounded input helpers
// 2. Service state and lifecycle — task ownership and operation preparation
// 3. HTTP request handling — authenticated routing and cleanup
// 4. Listener lifecycle — startup and shutdown
// Search for "── N." to jump. Readers that parse this file as text: none.

import { GeneralImageDeliveryGateCache, deliveryGateStatus, parseDeliveryGateOperation } from './deliveryGate';
import { ImageVariantsBatch, imageVariantsCapacity } from './imageVariants';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION, type GeneralImageImageVariantsCapability, type GeneralImageImageVariantSelectionBackend, type GeneralImageImageVariantsRevokeResult, type GeneralImageImageVariantReceipt } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantsRequest, parseGeneralImageImageVariantsSelectRequest, parseGeneralImageImageVariantsFinishRequest, parseGeneralImageImageVariantsRevokeRequest, parseGeneralImageImageVariantsRevokeResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { imageVariantsFitBounds } from '@/lib/automation/generalImage/imageVariantBounds';
import { bindVerifiedMaskCoveragePlanning } from './maskCoveragePlanning';
import { createOriginalReferenceHost, type OriginalReferenceCall, type OriginalReferenceHost } from './originalReferenceBinding';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, type GeneralImageOriginalReferenceCapability, type GeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceTypes';
import { parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { DiagnosticCandidateRegistry, diagnosticCandidateCapability, diagnosticCandidateContext, diagnosticCandidateTarget } from './diagnosticCandidate';
import { getDiagnosticOutputReadIdentity } from './workingInputRegistry';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { parseGeneralImageDiagnosticCandidateRequest, parseGeneralImageDiagnosticCandidateRetireRequest } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { DiagnosticMapBudget } from './diagnosticBudget';
import { DiagnosticRasterRegistry, diagnosticRasterCapability, diagnosticRasterOriginalContext } from './diagnosticRaster';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { parseGeneralImageDiagnosticRasterRequest, parseGeneralImageDiagnosticRasterRetireRequest } from '@/lib/automation/generalImage/diagnosticRasterProtocol';
import { GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA } from '@/lib/automation/generalImage/compositeOutputTypes';
import { INTERMEDIATE_RESOURCE_LIMITS, IntermediateResourceBudget } from './intermediateResourceBudget';
import { IntermediateArtifactTaskHost, type IntermediateTaskBudget } from './intermediateArtifactTaskHost';
import { ordinaryIntermediateReviewIdentity, type OrdinaryIntermediateReviewBackend } from './intermediateOrdinaryReviewAdapter';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA, GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION, GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS, type GeneralImageIntermediateTaskAdmission, type GeneralImageIntermediateTaskSummary, type GeneralImageIntermediateTaskCapability } from '@/lib/automation/generalImage/intermediateTaskTypes';
import { parseGeneralImageIntermediateGenerateRequest, parseGeneralImageIntermediateReviewRequest, parseGeneralImageIntermediateComposeRequest } from '@/lib/automation/generalImage/intermediateTaskProtocol';
import { bindGeneralImagePythonToolContext, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from '@/lib/automation/generalImage/currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { parseGeneralImageLocalRepairActivationRequest } from '@/lib/automation/generalImage/localRepairInputProtocol';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, parseGeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { generalImageQualityCoverage, validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { verifyWorkerQualityReview, verifyWorkerQualitySourcePreviews, getVerifiedContinuationReview, copyVerifiedContinuationReview } from './workingInputReview';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { parseGeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputProtocol';
import { nativeAdjustmentProposalAllowed } from './nativeAdjustmentPlanner';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseConsumeRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, type GeneralImageGenerativeReviewCapability } from '@/lib/automation/generalImage/featureCapabilities';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, type GeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import { WorkingInputRegistry, getWorkingInputAcceptedRasterIdentity, type WorkingInputReviewToken, type WorkingInputExecutionToken, type WorkingInputPythonReferenceToken } from './workingInputRegistry';
import { verifyWorkingImagePreservation } from './workingImagePreservation';
import { applyLocalDetailGuard } from './localDetailGuard';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA } from '@/lib/automation/generalImage/workingInputTypes';
import { parseGeneralImageWorkingActivationRequest } from '@/lib/automation/generalImage/workingInputProtocol';
import { bindPreparedReferenceAssets } from './preparedReferenceAssets';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION, type GeneralImageCollectionExecutionCapability } from '@/lib/automation/generalImage/collection/collectionExecuteTypes';
import { parseGeneralImageCollectionExecuteRequest } from '@/lib/automation/generalImage/collection/collectionExecuteProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, type GeneralImageCollectionReferenceCapability } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { parseGeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { parseGeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { observedGeneralImageModelCost as observedModelCost } from './modelObservedCost';
import { parseGeneralImageCollectionRepairProposeRequest, parseGeneralImageCollectionRepairExecuteRequest } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS, type GeneralImageCollectionRepairBackend } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { NativeReadiness } from './nativeReadiness';
import { GeneralImageChildCapacity } from './childCapacity';
import { GeneralImageCollectionBroker } from './collectionBroker';
import type { CollectionJournal } from './collectionJournal';
import { finiteChildContext } from './finiteChildContext';
import { GENERAL_IMAGE_COLLECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionTypes';
import { parseGeneralImageCollectionAdmission, parseGeneralImageCollectionResume, parseGeneralImageCollectionParentRequest, parseGeneralImageCollectionItemAdmission, parseGeneralImageCollectionContinue, parseGeneralImageCollectionItemResultRequest, parseGeneralImageCollectionRetireRequest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { parseGeneralImageCohortSelectionRequest } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import { GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, type GeneralImageCohortSelectionBackend } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { GeneralImageMethodRegionPreparations } from './methodRegionPreparation';
import { parseGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, type GeneralImageMethodPreparedReferenceCapability, type GeneralImageMethodRegionPreparationRequest, type GeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GeneralImageCohortBroker, type CohortJournal } from './cohortBroker';
import { cohortChildAllowance, parseGeneralImageCohortAdmission, parseGeneralImageCohortContinue, parseGeneralImageCohortItemAdmission, parseGeneralImageCohortStop } from '@/lib/automation/generalImage/cohortProtocol';
import { ImageServiceFailure } from './imageServiceFailure';
import { validImageMethodExecution, validMethodExecution } from './methodExecution';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Sam2CleanupUncertainError } from './sam2Runner';
import { GeneralImageTaskRegionRegistry, generalImageRegionRefusalReason, type GeneralImageTaskRegionCapacityReservation } from './taskRegionRegistry';
import { GeneralImageServiceScheduler, GeneralImageSchedulerBusyError } from './serviceScheduler';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_LIMITS, generalImageModelCallCap, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageModelTurnResult, type GeneralImageModelReceipt, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageImageServiceDescriptor, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImageProposalForRole, parseGeneralImageRegionRequest, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import type { GeneralImageRegionCapability, GeneralImageRegionOutcome, GeneralImageRegionRefusalReason, GeneralImageRegionResource, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, type Sam2Request, type Sam2Response, type Sam2Status } from '@/lib/segmentation/sam2Protocol';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response, type Sam31Status } from '@/lib/segmentation/sam31Protocol';

// ── 1. Contracts and request helpers ───────────────────────────────────────

export interface GeneralImageWorkerBackend extends Partial<GeneralImageImageVariantSelectionBackend>, Partial<GeneralImageCohortSelectionBackend>, Partial<GeneralImageCollectionRepairBackend>, Partial<OrdinaryIntermediateReviewBackend> {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageModelTurnResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  imageEditWithOriginalReference?(request:GeneralImageServiceRequest,signal:AbortSignal,reference:OriginalReferenceCall):Promise<GeneralImageServiceResult>;
}
export interface GeneralImageComputeRunner {
  qualifiedPythonTools?(): GeneralImageQualifiedPythonTools | null;
  available(): Promise<boolean>;
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  cancel(taskId: string): Promise<void>;
  drain?(): Promise<void>;
}
export interface Sam2WorkerRunner { snapshot?():Sam2Status; warmup?(signal:AbortSignal):Promise<void>; status(signal: AbortSignal): Promise<Sam2Status>; segment(request: Sam2Request, signal: AbortSignal): Promise<Sam2Response>; close(): Promise<void> }
export interface Sam31WorkerRunner { snapshot?():Sam31Status; warmup?(signal:AbortSignal):Promise<void>; status(signal: AbortSignal): Promise<Sam31Status>; segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>; close(): Promise<void> }
export interface GeneralImageWorkerServiceOptions {
  /** Trusted startup-only scratch allowance; the resource budget validates it and no request can override it. */
  readonly intermediateStageBytes?: number;
  readonly backend: GeneralImageWorkerBackend; readonly runner: GeneralImageComputeRunner; readonly sam2?: Sam2WorkerRunner; readonly sam31?: Sam31WorkerRunner; readonly origin?: string; readonly port?: number; readonly token?: string; readonly workerId?: string; readonly cohortJournal?: CohortJournal; readonly collectionJournal?:CollectionJournal }
export interface GeneralImageWorkerService { readonly pairUri: string; readonly token: string; listen(): Promise<void>; close(): Promise<void> }
const HOST = '127.0.0.1'; const PORT = 48732; const MAX_TASKS = 128; const MAX_PENDING = 32;
/** Retired task ids are remembered so an id is not admitted twice; the oldest are forgotten so the memory, not the worker's lifetime task count, is bounded. */
const MAX_TASK_TOMBSTONES = 4096;
interface CompositeReviewHold { readonly ceiling: number; readonly intentEpoch: number; outputId: string | null; candidatePixelDigest: string | null }
interface VariantRequestRecord { readonly taskId: string; readonly intentEpoch: number; readonly requestId: string; readonly controller: AbortController; readonly pending: Set<Promise<void>>; generationAttached: boolean; generationAdmitted: boolean; batch: ImageVariantsBatch | null; revoked: boolean; failedCleanup: boolean; drain: Promise<GeneralImageImageVariantsRevokeResult | null> | null; result: GeneralImageImageVariantsRevokeResult | null }
interface TaskGrant extends IntermediateTaskBudget { variants?: ImageVariantsBatch; variantRequests?: Map<string, VariantRequestRecord>; readonly originalReferenceAdmission?:GeneralImageOriginalReferenceAdmission; diagnosticCandidate?:DiagnosticCandidateRegistry; diagnosticCandidateThrough?:number; diagnosticCandidateEnded?:boolean; diagnosticCandidateBlocked?:boolean; diagnosticBudget?:DiagnosticMapBudget; diagnosticRasters?:DiagnosticRasterRegistry; diagnosticRetired?:boolean; diagnosticBlocked?:boolean; compositeNegotiated?: boolean; compositeReviewHold?: CompositeReviewHold; readonly intermediateAdmission?: GeneralImageIntermediateTaskAdmission; intermediateHost?: IntermediateArtifactTaskHost; intermediateAttempted?: boolean; intermediateRetirement?: Promise<void>; readonly expires: number; readonly maxCost: number; readonly identity: string; readonly maxModelCost: number; readonly modelPolicy: string; readonly sharing: boolean; readonly assets: GeneralImageModelRequest['assets']; readonly images: boolean; imageBlocked: boolean; readonly imageService: GeneralImageWorkerStatus['imageService']; calls: number; repairCalls: number; modelCost: number; experiments: number; imageCalls: number; regionCalls: number; reservedRegionCalls: number; cost: number; intentEpoch: number | null; revoked: boolean; readonly preparations: GeneralImageMethodRegionPreparations; regions: GeneralImageTaskRegionRegistry | null; working: WorkingInputRegistry | null; workingContext: GeneralImageModelRequest | null }
interface Operation { requestLocalCancellation?: boolean; diagnosticCandidateRevision?:number; diagnosticCandidate?:boolean; diagnosticRetirement?:boolean; diagnosticRaster?:boolean; taskId: string | null; collectionParentKey:string|null; collectionEpochKey:string|null; readonly controller: AbortController; readonly settled: Promise<void>; settle(): void; cleanup: Promise<void> | null; computeStarted: boolean }
function allowedOrigin(origin: string): boolean {
  try { const u = new URL(origin); return u.origin === origin && !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === HOST)); }
  catch { return false; }
}
function local(address: string | undefined): boolean { return address === HOST || address === '::1' || address === '::ffff:127.0.0.1'; }
function send(response: ServerResponse, status: number, value: unknown, origin?: string): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
  response.end(JSON.stringify(value));
}
async function readBody(request: IncomingMessage, maximum: number, signal: AbortSignal): Promise<unknown> {
  if (request.headers['content-type'] !== 'application/json') throw new Error('invalid-content-type');
  const declared = request.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new Error('body-too-large');
  const chunks: Buffer[] = []; let size = 0;
  const stop = () => request.destroy();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 10_000);
  try {
    for await (const part of request) {
      if (signal.aborted) throw new Error('cancelled');
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      size += chunk.length; if (size > maximum) throw new Error('body-too-large'); chunks.push(chunk);
    }
    if (signal.aborted) throw new Error('cancelled');
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
}

function regionAssets(assets: readonly GeneralImageAsset[]): readonly GeneralImageAsset[] | null {
  const source = assets.find(asset => asset.role === 'source');
  const masks = assets.filter(asset => asset.role === 'mask');
  return source && assets.filter(asset => asset.role === 'source').length === 1 && masks.length <= 1 ? [source, ...masks] : null;
}

/** The first pixel-bearing request pins the source and original protection asset. */
function taskRegions(grant: TaskGrant, taskId: string, assets: readonly GeneralImageAsset[]): GeneralImageTaskRegionRegistry | null {
  const admitted = regionAssets(assets);
  if (!admitted) return null;
  const declared = grant.assets.filter(asset => asset.role === 'source' || asset.role === 'mask');
  if (declared.length !== admitted.length || !admitted.every((asset, index) => {
    const expected = declared[index]!;
    return asset.id === expected.id && asset.name === expected.name && asset.role === expected.role && asset.width === expected.width && asset.height === expected.height;
  })) return null;
  if (grant.regions === null) {
    try { grant.regions = new GeneralImageTaskRegionRegistry(taskId, admitted); }
    catch { return null; }
  }
  return grant.regions.matchesAssets(admitted) ? grant.regions : null;
}

function requestsPreparedReference(value:unknown):boolean {
  if(!isExactDataRecord(value))return false;
  if(value.methodPreparedReference!==undefined||value.referencePreparation!==undefined)return true;
  const method=isExactDataRecord(value.method)?value.method:isExactDataRecord(value.loadedMethod)?value.loadedMethod:null;
  const manifest=isExactDataRecord(value.manifest)?value.manifest:null;
  const frozen=manifest&&isExactDataRecord(manifest.method)?manifest.method:null;
  return[method,frozen].some(candidate=>candidate&&isExactDataRecord(candidate.definition)&&candidate.definition.schema==='general-image-method-v4');
}

function requestsSupportSet(value:unknown):boolean {
  if(!isExactDataRecord(value))return false;
  if(value.methodSupportSet!==undefined)return true;
  const method=isExactDataRecord(value.method)?value.method:isExactDataRecord(value.loadedMethod)?value.loadedMethod:null;
  return!!method&&isExactDataRecord(method.definition)&&method.definition.schema==='general-image-method-v5';
}

function releaseCompositeReviewHold(grant: TaskGrant, hold=grant.compositeReviewHold): void {
  if(!hold||grant.compositeReviewHold!==hold)return;
  grant.compositeReviewHold=undefined;grant.heldModelCalls--;grant.heldModelMicros-=hold.ceiling;
}
function advanceIntent(grant: TaskGrant, epoch: number): boolean {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || (grant.intentEpoch !== null && epoch < grant.intentEpoch)) return false;
  if (!grant.preparations.useIntentEpoch(epoch)) return false;
  if (grant.intentEpoch !== null && grant.intentEpoch !== epoch) { grant.variants?.finish(); grant.variants=undefined; grant.diagnosticCandidate?.retire();grant.diagnosticCandidate=undefined;grant.diagnosticCandidateThrough=-1;grant.diagnosticCandidateEnded=false;grant.diagnosticCandidateBlocked=false;grant.diagnosticRasters?.retire();grant.diagnosticRasters=undefined;grant.diagnosticBudget?.retire();grant.diagnosticBudget=undefined;grant.diagnosticRetired=false;grant.diagnosticBlocked=false;releaseCompositeReviewHold(grant); if (grant.intermediateAdmission) grant.intermediateAttempted = true; if (grant.intermediateHost) { grant.intermediateRetirement = grant.intermediateHost.retire(); void grant.intermediateRetirement.catch(() => undefined); } grant.working?.revoke(); grant.working = null; grant.workingContext = null; }
  grant.intentEpoch = epoch;
  return grant.regions === null || grant.regions.useIntentEpoch(epoch);
}

function sourceDigest(asset: Pick<GeneralImageAsset,'width'|'height'|'rgbaBase64'>): string | null {
  const rgba = decodeGeneralImagePixels(asset);
  return rgba ? createHash('sha256').update(rgba).digest('hex') : null;
}

function enforceEffectiveMask(outcome: GeneralImageExperimentOutcome, source: GeneralImageAsset, mask: GeneralImageAsset): GeneralImageExperimentOutcome | null {
  if (outcome.kind !== 'candidate') return outcome;
  if (outcome.pixels.width!==source.width || outcome.pixels.height!==source.height) return null;
  const before = decodeGeneralImagePixels(source); const candidate = decodeGeneralImagePixels(outcome.pixels); const support = decodeGeneralImagePixels(mask);
  if (!before || !candidate || !support || before.length !== candidate.length || before.length !== support.length) return null;
  const clamped = candidate.slice();
  for (let offset = 0; offset < clamped.length; offset += 4) { if (support[offset + 3] === 0) clamped.set(before.subarray(offset, offset + 4), offset); clamped[offset + 3] = before[offset + 3]!; }
  const pixels = encodeGeneralImagePixels(source.width, source.height, clamped);
  return pixels ? { ...outcome, pixels } : null;
}

function sam2Capabilities(status: Sam2Status | null): readonly GeneralImageRegionCapability[] {
  return status?.state === 'ready' ? [{ modelId: status.modelId, checkpointSha256: status.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] : [];
}
function sam31Capabilities(status: Sam31Status | null): readonly GeneralImageRegionCapability[] {
  return status?.state === 'ready' ? [{ modelId: status.modelId, checkpointSha256: status.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }] : [];
}

// ── 2. Service state and lifecycle ──────────────────────────────────────────

/** Pairing grants access to this local broker; each task has independently spent, non-renewable limits. */
export function createGeneralImageWorkerService(options: GeneralImageWorkerServiceOptions): GeneralImageWorkerService {
  const deliveryGateCache = options.sam31 ? new GeneralImageDeliveryGateCache({ segmenter: options.sam31 }) : null;
  const port = options.port ?? PORT; const origin = options.origin ?? 'http://127.0.0.1:5173'; const token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token) || !allowedOrigin(origin) || !Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid local worker pairing configuration.');
  const taskRetirementIdentities=new WeakMap<TaskGrant,object>();
  const diagnosticRetirementAcks=new Map<string,{identity:object;revoked:boolean;intentEpoch:number;sourceDigest:string;drain:Promise<void>}>();
  const grants = new Map<string, TaskGrant>(); const revokedUnknown = new Set<string>(); const ordinaryTaskIds=new Set<string>();
  /** Adds an id, first forgetting the oldest remembered id that no live grant still uses. */
  const rememberTaskId = (ids: Set<string>, id: string) => {
    if (ids.size >= MAX_TASK_TOMBSTONES && !ids.has(id)) for (const old of ids) if (!grants.has(old)) { ids.delete(old); break; }
    ids.add(id);
  };
  const operations = new Set<Operation>(); const scheduler = new GeneralImageServiceScheduler(); const intermediateResources=new IntermediateResourceBudget({...INTERMEDIATE_RESOURCE_LIMITS,stageBytesService:options.intermediateStageBytes===undefined?INTERMEDIATE_RESOURCE_LIMITS.stageBytesService:options.intermediateStageBytes});
  let statusControls = 0; let cancelControls = 0; let pending = 0; let closing = false; let fixedPolicy: string | null = null;
  const capacity=new GeneralImageChildCapacity();
  const cohort = options.cohortJournal ? new GeneralImageCohortBroker(options.cohortJournal,capacity,true) : null;
  const collection=options.collectionJournal ? new GeneralImageCollectionBroker(options.collectionJournal,capacity) : null;
  const nativeRunners=[options.sam2,options.sam31].flatMap(runner=>runner?.warmup?[{warmup:(signal:AbortSignal)=>runner.warmup!(signal),close:()=>runner.close()}]:[]);
  const nativeReadiness=new NativeReadiness({runners:nativeRunners,withNativePermit:async(operation,signal)=>{const release=await scheduler.acquireNative(signal);try{return await operation();}finally{release();}}});
  const finiteChild=(taskId:string)=>finiteChildContext(taskId,cohort,collection);
  const idleRetirements=new Set<string>();
  const backgroundRetirements=new Set<Promise<void>>();
  let journalCleanupError:unknown;
  const quarantine=()=>{closing=true;for(const operation of operations)operation.controller.abort();};
  const sampleSelectionReady=(status:GeneralImageWorkerStatus):boolean=>{
    const policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
    return!!collection&&collection.ready&&typeof options.backend.selectRepresentative==='function'&&status.providerReady&&!!policy&&status.provider===policy.plannerProvider&&status.model===policy.routine.model&&(fixedPolicy===null||fixedPolicy===JSON.stringify(policy))&&status.collectionSelection?.version===GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA&&status.collectionSelection.ready;
  };
  const continuationReviewAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof WorkingInputRegistry.prototype.prepareReview==='function'&&typeof getVerifiedContinuationReview==='function'&&typeof copyVerifiedContinuationReview==='function';
  const qualityEvidenceAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof verifyWorkerQualityReview==='function'&&typeof verifyWorkerQualitySourcePreviews==='function';
  const repairInputAvailable=():boolean=>typeof options.backend.propose==='function'&&typeof options.backend.imageEdit==='function'&&typeof WorkingInputRegistry.prototype.settleReviewOutcome==='function'&&typeof WorkingInputRegistry.prototype.abandonReview==='function'&&typeof WorkingInputRegistry.prototype.activateRepair==='function'&&typeof WorkingInputRegistry.prototype.consumeRepair==='function';
  const currentRegionInputAvailable=():boolean=>continuationReviewAvailable()&&typeof options.runner.experiment==='function'&&typeof WorkingInputRegistry.prototype.resolveCurrentRegionInput==='function'&&typeof WorkingInputRegistry.prototype.consumeCurrentRegion==='function'&&(typeof options.sam2?.segment==='function'||typeof options.sam31?.segment==='function');
  const localRepairInputAvailable=():boolean=>continuationReviewAvailable()&&typeof options.runner.experiment==='function'&&typeof WorkingInputRegistry.prototype.activateLocalRepair==='function'&&typeof WorkingInputRegistry.prototype.consumeLocalRepair==='function';
  const nativeAdjustmentAvailable=():boolean=>typeof WorkingInputRegistry.prototype.attestNativeBase==='function'&&typeof WorkingInputRegistry.prototype.consumeNativeBase==='function';
  const generativeReviewCapability=(status:GeneralImageWorkerStatus):GeneralImageGenerativeReviewCapability=>{
    const policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
    return{version:GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA,executionRevision:GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION,ready:typeof options.backend.propose==='function'&&status.providerReady&&!!policy&&status.provider===policy.plannerProvider&&status.model===policy.routine.model};
  };
  const variantsCapability=(status:GeneralImageWorkerStatus):GeneralImageImageVariantsCapability=>({ version:GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,executionRevision:GENERAL_IMAGE_IMAGE_VARIANTS_REVISION,ready:status.providerReady&&status.imageService!==null&&!!parseGeneralImageModelRoutingPolicy(status.modelRouting)&&typeof options.backend.selectImageVariant==='function'&&typeof options.backend.imageEdit==='function'&&qualityEvidenceAvailable()&&continuationReviewAvailable()&&typeof WorkingInputRegistry.prototype.variantEligibility==='function',maxVariants:3,selection:GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION,revocation:GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION });
  const variantsScopeNegotiable=(grant:TaskGrant):boolean=>grant.images&&grant.sharing&&!grant.intermediateAdmission&&!grant.assets.some(asset=>asset.role==='reference')&&!!grant.workingContext&&!grant.workingContext.loadedMethod&&!grant.workingContext.planRequired&&!grant.workingContext.criteriaRevision&&!grant.workingContext.browserCompositionEvidence&&!grant.workingContext.requirements.some(requirement=>requirement.proof&&requirement.proof.kind!=='visual')&&typeof options.backend.selectImageVariant==='function'&&typeof options.backend.imageEdit==='function';
  const intermediateCapability = (status: GeneralImageWorkerStatus, runtimeReady: boolean): GeneralImageIntermediateTaskCapability => {
    const policy = parseGeneralImageModelRoutingPolicy(status.modelRouting);
    const identity = policy && status.imageService ? ordinaryIntermediateReviewIdentity(policy, status.imageService) : null;
    const runtime = options.runner.qualifiedPythonTools?.()?.imageId;
    return { version: GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA, executionRevision: GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION,
      ready: !!identity && runtimeReady && !!runtime && /^sha256:[a-f0-9]{64}$/.test(runtime) && status.providerReady
        && typeof options.backend.reviewIntermediate === 'function' && generativeReviewCapability(status).ready,
      maxSourcePixels: GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS,
      reviewerModel: policy?.['expert-critic'].model ?? 'unavailable', reviewCeilingMicros: policy?.['expert-critic'].maxCostMicrosPerCall ?? 1 };
  };
  const intermediateSummary = (grant: TaskGrant, taskId: string): GeneralImageIntermediateTaskSummary | undefined => {
    if (!grant.intermediateAdmission) return undefined;
    const retained = grant.intermediateHost?.summary();
    if (retained?.intentEpoch === grant.intentEpoch) return retained;
    const source = grant.assets.find(asset => asset.role === 'source');
    if (!source || grant.intentEpoch === null) return undefined;
    const available = !grant.intermediateAttempted;
    const policy = parseGeneralImageModelRoutingPolicy(JSON.parse(grant.modelPolicy));
    if (available && (!policy || grant.imageBlocked || grant.imageCalls>=GENERAL_IMAGE_LIMITS.maxExperiments || !grant.imageService || grant.cost+grant.imageService.maxCostMicrosPerCall>grant.maxCost || grant.calls+grant.heldModelCalls+2>generalImageModelCallCap(grant.maxModelCalls) || grant.modelCost+grant.heldModelMicros+2*policy['expert-critic'].maxCostMicrosPerCall>grant.maxModelCost)) return undefined;
    return { version: GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA, taskId, intentEpoch: grant.intentEpoch, stage: available ? 'available' : 'retired',
      artifactId: null, useId: null, width: source.width, height: source.height,
      remainingGenerations: available ? 1 : 0, remainingReviews: available ? 1 : 0, remainingConsumptions: available ? 1 : 0,
      detail: available ? 'Private auxiliary computation is available.' : 'The private intermediate lifecycle has ended.' };
  };
  const referenceCapability=():GeneralImageCollectionReferenceCapability=>({version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:!!collection&&collection.ready&&typeof collection.beginReferenceRegistration==='function'&&typeof collection.registerReference==='function'&&typeof collection.childAssets==='function'});
  const collectionExecutionCapability=(runtimeReady:boolean):GeneralImageCollectionExecutionCapability=>({version:GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION,ready:runtimeReady&&!!collection&&collection.ready&&typeof collection.deriveExperiment==='function',supportedSchemas:collection?.compactExecutionSchemas??['general-image-method-v1']});
  const retireGrant = (grant: TaskGrant): void => { grant.revoked = true;grant.variants?.revoke();grant.variants=undefined;for(const record of grant.variantRequests?.values()??[])record.controller.abort();grant.diagnosticCandidateEnded=true;grant.diagnosticCandidate?.retire();grant.diagnosticBudget?.retire();grant.diagnosticRasters?.retire();grant.diagnosticRetired=true;releaseCompositeReviewHold(grant); if (grant.intermediateHost && !grant.intermediateRetirement) { grant.intermediateRetirement = grant.intermediateHost.retire(); void grant.intermediateRetirement.catch(error => { journalCleanupError ??= error; quarantine(); }); } grant.regions = null; grant.preparations.revoke(); grant.working?.revoke(); grant.working=null; grant.workingContext=null; };
  /** The fixed-size grant map is swept even while its task is idle, so expired pixel pins cannot linger. */
  const sweepExpired = (): void => { const now = Date.now(); for (const [id, grant] of grants) if (!grant.revoked && grant.expires <= now) { retireGrant(grant); const child = finiteChild(id); if (child) child.finish(); for (const operation of operations) if (operation.taskId === id) operation.controller.abort(); idleRetirements.add(id);trackRetirement(id); } };
  const expirySweep = setInterval(sweepExpired, Math.min(30_000, GENERAL_IMAGE_LIMITS.taskTimeoutMs));
  expirySweep.unref();
  const cleanup = (operation: Operation): Promise<void> => {
    if (!operation.cleanup) operation.cleanup = (async () => {
      const grant = operation.taskId ? grants.get(operation.taskId) : null;
      if (grant?.intermediateHost && operation.controller.signal.aborted && (!(operation.diagnosticRetirement || operation.requestLocalCancellation) || grant.revoked)) {
        grant.intermediateRetirement ??= grant.intermediateHost.retire();
        await grant.intermediateRetirement;grant.working?.revoke();releaseCompositeReviewHold(grant);
      }
      if (operation.computeStarted && operation.taskId) await options.runner.cancel(operation.taskId);
    })();
    return operation.cleanup;
  };
  const settleOperation = async (operation: Operation): Promise<void> => {
    const [cleaned] = await Promise.allSettled([cleanup(operation), operation.settled]);
    if (cleaned?.status === 'rejected') throw cleaned.reason;
  };
  const cancel = async (id: string): Promise<void> => {
    const grant=grants.get(id),previous=diagnosticRetirementAcks.get(id);
    if(previous&&(!grant||taskRetirementIdentities.get(grant)===previous.identity)){await previous.drain;return;}
    let identity=grant?taskRetirementIdentities.get(grant):undefined;
    if(grant&&!identity){identity=Object.freeze({});taskRetirementIdentities.set(grant,identity);}
    const epoch=grant?.intentEpoch;
    const pinnedSource=grant?.regions?.sourceAsset();
    const pinnedDigest=grant?.diagnosticRasters?.sourceDigest??(pinnedSource?sourceDigest(pinnedSource):grant?.intermediateAdmission?.sourceSha256);
    const drain=(async()=>{
      const child = finiteChild(id); if (child) child.finish();
      if (grant) {retireGrant(grant);idleRetirements.add(id);}
      else if(!cohort?.hasTask(id)&&!collection?.hasTask(id)&&!ordinaryTaskIds.has(id)) rememberTaskId(revokedUnknown, id);
      const matching = [...operations].filter(operation => operation.taskId === id);
      for (const operation of matching) operation.controller.abort();
      const results = await Promise.allSettled(matching.map(settleOperation));
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      if (grant?.intermediateRetirement) await grant.intermediateRetirement;
      await flushRetired(id);
    })();
    // Only an actual grant's owned drain can establish a terminal acknowledgment.
    if(grant&&identity&&epoch!==null&&epoch!==undefined&&pinnedDigest&&diagnosticRetirementAcks.size<MAX_TASKS)diagnosticRetirementAcks.set(id,{identity,revoked:grant.revoked,intentEpoch:epoch,sourceDigest:pinnedDigest,drain});
    await drain;
  };
  const acknowledgeDiagnosticRetirement=async(taskId:string,intentEpoch:number,source:string):Promise<boolean>=>{
    const record=diagnosticRetirementAcks.get(taskId);
    if(!record||record.intentEpoch!==intentEpoch||record.sourceDigest!==source||!record.revoked)return false;
    try{await record.drain;}catch{return false;}
    return diagnosticRetirementAcks.get(taskId)===record&&record.revoked&&(!grants.has(taskId)||taskRetirementIdentities.get(grants.get(taskId)!)===record.identity);
  };
  const flushRetired=async(id:string,settling?:Operation):Promise<void>=>{
    const grant=grants.get(id),child=finiteChild(id);
    if(grant&&(grant.revoked||child?.kind==='cohort'&&child.terminal))idleRetirements.add(id);
    if(!idleRetirements.has(id)||!scheduler.isTaskIdle(id)||[...operations].some(operation=>operation.taskId===id&&operation!==settling))return;
    if(grant){retireGrant(grant);if(grant.intermediateRetirement)await grant.intermediateRetirement;grants.delete(id);}cohort?.retireCapacity(id);idleRetirements.delete(id);
    if(collection?.hasTask(id))await collection.retireTask(id,new AbortController().signal);
  };
  const trackRetirement=(id:string):void=>{
    const pending=flushRetired(id).catch(error=>{journalCleanupError??=error;quarantine();});
    backgroundRetirements.add(pending);void pending.finally(()=>backgroundRetirements.delete(pending));
  };
  const pinPolicy = (policy: GeneralImageModelRoutingPolicy): boolean => {
    const identity = JSON.stringify(policy);
    if (fixedPolicy !== null && fixedPolicy !== identity) return false;
    fixedPolicy = identity; scheduler.setModelLimit(policy.maxConcurrentModelCalls);
    return true;
  };
  const originalReferenceCapability=(status:GeneralImageWorkerStatus):GeneralImageOriginalReferenceCapability|null=>{
    const capability=parseGeneralImageOriginalReferenceCapability(status.originalReference);
    return capability&&status.imageService&&capability.executionRevision===status.imageService.executionRevision?{...capability,ready:capability.ready&&status.providerReady&&typeof options.backend.imageEditWithOriginalReference==='function'}:null;
  };
  const routingPolicy = async (signal: AbortSignal): Promise<Readonly<{ policy: GeneralImageModelRoutingPolicy; imageService: GeneralImageWorkerStatus['imageService']; originalReference:GeneralImageOriginalReferenceCapability|null }> | null> => {
    const status = await options.backend.status(signal);
    const policy = parseGeneralImageModelRoutingPolicy(status.modelRouting);
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!status.providerReady) throw new GeneralImageModelTurnError('model-provider-unavailable');
    if (!policy || status.provider !== policy.plannerProvider || status.model !== policy.routine.model) return null;
    const imageService = status.imageService === null ? null : parseGeneralImageImageServiceDescriptor(status.imageService);
    if (status.imageService !== null && imageService === null) return null;
    return pinPolicy(policy) ? { policy, imageService, originalReference:originalReferenceCapability(status) } : null;
  };
  const bindReceipt = (raw: unknown, request: Pick<GeneralImageModelRequest,'taskId'|'intentEpoch'|'routing'>, policy: GeneralImageModelRoutingPolicy, ceiling: number): GeneralImageModelReceipt | null => {
    const receipt = parseGeneralImageModelReceipt(raw);
    const expected = policy[request.routing.route].model;
    if (!receipt || receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.policyId !== policy.policyId || receipt.route !== request.routing.route || receipt.model !== expected || receipt.reservedMicros > ceiling) return null;
    if (receipt.usage === null && receipt.reservedMicros !== ceiling) return null;
    if (receipt.usage && (receipt.usage.inputTokens > policy.maxInputTokens || receipt.usage.outputTokens > policy.maxOutputTokens)) return null;
    return receipt;
  };
  const liveGrant = (id: string): TaskGrant | null => {
    const grant = grants.get(id);
    if (!grant || grant.revoked) return null;
    if (grant.expires <= Date.now()) { retireGrant(grant); return null; }
    return grant;
  };
  /** Optional CURRENT provenance never changes legacy ORIGINAL result admission. */
  const outputRegistry = async (grant: TaskGrant, taskId: string, source: GeneralImageAsset, mask: GeneralImageAsset | null): Promise<WorkingInputRegistry | null> => {
    if (source.id!=='source' || mask?.id===source.id || !ordinaryTaskIds.has(taskId) || (!grant.images&&!nativeAdjustmentAvailable()) || !grant.sharing || !grant.workingContext || grant.assets.some(asset => asset.role === 'reference') || liveGrant(taskId) !== grant) return null;
    if (!grant.working) grant.working = new WorkingInputRegistry({ ...(grant.intermediateAdmission?{compositeOwner:grant}:{}), maxModelCalls: generalImageModelCallCap(grant.maxModelCalls), taskId, source, mask, imageService: grant.imageService, policy: JSON.parse(grant.modelPolicy) as GeneralImageModelRoutingPolicy, expiresAt: grant.expires, isCurrent: epoch => !closing && liveGrant(taskId) === grant && grant.intentEpoch === epoch });
    const registry = grant.working;
    return await registry.useContext(grant.workingContext) && liveGrant(taskId) === grant && grant.working === registry ? registry : null;
  };
  const region = async (request: NonNullable<ReturnType<typeof parseGeneralImageRegionRequest>>, grant: TaskGrant, signal: AbortSignal, strictCensus = false, capacity?: GeneralImageTaskRegionCapacityReservation, maxNativeInstances = 4, reservedOperation = false, refusal?: { reason?: GeneralImageRegionRefusalReason }): Promise<GeneralImageRegionResult | null> => {
    if (grant.intermediateAdmission&&request.currentRegionInput || signal.aborted || grant.revoked || grant.regionCalls + (reservedOperation ? 0 : grant.reservedRegionCalls) >= 8) return null;
    const registry = taskRegions(grant, request.taskId, request.assets);
    if (!registry || !advanceIntent(grant, request.intentEpoch)) return null;
    if(request.currentRegionInput&&!await options.runner.available())return null;
    const currentInput=request.currentRegionInput&&grant.working&&ordinaryTaskIds.has(request.taskId)&&currentRegionInputAvailable()?await grant.working.resolveCurrentRegionInput(request.currentRegionInput,request.taskId,request.intentEpoch,signal):null;
    if(request.currentRegionInput&&!currentInput||signal.aborted||liveGrant(request.taskId)!==grant||grant.intentEpoch!==request.intentEpoch)return null;
    const witness=currentInput?.witness;
    grant.regionCalls += 1;
    const refused = (error: unknown): null => { const reason = generalImageRegionRefusalReason(error); if (refusal && reason) refusal.reason = reason; return null; };
    const evicted = (): Pick<GeneralImageRegionResult, 'evictedRegionIds'> => { const ids = registry.lastEvictedRegionIds(); return ids.length ? { evictedRegionIds: ids } : {}; };
    if (request.operation.kind === 'derive') {
      try { const regions = [registry.derive(request.operation,capacity,witness)]; return { regions, outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false }, ...evicted() }; }
      catch (error) { return refused(error); }
    }
    const parent = request.operation.kind === 'refine' ? registry.reference(request.operation.regionId,witness) : null;
    const modelId = request.operation.kind === 'segment' ? request.operation.modelId : parent?.modelId;
    if (request.operation.kind === 'refine' && !parent && refusal) refusal.reason = 'unknown-region';
    if (!modelId || (request.operation.kind === 'refine' && (!parent || !registry.reserveRefine(request.operation.regionId,witness)))) return null;
    // A reserved refinement pins its parent against eviction until this dispatch settles.
    const pinned = request.operation.kind === 'refine' ? request.operation.regionId : null;
    try {
      if (request.operation.kind === 'refine' && request.operation.prompt.kind !== 'geometric') return null;
      if(witness){
        const status=modelId===SAM2_MODEL_ID?await options.sam2?.status(signal):modelId===SAM31_MODEL_ID?await options.sam31?.status(signal):null;
        const expectedCheckpoint=modelId===SAM2_MODEL_ID?SAM2_CHECKPOINT_SHA256:SAM31_CHECKPOINT_SHA256;
        if(!status||status.state!=='ready'||status.modelId!==modelId||status.checkpointSha256!==expectedCheckpoint||signal.aborted||!getWorkingInputAcceptedRasterIdentity(witness))return null;
      }
      const source = currentInput?.source??registry.sourceAsset(); const sourceSha256 = sourceDigest(source);
      if (!sourceSha256) return null;
      const prompt = request.operation.prompt;
      const input = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 };
      let resources: GeneralImageRegionResource[]; let outcome: GeneralImageRegionOutcome;
      if (modelId === SAM2_MODEL_ID && options.sam2 && prompt.kind === 'geometric') {
        const response = await options.sam2.segment({ version: SAM2_VERSION, requestId: `region_${grant.regionCalls}`, source: input, prompts: { foreground: prompt.foreground, background: prompt.background, box: prompt.box } }, signal);
        if (response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height || response.modelId !== SAM2_MODEL_ID || response.checkpointSha256 !== SAM2_CHECKPOINT_SHA256) return null;
        resources = response.masks.map((mask, index) => ({ id: `region_${grant.regionCalls}_${index + 1}`, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: source.id, sourceSha256, maskSha256: createHash('sha256').update(Buffer.from(mask.alpha8Base64, 'base64')).digest('hex'), width: source.width, height: source.height, provenance: 'model', modelId: response.modelId, checkpointSha256: response.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: source.width, height: source.height }, coverage: 1, score: mask.confidence, scoreKind: 'predicted-iou', parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, alpha8Base64: mask.alpha8Base64 }));
        outcome = { kind: 'alternatives', matchedCount: resources.length, returnedCount: resources.length, hasMore: false };
      } else if (modelId === SAM31_MODEL_ID && options.sam31 && !(prompt.kind === 'text' && prompt.exemplarBox !== null)) {
        const response = await options.sam31.segment(prompt.kind === 'geometric'
          ? { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'interactive', prompts: { foreground: prompt.foreground, background: prompt.background, box: prompt.box } }
          : { version: SAM31_VERSION, requestId: `region_${grant.regionCalls}`, source: input, mode: 'text', text: prompt.text }, signal);
        if (response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
        resources = response.masks.map((mask, index) => ({ id: `region_${grant.regionCalls}_${index + 1}`, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: source.id, sourceSha256, maskSha256: createHash('sha256').update(Buffer.from(mask.alpha8Base64, 'base64')).digest('hex'), width: source.width, height: source.height, provenance: 'model', modelId: response.modelId, checkpointSha256: response.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: source.width, height: source.height }, coverage: 1, score: mask.score, scoreKind: mask.scoreKind, parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, alpha8Base64: mask.alpha8Base64 }));
        if (strictCensus && (response.mode !== 'text' || !Number.isSafeInteger(response.detectedCount) || typeof response.hasMore !== 'boolean' || response.detectedCount !== response.masks.length || response.hasMore || response.masks.length < 1 || response.masks.length > 4)) return null;
        const discovered = response as Sam31Response & Readonly<{ detectedCount?: number; hasMore?: boolean }>;
        outcome = { kind: prompt.kind === 'text' ? 'instances' : 'alternatives', matchedCount: discovered.detectedCount ?? resources.length, returnedCount: resources.length, hasMore: discovered.hasMore ?? false };
      } else return null;
      if(witness&&!getWorkingInputAcceptedRasterIdentity(witness))return null;
      if (resources.length === 0) return outcome.matchedCount === 0 && !outcome.hasMore ? { regions: [], outcome } : null;
      if (signal.aborted || liveGrant(request.taskId)!==grant || grant.intentEpoch!==request.intentEpoch || resources.length>maxNativeInstances) return null;
      try { const regions = registry.admitNative(resources,capacity,maxNativeInstances,witness); return regions.length === outcome.returnedCount ? { regions, outcome, ...evicted() } : null; }
      catch (error) { return refused(error); }
    } finally { if (pinned) registry.settleRefine(pinned); }
  };
  const preparationCapability = (status: Sam31Status | null): GeneralImageMethodRegionPreparationCapability => {
    const ready=!!status && status.state==='ready' && status.modelId===SAM31_MODEL_ID && status.checkpointSha256===SAM31_CHECKPOINT_SHA256 && status.capabilities.includes('text');
    return { version:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,ready,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION,models:ready ? [{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION}] : [] };
  };
  const preparedReferenceCapability=(status:Sam31Status|null):GeneralImageMethodPreparedReferenceCapability=>{
    const source=preparationCapability(status),ready=source.ready&&typeof GeneralImageMethodRegionPreparations.prototype.authorizePreparedReference==='function';
    return{version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready,models:ready?source.models:[]};
  };
  const supportSetCapability=(status:Sam31Status|null):GeneralImageMethodSupportSetCapability=>{
    const source=preparationCapability(status);
    return{version:GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION,ready:source.ready,models:source.models};
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => send(response, 500, { code: 'worker-failed' }, origin));
  });
  // ── 3. HTTP request handling ────────────────────────────────────────────────

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    sweepExpired();
    const exactOrigin = local(request.socket.remoteAddress) && request.headers.host === `${HOST}:${port}` && request.headers.origin === origin;
    if (request.method === 'OPTIONS' && exactOrigin) {
      response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' }); response.end(); return;
    }
    const credential = Buffer.from(request.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${token}`);
    if (!exactOrigin || credential.length !== expected.length || !timingSafeEqual(credential, expected)) { send(response, 403, { code: 'forbidden' }); return; }
    if (closing) { send(response, 503, { code: 'worker-closing' }, origin); return; }
    let operation: Operation | null = null; let control: 'status' | 'cancel' | null = null; let timer: ReturnType<typeof setTimeout> | null = null;
    let releaseTask: (() => void) | null = null; let releaseSlot: (() => void) | null = null;
    let variantRecord: VariantRequestRecord | null = null; let releaseVariantPending: (() => void) | null = null;
    let workingExecution:{registry:WorkingInputRegistry;token:WorkingInputExecutionToken}|null=null;
    let pendingCompositeReview:{grant:TaskGrant;hold:CompositeReviewHold}|null=null;
    let pendingWorkingReview:{registry:WorkingInputRegistry;token:WorkingInputReviewToken}|null=null;
    let workingPythonReference:{registry:WorkingInputRegistry;token:WorkingInputPythonReferenceToken}|null=null;
    let requestDeadline = Date.now() + 90_000;
    const controller = new AbortController();
    const attachVariantRecord = (record: VariantRequestRecord) => {
      let done!: () => void;
      const pendingOp = new Promise<void>(resolve => { done = resolve; });
      record.pending.add(pendingOp);
      const releasePending = () => {
        record.pending.delete(pendingOp);
        if (!record.revoked && !record.generationAdmitted && record.pending.size === 0) grants.get(record.taskId)?.variantRequests?.delete(record.requestId);
        done();
      };
      return { record, signal: AbortSignal.any([controller.signal, record.controller.signal]), releasePending };
    };
    const beforeDeadline = (grant?: TaskGrant): boolean => {
      if (Date.now() >= (grant ? grant.expires : requestDeadline)) {
        if (grant) {
          retireGrant(grant);
          for (const pendingOperation of operations) if (pendingOperation.taskId === operation?.taskId) pendingOperation.controller.abort();
        }
        controller.abort();
      }
      return !controller.signal.aborted && !closing;
    };
    const disconnect = () => {
      if (response.writableEnded) return;
      controller.abort();
      if (operation?.taskId && !operation.requestLocalCancellation) {
        void cancel(operation.taskId).catch(() => undefined);
      }
    };
    request.once('aborted', disconnect); response.once('close', disconnect);
    try {
      const requestUrl=new URL(request.url ?? '/', `http://${HOST}`);
      let path = requestUrl.pathname;
      const requestsOriginalReference=request.method==='POST'&&path==='/v1/image-edit'&&requestUrl.searchParams.size===1&&requestUrl.searchParams.get('features')===`${GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA}`;
      const requestsImageDiagnostic = requestsOriginalReference||request.method === 'POST' && path === '/v1/image-edit' && requestUrl.searchParams.size === 1 && requestUrl.searchParams.get('features') === GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION;
      const featureOrder:readonly string[]=[GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA,GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA,GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA,GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA,GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA,GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA];
      const requestedFeatures=requestUrl.searchParams.get('features')?.split(',')??[];
      const validFeatures=requestUrl.searchParams.size===1&&requestedFeatures.length>0&&requestedFeatures.every(feature=>featureOrder.includes(feature))&&new Set(requestedFeatures).size===requestedFeatures.length&&featureOrder.filter(feature=>requestedFeatures.includes(feature)).join(',')===requestedFeatures.join(',');
      const requestsVariantsStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA);
      const requestsModelCallCapacityStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA);
      const requestsOriginalReferenceStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA);
      const requestsCandidateDiagnosticStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA);
      const requestsDiagnosticStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA);
      const requestsCompositeStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA);
      const requestsIntermediateStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA);
      const requestsCurrentRegionStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA);
      const requestsLocalRepairStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA);
      const requestsContinuationStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA);
      const requestsRepairStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_REPAIR_INPUT_SCHEMA),requestsQualityStatus=validFeatures&&requestedFeatures.includes(GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA);
      // Parent Stop shares the cancel controls so queued parent work cannot exhaust its admission slots.
      const isControl = (request.method === 'GET' && ['/v1/status', '/v1/sam/status', '/v1/delivery-gate/status'].includes(path)) || (request.method === 'POST' && (path === '/v1/cancel'||path==='/v1/image-variants/revoke'||path==='/v1/collection/stop'||(path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire')));
      const isOperation = request.method === 'POST' && ['/v1/image-variants','/v1/image-variants/select','/v1/image-variants/finish','/v1/diagnostic-candidate','/v1/diagnostic-raster', '/v1/intermediate/generate', '/v1/intermediate/review', '/v1/intermediate/compose', '/v1/repair-input/local-activate', '/v1/repair-input/activate', '/v1/native-adjustment/attest-base', '/v1/native-adjustment/consume-base', '/v1/working-input/activate', '/v1/turn', '/v1/experiment', '/v1/image-edit', '/v1/region', '/v1/method/region-prepare', '/v1/sam/segment', '/v1/cohort/admit', '/v1/cohort/select-representative', '/v1/cohort/item', '/v1/cohort/continue', '/v1/cohort/stop', '/v1/collection/admit','/v1/collection/resume','/v1/collection/item','/v1/collection/continue','/v1/collection/stop','/v1/collection/result','/v1/collection/retire','/v1/collection/execute-item','/v1/collection/register-reference','/v1/collection/select-trial','/v1/collection/repair/propose','/v1/collection/repair/execute', '/v1/delivery-gate/prepare', '/v1/delivery-gate/evaluate'].includes(path);
      if (!isControl && !isOperation) { send(response, 404, { code: 'not-found' }, origin); return; }
      if (isControl) {
        control = path === '/v1/cancel'||path==='/v1/image-variants/revoke'||path==='/v1/collection/stop'||(path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire') ? 'cancel' : 'status';
        if ((control === 'status' && statusControls >= 1) || (control === 'cancel' && cancelControls >= 2)) { control = null; send(response, 429, { code: 'busy' }, origin); return; }
        if (control === 'status') statusControls += 1; else cancelControls += 1;
      }
      else { if (pending >= MAX_PENDING) { send(response, 429, { code: 'busy' }, origin); return; } pending += 1; }
      let settle!: () => void;
      operation = { taskId: null, collectionParentKey:null, collectionEpochKey:null, controller, cleanup: null, computeStarted: false, settled: new Promise<void>(resolve => { settle = resolve; }), settle: () => settle() };
      operations.add(operation);
      timer = setTimeout(() => { controller.abort(); if (operation) void cleanup(operation).catch(() => undefined); }, Math.max(1, requestDeadline - Date.now()));
      if (path === '/v1/status' || path === '/v1/sam/status') {
        const backendStatus = path === '/v1/status' ? await options.backend.status(controller.signal) : null;
        if (!beforeDeadline()) throw new Error('cancelled');
        if (backendStatus) {
          const displayedPolicy = parseGeneralImageModelRoutingPolicy(backendStatus.modelRouting);
          if (!displayedPolicy || backendStatus.provider !== displayedPolicy.plannerProvider || backendStatus.model !== displayedPolicy.routine.model || (backendStatus.providerReady && !pinPolicy(displayedPolicy))) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
        }
        if (!beforeDeadline()) throw new Error('cancelled');
        if (backendStatus) {
          const {imageVariants:_backendImageVariants,modelCallCapacity:_backendModelCallCapacity,repairInput:_backendRepairInput,qualityEvidence:_backendQualityEvidence,continuationReview:_backendContinuationReview,localRepairInput:_backendLocalRepairInput,currentRegionInput:_backendCurrentRegionInput,intermediateTask:_backendIntermediateTask,compositeOutput:_backendCompositeOutput,originalReference:_backendOriginalReference,diagnosticCandidate:_backendDiagnosticCandidate,diagnosticRaster:_backendDiagnosticRaster,...visibleBackendStatus}=backendStatus;
          const ready = await options.runner.available();
          if (!beforeDeadline()) throw new Error('cancelled');
          const samStatus = options.sam2 ? await options.sam2.status(controller.signal) : null;
          if (!beforeDeadline()) throw new Error('cancelled');
          const sam31Status = options.sam31 ? await options.sam31.status(controller.signal) : null;
          if (beforeDeadline()) send(response, 200, { ...visibleBackendStatus, ...(requestsVariantsStatus?{imageVariants:variantsCapability(backendStatus)}:{}), ...(requestsModelCallCapacityStatus?{modelCallCapacity:{version:GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,ready:true}}:{}), ...(requestsOriginalReferenceStatus&&originalReferenceCapability(backendStatus)?{originalReference:originalReferenceCapability(backendStatus)!}:{}), ...(requestsCandidateDiagnosticStatus?{diagnosticCandidate:diagnosticCandidateCapability(ready&&typeof options.runner.experiment==='function')}:{}), ...(requestsDiagnosticStatus?{diagnosticRaster:diagnosticRasterCapability(ready&&typeof options.runner.experiment==='function')}:{}), ...(requestsCompositeStatus?{compositeOutput:{version:GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA,ready:intermediateCapability(backendStatus,ready).ready&&localRepairInputAvailable()&&typeof WorkingInputRegistry.prototype.adoptCompositeFinal==='function'}}:{}), ...(requestsIntermediateStatus?{intermediateTask:intermediateCapability(backendStatus,ready)}:{}), ...(requestsCurrentRegionStatus?{currentRegionInput:{version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:currentRegionInputAvailable()&&ready&&generativeReviewCapability(backendStatus).ready&&(samStatus?.state==='ready'&&samStatus.modelId===SAM2_MODEL_ID&&samStatus.checkpointSha256===SAM2_CHECKPOINT_SHA256&&typeof options.sam2?.segment==='function'||sam31Status?.state==='ready'&&sam31Status.modelId===SAM31_MODEL_ID&&sam31Status.checkpointSha256===SAM31_CHECKPOINT_SHA256&&typeof options.sam31?.segment==='function')}}:{}), ...(requestsLocalRepairStatus?{localRepairInput:{version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:localRepairInputAvailable()&&ready&&generativeReviewCapability(backendStatus).ready}}:{}), ...(requestsContinuationStatus?{continuationReview:{version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,ready:continuationReviewAvailable()&&backendStatus.providerReady}}:{}), runtime: ready ? 'ready' : 'unavailable', generativeReview:generativeReviewCapability(backendStatus),...(requestsQualityStatus?{qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,ready:qualityEvidenceAvailable()&&backendStatus.providerReady}}:{}),...(requestsRepairStatus?{repairInput:{version:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,ready:repairInputAvailable()&&ready&&backendStatus.providerReady&&backendStatus.imageService!==null}}:{}),nativeAdjustmentStep:{version:GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA,executionRevision:GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION,ready:nativeAdjustmentAvailable()}, workingInput:{version:GENERAL_IMAGE_WORKING_INPUT_SCHEMA,ready:ready&&backendStatus.providerReady&&backendStatus.imageService!==null}, ...(cohort ? { cohortCapabilities: { version: 'general-image-cohort-v1', ready: cohort.ready } } : {}), ...(collection?{collection:{version:GENERAL_IMAGE_COLLECTION_SCHEMA,ready:collection.ready},collectionRepair:{version:GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA,ready:collection.ready&&backendStatus.providerReady&&typeof options.backend.proposeCollectionRepair==='function'}}:{}),collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:sampleSelectionReady(backendStatus)},collectionReference:referenceCapability(),collectionExecution:collectionExecutionCapability(ready),regionCapabilities: [...sam2Capabilities(samStatus), ...sam31Capabilities(sam31Status)], methodRegionPreparation:preparationCapability(sam31Status),methodPreparedReference:preparedReferenceCapability(sam31Status),methodSupportSet:supportSetCapability(sam31Status),cohortSelection:{version:GENERAL_IMAGE_COHORT_SELECTION_SCHEMA,ready:!!cohort && cohort.ready && typeof options.backend.selectRepresentative==='function' && backendStatus.providerReady && backendStatus.cohortSelection?.ready===true} }, origin);
        } else {
          const status = options.sam2 ? await options.sam2.status(controller.signal) : { version: SAM2_VERSION, state: 'unavailable' as const, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: null };
          if (beforeDeadline()) send(response, 200, status, origin);
        }
        return;
      }
      if (path === '/v1/delivery-gate/status') {
        if (beforeDeadline()) send(response, 200, deliveryGateStatus(options.sam31), origin);
        return;
      }
      let value = await readBody(request, isControl ? (path==='/v1/collection/stop'?2048:(path==='/v1/diagnostic-raster/retire'||path==='/v1/diagnostic-candidate/retire')?1024:path==='/v1/image-variants/revoke'?512:256) : GENERAL_IMAGE_MAX_WIRE_BYTES, controller.signal);
      if (!beforeDeadline()) throw new Error('cancelled');
      if (path === '/v1/delivery-gate/prepare' || path === '/v1/delivery-gate/evaluate') {
        const parsed = parseDeliveryGateOperation(path, value);
        if (!parsed) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        // Disconnect only cancels this check; taskId still binds explicit Stop to the operation.
        operation.requestLocalCancellation = true;
        operation.taskId = parsed.taskId;
        if (!deliveryGateCache) { send(response, 503, { code: 'delivery-gate-unavailable' }, origin); return; }
        releaseSlot = await scheduler.acquireNative(controller.signal);
        if (!beforeDeadline()) throw new Error('cancelled');
        try {
          const result = await parsed.run(deliveryGateCache, controller.signal);
          if (beforeDeadline()) send(response, result === 'unprepared' ? 409 : 200, result === 'unprepared' ? { code: 'delivery-gate-unprepared' } : result, origin);
        } catch {
          if (beforeDeadline()) send(response, 503, { code: 'delivery-gate-unavailable' }, origin);
        }
        return;
      }
      if (isExactDataRecord(value) && (value.version === 'general-image-v1' || value.version === 'general-image-v2' || value.version === 'general-image-v3' || value.version === 'general-image-v4' || value.version === 'general-image-v5' || value.version === 'general-image-v6' || value.version === 'general-image-v7' || value.version === 'general-image-v8' || value.version === 'general-image-v9' || value.version === 'general-image-v10' || value.version === 'general-image-v11' || value.version === 'general-image-v12')) { send(response, 426, { code: 'worker-update-required' }, origin); return; }
      const preparedReferenceCap=requestsPreparedReference(value)?preparedReferenceCapability(options.sam31?await options.sam31.status(controller.signal):null):undefined;
      const supportSetCap=requestsSupportSet(value)?supportSetCapability(options.sam31?await options.sam31.status(controller.signal):null):undefined;
      if(!beforeDeadline())throw new Error('cancelled');
      if(isExactDataRecord(value)&&(path==='/v1/repair-input/activate'||value.repairInput!==undefined||value.repairReviewVersion!==undefined)&&!repairInputAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(isExactDataRecord(value)&&(path==='/v1/repair-input/local-activate'||value.localRepairInput!==undefined)&&!localRepairInputAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      const compact=path==='/v1/collection/execute-item'?parseGeneralImageCollectionExecuteRequest(value):null;
      if(path==='/v1/collection/execute-item'&&!compact){send(response,400,{code:'invalid-request'},origin);return;}
      if(path==='/v1/image-variants/revoke'){
        const parsed=parseGeneralImageImageVariantsRevokeRequest(value);
        if(!parsed){send(response,400,{code:'invalid-request'},origin);return;}
        const grant=liveGrant(parsed.taskId),child=finiteChild(parsed.taskId);
        if(!grant||child||!ordinaryTaskIds.has(parsed.taskId)){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        armTaskDeadline(grant);
        const map=(grant.variantRequests??=new Map());
        let record=map.get(parsed.requestId)??null;
        if(record&&record.intentEpoch!==parsed.intentEpoch){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(grant.intentEpoch!==parsed.intentEpoch){
          if(record?.revoked&&record.result&&!record.failedCleanup&&beforeDeadline(grant)){send(response,200,record.result,origin);return;}
          send(response,409,{code:'image-variants-unavailable'},origin);return;
        }
        if(!record){
          if(!variantsScopeNegotiable(grant)||grant.variants?.active||map.size>=GENERAL_IMAGE_LIMITS.maxExperiments){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          record={taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,requestId:parsed.requestId,controller:new AbortController(),pending:new Set(),generationAttached:false,generationAdmitted:false,batch:null,revoked:true,failedCleanup:false,drain:null,result:null};
          map.set(parsed.requestId,record);
        }
        record.revoked=true;record.controller.abort();record.batch?.revoke();
        if(grant.variants===record.batch)grant.variants=undefined;
        record.drain??=(async()=>{
          while(record!.pending.size>0)await Promise.allSettled([...record!.pending]);
          record!.batch?.finish();
          if(closing||record!.failedCleanup||liveGrant(parsed.taskId)!==grant)return null;
          if(record!.generationAdmitted&&(!record!.batch||record!.batch.imageReceipts.length!==record!.batch.request.variants.length))return null;
          const imageReceipts: readonly GeneralImageImageVariantReceipt[]=record!.generationAdmitted?record!.batch!.imageReceipts:Object.freeze([] as const);
          const drainedAt=Math.max(Date.now(),...imageReceipts.map(receipt=>receipt.settledAt));
          const built=parseGeneralImageImageVariantsRevokeResult({version:GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,requestId:parsed.requestId,revoked:true,drained:true,generationAdmitted:record!.generationAdmitted,imageReceipts,drainedAt});
          if(built)record!.result=built;
          return built;
        })();
        const settled=record.result??await record.drain;
        if(!settled||record.failedCleanup||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant){
          if(!record.result)record.drain=null;
          if(!controller.signal.aborted)send(response,record.failedCleanup?502:409,{code:record.failedCleanup?'worker-failed':'image-variants-unavailable'},origin);
          return;
        }
        send(response,200,settled,origin);return;
      }
      if(path==='/v1/diagnostic-candidate/retire'){
        const parsed=parseGeneralImageDiagnosticCandidateRetireRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(parsed&&!grant&&await acknowledgeDiagnosticRetirement(parsed.taskId,parsed.intentEpoch,parsed.sourceDigest)){if(beforeDeadline())send(response,200,{...parsed,retired:true},origin);return;}
        const source=grant?.regions?.sourceAsset();
        if(!parsed||!grant||finiteChild(parsed.taskId)||grant.intentEpoch!==parsed.intentEpoch||!source||sourceDigest(source)!==parsed.sourceDigest){send(response,409,{code:'task-unavailable'},origin);return;}
        grant.diagnosticCandidateThrough=Math.max(grant.diagnosticCandidateThrough??-1,parsed.throughObservationRevision);
        grant.working?.retireDiagnosticOutput(parsed.throughObservationRevision);
        if(grant.diagnosticCandidate&&grant.diagnosticCandidate.identity.observationRevision<=parsed.throughObservationRevision)grant.diagnosticCandidate.retire();
        const active=[...operations].filter(item=>item.taskId===parsed.taskId&&item.diagnosticCandidate&&(item.diagnosticCandidateRevision??-1)<=parsed.throughObservationRevision);
        for(const item of active){if(!item.controller.signal.aborted)item.diagnosticRetirement=true;item.controller.abort();}
        const drained=await Promise.allSettled(active.map(settleOperation));if(drained.some(item=>item.status==='rejected')){quarantine();throw Error('diagnostic-cleanup-uncertain');}
        if(beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch)send(response,200,{...parsed,retired:true},origin);return;
      }
      if(path==='/v1/diagnostic-raster/retire'){
        const parsed=parseGeneralImageDiagnosticRasterRetireRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(parsed&&!grant&&await acknowledgeDiagnosticRetirement(parsed.taskId,parsed.intentEpoch,parsed.sourceDigest)){if(beforeDeadline())send(response,200,{...parsed,retired:true},origin);return;}
        const known=grant?.diagnosticRasters?.sourceDigest??(grant?.regions?sourceDigest(grant.regions.sourceAsset()):grant?.intermediateAdmission?.sourceSha256);
        if(!parsed||!grant||finiteChild(parsed.taskId)||grant.intentEpoch!==parsed.intentEpoch||known&&known!==parsed.sourceDigest){send(response,409,{code:'task-unavailable'},origin);return;}
        grant.diagnosticRetired=true;grant.diagnosticRasters?.retire();
        const active=[...operations].filter(item=>item.taskId===parsed.taskId&&item.diagnosticRaster);
        for(const item of active){if(!item.controller.signal.aborted)item.diagnosticRetirement=true;item.controller.abort();}
        const drained=await Promise.allSettled(active.map(settleOperation));
        if(drained.some(item=>item.status==='rejected')){quarantine();throw new Error('diagnostic-cleanup-uncertain');}
        if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.intentEpoch!==parsed.intentEpoch)return;
        send(response,200,{...parsed,retired:true},origin);return;
      }
      if (path === '/v1/cancel') {
        const record = readExactDataRecord(value, { required: ['taskId'] });
        if (!record || typeof record.taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(record.taskId)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        await cancel(record.taskId); if (!controller.signal.aborted) send(response, 200, { cancelled: true }, origin); return;
      }
      if(path.startsWith('/v1/collection/')&&!path.startsWith('/v1/collection/repair/')&&path!=='/v1/collection/execute-item') {
        if(!collection){send(response,503,{code:'collection-unavailable'},origin);return;}
        if(path==='/v1/collection/admit'||path==='/v1/collection/resume'){
          const admission=path==='/v1/collection/admit'?parseGeneralImageCollectionAdmission(value):parseGeneralImageCollectionResume(value);
          if(!admission){send(response,400,{code:'invalid-request'},origin);return;}
          if(admission.manifest.numericRepair&&typeof options.backend.proposeCollectionRepair!=='function'){send(response,409,{code:'collection-repair-unavailable'},origin);return;}
          const status=await options.backend.status(controller.signal),policy=parseGeneralImageModelRoutingPolicy(status.modelRouting);
          if(!beforeDeadline()||!policy||!pinPolicy(policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
          if(path==='/v1/collection/admit'&&admission.manifest.canaryPolicy.kind==='sample-trial'&&!sampleSelectionReady(status)){send(response,409,{code:'collection-selection-unavailable'},origin);return;}
          const native=options.sam31?await options.sam31.status(controller.signal):null;
          if(admission.manifest.sharedReference&&!referenceCapability().ready){send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          const checked={...status,collectionReference:referenceCapability(),methodRegionPreparation:preparationCapability(native),...(preparedReferenceCap?{methodPreparedReference:preparedReferenceCap}:{})};
          const receipt=path==='/v1/collection/admit'?await collection.admit(admission,checked,controller.signal):await collection.resume(parseGeneralImageCollectionResume(value)!,checked,controller.signal);
          if(receipt&&path==='/v1/collection/resume'){
            const resumed=parseGeneralImageCollectionResume(value)!;
            const key=JSON.stringify([resumed.manifest.collectionId,resumed.manifestDigest,resumed.ledgerId,resumed.expectedExecutionEpoch]);
            const previous=[...operations].filter(pending=>pending!==operation&&pending.collectionEpochKey===key);
            for(const pending of previous)pending.controller.abort();
            const drained=await Promise.allSettled(previous.map(settleOperation));
            if(drained.some(result=>result.status==='rejected'))throw new Error('Collection epoch cleanup unavailable.');
          }
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/register-reference'){
          const registration=parseGeneralImageCollectionReferenceRegistrationRequest(value);
          if(!registration){send(response,400,{code:'invalid-request'},origin);return;}
          const handle=collection.beginReferenceRegistration(registration);
          if(!handle){send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          operation.collectionParentKey=JSON.stringify([registration.collectionId,registration.manifestDigest,registration.ledgerId,registration.admissionId,registration.executionEpoch]);
          operation.collectionEpochKey=JSON.stringify([registration.collectionId,registration.manifestDigest,registration.ledgerId,registration.executionEpoch]);
          const signal=AbortSignal.any([controller.signal,handle.signal]);
          try{
            releaseSlot=await scheduler.acquireSandbox(signal);
            if(signal.aborted)controller.abort();
            if(!beforeDeadline())return;
            const receipt=await collection.registerReference(handle,registration,signal);
            if(signal.aborted)controller.abort();
            if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-reference-unavailable'},origin);
          }catch(error){if(signal.aborted)controller.abort();throw error;}
          return;
        }
        if(path==='/v1/collection/select-trial'){
          const selection=parseGeneralImageCollectionSelectionRequest(value);
          if(!selection){send(response,400,{code:'invalid-request'},origin);return;}
          const handle=collection.beginTrial(selection);
          if(!handle){send(response,409,{code:'collection-selection-unavailable'},origin);return;}
          operation.collectionParentKey=JSON.stringify([selection.collectionId,selection.manifestDigest,selection.ledgerId,selection.admissionId,selection.executionEpoch]);
          operation.collectionEpochKey=JSON.stringify([selection.collectionId,selection.manifestDigest,selection.ledgerId,selection.executionEpoch]);
          const signal=AbortSignal.any([controller.signal,handle.signal,AbortSignal.timeout(Math.max(1,handle.expires-Date.now()))]);
          try{releaseSlot=await scheduler.acquireModel(signal);}catch{/* The broker settles the interrupted parent without dispatch. */}
          const result=await collection.selectTrial(handle,selection,releaseSlot?options.backend:{},signal,async()=>{
            const status=await options.backend.status(signal),current=parseGeneralImageModelRoutingPolicy(status.modelRouting);
            return!!current&&beforeDeadline()&&sampleSelectionReady(status)&&pinPolicy(current)&&JSON.stringify(current)===JSON.stringify(handle.routingPolicy);
          });
          if(beforeDeadline())send(response,200,result,origin);return;
        }
        if(path==='/v1/collection/item'){
          const item=parseGeneralImageCollectionItemAdmission(value);if(!item){send(response,400,{code:'invalid-request'},origin);return;}
          operation.taskId=item.taskId;releaseTask=await scheduler.acquireTask(item.taskId,controller.signal);
          if(!beforeDeadline()||grants.size>=MAX_TASKS||grants.has(item.taskId)||ordinaryTaskIds.has(item.taskId)||revokedUnknown.has(item.taskId)||cohort?.hasTask(item.taskId)||collection.hasTask(item.taskId)){send(response,409,{code:'task-unavailable'},origin);return;}
          const expected=collection.policy(item),current=await routingPolicy(controller.signal);
          if(!expected||!current||!beforeDeadline()||!isExactDataRecord(current.policy)||JSON.stringify(current.policy)!==JSON.stringify(expected)){send(response,409,{code:'routing-policy-changed'},origin);return;}
          const admitted=await collection.admitItem(item,controller.signal);
          if(!admitted||!beforeDeadline()||!collection.current(admitted.child)){if(admitted){collection.finish(admitted.child);await collection.retireTask(item.taskId,new AbortController().signal);}send(response,409,{code:'task-unavailable'},origin);return;}
          const manifest=admitted.child.session.manifest,inputs=collection.childAssets(admitted.child);
          if(!inputs){collection.finish(admitted.child);await collection.retireTask(item.taskId,new AbortController().signal);send(response,409,{code:'collection-reference-unavailable'},origin);return;}
          const assets=inputs.map(asset=>({id:asset.id,name:asset.name,role:asset.role,width:asset.width,height:asset.height}));
          grants.set(item.taskId,{expires:admitted.receipt.deadlineAt,maxCost:admitted.receipt.budgets.imageMicros,maxModelCost:admitted.receipt.budgets.modelMicros,modelPolicy:JSON.stringify(manifest.routingPolicy),sharing:true,identity:JSON.stringify({goal:manifest.goal,assets}),assets,images:manifest.shareImageService,imageBlocked:false,imageService:manifest.imageService,calls:0,repairCalls:0,modelCost:0,heldModelMicros:0,heldModelCalls:0,experiments:0,imageCalls:0,regionCalls:0,reservedRegionCalls:0,cost:0,intentEpoch:0,revoked:false,preparations:new GeneralImageMethodRegionPreparations(item.taskId),regions:null,working:null,workingContext:null});
          send(response,200,admitted.receipt,origin);return;
        }
        if(path==='/v1/collection/continue'){
          const input=parseGeneralImageCollectionContinue(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          const receipt=await collection.continue(input,controller.signal);if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/stop'){
          const input=parseGeneralImageCollectionParentRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          let cancellation:Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
          const stopped=await collection.stop(input,ids=>{cancellation=Promise.allSettled(ids.map(cancel));});
          const results=await cancellation;if(results.some(result=>result.status==='rejected'))throw new Error('Collection cleanup unavailable.');
          if(stopped){
            const key=JSON.stringify([input.collectionId,input.manifestDigest,input.ledgerId,input.admissionId,input.executionEpoch]);
            const parentOperations=[...operations].filter(pending=>pending!==operation&&pending.collectionParentKey===key);
            for(const pending of parentOperations)pending.controller.abort();
            const drained=await Promise.allSettled(parentOperations.map(settleOperation));
            if(drained.some(result=>result.status==='rejected'))throw new Error('Collection parent cleanup unavailable.');
          }
          const receipt=stopped?collection.snapshotReceipt(input):null;
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        if(path==='/v1/collection/result'){
          const input=parseGeneralImageCollectionItemResultRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
          operation.taskId=input.taskId;releaseTask=await scheduler.acquireTask(input.taskId,controller.signal);
          const receipt=await collection.settleItem(input,controller.signal);
          if(receipt){const grant=grants.get(input.taskId);if(grant)retireGrant(grant);idleRetirements.add(input.taskId);}
          if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
        }
        const input=parseGeneralImageCollectionRetireRequest(value);if(!input){send(response,400,{code:'invalid-request'},origin);return;}
        // Owning this task's FIFO proves every preceding pixel-bearing operation has completed cleanup.
        operation.taskId=input.taskId;releaseTask=await scheduler.acquireTask(input.taskId,controller.signal);
        const receipt=await collection.retire(input,controller.signal);
        if(receipt){const grant=grants.get(input.taskId);if(grant)retireGrant(grant);idleRetirements.add(input.taskId);}
        if(beforeDeadline())send(response,receipt?200:409,receipt??{code:'collection-unavailable'},origin);return;
      }
      if (path.startsWith('/v1/cohort/')) {
        if (!cohort) { send(response, 503, { code: 'cohort-unavailable' }, origin); return; }
        if (path === '/v1/cohort/admit') {
          const admission = parseGeneralImageCohortAdmission(value); if (!admission) { send(response, 400, { code: 'invalid-request' }, origin); return; }
          let status = await options.backend.status(controller.signal); if (!beforeDeadline()) throw new Error('cancelled');
          if(admission.manifest.method.definition.schema==='general-image-method-v3') {
            const nativeStatus=options.sam31 ? await options.sam31.status(controller.signal) : null;
            if(!beforeDeadline()) throw new Error('cancelled');
            const methodRegionPreparation=preparationCapability(nativeStatus);
            if(!methodRegionPreparation.ready) { send(response,409,{code:'method-region-unavailable'},origin); return; }
            status={...status,methodRegionPreparation};
          }
          if(admission.manifest.canarySelectionPolicy?.kind==='representative' && (typeof options.backend.selectRepresentative!=='function' || !status.providerReady || status.cohortSelection?.ready!==true)) {send(response,409,{code:'cohort-selection-unavailable'},origin);return;}
          const receipt = await cohort.admit(admission, status, controller.signal); if (!beforeDeadline()) throw new Error('cancelled');
          send(response, receipt ? 200 : 409, receipt ?? { code: 'cohort-unavailable' }, origin); return;
        }
        if(path==='/v1/cohort/select-representative') {
          const selection=parseGeneralImageCohortSelectionRequest(value);
          if(!selection) {send(response,400,{code:'invalid-request'},origin);return;}
          const handle=cohort.beginSelection(selection);
          if(!handle) {send(response,409,{code:'cohort-selection-unavailable'},origin);return;}
          const signal=AbortSignal.any([controller.signal,handle.signal,AbortSignal.timeout(Math.max(1,handle.expires-Date.now()))]);
          try {releaseSlot=await scheduler.acquireModel(signal);} catch { /* The broker records the stopped, never-dispatched outcome. */ }
          const result=await cohort.selectRepresentative(handle,selection,releaseSlot ? options.backend : {},signal,async()=>{
            const status=await options.backend.status(signal);
            const current=parseGeneralImageModelRoutingPolicy(status.modelRouting);
            return !!current && beforeDeadline() && status.providerReady && status.provider===current.plannerProvider && status.model===current.routine.model && typeof options.backend.selectRepresentative==='function' && status.cohortSelection?.version===GENERAL_IMAGE_COHORT_SELECTION_SCHEMA && status.cohortSelection.ready && pinPolicy(current) && JSON.stringify(current)===JSON.stringify(handle.parent.manifest.routingPolicy);
          });
          if(beforeDeadline()) send(response,200,result,origin);
          return;
        }
        if (path === '/v1/cohort/item') {
          const item = parseGeneralImageCohortItemAdmission(value); if (!item) { send(response, 400, { code: 'invalid-request' }, origin); return; }
          operation.taskId = item.taskId; releaseTask = await scheduler.acquireTask(item.taskId, controller.signal);
          if (!beforeDeadline() || grants.has(item.taskId) || ordinaryTaskIds.has(item.taskId) || collection?.hasTask(item.taskId) || revokedUnknown.has(item.taskId) || grants.size >= MAX_TASKS) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
          const selectedPolicy=cohort.selectedRoutingPolicy(item);
          if(selectedPolicy) {
            const current=await routingPolicy(controller.signal);
            if(!beforeDeadline() || !current || JSON.stringify(current.policy)!==JSON.stringify(selectedPolicy)) {
              let cancelled:Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
              await cohort.stop(item,ids=>{cancelled=Promise.allSettled(ids.map(cancel));});await cancelled;
              send(response,409,{code:'routing-policy-changed'},origin);return;
            }
          }
          const admitted = await cohort.admitItem(item, controller.signal); if (!beforeDeadline() || (admitted && cohort.child(item.taskId) !== admitted.child)) { if (admitted) cohort.finish(admitted.child); throw new Error('cancelled'); }
          if (!admitted || grants.has(item.taskId) || ordinaryTaskIds.has(item.taskId) || collection?.hasTask(item.taskId) || revokedUnknown.has(item.taskId) || grants.size >= MAX_TASKS) { if (admitted) cohort.finish(admitted.child); send(response, 409, { code: 'task-unavailable' }, origin); return; }
          const manifest=admitted.child.parent.manifest;
          const asset={id:item.source.id,name:item.source.name,role:item.source.role,width:item.source.width,height:item.source.height};
          grants.set(item.taskId,{expires:Math.min(Date.now()+GENERAL_IMAGE_LIMITS.taskTimeoutMs,admitted.child.parent.expires),maxCost:cohortChildAllowance(manifest.budgets.imageMicros),maxModelCost:cohortChildAllowance(manifest.budgets.modelMicros),modelPolicy:JSON.stringify(manifest.routingPolicy),sharing:manifest.sharePreviews,identity:JSON.stringify({goal:manifest.goal,assets:[asset]}),assets:[asset],images:manifest.shareImageService,imageBlocked:false,imageService:manifest.imageService,calls:0,repairCalls:0,modelCost:0,heldModelMicros:0,heldModelCalls:0,experiments:0,imageCalls:0,regionCalls:0,reservedRegionCalls:0,cost:0,intentEpoch:0,revoked:false,preparations:new GeneralImageMethodRegionPreparations(item.taskId),regions:null,working:null,workingContext:null});
          send(response, 200, admitted.receipt, origin); return;
        }
        if (path === '/v1/cohort/continue') {
          const request = parseGeneralImageCohortContinue(value); if (!request) { send(response, 400, { code: 'invalid-request' }, origin); return; }
          const admitted = await cohort.continue(request,controller.signal); if (!beforeDeadline()) throw new Error('cancelled');
          send(response, admitted ? 200 : 409, admitted ? {ok:true} : {code:'cohort-unavailable'}, origin); return;
        }
        const request = parseGeneralImageCohortStop(value); if (!request) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        let cancellation: Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
        let children: readonly string[] | null = null; let stopFailure: unknown;
        try { children = await cohort.stop(request, ids => { cancellation = Promise.allSettled(ids.map(cancel)); }); }
        catch (error) { stopFailure = error; }
        const results = await cancellation; const failed = results.find(result => result.status === 'rejected');
        if (stopFailure !== undefined) throw stopFailure;
        if (failed?.status === 'rejected') throw failed.reason;
        if (!children) { send(response, 409, {code:'cohort-unavailable'}, origin); return; } if (beforeDeadline()) send(response, 200, {ok:true}, origin); return;
      }
      if (path.startsWith('/v1/intermediate/')) {
        const generated = path === '/v1/intermediate/generate' ? parseGeneralImageIntermediateGenerateRequest(value) : null;
        const reviewed = path === '/v1/intermediate/review' ? parseGeneralImageIntermediateReviewRequest(value) : null;
        const composed = path === '/v1/intermediate/compose' ? parseGeneralImageIntermediateComposeRequest(value) : null;
        const input = generated ?? reviewed ?? composed;
        if (!input) { send(response,400,{code:'invalid-request'},origin);return; }
        operation.taskId = input.taskId;
        const grant = liveGrant(input.taskId);
        if (!grant || !ordinaryTaskIds.has(input.taskId) || finiteChild(input.taskId) || !grant.intermediateAdmission
          || grant.intentEpoch !== input.intentEpoch || !grant.sharing || !grant.images || grant.imageBlocked) { send(response,409,{code:'intermediate-unavailable'},origin);return; }
        armTaskDeadline(grant);
        // Admission owns a brief task lease; the executor alone owns each stage's task/resource permits.
        const releaseAdmission = await scheduler.acquireTask(input.taskId, controller.signal);
        let synthesis: Uint8Array | null = null;
        let host: IntermediateArtifactTaskHost;
        try {
          const status = await options.backend.status(controller.signal), runtimeReady = await options.runner.available();
          if (!beforeDeadline(grant) || liveGrant(input.taskId)!==grant || grant.intentEpoch!==input.intentEpoch
            || grant.modelPolicy!==JSON.stringify(status.modelRouting) || JSON.stringify(grant.imageService)!==JSON.stringify(status.imageService)
            || !intermediateCapability(status,runtimeReady).ready || !options.backend.reviewIntermediate) { if(grant.intermediateHost)await grant.intermediateHost.retire();throw new Error('intermediate-unavailable'); }
          if (generated) {
            if (grant.intermediateAttempted || grant.intermediateHost) throw new Error('intermediate-unavailable');
            const resourceReservation=intermediateResources.tryReserveLifecycle(input.taskId,generated.source.width,generated.source.height);
            if(!resourceReservation)throw new Error('intermediate-unavailable');
            try {
            const regions = taskRegions(grant,input.taskId,[generated.source,...(generated.mask?[generated.mask]:[])]);
            synthesis = regions?.getRawMask(generated.synthesisRegionId) ?? null;
            const runtime = options.runner.qualifiedPythonTools?.()?.imageId;
            if (!regions || !synthesis || !runtime || !/^sha256:[a-f0-9]{64}$/.test(runtime) || !status.imageService) throw new Error('intermediate-unavailable');
            grant.intermediateAttempted = true;
            const epoch = input.intentEpoch, policyIdentity = grant.modelPolicy, imageIdentity = JSON.stringify(grant.imageService);
            grant.intermediateHost = new IntermediateArtifactTaskHost({ owner:grant,resourceBudget:intermediateResources,resourceReservation,taskId: input.taskId, intentEpoch: epoch, expiresAt: grant.expires,
              admission: grant.intermediateAdmission, source: generated.source, mask: generated.mask,
              policy: status.modelRouting, imageService: status.imageService, runtimeDigest: runtime.slice(7), budget: grant,
              backend: options.backend, reviewIntermediate: (request,signal,deadline)=>options.backend.reviewIntermediate!(request,signal,deadline),
              runner: options.runner, scheduler,
              isCurrent: () => !closing && liveGrant(input.taskId)===grant && grant.intentEpoch===epoch && grant.regions===regions
                && grant.modelPolicy===policyIdentity && JSON.stringify(grant.imageService)===imageIdentity
                && options.runner.qualifiedPythonTools?.()?.imageId===runtime,
              quarantine: error => { journalCleanupError ??= error; quarantine(); },
            });
            } catch(error) { await intermediateResources.retireAfterDrain(resourceReservation,async()=>{});throw error; }
          }
          if (!grant.intermediateHost) throw new Error('intermediate-unavailable');
          host = grant.intermediateHost;
        } catch (error) { synthesis?.fill(0); throw error; }
        finally { releaseAdmission(); }
        try {
          const result = generated ? await host.generate(generated.prompt,synthesis!,controller.signal)
            : reviewed ? await host.review(reviewed,controller.signal) : await host.compose(composed!.artifactId,composed!.useId,controller.signal,composed!.compositeOutputVersion===GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA?async(token,signal,reservation)=>{
              if(!localRepairInputAvailable()||!beforeDeadline(grant)||liveGrant(input.taskId)!==grant)return null;
              grant.compositeNegotiated=true;
              const {source,mask}=host.originalAssets();
              if(!source)return null;
              const registry=await outputRegistry(grant,input.taskId,source,mask??null);
              return registry?registry.adoptCompositeFinal(token,signal,reservation):null;
            }:undefined);
          const after=await routingPolicy(controller.signal);
          if (!beforeDeadline(grant) || liveGrant(input.taskId)!==grant || grant.intentEpoch!==input.intentEpoch || !after || grant.modelPolicy!==JSON.stringify(after.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(after.imageService)) { await host.retire();throw new Error('intermediate-unavailable'); }
          send(response,200,result,origin);
        } catch(error) { await host.retire();if(grant.compositeNegotiated)grant.working?.revoke();throw error; } finally { synthesis?.fill(0); }
        return;
      }
      let opSignal = controller.signal;
      if (path !== '/v1/sam/segment') {
        if (!isExactDataRecord(value) || typeof value.taskId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.taskId)) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        operation.taskId = value.taskId;operation.diagnosticRaster=path==='/v1/diagnostic-raster';operation.diagnosticCandidate=path==='/v1/diagnostic-candidate';if(operation.diagnosticCandidate&&isExactDataRecord(value.selection)&&typeof value.selection.observationRevision==='number')operation.diagnosticCandidateRevision=value.selection.observationRevision;
        const existing = grants.get(value.taskId);
        if (existing) armTaskDeadline(existing);
        if(existing?.intermediateAdmission&&(['/v1/working-input/activate','/v1/repair-input/activate','/v1/native-adjustment/attest-base','/v1/native-adjustment/consume-base'].includes(path)||path==='/v1/image-edit'&&(value.workingInput!==undefined||value.repairInput!==undefined||value.method!==undefined))){send(response,409,{code:'working-input-unavailable'},origin);return;}
        if (path === '/v1/image-variants') {
          const generated = parseGeneralImageImageVariantsRequest(value), grant = generated ? liveGrant(generated.taskId) : null;
          const policy = grant ? parseGeneralImageModelRoutingPolicy(JSON.parse(grant.modelPolicy)) : null;
          if (!generated || !grant || finiteChild(generated.taskId) || !ordinaryTaskIds.has(generated.taskId) || grant.intentEpoch !== generated.intentEpoch || !variantsScopeNegotiable(grant) || grant.imageBlocked || !policy || JSON.stringify(generated.imageService) !== JSON.stringify(grant.imageService) || generated.maxCostMicrosPerCall !== grant.imageService?.maxCostMicrosPerCall || generated.reviewCeilingMicros !== policy['expert-critic'].maxCostMicrosPerCall || generated.selectorCeilingMicros !== policy['expert-critic'].maxCostMicrosPerCall) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          const map = (grant.variantRequests ??= new Map());
          const prior = map.get(generated.requestId);
          if (prior || map.size >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          const record: VariantRequestRecord = { taskId: generated.taskId, intentEpoch: generated.intentEpoch, requestId: generated.requestId, controller: new AbortController(), pending: new Set(), generationAttached: true, generationAdmitted: false, batch: null, revoked: false, failedCleanup: false, drain: null, result: null };
          map.set(generated.requestId, record);
          ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
        } else if (path === '/v1/image-variants/select' || path === '/v1/image-variants/finish') {
          const selection = path === '/v1/image-variants/select' ? parseGeneralImageImageVariantsSelectRequest(value) : null;
          const finished = path === '/v1/image-variants/finish' ? parseGeneralImageImageVariantsFinishRequest(value) : null;
          const target = selection ?? finished, grant = target ? liveGrant(target.taskId) : null;
          const record = target && grant ? [...(grant.variantRequests?.values() ?? [])].find(entry => entry.intentEpoch === target.intentEpoch && entry.batch?.batchId === target.batchId) ?? null : null;
          if (!target || !grant || finiteChild(target.taskId) || !ordinaryTaskIds.has(target.taskId) || grant.intentEpoch !== target.intentEpoch || !record || record.revoked || (selection && (!record.batch?.active || grant.variants !== record.batch)) || (finished && !grant.variants?.matches(finished.taskId, finished.intentEpoch, finished.batchId))) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
        } else if (path === '/v1/turn') {
          const previewTurn = parseGeneralImageModelRequest(value);
          if (!previewTurn) { send(response, 400, { code: 'invalid-request' }, origin); return; }
          const outputId = previewTurn.workingReview?.outputId;
          const record = outputId && existing ? [...(existing.variantRequests?.values() ?? [])].find(entry => entry.batch?.ownsOutput(outputId)) ?? null : null;
          if (record) {
            if (record.revoked || existing?.intentEpoch !== record.intentEpoch || previewTurn.intentEpoch !== record.intentEpoch || previewTurn.role !== 'critic' || existing?.variants !== record.batch || !record.batch?.allowsReview(outputId)) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
            ({ record: variantRecord, signal: opSignal, releasePending: releaseVariantPending } = attachVariantRecord(record));
          }
        }
        releaseTask = await scheduler.acquireTask(value.taskId, opSignal);
        if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        if (!beforeDeadline(existing)) throw new Error('cancelled');
      }
      const child = operation.taskId ? finiteChild(operation.taskId) : null;
      if (operation.taskId && (cohort?.hasTask(operation.taskId)||collection?.hasTask(operation.taskId)||ordinaryTaskIds.has(operation.taskId)&&!grants.has(operation.taskId)) && !child) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const activeVariants=operation.taskId?grants.get(operation.taskId)?.variants:null;
      if(activeVariants?.active&&!['/v1/turn','/v1/image-variants/select','/v1/image-variants/finish'].includes(path)){send(response,409,{code:'image-variants-review-required'},origin);return;}
      if(compact){
        const derived=collection&&child?.kind==='collection'?collection.deriveExperiment(compact):null;
        if(!derived||!beforeDeadline(grants.get(compact.taskId))||!child?.current()){send(response,409,{code:'task-unavailable'},origin);return;}
        // Both transports enter the same dispatcher and consume its original-execution gate once.
        value=derived;path='/v1/experiment';
      }
      if (child && !['/v1/turn', '/v1/experiment', '/v1/image-edit', '/v1/method/region-prepare','/v1/collection/repair/propose','/v1/collection/repair/execute'].includes(path)) { send(response, 403, { code: 'task-unavailable' }, origin); return; }
      if(path==='/v1/diagnostic-candidate'){
        const parsed=parseGeneralImageDiagnosticCandidateRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!grant.sharing||grant.diagnosticCandidateEnded||grant.diagnosticCandidateBlocked||!grant.workingContext?.diagnosticCandidate?.ready||!diagnosticCandidateContext(grant.workingContext)||grant.intentEpoch!==parsed.intentEpoch||grant.experiments>=GENERAL_IMAGE_LIMITS.maxExperiments||parsed.selection.observationRevision<=(grant.diagnosticCandidateThrough??-1)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const regions=taskRegions(grant,parsed.taskId,parsed.assets),registry=grant.diagnosticCandidate;
        if(!regions||sourceDigest(regions.sourceAsset())!==parsed.sourceDigest||!registry||!registry.active()){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const resolved=await grant.working?.resolveDiagnosticOutput(parsed.selection,parsed.taskId,parsed.intentEpoch,controller.signal);
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&!grant.diagnosticCandidateEnded&&grant.diagnosticCandidate===registry&&registry.active();
        if(!resolved||getDiagnosticOutputReadIdentity(resolved.witness)!==registry.identity||!current()||!await options.runner.available()){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        releaseSlot=await scheduler.acquireSandbox(controller.signal);if(!current())return;
        const reservation=registry.reserve(parsed,resolved);if(!reservation){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        grant.experiments++;operation.computeStarted=true;armTaskDeadline(grant);
        try{const result=await registry.run(reservation,options.runner,controller.signal);if(current())send(response,200,result,origin);}
        catch{try{await options.runner.cancel(parsed.taskId);}catch(error){quarantine();throw error;}if(current())send(response,200,{kind:'refused',diagnostic:{stage:'runtime',code:'runtime-unavailable',exceptionClass:null,programLine:null}},origin);}
        return;
      }
      if(path==='/v1/diagnostic-raster'){
        const parsed=parseGeneralImageDiagnosticRasterRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.sharing||grant.diagnosticRetired||grant.diagnosticBlocked||!grant.workingContext?.diagnosticRaster?.ready||!diagnosticRasterOriginalContext(grant.workingContext)||grant.intentEpoch!==parsed.intentEpoch||grant.experiments>=GENERAL_IMAGE_LIMITS.maxExperiments){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const regions=taskRegions(grant,parsed.taskId,parsed.assets);
        const originalMask=parsed.assets.find(asset=>asset.role==='mask');
        const admittedSupport=grant.intermediateAdmission?(originalMask?sourceDigest(originalMask):createHash('sha256').update(new Uint8Array(parsed.assets[0]!.width*parsed.assets[0]!.height*4).fill(255)).digest('hex')):null;
        if(!regions||sourceDigest(regions.sourceAsset())!==parsed.sourceDigest||grant.intermediateAdmission&&(grant.intermediateAdmission.sourceSha256!==parsed.sourceDigest||grant.intermediateAdmission.finalSupportSha256!==admittedSupport)){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===regions&&!grant.diagnosticRetired;
        if(!await options.runner.available()||!current()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        if(!grant.diagnosticRasters)grant.diagnosticRasters=new DiagnosticRasterRegistry({budget:grant.diagnosticBudget??=new DiagnosticMapBudget(),taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,source:regions.sourceAsset(),mask:parsed.assets.find(asset=>asset.role==='mask')??null,expiresAt:grant.expires,isCurrent:()=>!closing&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===regions&&!grant.diagnosticRetired});
        const registry=grant.diagnosticRasters;
        releaseSlot=await scheduler.acquireSandbox(controller.signal);
        if(!current()||grant.diagnosticRasters!==registry){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const reserved=registry.reserve(parsed);
        if(!reserved){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        grant.experiments++;operation.computeStarted=true;armTaskDeadline(grant);
        try {
          const result=await registry.run(reserved,options.runner,controller.signal);
          if(current()&&grant.diagnosticRasters===registry)send(response,200,result,origin);
        } catch {
          try{await options.runner.cancel(parsed.taskId);}catch(cleanupError){quarantine();throw cleanupError;}
          if(current())send(response,200,{kind:'refused',diagnostic:{stage:'runtime',code:'runtime-unavailable',exceptionClass:null,programLine:null}},origin);
        }
        return;
      }
      if(path==='/v1/collection/repair/propose'){
        const parsed=parseGeneralImageCollectionRepairProposeRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||!collection||child?.kind!=='collection'){send(response,409,{code:'task-unavailable'},origin);return;}
        const current=await routingPolicy(controller.signal);
        if(!current||!beforeDeadline(grant)||grant.modelPolicy!==JSON.stringify(current.policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
        releaseSlot=await scheduler.acquireModel(controller.signal);
        const checked=await routingPolicy(controller.signal);
        if(!checked||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.modelPolicy!==JSON.stringify(checked.policy)||grant.calls>=GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls){send(response,409,{code:'task-unavailable'},origin);return;}
        const started=await collection.startRepair(parsed,controller.signal);
        if(!started||!beforeDeadline(grant)||!collection.current(started.child)){send(response,409,{code:'task-unavailable'},origin);return;}
        if(!options.backend.proposeCollectionRepair){const declined=await collection.declineRepair(started.child,'unavailable',null,true);if(beforeDeadline(grant))send(response,200,declined,origin);return;}
        const ceiling=checked.policy.routine.maxCostMicrosPerCall,identity={taskId:parsed.taskId,intentEpoch:0,routing:{route:'routine' as const,reason:'routine' as const}};
        if(grant.maxModelCost-grant.modelCost<ceiling){collection.finish(started.child);send(response,409,{code:'model-budget-exhausted'},origin);return;}
        const reservation=await collection.reserve(started.child,'model',ceiling,controller.signal);
        if(!reservation||!beforeDeadline(grant)||!collection.current(started.child)){send(response,409,{code:'task-unavailable'},origin);return;}
        const dispatchPolicy=await routingPolicy(controller.signal);
        if(!dispatchPolicy||grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy)||!beforeDeadline(grant)||!collection.current(started.child)){collection.finish(started.child);send(response,409,{code:'routing-policy-changed'},origin);return;}
        grant.calls++;grant.modelCost+=ceiling;
        try{
          const raw=await options.backend.proposeCollectionRepair(started.model,controller.signal,Math.min(requestDeadline,grant.expires));
          const observed=observedModelCost(raw.receipt,identity,checked.policy,ceiling);await collection.settle(reservation,observed);
          if(observed>ceiling){grant.modelCost+=observed-ceiling;send(response,502,{code:'invalid-provider-result'},origin);return;}
          const receipt=bindReceipt(raw.receipt,identity,checked.policy,ceiling);
          if(!receipt?.usage||receipt.reservedMicros!==ceiling){await collection.declineRepair(started.child,'unavailable',receipt,false);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(!beforeDeadline(grant)||!collection.current(started.child))return;
          const settledPolicy=await routingPolicy(controller.signal);
          if(!settledPolicy||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)||!beforeDeadline(grant)||!collection.current(started.child)){await collection.declineRepair(started.child,'unavailable',null,false);send(response,409,{code:'routing-policy-changed'},origin);return;}
          const result=await collection.repairDecision(started.child,{proposal:raw.proposal,receipt},controller.signal);
          if(result&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response,200,result,origin);
        }catch(error){
          const observed=error instanceof GeneralImageModelTurnError?observedModelCost(error.receipt,identity,checked.policy,ceiling):ceiling;
          await collection.settle(reservation,observed);if(observed>ceiling)grant.modelCost+=observed-ceiling;
          if(!started.child.terminal)await collection.declineRepair(started.child,'unavailable',error instanceof GeneralImageModelTurnError?bindReceipt(error.receipt,identity,checked.policy,ceiling):null,false);
          if(!started.child.terminal)collection.finish(started.child);
          if(beforeDeadline(grant))send(response,502,{code:'worker-failed'},origin);
        }
        return;
      }
      if(path==='/v1/collection/repair/execute'){
        const parsed=parseGeneralImageCollectionRepairExecuteRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||!collection||child?.kind!=='collection'||grant.experiments>=GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.experiments){send(response,409,{code:'task-unavailable'},origin);return;}
        releaseSlot=await scheduler.acquireSandbox(controller.signal);
        const current=await routingPolicy(controller.signal);
        if(!current||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.modelPolicy!==JSON.stringify(current.policy)){send(response,409,{code:'routing-policy-changed'},origin);return;}
        const consumed=await collection.consumeRepair(parsed,controller.signal);
        if(!consumed||!await validMethodExecution(consumed.request,grant.assets)||!beforeDeadline(grant)||!collection.current(consumed.child)){if(consumed)collection.finish(consumed.child);send(response,409,{code:'task-unavailable'},origin);return;}
        const dispatchPolicy=await routingPolicy(controller.signal);
        if(!dispatchPolicy||grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy)||!beforeDeadline(grant)||!collection.current(consumed.child)){collection.finish(consumed.child);send(response,409,{code:'routing-policy-changed'},origin);return;}
        grant.experiments++;operation.computeStarted=true;
        try{
          const outcome=parseGeneralImageExperimentOutcome(await options.runner.experiment(consumed.request,controller.signal));
          if(!outcome||outcome.kind!=='candidate'||!await collection.candidate(consumed.child,outcome.pixels)){collection.finish(consumed.child);if(beforeDeadline(grant))send(response,502,{code:'invalid-worker-result'},origin);return;}
          if(outcome&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response,200,{variant:consumed.variant,outcome},origin);
        }catch(error){collection.finish(consumed.child);throw error;}
        return;
      }
      if (path === '/v1/image-variants' || path === '/v1/image-variants/select' || path === '/v1/image-variants/finish') {
        const generated=path==='/v1/image-variants'?parseGeneralImageImageVariantsRequest(value):null;
        const selection=path==='/v1/image-variants/select'?parseGeneralImageImageVariantsSelectRequest(value):null;
        const finished=path==='/v1/image-variants/finish'?parseGeneralImageImageVariantsFinishRequest(value):null;
        const input=generated??selection??finished,grant=input?liveGrant(input.taskId):null;
        if(!input||!grant||child||!ordinaryTaskIds.has(input.taskId)||grant.intentEpoch!==input.intentEpoch||variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(finished){
          if(!grant.variants?.matches(finished.taskId,finished.intentEpoch,finished.batchId)||grant.variants.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          grant.variants.finish();send(response,200,{...finished,finished:true},origin);return;
        }
        if(!grant.images||!grant.sharing||generated&&grant.imageBlocked||grant.intermediateAdmission||grant.assets.some(asset=>asset.role==='reference')||!grant.workingContext||!options.backend.selectImageVariant){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const epoch=input.intentEpoch,policyIdentity=grant.modelPolicy,imageIdentity=JSON.stringify(grant.imageService);
        const current=()=>beforeDeadline(grant)&&liveGrant(input.taskId)===grant&&grant.intentEpoch===epoch&&grant.modelPolicy===policyIdentity&&JSON.stringify(grant.imageService)===imageIdentity&&!variantRecord?.revoked;
        const verifyCurrent=async(signal:AbortSignal=opSignal)=>{
          const status=await options.backend.status(signal);
          return current()&&variantsCapability(status).ready&&JSON.stringify(status.modelRouting)===policyIdentity&&JSON.stringify(status.imageService)===imageIdentity;
        };
        if(!await verifyCurrent(opSignal)||!current()){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        if(selection){
          const batch=grant.variants;
          const result=batch&&!batch.revoked?await batch.select(selection,{selectImageVariant:(request,signal,deadlineAt)=>options.backend.selectImageVariant!(request,signal,deadlineAt)},signal=>scheduler.acquireModel(signal),verifyCurrent,opSignal,Math.min(requestDeadline,grant.expires)):null;
          if(!result||!current()||batch?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          send(response,200,result,origin);return;
        }
        if(!generated||!variantRecord||variantRecord.revoked||grant.variants?.active||!variantsScopeNegotiable(grant)){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const admittedRecord = variantRecord;
        const regions=taskRegions(grant,generated.taskId,[generated.source,...(generated.mask?[generated.mask]:[])]);
        const policy=parseGeneralImageModelRoutingPolicy(JSON.parse(grant.modelPolicy));
        if(!regions||!policy||JSON.stringify(generated.imageService)!==imageIdentity||generated.maxCostMicrosPerCall!==grant.imageService?.maxCostMicrosPerCall||generated.reviewCeilingMicros!==policy['expert-critic'].maxCostMicrosPerCall||generated.selectorCeilingMicros!==policy['expert-critic'].maxCostMicrosPerCall){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const working=await outputRegistry(grant,generated.taskId,generated.source,generated.mask);
        if(!working||!current()||admittedRecord.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const count=generated.variants.length;
        const capacity=imageVariantsCapacity(grant,policy,generated.maxCostMicrosPerCall,working.variantCandidateSlots(),generated.source.width,generated.source.height,generated.mask!==null);
        if((count!==2&&count!==3)||capacity.maxVariantsNow<count||!imageVariantsFitBounds({width:generated.source.width,height:generated.source.height,hasMask:generated.mask!==null,variants:count,availableCandidateSlots:capacity.candidateSlots})){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const pins=working.reserveVariantOutputs(count);
        if(!pins){send(response,409,{code:'image-variants-unavailable'},origin);return;}
        const batchCurrent=()=>!closing&&liveGrant(input.taskId)===grant&&grant.intentEpoch===epoch&&grant.modelPolicy===policyIdentity&&JSON.stringify(grant.imageService)===imageIdentity&&grant.working===working&&!admittedRecord.revoked;
        const batch=new ImageVariantsBatch(generated,working,grant,policy,batchCurrent,pins,admittedRecord.controller);
        admittedRecord.batch=batch;admittedRecord.generationAdmitted=true;grant.variants=batch;
        try {
          const result=await batch.generate({imageEdit:(request,signal)=>options.backend.imageEdit(request,signal),acquireImage:signal=>scheduler.acquireImage(signal),verifyCurrent,signal:opSignal});
          if(admittedRecord.revoked||!await verifyCurrent(opSignal)||!current()||grant.variants!==batch){batch.finish();if(!controller.signal.aborted)send(response,409,{code:'image-variants-unavailable'},origin);return;}
          send(response,200,result,origin);
        }catch(error){if(grant.variants===batch)grant.variants=undefined;batch.finish();throw error;}
        return;
      }
      if (path === '/v1/native-adjustment/attest-base'||path === '/v1/native-adjustment/consume-base') {
        if(!nativeAdjustmentAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
        const attestation=path==='/v1/native-adjustment/attest-base'?parseGeneralImageNativeAdjustmentBaseRequest(value):null;
        const consumption=path==='/v1/native-adjustment/consume-base'?parseGeneralImageNativeAdjustmentBaseConsumeRequest(value):null;
        const parsed=attestation??consumption,grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.sharing||!grant.working){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        const registry=grant.working;
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.working===registry&&grant.intentEpoch===parsed.intentEpoch;
        if(!current()){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        const result=attestation?await registry.attestNativeBase(attestation,controller.signal):consumption?await registry.consumeNativeBase(consumption,controller.signal):null;
        if(!result||!current()){send(response,409,{code:'native-adjustment-base-unavailable'},origin);return;}
        send(response,200,result,origin);return;
      }
      if (path === '/v1/repair-input/activate' || path === '/v1/repair-input/local-activate') {
        const local=path === '/v1/repair-input/local-activate';
        const parsed=local?parseGeneralImageLocalRepairActivationRequest(value):parseGeneralImageRepairActivationRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if(!parsed||!grant||child||!ordinaryTaskIds.has(parsed.taskId)||!grant.images||!local&&grant.imageBlocked||!grant.sharing||!grant.working){send(response,409,{code:'repair-input-unavailable'},origin);return;}
        const registry=grant.working;
        const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.working===registry&&grant.intentEpoch===parsed.intentEpoch;
        try {
          const policy=await routingPolicy(controller.signal);
          if(!policy||!current()||grant.modelPolicy!==JSON.stringify(policy.policy)||(!local||policy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(policy.imageService)){registry.revoke();send(response,409,{code:'repair-input-unavailable'},origin);return;}
          const activation=await (parsed.purpose==='reviewed-local-integration'?registry.activateLocalRepair(parsed,controller.signal):registry.activateRepair(parsed,controller.signal));
          if(!activation||!current()){send(response,409,{code:'repair-input-unavailable'},origin);return;}
          const after=await routingPolicy(controller.signal);
          if(!after||!current()||grant.modelPolicy!==JSON.stringify(after.policy)||(!local||after.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(after.imageService)){registry.revoke();send(response,409,{code:'repair-input-unavailable'},origin);return;}
          send(response,200,activation,origin);return;
        } catch(error){registry.revoke();throw error;}
      }
      if (path === '/v1/working-input/activate') {
        const parsed=parseGeneralImageWorkingActivationRequest(value),grant=parsed?liveGrant(parsed.taskId):null;
        if (!parsed || !grant || child || !ordinaryTaskIds.has(parsed.taskId) || !grant.images || grant.imageBlocked || !grant.working) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        const current=await routingPolicy(controller.signal);
        if (!current || grant.modelPolicy!==JSON.stringify(current.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(current.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
        const activation=await grant.working.activate(parsed,controller.signal);
        if (!activation) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        const after=await routingPolicy(controller.signal);
        if (!after || grant.modelPolicy!==JSON.stringify(after.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(after.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
        send(response,200,activation,origin); return;
      }
      let turn = path === '/v1/turn' ? parseGeneralImageModelRequest(value) : null;
      if(activeVariants?.active&&turn&&!(turn.role==='critic'&&activeVariants.matches(turn.taskId,turn.intentEpoch,activeVariants.batchId)&&activeVariants.allowsReview(turn.workingReview?.outputId))&&!(turn.role==='planner'&&turn.intentEpoch>activeVariants.request.intentEpoch)){send(response,409,{code:'image-variants-review-required'},origin);return;}
      if(variantRecord&&(variantRecord.revoked||!variantRecord.batch?.active||grants.get(turn?.taskId??'')?.variants!==variantRecord.batch||!variantRecord.batch.allowsReview(turn?.workingReview?.outputId))){send(response,409,{code:'image-variants-unavailable'},origin);return;}
      if(turn?.methodSupportSet&&JSON.stringify(turn.methodSupportSet)!==JSON.stringify(supportSetCap)){send(response,409,{code:'method-support-set-unavailable'},origin);return;}
      if(turn?.methodPreparedReference&&JSON.stringify(turn.methodPreparedReference)!==JSON.stringify(preparedReferenceCap)){send(response,409,{code:'method-prepared-reference-unavailable'},origin);return;}
      if (path === '/v1/turn' && !turn) { send(response, 400, { code: 'invalid-request' }, origin); return; }
      if(turn?.continuationReview&&!continuationReviewAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(turn?.qualityEvidence&&!qualityEvidenceAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if(turn?.nativeAdjustmentStep&&!nativeAdjustmentAvailable()){send(response,426,{code:'worker-update-required'},origin);return;}
      if (turn?.routing.reason==='generative-review'&&typeof options.backend.propose!=='function') { send(response,426,{code:'worker-update-required'},origin); return; }
      if ((turn?.cohortBinding||turn?.collectionBinding) && !child) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (child && turn) {
        const qualityContext=turn.qualityEvidence;
        const collectionChild=child.kind==='collection'?collection?.child(child.taskId):null;
        const retained=child.kind==='collection'?collectionChild:cohort?.child(child.taskId);
        const source=retained?.source,candidate=retained?.candidate,candidateDigest=retained?.candidateDigest;
        const binding=collectionChild?JSON.stringify(collectionChild.binding):null;
        const qualityCurrent=()=>beforeDeadline(grants.get(child.taskId))&&child.current()&&!child.terminal&&(child.kind==='collection'?collection?.child(child.taskId):cohort?.child(child.taskId))===retained&&retained?.source===source&&retained?.candidate===candidate&&retained?.candidateDigest===candidateDigest&&(!collectionChild||!!collection?.current(collectionChild)&&JSON.stringify(collectionChild.binding)===binding);
        if(turn.qualityEvidence&&(!source||!candidate||!candidateDigest||sourceDigest(candidate)!==candidateDigest||turn.qualityEvidence.reviewUnitId!=='candidate'||!await verifyWorkerQualityReview(turn,source,candidate,qualityCurrent)||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        turn = await child.criticRequest(turn);
        if (!turn || !beforeDeadline(grants.get(child.taskId)) || !child.current()) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if(qualityContext&&(!turn.qualityEvidence||JSON.stringify(turn.qualityEvidence)!==JSON.stringify(qualityContext)||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        if(turn.qualityEvidence&&(!source||!candidate||!await verifyWorkerQualityReview(turn,source,candidate,qualityCurrent)||!qualityCurrent())){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
      }
      const policy = turn ? await routingPolicy(opSignal) : null;
      if (turn && (!policy || turn.routingPolicyId !== policy.policy.policyId)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      releaseSlot = turn ? await scheduler.acquireModel(opSignal) : path === '/v1/image-edit' ? await scheduler.acquireImage(controller.signal) : path==='/v1/experiment'?await scheduler.acquireSandbox(controller.signal):await scheduler.acquireNative(controller.signal);
      if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
      if (!beforeDeadline(operation.taskId ? grants.get(operation.taskId) : undefined)) throw new Error('cancelled');
      let currentPolicy = policy;
      if (turn) {
        currentPolicy = await routingPolicy(opSignal);
        if (variantRecord?.revoked) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        if (!beforeDeadline(operation.taskId ? grants.get(operation.taskId) : undefined)) throw new Error('cancelled');
        if (!currentPolicy || JSON.stringify(currentPolicy.policy) !== JSON.stringify(policy?.policy)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      }
      if (path === '/v1/turn') {
        const parsed = turn!; const admittedPolicy = currentPolicy!.policy; const currentImageService = currentPolicy!.imageService;
        const matchesImageService = (expected: GeneralImageWorkerStatus['imageService'], actual: GeneralImageWorkerStatus['imageService'] | undefined): boolean => JSON.stringify(expected) === JSON.stringify(actual ?? null);
        let grant = grants.get(parsed.taskId);
        if (!grant && ((parsed.imageService && !matchesImageService(currentImageService, parsed.imageService)) || (parsed.imageServicesAllowed && (!currentImageService || (currentImageService.provider !== 'openai' && !parsed.imageService))))) { send(response, 409, { code: 'image-service-changed' }, origin); return; }
        const identity = JSON.stringify({ goal: parsed.goal, assets: parsed.assets });
        const suppliedReference=parsed.originalReferenceAdmission,currentReference=currentPolicy!.originalReference;
        if(suppliedReference&&(grant?JSON.stringify(suppliedReference)!==JSON.stringify(grant.originalReferenceAdmission):child||!parsed.imageServicesAllowed||!currentReference?.ready||suppliedReference.recipientDigest!==currentReference.recipientDigest||JSON.stringify(suppliedReference.imageService)!==JSON.stringify(currentImageService)||parsed.assets.some(asset=>asset.role==='reference')||parsed.intermediateAdmission!==undefined)){send(response,409,{code:'original-reference-unavailable'},origin);return;}

        if (parsed.intermediateAdmission && (child || !parsed.shareEvidence || (!grant && !parsed.imageServicesAllowed) || parsed.assets.some(asset=>asset.role==='reference') || parsed.assets.filter(asset=>asset.role==='source').length!==1 || parsed.assets.some(asset=>asset.width*asset.height>GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS))) { send(response,409,{code:'intermediate-unavailable'},origin);return; }
        if (!grant && parsed.intermediateAdmission) { const status=await options.backend.status(controller.signal);const ready=await options.runner.available();if(!beforeDeadline()||!intermediateCapability(status,ready).ready){send(response,409,{code:'intermediate-unavailable'},origin);return;} }
        if (!grant && parsed.role === 'planner' && (parsed.routing.route === 'routine' || (parsed.routing.route === 'repair' && parsed.routing.reason === 'method-development')) && !revokedUnknown.has(parsed.taskId) && !ordinaryTaskIds.has(parsed.taskId) && !cohort?.hasTask(parsed.taskId) && !collection?.hasTask(parsed.taskId) && grants.size < MAX_TASKS) {
          grant = { ...(suppliedReference?{originalReferenceAdmission:suppliedReference}:{}), ...(parsed.intermediateAdmission?{intermediateAdmission:parsed.intermediateAdmission}:{}), expires: Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs, maxCost: parsed.maxImageCostMicros, maxModelCost: parsed.maxModelCostMicros, ...(parsed.maxModelCalls === undefined ? {} : { maxModelCalls: parsed.maxModelCalls }), modelPolicy: JSON.stringify(admittedPolicy), sharing: parsed.shareEvidence, identity, assets: parsed.assets, images: parsed.imageServicesAllowed, imageBlocked: false, imageService: parsed.imageServicesAllowed ? currentImageService : null, calls: 0, repairCalls: 0, modelCost: 0, heldModelMicros: 0, heldModelCalls: 0, experiments: 0, imageCalls: 0, regionCalls: 0, reservedRegionCalls: 0, cost: 0, intentEpoch: null, revoked: false, preparations: new GeneralImageMethodRegionPreparations(parsed.taskId), regions: null, working: null, workingContext: null };
          rememberTaskId(ordinaryTaskIds, parsed.taskId);grants.set(parsed.taskId, grant);
        }
        if (!grant || JSON.stringify(parsed.intermediateAdmission??null)!==JSON.stringify(grant.intermediateAdmission??null) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || !advanceIntent(grant, parsed.intentEpoch) || grant.calls >= (collection?.child(parsed.taskId)?.session.manifest.numericRepair ? GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.modelCalls : generalImageModelCallCap(grant.maxModelCalls)) || (parsed.maxModelCalls ?? null) !== (grant.maxModelCalls ?? null) || identity !== grant.identity || parsed.maxImageCostMicros !== grant.maxCost || parsed.maxModelCostMicros !== grant.maxModelCost || parsed.shareEvidence !== grant.sharing || (parsed.imageServicesAllowed && !grant.images)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (grant.intermediateRetirement) { await grant.intermediateRetirement; if (!beforeDeadline(grant)) return; }
        if (grant.images && ((currentImageService && !matchesImageService(grant.imageService, currentImageService)) || (parsed.imageService && !matchesImageService(grant.imageService, parsed.imageService)) || (parsed.imageServicesAllowed && grant.imageService?.provider !== 'openai' && !parsed.imageService))) { if(grant.intermediateHost)retireGrant(grant);send(response, 409, { code: 'image-service-changed' }, origin); return; }
        if (grant.modelPolicy !== JSON.stringify(admittedPolicy)) { if(grant.intermediateHost)retireGrant(grant);send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
        if (parsed.routing.route === 'repair' && grant.repairCalls >= admittedPolicy.maxRepairCallsPerTask) { send(response, 409, { code: 'model-repair-limit-reached' }, origin); return; }
        let workingReview: WorkingInputReviewToken | null = null;
        let variantReviewRequest: GeneralImageModelRequest | null = null;
        const {originalReferenceAdmission:_submittedReferenceAdmission,intermediateTask:_submittedIntermediateTask,...withoutSubmittedIntermediate}=parsed;
        let providerRequest: GeneralImageModelRequest={...withoutSubmittedIntermediate,...(parsed.role==='planner'&&grant.intermediateAdmission?{intermediateTask:intermediateSummary(grant,parsed.taskId)}:{})};
        if (!child) {
          if(parsed.role==='planner'){const {diagnosticCandidateSelection:_transientSelection,...workingContext}=parsed;grant.workingContext=workingContext;grant.diagnosticCandidateBlocked=!diagnosticCandidateContext(parsed);grant.diagnosticBlocked=!diagnosticRasterOriginalContext(parsed);}
          const scope=grant.working?await grant.working.useContext(parsed):null;
          if (parsed.workingReview) {
            const checked=scope&&grant.working?await grant.working.prepareReview(parsed,opSignal):null;
            if(checked&&grant.working)pendingWorkingReview={registry:grant.working,token:checked.token};
            if (variantRecord?.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
            if (!checked || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'working-input-unavailable'},origin); return; }
            workingReview=checked.token;providerRequest=checked.request;
            variantReviewRequest={...checked.request,workingReview:parsed.workingReview};
          }
        } else if (parsed.workingReview) { send(response,409,{code:'working-input-unavailable'},origin); return; }
        if(parsed.continuationReview&&(!workingReview||!getVerifiedContinuationReview(providerRequest))){send(response,409,{code:'working-input-unavailable'},origin);return;}
        if(parsed.qualityEvidence&&(!providerRequest.qualityEvidence||JSON.stringify(providerRequest.qualityEvidence)!==JSON.stringify(parsed.qualityEvidence))){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
        if(providerRequest.qualityEvidence&&!workingReview&&!child){
          const context=providerRequest.qualityEvidence,sources=grant.assets.filter(asset=>asset.role==='source'),sourceInfo=sources[0];
          const fullCandidates=providerRequest.previews.filter(preview=>preview.role==='candidate'&&!preview.crop);
          const fullSources=providerRequest.previews.filter(preview=>preview.role==='source'&&!preview.crop);
          const source=grant.regions?.sourceAsset(),knownSource=source?sourceDigest(source):null;
          const composition=providerRequest.browserCompositionEvidence,regional=providerRequest.browserRegionMeasurement;
          const current=()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch;
          if(sources.length!==1||!sourceInfo||fullCandidates.length!==1||fullSources.length!==1||fullSources[0]!.assetId!==sourceInfo.id||fullCandidates[0]!.assetId===sourceInfo.id||providerRequest.previews.some(preview=>preview.role==='source'&&preview.assetId!==sourceInfo.id||preview.role==='candidate'&&preview.assetId!==fullCandidates[0]!.assetId)||source&&!knownSource||knownSource&&knownSource!==context.sourceSha256||composition&&(composition.sourceSha256!==context.sourceSha256||composition.candidateSha256!==context.candidateSha256)||regional&&(regional.sourceSha256!==context.sourceSha256||regional.candidateSha256!==context.candidateSha256)){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          if(source&&!await verifyWorkerQualitySourcePreviews(providerRequest,source,current)){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          // Native candidate identities remain host reports; retained source pixels constrain source identity and every submitted source view.
          const checked=await verifyGeneralImageQualityReviewContext(context,providerRequest.previews,{taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,reviewUnitId:fullCandidates[0]!.assetId,sourceSha256:knownSource??composition?.sourceSha256??regional?.sourceSha256??context.sourceSha256,candidateSha256:composition?.candidateSha256??regional?.candidateSha256??context.candidateSha256,sourceWidth:sourceInfo.width,sourceHeight:sourceInfo.height},current);
          if(!checked||!current()){send(response,409,{code:'quality-evidence-unavailable'},origin);return;}
          providerRequest={...providerRequest,qualityEvidence:checked};
        }
        const continuationKind=getVerifiedContinuationReview(providerRequest)?.kind;
        const localContinuation=continuationKind==='reviewed-local-integration'||continuationKind==='accepted-current-region';
        if (workingReview) {
          const dispatchPolicy=await routingPolicy(opSignal);
          if (variantRecord?.revoked) { send(response,409,{code:'image-variants-unavailable'},origin); return; }
          if (!dispatchPolicy || grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy) || (!localContinuation||dispatchPolicy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(dispatchPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'routing-policy-changed'},origin); return; }
        }
        const {repairReviewVersion:_repairReviewVersion,intermediateAdmission:_intermediateAdmission,intermediateTask:_projectedIntermediateTask,...withoutIntermediateAuthority}=providerRequest;
        const projectedRequest: GeneralImageModelRequest={...withoutIntermediateAuthority,...(parsed.role==='planner'&&grant.intermediateAdmission?{intermediateTask:intermediateSummary(grant,parsed.taskId)}:{})};
        copyVerifiedContinuationReview(providerRequest,projectedRequest);
        let backendRequest=grant.imageBlocked ? { ...projectedRequest, imageServicesAllowed: false } : projectedRequest;
        copyVerifiedContinuationReview(projectedRequest,backendRequest);
        const {imageVariants:_submittedVariantsCapacity,...withoutVariants}=backendRequest;
        const variantsSource=grant.assets.find(asset=>asset.role==='source');
        const variantsCapacity=parsed.imageVariants&&parsed.role==='planner'&&!child&&!grant.intermediateAdmission&&!grant.imageBlocked&&!grant.variants?.active&&grant.images&&grant.sharing&&currentImageService&&variantsSource&&typeof options.backend.selectImageVariant==='function'&&!grant.assets.some(asset=>asset.role==='reference')
          ? imageVariantsCapacity({...grant,calls:grant.calls+1,modelCost:grant.modelCost+admittedPolicy[parsed.routing.route].maxCostMicrosPerCall},admittedPolicy,currentImageService.maxCostMicrosPerCall,grant.working?.variantCandidateSlots()??GENERAL_IMAGE_LIMITS.maxCandidates,variantsSource.width,variantsSource.height,grant.assets.some(asset=>asset.role==='mask')) : null;
        const variantsProjection:GeneralImageModelRequest={...withoutVariants,...(variantsCapacity?{imageVariants:variantsCapacity}:{})};
        copyVerifiedContinuationReview(backendRequest,variantsProjection);backendRequest=variantsProjection;
        if(parsed.continuationReview&&!getVerifiedContinuationReview(backendRequest)){send(response,409,{code:'working-input-unavailable'},origin);return;}
        const candidateEvidence=(backendRequest.diagnosticCandidates?.length??0)>0||backendRequest.previews.some(view=>view.role==='diagnostic-output'||view.role==='diagnostic-map'||view.assetId.startsWith('diagnostic-output-')||view.assetId.startsWith('diagnostic-map-'));
        const candidateOptIn=backendRequest.diagnosticCandidate!==undefined&&!child&&!grant.diagnosticCandidateEnded&&!grant.diagnosticCandidateBlocked&&diagnosticCandidateContext(backendRequest);
        if((backendRequest.diagnosticCandidateSelection||backendRequest.diagnosticCandidateTarget)&&(!candidateOptIn||!backendRequest.diagnosticCandidateSelection||!grant.working||!grant.regions)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        let candidateIdentity=null;
        if(candidateOptIn&&backendRequest.diagnosticCandidateSelection&&grant.working&&grant.regions){
          const selection=backendRequest.diagnosticCandidateSelection;
          if(selection.observationRevision<=(grant.diagnosticCandidateThrough??-1)){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          const resolved=await grant.working.resolveDiagnosticOutput(selection,parsed.taskId,parsed.intentEpoch,controller.signal);
          candidateIdentity=resolved?getDiagnosticOutputReadIdentity(resolved.witness):null;
          if(!candidateIdentity||!resolved||!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          if(grant.diagnosticCandidate?.identity!==candidateIdentity){
            grant.diagnosticCandidate?.retire();grant.diagnosticCandidate=undefined;
            const diagnosticTaskId=parsed.taskId,diagnosticEpoch=parsed.intentEpoch;
            try{grant.diagnosticCandidate=new DiagnosticCandidateRegistry({source:grant.regions.sourceAsset(),mask:resolved.originalMask,witness:resolved.witness,budget:grant.diagnosticBudget??=new DiagnosticMapBudget(),isCurrent:()=>!closing&&liveGrant(diagnosticTaskId)===grant&&grant.intentEpoch===diagnosticEpoch&&!grant.diagnosticCandidateEnded});}catch{send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
          }
        }
        if(backendRequest.diagnosticCandidateTarget&&(!candidateIdentity||JSON.stringify(backendRequest.diagnosticCandidateTarget)!==JSON.stringify(diagnosticCandidateTarget(candidateIdentity)))){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const candidateRegistry=grant.diagnosticCandidate;
        if(candidateEvidence&&(!candidateIdentity||!candidateRegistry||!candidateRegistry.verifyPlannerEvidence(backendRequest))){send(response,409,{code:'diagnostic-candidate-unavailable'},origin);return;}
        const {diagnosticCandidateSelection:_candidateSelection,diagnosticCandidateTarget:_candidateTarget,diagnosticCandidates:_candidateRecords,diagnosticCandidate:_candidateCapability,intermediateTask:_candidateIntermediateSummary,...withoutCandidate}=backendRequest;
        const candidateProjection:GeneralImageModelRequest={...withoutCandidate,...(!candidateIdentity&&_candidateIntermediateSummary?{intermediateTask:_candidateIntermediateSummary}:{}),...(candidateOptIn&&candidateIdentity&&candidateRegistry?{diagnosticCandidate:diagnosticCandidateCapability(backendRequest.diagnosticCandidate?.ready===true&&candidateRegistry.available()),diagnosticCandidateTarget:diagnosticCandidateTarget(candidateIdentity),diagnosticCandidates:candidateRegistry.descriptors()}: {})};
        copyVerifiedContinuationReview(backendRequest,candidateProjection);backendRequest=candidateProjection;
        const candidateCurrent=()=>!candidateIdentity||(!grant.diagnosticCandidateEnded&&grant.diagnosticCandidate===candidateRegistry&&!!candidateRegistry?.active());
        if(candidateIdentity){operation.diagnosticCandidate=true;operation.diagnosticCandidateRevision=candidateIdentity.observationRevision;}
        const diagnosticEvidence=(backendRequest.diagnosticRasters?.length??0)>0||backendRequest.previews.some(preview=>preview.role==='diagnostic'||preview.assetId.startsWith('diagnostic-')&&!preview.assetId.startsWith('diagnostic-map-')&&!preview.assetId.startsWith('diagnostic-output-'));
        const diagnosticEligible=backendRequest.diagnosticRaster!==undefined&&!child&&!grant.diagnosticBlocked&&!grant.diagnosticRetired&&diagnosticRasterOriginalContext(backendRequest)&&await options.runner.available();
        if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant)return;
        if(diagnosticEvidence&&(!diagnosticEligible||!grant.diagnosticRasters||!await grant.diagnosticRasters.verifyPlannerEvidence(backendRequest))){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        const {diagnosticRaster:_submittedDiagnosticCapability,diagnosticRasters:_submittedDiagnosticRecords,...withoutDiagnostic}=backendRequest;
        const diagnosticProjection:GeneralImageModelRequest={...withoutDiagnostic,...(diagnosticEligible?{diagnosticRaster:diagnosticRasterCapability(backendRequest.diagnosticRaster?.ready===true&&(grant.diagnosticBudget?.remaining??2)>0&&(!grant.diagnosticRasters||grant.diagnosticRasters.available())),diagnosticRasters:grant.diagnosticRasters?.descriptors()??[]}: {})};
        copyVerifiedContinuationReview(backendRequest,diagnosticProjection);backendRequest=diagnosticProjection;
        const diagnosticRegistry=grant.diagnosticRasters;
        const diagnosticCurrent=()=>!diagnosticEligible||(!grant.diagnosticRetired&&!grant.diagnosticBlocked&&grant.intentEpoch===parsed.intentEpoch&&grant.diagnosticRasters===diagnosticRegistry&&(!diagnosticRegistry||diagnosticRegistry.active()));
        if(diagnosticEligible)operation.diagnosticRaster=true;
        const {originalReference:_submittedReferenceCapability,originalReferenceEligible:_submittedReferenceEligibility,...withoutReference}=backendRequest;
        const referenceCoverage=grant.originalReferenceAdmission;
        const referenceEligible=parsed.role==='planner'&&parsed.originalReference!==undefined&&!!currentReference?.ready&&!!referenceCoverage&&referenceCoverage.recipientDigest===currentReference.recipientDigest&&JSON.stringify(referenceCoverage.imageService)===JSON.stringify(currentImageService)&&!child&&!parsed.loadedMethod&&!grant.intermediateAdmission&&!parsed.assets.some(asset=>asset.role==='reference')&&!!grant.regions&&!!grant.working?.canPlanOriginalReference(parsed);
        const referenceProjection:GeneralImageModelRequest={...withoutReference,...(parsed.role==='planner'&&backendRequest.imageServicesAllowed&&parsed.originalReference!==undefined&&currentReference?{originalReference:currentReference,originalReferenceEligible:referenceEligible}:{})};
        copyVerifiedContinuationReview(backendRequest,referenceProjection);backendRequest=referenceProjection;
        const coverageRegistry = grant.regions;
        if (backendRequest.role === 'planner' && backendRequest.shareEvidence && coverageRegistry) {
          const observations = (backendRequest.regions ?? []).slice(0, 6).flatMap(reference => {
            const live = coverageRegistry.reference(reference.id);
            const normalizedReference = reference.overlayPreviewId === reference.id ? { ...reference, overlayPreviewId: null } : reference;
            if (!live || (JSON.stringify(live) !== JSON.stringify(reference) && JSON.stringify(live) !== JSON.stringify(normalizedReference))) return [];
            const observation = coverageRegistry.coverageObservation(reference.id);
            return observation ? [observation] : [];
          });
          bindVerifiedMaskCoveragePlanning(backendRequest, observations, () => beforeDeadline(grant) && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch && !controller.signal.aborted && grant.regions === coverageRegistry && observations.every(observation => coverageRegistry.coverageObservation(observation.regionId) === observation));
        }
        const pythonTools = !child && parsed.role === 'planner' && ordinaryTaskIds.has(parsed.taskId) ? options.runner.qualifiedPythonTools?.() : null;
        if (pythonTools) bindGeneralImagePythonToolContext(backendRequest, pythonTools, () => beforeDeadline(grant) && grant.intentEpoch === parsed.intentEpoch && liveGrant(parsed.taskId) === grant && !controller.signal.aborted && JSON.stringify(options.runner.qualifiedPythonTools?.()) === JSON.stringify(pythonTools));
        const ceiling = admittedPolicy[parsed.routing.route].maxCostMicrosPerCall;
        const finalHold = !child && grant.intermediateHost ? await grant.intermediateHost.verifyFinalReview(providerRequest,()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant) : false;
        if (!beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) return;
        if (variantRecord && (variantRecord.revoked || !variantRecord.batch?.active || grant.variants !== variantRecord.batch || !variantRecord.batch.allowsReview(parsed.workingReview?.outputId))) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
        const variantHold=!!workingReview&&!!variantReviewRequest&&!!grant.variants?.reviewHold(variantReviewRequest,ceiling);
        const correction=grant.compositeReviewHold;
        const correctionHold=!!correction&&!!workingReview&&correction.intentEpoch===parsed.intentEpoch&&parsed.role==='critic'&&parsed.routing.route==='expert-critic'&&parsed.routing.reason==='generative-review'&&parsed.workingReview?.outputId===correction.outputId&&providerRequest.qualityEvidence?.candidateSha256===correction.candidatePixelDigest;
        if(correction&&parsed.role==='critic'&&!correctionHold){send(response,409,{code:'composite-final-review-required'},origin);return;}
        if (parsed.role==='critic' && grant.intermediateHost?.awaitingFinalReview && !finalHold) { send(response,409,{code:'intermediate-final-review-required'},origin);return; }
        if (!finalHold && !correctionHold && !variantHold && (grant.calls + grant.heldModelCalls >= generalImageModelCallCap(grant.maxModelCalls) || grant.maxModelCost - grant.modelCost - grant.heldModelMicros < ceiling)) { send(response, 409, { code: 'model-budget-exhausted' }, origin); return; }
        const reservation = child ? await child.reserve('model', ceiling, controller.signal) : null;
        if (child && (!reservation || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'model-budget-exhausted' }, origin); return; }
        if(!candidateCurrent()||!diagnosticCurrent()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
        if (finalHold) { if (!grant.intermediateHost?.consumeFinalHold()) { send(response,409,{code:'intermediate-unavailable'},origin);return; } }
        else if(variantHold){if(!grant.variants?.consumeReview(variantReviewRequest!,ceiling)){send(response,409,{code:'image-variants-unavailable'},origin);return;}grant.calls++;grant.modelCost+=ceiling;}
        else if(correctionHold){releaseCompositeReviewHold(grant,correction);grant.calls++;grant.modelCost+=ceiling;}
        else { grant.calls += 1; grant.modelCost += ceiling; }
        grant.repairCalls += Number(parsed.routing.route === 'repair');
        armTaskDeadline(grant);
        try {
          const rawResult=await options.backend.propose(backendRequest, opSignal, Math.min(requestDeadline, grant.expires));
          const observed=observedModelCost(rawResult.receipt,parsed,admittedPolicy,ceiling);
          const result = parseGeneralImageModelTurnResult(rawResult,preparedReferenceCap,supportSetCap);
          if (reservation) await reservation.settle(observed);
          if(observed>ceiling){grant.modelCost+=observed-ceiling;if(!child)retireGrant(grant);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          if(!candidateCurrent()||!diagnosticCurrent()){send(response,409,{code:'diagnostic-raster-unavailable'},origin);return;}
          const proposal = result && parseGeneralImageProposalForRole(result.proposal, parsed.role,preparedReferenceCap,supportSetCap);
          const receipt = result && bindReceipt(result.receipt, parsed, admittedPolicy, ceiling);
          if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) return;
          if (!proposal || !receipt || (parsed.planRequired && proposal.kind !== 'plan' && proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) || (proposal.kind === 'method-create' && (parsed.routing.route !== 'repair' || (proposal.definition.artifact.kind === 'image-service' && !parsed.imageServicesAllowed)))) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
          if(proposal.kind==='critique'&&(proposal.qualityEvidence?(!providerRequest.qualityEvidence||!validateGeneralImageQualityEvidence(proposal.qualityEvidence,providerRequest.qualityEvidence,parsed.requirements)||proposal.verdict==='accept'&&!generalImageQualityCoverage(providerRequest.qualityEvidence).individualFullView):providerRequest.qualityEvidence!==undefined)){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if (proposal.kind === 'intermediate-generate' || proposal.kind === 'intermediate-review' || proposal.kind === 'intermediate-compose') {
            const state = intermediateSummary(grant,parsed.taskId);
            const allowed = state && (proposal.kind === 'intermediate-generate' ? state.stage === 'available' && proposal.sourceAssetId === grant.assets.find(asset=>asset.role==='source')?.id && proposal.requirementIds.every(id=>parsed.requirements.some(requirement=>requirement.id===id))
              : proposal.kind === 'intermediate-review' ? state.stage === 'ready' && proposal.artifactId === state.artifactId
              : state.stage === 'usable' && proposal.artifactId === state.artifactId && proposal.useId === state.useId);
            if (!allowed) { send(response,502,{code:'invalid-provider-result'},origin);return; }
          }
          if(proposal.kind==='diagnostic-candidate'&&(!backendRequest.diagnosticCandidate?.ready||!candidateRegistry?.available())){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(proposal.kind==='diagnostic-raster'){
            const source=grant.assets.find(asset=>asset.role==='source');
            if(!backendRequest.diagnosticRaster?.ready||grant.diagnosticRasters&&!grant.diagnosticRasters.available()||!source||proposal.rect.x+proposal.rect.width>source.width||proposal.rect.y+proposal.rect.height>source.height){send(response,502,{code:'invalid-provider-result'},origin);return;}
          }
          if(parsed.role==='planner'&&(proposal.kind.startsWith('method-')||proposal.kind==='native-adjustment-step'||proposal.kind==='experiment'&&proposal.input!==undefined||proposal.kind==='plan'&&proposal.initialAction?.kind==='method-load')){grant.diagnosticBlocked=true;grant.diagnosticCandidateBlocked=true;}
          if(proposal.kind==='finish'){grant.diagnosticCandidateEnded=true;grant.diagnosticCandidate?.retire();}
          if(proposal.kind==='finish'||proposal.kind==='critique'&&proposal.verdict==='accept'){grant.diagnosticRetired=true;grant.diagnosticRasters?.retire();}
          if(proposal.kind==='native-adjustment-step'&&(!nativeAdjustmentAvailable()||!nativeAdjustmentProposalAllowed(parsed,proposal))){send(response,502,{code:'invalid-provider-result'},origin);return;}
          if(proposal.kind==='method-create'&&proposal.definition.schema==='general-image-method-v4'&&(!preparedReferenceCap?.ready||parsed.assets.filter(asset=>asset.role==='reference').length!==1)){send(response,502,{code:'invalid-provider-result'},origin);return;}
          const regionProposal = proposal.kind === 'region' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'region' ? proposal.initialAction : null;
          if ((regionProposal && parsed.remainingRegionOperations === 0) || (regionProposal?.zeroMatchFallback && !parsed.regionCapabilities?.some(capability => capability.modelId === regionProposal.zeroMatchFallback!.modelId && capability.scoreModes.some(mode => mode.promptKind === 'geometric')))) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
          if (workingReview) {
            const reviewedPolicy=await routingPolicy(opSignal);
            if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
            if (!reviewedPolicy || grant.modelPolicy!==JSON.stringify(reviewedPolicy.policy) || (!localContinuation||reviewedPolicy.imageService!==null)&&JSON.stringify(grant.imageService)!==JSON.stringify(reviewedPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
          }
          if(variantRecord?.revoked){send(response,409,{code:'image-variants-unavailable'},origin);return;}
          if (child) await child.reviewed({ proposal, receipt });
          else grant.modelCost -= ceiling - receipt.reservedMicros;
          const reviewOutcome=workingReview&&pendingWorkingReview?pendingWorkingReview.registry.settleReviewOutcome(workingReview,{proposal,receipt},opSignal):null;
          if(reviewOutcome)pendingWorkingReview=null;
          const workingAcceptedReview=reviewOutcome?.workingAcceptedReview,workingRepairReview=parsed.repairReviewVersion===GENERAL_IMAGE_REPAIR_INPUT_SCHEMA?reviewOutcome?.workingRepairReview:null;
          if(beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant)send(response, 200, { proposal, receipt, ...(workingAcceptedReview?{workingAcceptedReview}:{}),...(workingRepairReview?{workingRepairReview}:{}) }, origin);
        } catch (error) {
          const observed=error instanceof GeneralImageModelTurnError?observedModelCost(error.receipt,parsed,admittedPolicy,ceiling):ceiling;
          if (reservation) { await reservation.settle(observed).catch(() => undefined); if (child) child.finish(); }
          if(observed>ceiling){grant.modelCost+=observed-ceiling;if(!child)retireGrant(grant);send(response,502,{code:'invalid-provider-result'},origin);return;}
          if (variantRecord?.revoked) { if (!controller.signal.aborted) send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
          if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) return;
          if (error instanceof GeneralImageModelTurnError) {
            const receipt = error.receipt === null ? null : bindReceipt(error.receipt, parsed, admittedPolicy, ceiling);
            if (error.receipt !== null && receipt === null) { send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
            if (receipt !== null && !child) grant.modelCost -= ceiling - receipt.reservedMicros;
            send(response, 422, { code: 'model-turn-refused', reason: error.reason, receipt }, origin);
          } else send(response, 502, { code: 'worker-failed' }, origin);
        }
        return;
      }
      if (path === '/v1/method/region-prepare') {
        const parsed=parseGeneralImageMethodRegionPreparationRequest(value,preparedReferenceCap,supportSetCap); const grant=parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant || (!child && (parsed.cohortBinding||parsed.collectionBinding))) { send(response,409,{code:'task-unavailable'},origin); return; }
        const registry=taskRegions(grant,parsed.taskId,[parsed.source,...(parsed.protectionMask ? [parsed.protectionMask] : [])]);
        if (!registry || !advanceIntent(grant,parsed.intentEpoch) || (child && !child.beginPreparation(parsed))) { send(response,409,{code:'task-unavailable'},origin); return; }
        operation!.taskId=parsed.taskId; armTaskDeadline(grant);
        const collectionChild=child?.kind==='collection'?collection?.child(parsed.taskId):null;
        const reference=parsed.method.definition.schema==='general-image-method-v4'?(collectionChild?collection!.preparationReference(collectionChild,parsed):parsed.referencePreparation?.kind==='task-reference'?parsed.referencePreparation.reference:null):null;
        const assets=reference?bindPreparedReferenceAssets(grant.assets,parsed.source,parsed.protectionMask,reference,parsed.invocation):null;
        if(parsed.method.definition.schema==='general-image-method-v4'&&!assets){if(child)child.finish();send(response,409,{code:'method-prepared-reference-unavailable'},origin);return;}
        try {
          const result=await grant.preparations.prepare(parsed,{
            registry,signal:controller.signal,
            ...(assets?{assets,preparedReferenceCapability:async()=>preparedReferenceCapability(options.sam31?await options.sam31.status(controller.signal):null),resolvePreparedReference:async(request:GeneralImageMethodRegionPreparationRequest)=>collectionChild?collection!.preparationReference(collectionChild,request):null}:{}),
            current:()=>beforeDeadline(grant) && liveGrant(parsed.taskId)===grant && grant.intentEpoch===parsed.intentEpoch && (!child || child.current() && !child.terminal),
            supportSetCapability:async()=>supportSetCapability(options.sam31?await options.sam31.status(controller.signal):null),
            reserveSupportSetOperations:count=>{
              const current=()=>!controller.signal.aborted&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&!child;
              if (!Number.isSafeInteger(count)||count<1||count>8||!current()||grant.regionCalls+grant.reservedRegionCalls+count>8) return null;
              let remaining=count,closed=false;grant.reservedRegionCalls+=count;
              return {
                dispatch:async(operation,maxNativeInstances,capacity)=>{
                  if (closed||remaining<1||!current()) return null;
                  remaining--;grant.reservedRegionCalls--;
                  return await region({version:parsed.version,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,assets:[parsed.source,...(parsed.protectionMask?[parsed.protectionMask]:[])],operation},grant,controller.signal,true,capacity,maxNativeInstances??4,true);
                },
                release:()=>{if(closed)return;closed=true;grant.reservedRegionCalls-=remaining;remaining=0;},
              };
            },
            reserveReusedOperations:count=>{
              if (!Number.isSafeInteger(count) || count<1 || count>3 || controller.signal.aborted || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant || grant.intentEpoch!==parsed.intentEpoch || (child && (!child.current() || child.terminal)) || grant.regionCalls+grant.reservedRegionCalls+count>8) return false;
              grant.regionCalls+=count; return true;
            },
            capability:async()=>preparationCapability(options.sam31 ? await options.sam31.status(controller.signal) : null),
            region:async operation=>region({version:parsed.version,taskId:parsed.taskId,intentEpoch:parsed.intentEpoch,assets:[parsed.source,...(parsed.protectionMask ? [parsed.protectionMask] : [])],operation},grant,controller.signal,true),
          });
          if (!result || (child && !child.prepared(result))) { if(child) child.finish(); if(beforeDeadline(grant)) send(response,409,{code:'method-region-unavailable'},origin); return; }
          if(beforeDeadline(grant) && liveGrant(parsed.taskId)===grant) send(response,200,result,origin);
        } catch(error) { if(child) child.finish(); throw error; }
        return;
      }
      if (path === '/v1/region') {
        const parsed = parseGeneralImageRegionRequest(value); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const refusal: { reason?: GeneralImageRegionRefusalReason } = {};
        const result = await region(parsed, grant, controller.signal, false, undefined, 4, false, refusal);
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) send(response, result ? 200 : 409, result ?? { code: 'region-unavailable', ...(refusal.reason ? { reason: refusal.reason } : {}) }, origin);
        return;
      }
      if (path === '/v1/sam/segment') {
        const parsed = parseSam2Request(value);
        if (!parsed || !options.sam2) { send(response, 400, { code: 'invalid-request' }, origin); return; }
        const result = await options.sam2.segment(parsed, controller.signal);
        if (beforeDeadline()) send(response, 200, result, origin);
        return;
      }
      if (path === '/v1/experiment') {
        const parsed = parseGeneralImageExperimentRequest(value,preparedReferenceCap,supportSetCap); const grant = parsed ? liveGrant(parsed.taskId) : null;
        if (!parsed || !grant || parsed.collectionBinding&&child?.kind!=='collection' || grant.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (grant.intermediateAdmission) {
          const source=parsed.assets.find(asset=>asset.role==='source'),mask=parsed.assets.find(asset=>asset.role==='mask');
          const finalSupport=mask?sourceDigest(mask):source?createHash('sha256').update(new Uint8Array(source.width*source.height*4).fill(255)).digest('hex'):null;
          // This slice executes only original pixels; an intermediate final cannot acquire ordinary reference ancestry.
          if(parsed.method||parsed.currentRegionInput||parsed.localRepairInput&&!grant.compositeNegotiated||parsed.assets.some(asset=>asset.role!=='source'&&asset.role!=='mask')||!source||sourceDigest(source)!==grant.intermediateAdmission.sourceSha256||finalSupport!==grant.intermediateAdmission.finalSupportSha256){send(response,409,{code:'task-unavailable'},origin);return;}
        }
        if (child && (!await child.allowExperiment(parsed) || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (!await validMethodExecution(parsed, grant.assets,preparedReferenceCap,supportSetCap) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const registry = taskRegions(grant, parsed.taskId, parsed.assets);
        if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const targetMask = parsed.currentRegionInput||parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
        // Extra region masks ride along under their own handles, as references the program reads; they bound nothing.
        const regionMasks = (parsed.maskRegionIds ?? []).flatMap(region => { const mask = registry?.effectiveMaskAsset(region) ?? null; return mask ? [{ ...mask, id: region, name: 'Task region', role: 'reference' as const }] : []; });
        if (regionMasks.length !== (parsed.maskRegionIds ?? []).length) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        if (!registry || (!parsed.currentRegionInput&&parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
        const v4=parsed.method?.definition.schema==='general-image-method-v4';
        const authorizationCurrent=()=>!controller.signal.aborted&&beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&(!child||child.current()&&!child.terminal);
        const authorized=v4?await grant.preparations.authorizePreparedReference(parsed.method,parsed.intentEpoch,registry,parsed.assets,authorizationCurrent):grant.preparations.authorize(parsed.method,parsed.intentEpoch,registry);
        if (!authorized||v4&&!authorizationCurrent()) { if(child) child.finish(); send(response,409,{code:'task-unavailable'},origin); return; }
        const references=parsed.assets.filter(asset=>asset.role==='reference');
        const referenceRegistry=!child&&!parsed.method&&references.length===1?await outputRegistry(grant,parsed.taskId,registry.sourceAsset(),parsed.assets.find(asset=>asset.role==='mask')??null):null;
        const pythonReference=referenceRegistry?await referenceRegistry.validatePythonReference(references[0]!,controller.signal):null;
        if(pythonReference&&referenceRegistry)workingPythonReference={registry:referenceRegistry,token:pythonReference.token};
        let currentRegion: Awaited<ReturnType<WorkingInputRegistry['consumeCurrentRegion']>> = null;
        let localRepair: Awaited<ReturnType<WorkingInputRegistry['consumeLocalRepair']>> = null;
        if (parsed.localRepairInput) {
          const inputRegistry=grant.working;
          if(child||!inputRegistry||!grant.images||!grant.sharing||!localRepairInputAvailable()){send(response,409,{code:'working-input-unavailable'},origin);return;}
          const policy=await routingPolicy(controller.signal), runtime=await options.runner.available();
          if(!authorizationCurrent()||!policy||!runtime||grant.modelPolicy!==JSON.stringify(policy.policy)||policy.imageService!==null&&JSON.stringify(grant.imageService)!==JSON.stringify(policy.imageService)||grant.calls+grant.heldModelCalls>=generalImageModelCallCap(grant.maxModelCalls)||grant.modelCost+grant.heldModelMicros+policy.policy['expert-critic'].maxCostMicrosPerCall>grant.maxModelCost){send(response,409,{code:'working-input-unavailable'},origin);return;}
          localRepair=await inputRegistry.consumeLocalRepair(parsed,controller.signal);
          if(localRepair)workingExecution={registry:inputRegistry,token:localRepair.token};
          if(!localRepair||grant.intermediateAdmission&&!localRepair.origin||!authorizationCurrent()||grant.working!==inputRegistry){send(response,409,{code:'working-input-unavailable'},origin);return;}
        }
        if(parsed.currentRegionInput){
          const inputRegistry=grant.working;
          if(child||parsed.method||parsed.localRepairInput||references.length||!inputRegistry||!grant.sharing||!currentRegionInputAvailable()){send(response,409,{code:'working-input-unavailable'},origin);return;}
          const resolved=await inputRegistry.resolveCurrentRegionInput(parsed.currentRegionInput,parsed.taskId,parsed.intentEpoch,controller.signal);
          const policy=await routingPolicy(controller.signal),runtime=await options.runner.available();
          if(!resolved||!authorizationCurrent()||!policy||!runtime||grant.modelPolicy!==JSON.stringify(policy.policy)||grant.calls+grant.heldModelCalls>=generalImageModelCallCap(grant.maxModelCalls)||grant.modelCost+grant.heldModelMicros+policy.policy[resolved.requiresExpertReview?'expert-critic':'critic'].maxCostMicrosPerCall>grant.maxModelCost){send(response,409,{code:'working-input-unavailable'},origin);return;}
          currentRegion=await inputRegistry.consumeCurrentRegion(parsed,registry,controller.signal);
          if(currentRegion)workingExecution={registry:inputRegistry,token:currentRegion.token};
          if(!currentRegion||!authorizationCurrent()||grant.working!==inputRegistry){send(response,409,{code:'working-input-unavailable'},origin);return;}
        }
        if(!authorizationCurrent()) { send(response,409,{code:'task-unavailable'},origin); return; }
        if(localRepair?.origin){
          const policy=JSON.parse(grant.modelPolicy) as GeneralImageModelRoutingPolicy,ceiling=policy['expert-critic'].maxCostMicrosPerCall;
          if(grant.compositeReviewHold||grant.calls+grant.heldModelCalls>=generalImageModelCallCap(grant.maxModelCalls)||grant.modelCost+grant.heldModelMicros+ceiling>grant.maxModelCost){send(response,409,{code:'model-budget-exhausted'},origin);return;}
          const hold:CompositeReviewHold={ceiling,intentEpoch:parsed.intentEpoch,outputId:null,candidatePixelDigest:null};
          grant.compositeReviewHold=hold;grant.heldModelCalls++;grant.heldModelMicros+=ceiling;pendingCompositeReview={grant,hold};
        }
        grant.experiments += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
        const executionAssets=localRepair?[...parsed.assets,{...localRepair.proposal,id:'REPAIR',name:'Repair proposal',role:'reference' as const},...(parsed.localRepairInput!.parent.kind==='registered-parent'?[{...localRepair.pixels,id:'REPAIR_PARENT',name:'Repair parent',role:'reference' as const}]:[])]:pythonReference?parsed.assets.map(asset=>asset===references[0]?pythonReference.asset:asset):parsed.assets;
        const localMask=localRepair?.effectiveMask;
        const assets = currentRegion ? [{...registry.sourceAsset(),...currentRegion.pixels},...(currentRegion.effectiveMask?[{...currentRegion.effectiveMask,id:'mask',name:'Mask',role:'mask' as const}]:[])] : localRepair ? [...parsed.assets.map(asset=>asset.role==='mask'&&localMask?{...asset,...localMask}:asset),...executionAssets.slice(parsed.assets.length),...(localMask&&!parsed.assets.some(asset=>asset.role==='mask')?[{...localMask,id:'mask',name:'Mask',role:'mask' as const}]:[])] : targetMask === null ? [...executionAssets, ...regionMasks] : [...executionAssets.filter(asset => asset.role !== 'mask'), targetMask];
        operation.computeStarted = true;
        let rawExperiment: unknown;
        // The runner parses its request again: by now the named region masks are assets, so the handles are not sent a second time.
        const {localRepairInput:_localRepairInput,currentRegionInput:_currentRegionInput,maskRegionIds:_maskRegionIds,...ordinaryExperiment}=parsed;
        try { rawExperiment = await options.runner.experiment({ ...ordinaryExperiment, assets }, controller.signal); } catch (error) { if (child) child.finish(); throw error; }
        if(currentRegion){const settledPolicy=await routingPolicy(controller.signal);if(!settledPolicy||!authorizationCurrent()||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)){send(response,409,{code:'working-input-unavailable'},origin);return;}}
        if(localRepair){const settledPolicy=await routingPolicy(controller.signal);if(!settledPolicy||!authorizationCurrent()||grant.modelPolicy!==JSON.stringify(settledPolicy.policy)||settledPolicy.imageService!==null&&JSON.stringify(grant.imageService)!==JSON.stringify(settledPolicy.imageService)){send(response,409,{code:'working-input-unavailable'},origin);return;}}
        const result = parseGeneralImageExperimentOutcome(rawExperiment);
        const preserved = currentRegion ? result?.kind!=='candidate'?result:verifyWorkingImagePreservation(registry.sourceAsset(),currentRegion.pixels,result.pixels,parsed.assets.find(asset=>asset.role==='mask')??null,currentRegion.effectiveMask)?result:null : localRepair ? result?.kind!=='candidate'?result:verifyWorkingImagePreservation(registry.sourceAsset(),localRepair.pixels,result.pixels,parsed.assets.find(asset=>asset.role==='mask')??null,localRepair.effectiveMask)?result:null : result && targetMask ? enforceEffectiveMask(result, registry.sourceAsset(), targetMask) : result;
        // Local programs restore lost input texture under their edit; methods and children keep their reviewed program output.
        const enforced = !child && !parsed.method && preserved?.kind==='candidate' ? applyLocalDetailGuard(preserved, currentRegion?.pixels ?? localRepair?.pixels ?? registry.sourceAsset()) : preserved;
        if (enforced?.kind==='candidate'&&enforced.workingOutput) { if(child) child.finish(); send(response,502,{code:'invalid-worker-result'},origin); return; }
        if (child) {
          if (enforced?.kind === 'candidate') {
            if (!authorizationCurrent() || !await child.candidate(enforced.pixels) || !authorizationCurrent()) {
              child.finish(); send(response,409,{code:'task-unavailable'},origin); return;
            }
          } else child.finish();
        }
        const working=enforced?.kind==='candidate'&&!child&&!parsed.method&&(references.length===0||pythonReference!==null)?await outputRegistry(grant,parsed.taskId,registry.sourceAsset(),parsed.assets.find(asset=>asset.role==='mask')??null):null;
        const workingOutput=enforced?.kind==='candidate'&&working?await working.registerOutput({kind:'python',pixels:enforced.pixels,input:currentRegion?.pixels??localRepair?.pixels??registry.sourceAsset(),...(currentRegion?{inputToken:currentRegion.token}:localRepair?{inputToken:localRepair.token}:{}),...(pythonReference?{pythonReference:pythonReference.asset,pythonReferenceToken:pythonReference.token}:{}),effectiveMask:currentRegion?currentRegion.effectiveMask:localRepair?localRepair.effectiveMask:targetMask??parsed.assets.find(asset=>asset.role==='mask')??null},controller.signal):null;
        if(pendingCompositeReview&&workingOutput?.origin){pendingCompositeReview.hold.outputId=workingOutput.outputId;pendingCompositeReview.hold.candidatePixelDigest=workingOutput.candidatePixelDigest;}
        if(localRepair?.origin&&enforced?.kind==='candidate'&&(!workingOutput?.origin||JSON.stringify(localRepair.origin)!==JSON.stringify(workingOutput.origin))){send(response,502,{code:'invalid-worker-result'},origin);return;}
        if((localRepair||currentRegion)&&(!authorizationCurrent()||enforced?.kind==='candidate'&&working!==grant.working)){send(response,409,{code:'task-unavailable'},origin);return;}
        if((localRepair||currentRegion)&&enforced?.kind==='candidate'&&!workingOutput){send(response,502,{code:'invalid-worker-result'},origin);return;}
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant && grant.intentEpoch === parsed.intentEpoch && (!child || child.current() && (enforced?.kind !== 'candidate' || !child.terminal))) send(response, enforced ? 200 : 502, enforced ? {...enforced,...(workingOutput?{workingOutput}:{})} : { code: 'invalid-worker-result' }, origin);
        return;
      }
      const parsed = parseGeneralImageServiceRequest(value,preparedReferenceCap,supportSetCap); const grant = parsed ? liveGrant(parsed.taskId) : null;
      if (!parsed || !grant || parsed.collectionBinding&&child?.kind!=='collection' || !grant.images || grant.imageBlocked || grant.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (child && (!await child.allowImage(parsed) || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if(parsed.reference&&(!requestsOriginalReference||child||!grant.originalReferenceAdmission||grant.intermediateAdmission||parsed.method||(!parsed.workingInput&&!parsed.repairInput)||!options.backend.imageEditWithOriginalReference)){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
      const registry = taskRegions(grant, parsed.taskId, [parsed.source, ...(parsed.mask ? [parsed.mask] : [])]);
      if (!advanceIntent(grant, parsed.intentEpoch)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      const targetMask = parsed.targetRegionId === undefined ? null : registry?.effectiveMaskAsset(parsed.targetRegionId) ?? null;
      if (!registry || (parsed.targetRegionId !== undefined && targetMask === null)) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      const status = await options.backend.status(controller.signal);
      const currentPlannerPolicy = parseGeneralImageModelRoutingPolicy(status.modelRouting);
      if (!currentPlannerPolicy || status.provider !== currentPlannerPolicy.plannerProvider || grant.modelPolicy !== JSON.stringify(currentPlannerPolicy)) { send(response, 409, { code: 'routing-policy-changed' }, origin); return; }
      const imageService = status.imageService === null ? null : parseGeneralImageImageServiceDescriptor(status.imageService);
      const ceiling = imageService?.maxCostMicrosPerCall ?? 0;
      if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || !grant.imageService || JSON.stringify(imageService) !== JSON.stringify(grant.imageService) || (parsed.imageService ? JSON.stringify(parsed.imageService) !== JSON.stringify(grant.imageService) : grant.imageService.provider !== 'openai') || ceiling <= 0 || parsed.maxCostMicros !== ceiling || grant.maxCost - grant.cost < ceiling) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (!await validImageMethodExecution(parsed, imageService!,supportSetCap) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); send(response, 409, { code: 'task-unavailable' }, origin); return; }
      if (!grant.preparations.authorize(parsed.method,parsed.intentEpoch,registry)) { if(child) child.finish(); send(response,409,{code:'task-unavailable'},origin); return; }
      const inputRegistry=grant.working;
      const currentInput=parsed.workingInput&&!child&&inputRegistry?await inputRegistry.consume(parsed,controller.signal):null;
      const repairInput=parsed.repairInput&&!child&&inputRegistry?await inputRegistry.consumeRepair(parsed,controller.signal):null;
      const consumedInput=repairInput??currentInput,currentPixels=consumedInput?.pixels??null;
      const effectiveMask=repairInput?repairInput.effectiveMask:targetMask??parsed.mask;
      if(consumedInput&&inputRegistry)workingExecution={registry:inputRegistry,token:consumedInput.token};
      if ((parsed.workingInput||parsed.repairInput) && (!currentPixels || child || grant.working!==inputRegistry || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant)) { send(response,409,{code:'working-input-unavailable'},origin); return; }
      if (parsed.workingInput||parsed.repairInput) {
        const dispatchPolicy=await routingPolicy(controller.signal);
        if (!dispatchPolicy || grant.modelPolicy!==JSON.stringify(dispatchPolicy.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(dispatchPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { send(response,409,{code:'task-unavailable'},origin); return; }
      }
      const { method, workingInput: _workingInput, repairInput:_repairInput, ...imageRequest } = parsed;
      const outbound:GeneralImageServiceRequest={...imageRequest,...(currentPixels?{source:{...parsed.source,...currentPixels}}:{}),mask:repairInput?(effectiveMask?{id:parsed.mask?.id??'mask',name:parsed.mask?.name??'Mask',role:'mask',...effectiveMask}:null):targetMask??parsed.mask};
      let referenceHost:OriginalReferenceHost|null=null,referenceCall:OriginalReferenceCall|null=null;
      if(parsed.reference){
        const capability=originalReferenceCapability(status),coverage=grant.originalReferenceAdmission,execution=consumedInput&&inputRegistry?inputRegistry.referenceImageExecution(consumedInput.token):null;
        if(!capability?.ready||!coverage||!execution||coverage.recipientDigest!==capability.recipientDigest||JSON.stringify(coverage.imageService)!==JSON.stringify(imageService)){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
        try{referenceHost=createOriginalReferenceHost({taskId:parsed.taskId,original:registry.sourceAsset(),admission:coverage,grantIdentity:grant,expiresAt:grant.expires,isCurrent:()=>beforeDeadline(grant)&&liveGrant(parsed.taskId)===grant&&grant.intentEpoch===parsed.intentEpoch&&grant.regions===registry&&grant.working===inputRegistry});referenceCall=referenceHost.prepare(outbound,execution,controller.signal);}catch{referenceCall=null;}
        if(!referenceCall){send(response,422,{code:'image-service-failed',kind:'input',dispatch:'notSent'},origin);return;}
      }
      const reservation = child ? await child.reserve('image', ceiling, controller.signal) : null;
      if (child && (!reservation || !beforeDeadline(grant) || !child.current())) { send(response, 409, { code: 'task-unavailable' }, origin); return; }
      grant.cost += ceiling; grant.imageCalls += 1; operation!.taskId = parsed.taskId; armTaskDeadline(grant);
      let rawResult: GeneralImageServiceResult;
      try { rawResult = referenceCall ? await options.backend.imageEditWithOriginalReference!(outbound,controller.signal,referenceCall) : await options.backend.imageEdit(outbound,controller.signal); }
      catch (error) {
        const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'unknown');
        if (reservation) { await reservation.settle(ceiling).catch(() => undefined); if (child && ['billing', 'auth', 'model-unavailable'].includes(failure.kind)) child.block(); else if (child) child.finish(); }
        if ((parsed.workingInput||parsed.repairInput) && failure.dispatch !== 'notSent') { grant.imageBlocked=true;grant.working?.revoke(); }
        if (failure.dispatch === 'notSent' && !child) { grant.cost -= ceiling; grant.imageCalls -= 1; }
        if (failure.kind === 'billing' || failure.kind === 'auth' || failure.kind === 'model-unavailable') grant.imageBlocked = true;
        const diagnostic = requestsImageDiagnostic ? parseGeneralImageImageResponseDiagnostic(failure.diagnostic) : null;
        if (beforeDeadline(grant) && liveGrant(parsed.taskId) === grant) send(response, 422, { code: 'image-service-failed', kind: failure.kind, dispatch: failure.dispatch, ...(diagnostic ? { diagnostic } : {}) }, origin);
        return;
      }
      finally {if(referenceCall)referenceHost?.release(referenceCall);}
      const parsedResult = parseGeneralImageServiceResult(rawResult);
      const restoreMask=repairInput?effectiveMask:targetMask;
      const restoreSource=repairInput?{...parsed.source,...repairInput.pixels}:registry.sourceAsset();
      const checkedPixels = parsedResult && restoreMask ? enforceEffectiveMask({kind:'candidate',pixels:parsedResult.pixels,report:{summary:parsedResult.summary,measurements:parsedResult.measurements}},restoreSource,{id:'mask',name:'Mask',role:'mask',...restoreMask}) : null;
      const result = parsedResult && restoreMask ? checkedPixels?.kind==='candidate' ? {...parsedResult,pixels:checkedPixels.pixels} : null : parsedResult;
      if (reservation) await reservation.settle(parsedResult?.chargedMicros ?? ceiling);
      if (!beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant) { if(child) child.finish(); return; }
      if (!result || result.method || result.workingOutput || result.chargedMicros > ceiling || currentPixels&&!verifyWorkingImagePreservation(parsed.source,currentPixels,result.pixels,parsed.mask,effectiveMask)) { if(child) child.finish(); if(parsed.repairInput){grant.imageBlocked=true;grant.working?.revoke();} send(response, 502, { code: 'invalid-provider-result' }, origin); return; }
      if (child && (!child.current() || child.terminal || !await child.candidate(result.pixels) || !beforeDeadline(grant) || liveGrant(parsed.taskId) !== grant || !child.current() || child.terminal)) {
        child.finish(); send(response,409,{code:'task-unavailable'},origin); return;
      }
      if (parsed.workingInput||parsed.repairInput) {
        try {
          const completedPolicy=await routingPolicy(controller.signal);
          if (!completedPolicy || grant.modelPolicy!==JSON.stringify(completedPolicy.policy) || JSON.stringify(grant.imageService)!==JSON.stringify(completedPolicy.imageService) || !beforeDeadline(grant) || liveGrant(parsed.taskId)!==grant) { grant.working?.revoke(); send(response,409,{code:'working-input-unavailable'},origin); return; }
        } catch(error) { grant.working?.revoke(); throw error; }
      }
      const receipt = method ? { contentDigest: method.contentDigest, invocationDigest: method.invocationDigest, serviceContextDigest: method.serviceContextDigest! } : undefined;
      const working=!child&&!method?await outputRegistry(grant,parsed.taskId,parsed.source,parsed.mask):null;
      const workingOutput=working?await working.registerOutput({kind:'image-service',pixels:result.pixels,input:currentPixels??parsed.source,...(consumedInput?{inputToken:consumedInput.token}:{}),effectiveMask},controller.signal):null;
      if(!beforeDeadline(grant)||liveGrant(parsed.taskId)!==grant||grant.intentEpoch!==parsed.intentEpoch||child&&(!child.current()||child.terminal)){send(response,409,{code:'task-unavailable'},origin);return;}
      if(consumedInput&&(working!==inputRegistry||grant.working!==inputRegistry||!workingOutput)){send(response,502,{code:'invalid-provider-result'},origin);return;}
      send(response, 200, { ...result, ...(receipt ? { method: receipt } : {}), ...(workingOutput?{workingOutput}:{}) }, origin);
      function armTaskDeadline(granted: TaskGrant): void {
        requestDeadline = granted.expires;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          retireGrant(granted);
          controller.abort();
          for (const pendingOperation of operations) if (pendingOperation.taskId === operation?.taskId) pendingOperation.controller.abort();
          if (operation) void cleanup(operation).catch(() => undefined);
        }, Math.max(1, granted.expires - Date.now()));
      }
    } catch (error) {
      if(error instanceof GeneralImageSchedulerBusyError){send(response,429,{code:'busy'},origin);return;}
      if (error instanceof Sam2CleanupUncertainError) {
        closing = true;
        for (const pendingOperation of operations) if (pendingOperation !== operation && pendingOperation.taskId !== null) pendingOperation.controller.abort();
      }
      if (variantRecord?.revoked && !controller.signal.aborted) { send(response, 409, { code: 'image-variants-unavailable' }, origin); return; }
      if (!controller.signal.aborted && error instanceof GeneralImageModelTurnError && error.reason === 'model-provider-unavailable') { send(response, 503, { code: error.reason }, origin); return; }
      // The response stays a closed code; the cause is otherwise lost, so the worker's own log can be asked to name it.
      if (!controller.signal.aborted && process.env.GENERAL_IMAGE_WORKER_DEBUG === '1') process.stderr.write(`worker-failed ${String(request.url).slice(0, 80)}: ${error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : 'non-error throw'}\n`);
      send(response, controller.signal.aborted ? 409 : 502, { code: controller.signal.aborted ? 'task-cancelled' : 'worker-failed' }, origin);
    }
    finally {
      if(pendingCompositeReview&&(!pendingCompositeReview.hold.outputId||controller.signal.aborted))releaseCompositeReviewHold(pendingCompositeReview.grant,pendingCompositeReview.hold);
      if(pendingWorkingReview)pendingWorkingReview.registry.abandonReview(pendingWorkingReview.token);
      if(workingExecution)workingExecution.registry.discardInput(workingExecution.token);
      if(workingPythonReference)workingPythonReference.registry.discardPythonReference(workingPythonReference.token);
      if (controller.signal.aborted) send(response, 409, { code: 'task-cancelled' }, origin);
      if (timer) clearTimeout(timer); request.off('aborted', disconnect); response.off('close', disconnect);
      if (operation) {
        try { if (controller.signal.aborted || operation.cleanup) await cleanup(operation); }
        catch {
          if (variantRecord) variantRecord.failedCleanup = true;
          closing = true;
          for (const pendingOperation of operations) if (pendingOperation !== operation && pendingOperation.taskId !== null) pendingOperation.controller.abort();
        }
        finally {
          releaseSlot?.();releaseTask?.();
          try{if(operation.taskId)await flushRetired(operation.taskId,operation);}catch(error){if(variantRecord)variantRecord.failedCleanup=true;journalCleanupError??=error;quarantine();}
          finally{operations.delete(operation);operation.settle();releaseVariantPending?.();}
        }
      } else releaseVariantPending?.();
      if (control === 'status') statusControls -= 1;
      else if (control === 'cancel') cancelControls -= 1;
      else if (operation) pending -= 1;
    }
  }
  // ── 4. Listener lifecycle ───────────────────────────────────────────────────

  server.headersTimeout = 10_000; server.requestTimeout = 35_000; server.keepAliveTimeout = 65_000; server.maxConnections = 64;
  return {
    pairUri: `http://${HOST}:${port}#${token}`, token,
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, HOST, () => { server.off('error', reject); void nativeReadiness.start().catch(error=>{if(error instanceof Sam2CleanupUncertainError){quarantine();}});resolve(); }); }),
    async close() {
      closing = true;
      clearInterval(expirySweep);
      collection?.revokeAll();
      for (const [id,grant] of grants) {retireGrant(grant);const child=finiteChild(id);if(child)child.finish();idleRetirements.add(id);}
      const activeOperations = [...operations];
      for (const operation of activeOperations) operation.controller.abort();
      // Operation settlement includes retirement writes; closing rejects only after every journal producer drains.
      const cleanupResults = await Promise.allSettled(activeOperations.map(settleOperation));
      const intermediateCleanup=await Promise.allSettled([...grants.values()].flatMap(grant=>grant.intermediateRetirement?[grant.intermediateRetirement]:[]));
      for(const result of intermediateCleanup)if(result.status==='rejected')journalCleanupError??=result.reason;
      await Promise.allSettled([...backgroundRetirements]);
      const collectionCleanup=await Promise.allSettled(collection?[collection.close()]:[]);
      if(collectionCleanup.some(result=>result.status==='rejected'))closing=true;
      let cleanupError: unknown = cleanupResults.find(result => result.status === 'rejected')?.status === 'rejected'
        ? (cleanupResults.find(result => result.status === 'rejected') as PromiseRejectedResult).reason : undefined;
      cleanupError??=journalCleanupError;
      const shutdown = await Promise.allSettled([nativeReadiness.close(),options.sam2&&!options.sam2.warmup?options.sam2.close():Promise.resolve(),options.sam31&&!options.sam31.warmup?options.sam31.close():Promise.resolve(),options.runner.drain?.()??Promise.resolve()]);
      if(!cleanupError)cleanupError=collectionCleanup.find(result=>result.status==='rejected')?.status==='rejected'?(collectionCleanup.find(result=>result.status==='rejected') as PromiseRejectedResult).reason:undefined;
      if (!cleanupError) cleanupError = shutdown.find(result => result.status === 'rejected')?.status === 'rejected' ? (shutdown.find(result => result.status === 'rejected') as PromiseRejectedResult).reason : undefined;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (cleanupError) throw cleanupError;
    },
  };
}
