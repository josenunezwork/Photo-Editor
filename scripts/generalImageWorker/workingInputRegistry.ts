import { runWorkerRaster } from './computePool';
import { generalImageQualityCoverage } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityCoverage } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { measureGeneralImagePartialApplication } from '@/lib/automation/generalImage/partialApplicationDiagnostics';
import { measureMaskCoverage } from './maskCoverageDiagnostics';
import type { RegisteredOutputMaskCoverage } from './maskCoveragePlanning';
import { parseGeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputProtocol';
import type { GeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import { Buffer } from 'node:buffer';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy, receiptMatchesRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageMultiPlanLabel } from '@/lib/automation/generalImage/multiPlanTypes';
import { batchCandidateReviewCoversRequirements } from '@/lib/automation/generalImage/multiPlanPolicy';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageAsset, parseGeneralImageAssets, parseGeneralImageImageServiceDescriptor, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImagePixels } from '@/lib/automation/generalImage/protocol';
import { digestGeneralImageWorkingScope, parseGeneralImageWorkingActivationRequest, parseGeneralImageWorkingReviewBinding, parseGeneralImageWorkingServiceInput } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseConsumeRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import type { GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest, GeneralImageNativeAdjustmentBaseConsumption, GeneralImageNativeAdjustmentFootprint } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { parseGeneralImageLocalRepairActivationRequest, parseGeneralImageLocalRepairInput } from '@/lib/automation/generalImage/localRepairInputProtocol';
import type { GeneralImageLocalRepairActivationRequest, GeneralImageLocalRepairActivation } from '@/lib/automation/generalImage/localRepairInputTypes';
import { parseGeneralImageRepairActivationRequest, parseGeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairReviewReceipt, type GeneralImageRepairActivationRequest, type GeneralImageRepairActivation } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA, type GeneralImageWorkingAcceptedReview, type GeneralImageWorkingActivation, type GeneralImageWorkingActivationRequest, type GeneralImageWorkingOutputProof, type GeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, generalImageModelCallCap, type GeneralImageExperimentOutcome, type GeneralImageAsset, type GeneralImageExperimentRequest, type GeneralImageImageServiceDescriptor, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { reconstructWorkingInputReview, getVerifiedContinuationReview, bindVerifiedMaskCoverageReview, bindVerifiedPartialApplicationReview, bindVerifiedOverlayPlateReview, type OverlayPlateEvidence, type RegisteredOutputOverlayPlates, type RegisteredOutputPartialApplication, type VerifiedWorkingInputParent } from './workingInputReview';
import { verifyWorkingImagePreservation } from './workingImagePreservation';
import { deriveGeneralImageFindingScopedMask, GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX, subtractDilatedPersonMasks } from '@/lib/automation/generalImage/findingScopedFootprint';

export interface WorkingInputRepairPersonExclusion {
  readonly masks: readonly Uint8Array[];
  readonly marginPx?: number;
}

export interface WorkingInputRegistryOptions {
  /** The task's effective model-call cap; absent means GENERAL_IMAGE_LIMITS.maxModelCalls. */
  readonly maxModelCalls?: number;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly imageService: GeneralImageImageServiceDescriptor | null;
  readonly policy: GeneralImageModelRoutingPolicy;
  readonly expiresAt: number;
  readonly isCurrent: (intentEpoch: number) => boolean;
}
export interface WorkingInputVariantReservation { readonly reservationId: string }
export interface WorkingInputOutputRegistration {
  readonly batch?: true; readonly variantReservation?: WorkingInputVariantReservation; readonly kind: 'python' | 'image-service'; readonly pixels: GeneralImagePixels; readonly input: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly inputToken?: WorkingInputExecutionToken; readonly pythonReference?: GeneralImageAsset; readonly pythonReferenceToken?: WorkingInputPythonReferenceToken; readonly donorReference?: GeneralImageAsset; readonly donorReferenceToken?: WorkingInputPythonReferenceToken; readonly overlayPlates?: OverlayPlateEvidence | null; readonly localRepairBaseline?: GeneralImagePixels }
/** Only the exact Node-held object is a pending review authority. */
export interface WorkingInputPythonReferenceToken { readonly pythonReferenceId: string }
export interface PreparedWorkingInputPythonReference { readonly asset: GeneralImageAsset; readonly token: WorkingInputPythonReferenceToken }
export interface WorkingInputExecutionToken { readonly executionId: string }
/** Only consumed image inputs can issue a live per-call reference witness. */
export interface WorkingImageExecutionWitness { readonly executionWitnessId:string }
export interface WorkingImageExecutionIdentity { readonly sourceSha256:string; readonly protectionMaskSha256:string|null; readonly serviceContextDigest:string; readonly taskId:string; readonly intentEpoch:number; readonly outputId:string; readonly scopeDigest:string; readonly targetPixelDigest:string; readonly effectiveMaskSha256:string|null; readonly selectionRevision:number; readonly reviewId:string; readonly purpose:'accepted-current'|'reviewed-repair' }
const imageExecutionWitnesses=new WeakMap<WorkingImageExecutionWitness,{identity:WorkingImageExecutionIdentity;current:()=>boolean}>();
export function getWorkingImageExecutionIdentity(witness:WorkingImageExecutionWitness):WorkingImageExecutionIdentity|null {const record=imageExecutionWitnesses.get(witness);return record?.current()?record.identity:null;}
export interface WorkingInputOutputLineage { readonly parentOutputId: string | null; readonly acceptedReviewId: string | null; readonly selectionRevision: number | null; readonly inputPixelDigest: string; readonly pythonReferenceOutputId?: string; readonly pythonReferencePixelDigest?: string; readonly donorReferenceOutputId?: string; readonly donorReferencePixelDigest?: string; readonly integrationOutputId?: string; readonly integrationPixelDigest?: string; readonly purpose?: 'reviewed-repair' | 'reviewed-local-integration' | 'accepted-current-region'; readonly requiresExpertReview?: boolean; readonly regionId?: string; readonly reviseReviewId?: string; readonly reviewSequence?: number; readonly effectiveMaskSha256?: string | null }
export interface ConsumedWorkingInput { readonly pixels: GeneralImagePixels; readonly token: WorkingInputExecutionToken }
export interface WorkingInputReviewSettlement { readonly workingAcceptedReview: GeneralImageWorkingAcceptedReview | null; readonly workingRepairReview: GeneralImageRepairReviewReceipt | null }
export interface WorkingInputBatchReviewSettlement { readonly batchWorkingAcceptedReviews: readonly GeneralImageWorkingAcceptedReview[]; readonly batchWorkingRepairReviews: readonly GeneralImageRepairReviewReceipt[] }
export interface ConsumedRepairInput extends ConsumedWorkingInput { readonly effectiveMask: GeneralImagePixels | null }
export interface ConsumedLocalRepairInput extends ConsumedRepairInput {
  readonly proposal: GeneralImagePixels;
  readonly findingScoped: boolean;
  readonly preserveProposal: boolean;
}
/** Read witnesses share no identity or token registry with execution inputs. */
export interface DiagnosticOutputReadWitness { readonly purpose: 'diagnostic-output-read'; readonly basisId: string }
export interface DiagnosticOutputReadIdentity {
  readonly taskId:string; readonly intentEpoch:number; readonly sourceDigest:string; readonly permissionDigest:string|null;
  readonly outputId:string; readonly scopeDigest:string; readonly observedPixelDigest:string; readonly observedPngDigest:string;
  readonly observationRevision:number; readonly width:number; readonly height:number; readonly basisId:string;
}
const diagnosticOutputs=new WeakMap<DiagnosticOutputReadWitness,{identity:DiagnosticOutputReadIdentity;current:()=>boolean}>();
export function getDiagnosticOutputReadIdentity(witness:DiagnosticOutputReadWitness):DiagnosticOutputReadIdentity|null {
  const record=diagnosticOutputs.get(witness);return record?.current()?record.identity:null;
}
export interface ResolvedDiagnosticOutput { readonly originalMask:GeneralImageAsset|null; readonly pixels:GeneralImagePixels; readonly witness:DiagnosticOutputReadWitness }
interface DiagnosticCursor { readonly revision:number; readonly output:GeneralImageWorkingOutputProof; readonly scopeDigest:string; readonly witness:DiagnosticOutputReadWitness }
export interface WorkingInputAcceptedRasterWitness { readonly rasterWitnessId: string }
export interface WorkingInputAcceptedRasterIdentity { readonly taskId: string; readonly intentEpoch: number; readonly originalSourceSha256: string; readonly protectionMaskSha256: string | null; readonly outputId: string; readonly acceptedReviewId: string; readonly selectionRevision: number; readonly selectionId: string; readonly scopeDigest: string; readonly sourceSha256: string; readonly width: number; readonly height: number }
interface AcceptedRasterRecord { readonly identity: WorkingInputAcceptedRasterIdentity; readonly current: () => boolean }
const acceptedRasters = new WeakMap<WorkingInputAcceptedRasterWitness, AcceptedRasterRecord>();
export function getWorkingInputAcceptedRasterIdentity(witness: WorkingInputAcceptedRasterWitness): WorkingInputAcceptedRasterIdentity | null {
  const record = acceptedRasters.get(witness);
  return record?.current() ? record.identity : null;
}
export interface ResolvedWorkingInputAcceptedRaster { readonly source: GeneralImageAsset; readonly witness: WorkingInputAcceptedRasterWitness; readonly requiresExpertReview: boolean }
export interface ConsumedCurrentRegionInput extends ConsumedRepairInput { readonly requiresExpertReview: boolean }
export interface WorkingInputReviewToken { readonly reviewId: string }
export interface PreparedWorkingInputReview { readonly request: GeneralImageModelRequest; readonly token: WorkingInputReviewToken }
type HostSelection = Readonly<Pick<GeneralImageWorkingActivation, 'outputId' | 'acceptedReviewId' | 'scopeDigest' | 'selectionRevision'>>;
interface NativeBase { readonly receipt: GeneralImageNativeAdjustmentBaseAttestation; readonly output: GeneralImageWorkingOutputProof; readonly accepted: GeneralImageWorkingAcceptedReview; readonly selection: HostSelection; readonly generation: number }
type Execution = Readonly<{ outputId: string | null; digest: string; scopeDigest: string; selectionRevision: number }> & (Readonly<{ purpose: 'accepted-current'; acceptedReviewId: string }> | Readonly<{ purpose: 'reviewed-repair'; acceptedReviewId: null; reviseReviewId: string; reviewSequence: number; effectiveMaskSha256: string | null; repairBaseSha256?: string | null }> | Readonly<{ purpose: 'accepted-current-region'; acceptedReviewId: string; effectiveMaskSha256: string; requiresExpertReview: boolean; regionId: string; regionCurrent: () => boolean; witness: WorkingInputAcceptedRasterWitness }> | Readonly<{ purpose: 'reviewed-local-integration'; acceptedReviewId: null; reviseReviewId: string; reviewSequence: number; effectiveMaskSha256: string | null; integrationOutputId: string; integrationPixelDigest: string; repairBaseSha256?: string | null; localRepairBaselineDigest?: string }>);
type RepairActivation = GeneralImageRepairActivation | GeneralImageLocalRepairActivation;
interface RepairReview { readonly review: GeneralImageRepairReviewReceipt; readonly output: GeneralImageWorkingOutputProof }
interface RepairDisposition { readonly sequence: number; readonly state: 'pending' | 'blocked' | 'accept' | 'revise' | 'reject' | 'uncertain'; readonly reviseReviewId?: string }
interface VariantReviewEvidence { readonly coverage: GeneralImageQualityCoverage; readonly detailAvailability: 'available' | 'unavailable' }
interface Review { readonly variantEvidence: VariantReviewEvidence | null; readonly sequence: number; readonly output: GeneralImageWorkingOutputProof; readonly scope: GeneralImageWorkingScope; readonly inputDigest: string; readonly route: 'critic' | 'expert-critic'; readonly model: string }
interface BatchReviewEntry { readonly label: GeneralImageMultiPlanLabel; readonly candidateId: string; readonly sequence: number; readonly output: GeneralImageWorkingOutputProof }
interface BatchReview { readonly entries: readonly BatchReviewEntry[]; readonly scope: GeneralImageWorkingScope; readonly inputDigest: string; readonly route: 'critic' | 'expert-critic'; readonly model: string; readonly requireIndividualReview: boolean }
const jsonBudget = { maxDepth: 30, maxNodes: 100000, maxStringCodeUnits: 40_000_000, maxUtf8Bytes: GENERAL_IMAGE_MAX_WIRE_BYTES };
const unique = (kind: string) => `${kind}_${randomBytes(16).toString('hex')}`;
const pixelData = (value: GeneralImagePixels) => ({ width: value.width, height: value.height, rgbaBase64: value.rgbaBase64 });
async function identities(pixels: GeneralImagePixels, signal = new AbortController().signal): Promise<{ pixels: string; png: string } | null> {
  return await runWorkerRaster(signal, async () => {
    const bytes = decodeGeneralImagePixels(pixels);
    if (!bytes) return null;
    let png: Uint8Array | null = null;
    try {
      png = encodeRgba8Png({ width: pixels.width, height: pixels.height, data: bytes });
      const [pixelDigest, pngDigest] = await Promise.all([sha256Bytes(bytes), sha256Bytes(png)]);
      return { pixels: pixelDigest, png: pngDigest };
    } finally { bytes.fill(0); png?.fill(0); }
  });
}

/**
 * Memory-only provenance for ordinary CURRENT and reviewed REPAIR inputs. Output
 * history retains digests, never full candidate pixels. The sole service caller
 * registers actual backend results and settles actual canonical critic turns;
 * no browser receipt or accepted boolean is an issuance path.
 * See ADR 0093 and `.codex/gia-current-candidate-image-input.md`.
 */
export class WorkingInputRegistry {
  readonly #options: Pick<WorkingInputRegistryOptions, 'taskId' | 'expiresAt' | 'isCurrent'>;
  #source: GeneralImageAsset;
  #mask: GeneralImageAsset | null;
  readonly #policy: GeneralImageModelRoutingPolicy;
  readonly #imageService: GeneralImageImageServiceDescriptor | null;
  #authority: Promise<{ source: string; mask: string | null; service: string | null }>;
  #scope: GeneralImageWorkingScope | null = null;
  #scopeDigest: string | null = null;
  #generation = 0;
  #intentEpoch = -1;
  #revoked = false;
  #outputs = new Map<string, GeneralImageWorkingOutputProof>();
  #variantReservations = new Map<WorkingInputVariantReservation, { remaining: number; outputs: Set<string> }>();
  #maskCoverage = new WeakMap<GeneralImageWorkingOutputProof, RegisteredOutputMaskCoverage>();
  #partialApplication = new WeakMap<GeneralImageWorkingOutputProof, RegisteredOutputPartialApplication>();
  #overlayPlates = new WeakMap<GeneralImageWorkingOutputProof, RegisteredOutputOverlayPlates>();
  #reviews = new Map<WorkingInputReviewToken, Review>();
  #batchReviews = new Map<WorkingInputReviewToken, BatchReview>();
  #batchReviewRasters = new Map<string, string>();
  #accepted = new Map<string, Readonly<{ review: GeneralImageWorkingAcceptedReview; output: GeneralImageWorkingOutputProof; variantEvidence: VariantReviewEvidence | null }>>();
  #activations = new Map<string, GeneralImageWorkingActivation>();
  #latest: string | null = null;
  #activeHostSelection: GeneralImageWorkingActivation | null = null;
  #executions = new Map<WorkingInputExecutionToken, Execution>();
  #pythonReferences = new Map<WorkingInputPythonReferenceToken, Readonly<{ output: GeneralImageWorkingOutputProof; scopeDigest: string }>>();
  #lineage = new WeakMap<GeneralImageWorkingOutputProof, WorkingInputOutputLineage>();
  #footprints = new WeakMap<GeneralImageWorkingOutputProof, GeneralImageNativeAdjustmentFootprint>();
  /** The base a finding-scoped narrowing started from; later finding-scoped repairs derive from it, never from the narrowed mask. */
  #repairBase = new WeakMap<GeneralImageWorkingOutputProof, string | null>();
  #nativeBases = new Map<string, NativeBase>();
  #nativeIssued = 0;
  #nativeSelectionRevision = -1;
  #imageSelectionRevision = -1;
  #diagnosticCursor: DiagnosticCursor | null = null;
  #diagnosticRevision = -1;
  #selectedBase: HostSelection | null = null;
  #rasterSelectionId: string | null = null;
  #selectionRevision = -1;
  #reviewCount = 0;
  readonly #maxModelCalls: number;
  #reviewSequence = 0;
  #repairReviews = new Map<string, RepairReview>();
  #repairDispositions = new Map<string, RepairDisposition>();
  #repairActivations = new Map<string, RepairActivation>();
  #activeRepair: RepairActivation | null = null;
  #repairSelectionRevision = -1;
  #contextChain: Promise<void> = Promise.resolve();

  constructor(options: WorkingInputRegistryOptions) {
    this.#maxModelCalls = generalImageModelCallCap(options.maxModelCalls);
    const source = parseGeneralImageAsset(options.source), mask = options.mask === null ? null : parseGeneralImageAsset(options.mask);
    const policy = parseGeneralImageModelRoutingPolicy(options.policy);
    const service = options.imageService === null ? null : parseGeneralImageImageServiceDescriptor(options.imageService);
    if (!source || source.role !== 'source' || source.id !== 'source' || options.mask !== null && (!mask || mask.id === source.id || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height) || !policy || options.imageService !== null && !service || !/^[A-Za-z0-9_-]{1,80}$/.test(options.taskId) || !Number.isSafeInteger(options.expiresAt) || options.expiresAt <= Date.now()) throw new Error('Invalid working-input authority.');
    this.#source = Object.freeze(source); this.#mask = mask ? Object.freeze(mask) : null; this.#policy = policy; this.#imageService = service; this.#options = { taskId: options.taskId, expiresAt: options.expiresAt, isCurrent: options.isCurrent };
    this.#authority = Promise.all([identities(source), mask ? identities(mask) : null, service ? digestGeneralImageImageServiceContext(service) : null]).then(([sourceIdentity, maskIdentity, serviceDigest]) => {
      if (!sourceIdentity || mask && !maskIdentity) throw new Error('Invalid working-input pixels.');
      return { source: sourceIdentity.pixels, mask: maskIdentity?.pixels ?? null, service: serviceDigest };
    });
  }

  revoke(): void { this.#revoked = true; this.#clear(); this.#source = Object.freeze({ ...this.#source, rgbaBase64: '' }); if (this.#mask) this.#mask = Object.freeze({ ...this.#mask, rgbaBase64: '' }); }
  #clear(): void { this.#diagnosticCursor=null;this.#diagnosticRevision=-1; this.#generation += 1; this.#outputs.clear(); this.#variantReservations.clear(); this.#maskCoverage = new WeakMap(); this.#partialApplication = new WeakMap(); this.#overlayPlates = new WeakMap(); this.#reviews.clear(); this.#batchReviews.clear(); this.#batchReviewRasters.clear(); this.#accepted.clear(); this.#activations.clear(); this.#latest = null; this.#activeHostSelection = null; this.#executions.clear(); this.#pythonReferences.clear(); this.#nativeBases.clear(); this.#selectedBase = null; this.#rasterSelectionId = null; this.#nativeSelectionRevision = -1; this.#imageSelectionRevision = -1; this.#selectionRevision = -1; this.#repairReviews.clear(); this.#repairDispositions.clear(); this.#repairActivations.clear(); this.#activeRepair = null; this.#repairSelectionRevision = -1; }
  #live(epoch: number, generation = this.#generation, signal?: AbortSignal): boolean {
    if (this.#revoked || generation !== this.#generation || signal?.aborted || this.#intentEpoch >= 0 && epoch !== this.#intentEpoch) return false;
    let live = false;
    try { live = Date.now() < this.#options.expiresAt && this.#options.isCurrent(epoch); } catch { live = false; }
    if (!live) this.revoke();
    return live;
  }
  #output(id: string): GeneralImageWorkingOutputProof | undefined { return this.#outputs.get(id) ?? [...this.#accepted.values()].find(entry => entry.output.outputId === id)?.output ?? [...this.#repairReviews.values()].find(entry => entry.output.outputId === id)?.output; }
  outputLineage(output: GeneralImageWorkingOutputProof): WorkingInputOutputLineage | null { return this.#scope && this.#live(this.#scope.intentEpoch) && this.#output(output.outputId) === output ? this.#lineage.get(output) ?? null : null; }
  latestAcceptedOutputId(): string | null { return this.#scope && this.#live(this.#scope.intentEpoch) ? this.#latest : null; }

  #matchesSelection(request: HostSelection): boolean {
    const binding = { outputId: request.outputId, acceptedReviewId: request.acceptedReviewId, scopeDigest: request.scopeDigest, selectionRevision: request.selectionRevision };
    return request.selectionRevision > this.#selectionRevision || request.selectionRevision === this.#selectionRevision && same(binding, this.#selectedBase);
  }
  #select(request: HostSelection): HostSelection | null {
    if (!this.#matchesSelection(request)) return null;
    this.#repairActivations.clear(); this.#activeRepair = null;
    if (request.selectionRevision > this.#selectionRevision) {
      // Selection nonces may renew an unchanged raster; switching the actual accepted parent retires its regions.
      if(!this.#selectedBase||this.#selectedBase.outputId!==request.outputId||this.#selectedBase.acceptedReviewId!==request.acceptedReviewId||this.#selectedBase.scopeDigest!==request.scopeDigest) this.#rasterSelectionId=unique('raster_selection');
      this.#selectionRevision = request.selectionRevision;
      this.#selectedBase = Object.freeze({ outputId: request.outputId, acceptedReviewId: request.acceptedReviewId, scopeDigest: request.scopeDigest, selectionRevision: request.selectionRevision });
      this.#activations.clear(); this.#activeHostSelection = null; this.#nativeBases.clear();
    }
    return this.#selectedBase;
  }

  async useContext(raw: GeneralImageModelRequest): Promise<string | null> {
    const request = parseGeneralImageModelRequest(raw);
    if (!request || request.taskId !== this.#options.taskId || request.routingPolicyId !== this.#policy.policyId || request.collectionBinding || request.loadedMethod || request.intentEpoch < this.#intentEpoch) return null;
    const expectedAssets = [this.#source, ...(this.#mask ? [this.#mask] : [])].map(({ rgbaBase64: _pixels, ...info }) => info);
    if (!same(request.assets, expectedAssets)) return null;
    if (request.role === 'critic') {
      await this.#contextChain;
      const visual = this.#scope?.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }));
      return this.#scope && request.intentEpoch === this.#intentEpoch && request.goal === this.#scope.goal && same(request.userDirections, this.#scope.userDirections) && same(request.requirements, visual) && this.#live(request.intentEpoch) ? this.#scopeDigest : null;
    }
    // Serialize context initialization so concurrent parallel branches initializing the same scope
    // cannot bump #generation while a sibling is mid-hash and drop its working-output proof.
    const apply = async (): Promise<string | null> => {
      if (request.intentEpoch < this.#intentEpoch) return null;
      if (request.intentEpoch > this.#intentEpoch) { this.#intentEpoch = request.intentEpoch; this.#clear(); this.#scope = null; this.#scopeDigest = null; }
      if (!this.#live(request.intentEpoch)) return null;
      const generation = this.#generation;
      try {
        const authority = await this.#authority;
        const scope: GeneralImageWorkingScope = { taskId: request.taskId, intentEpoch: request.intentEpoch, width: this.#source.width, height: this.#source.height, sourceSha256: authority.source, protectionMaskSha256: authority.mask, serviceContextDigest: authority.service, goal: request.goal, userDirections: request.userDirections, requirements: request.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) };
        const digest = await digestGeneralImageWorkingScope(scope);
        if (!this.#live(request.intentEpoch, generation)) return null;
        if (digest !== this.#scopeDigest) { this.#clear(); this.#scope = Object.freeze(scope); this.#scopeDigest = digest; }
        return digest;
      } catch { return null; }
    };
    const chained = this.#contextChain.then(apply, apply);
    this.#contextChain = chained.then(() => undefined, () => undefined);
    return chained;
  }

  /** A generated Python reference is continuity data, never accepted CURRENT authority. */
  async validatePythonReference(raw: GeneralImageAsset, signal: AbortSignal): Promise<PreparedWorkingInputPythonReference | null> {
    const scope = this.#scope, digest = this.#scopeDigest, generation = this.#generation;
    if (!scope || !digest || !this.#live(scope.intentEpoch, generation, signal) || this.#pythonReferences.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
    const asset = parseGeneralImageAsset(raw);
    const allowedReference = asset !== null && (
      (asset.id === 'previous-candidate' && asset.name === 'Previous candidate')
      || (asset.id === 'donor-candidate' && asset.name === 'Donor candidate')
    );
    if (!asset || !allowedReference || asset.role !== 'reference' || asset.width !== this.#source.width || asset.height !== this.#source.height || !parseGeneralImageAssets([this.#source, ...(this.#mask ? [this.#mask] : []), asset]) || Buffer.byteLength(JSON.stringify({ assets: [this.#source, ...(this.#mask ? [this.#mask] : []), asset] }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    try {
      const identity = await identities(asset, signal);
      if (!identity || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const output = [...this.#outputs.values(), ...[...this.#accepted.values()].map(entry => entry.output), ...[...this.#repairReviews.values()].map(entry => entry.output)].find(proof => proof.taskId === scope.taskId && proof.intentEpoch === scope.intentEpoch && proof.sourceSha256 === scope.sourceSha256 && proof.protectionMaskSha256 === scope.protectionMaskSha256 && proof.scopeDigest === digest && proof.width === asset.width && proof.height === asset.height && proof.candidatePixelDigest === identity.pixels && proof.candidatePngDigest === identity.png);
      if (!output || this.#output(output.outputId) !== output || this.#pythonReferences.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
      const token = Object.freeze({ pythonReferenceId: unique('python_reference') });
      this.#pythonReferences.set(token, Object.freeze({ output, scopeDigest: digest }));
      return Object.freeze({ asset: Object.freeze(asset), token });
    } catch { return null; }
  }

  discardPythonReference(token: WorkingInputPythonReferenceToken): void { this.#pythonReferences.delete(token); }

  #captureMaskCoverage(output: GeneralImageWorkingOutputProof, effective: GeneralImagePixels | null): void {
    let support: Uint8Array | null = null, permission: Uint8Array | null = null;
    let measurement: RegisteredOutputMaskCoverage['measurement'] = Object.freeze({ schema: 'mask-coverage-observation-v1', advisoryOnly: true, status: 'unavailable', reason: 'measurement-unavailable' });
    try {
      // Missing effective support under a permission mask is unknown, not full selection.
      if (effective || !this.#mask) {
        support = effective ? decodeGeneralImagePixels(effective) : null;
        permission = this.#mask ? decodeGeneralImagePixels(this.#mask) : null;
        if ((!effective || support) && (!this.#mask || permission)) measurement = measureMaskCoverage({ width: output.width, height: output.height, support: support ? { bytes: support, stride: 4, offset: 3 } : null, permission: permission ? { bytes: permission, stride: 4, offset: 3 } : null });
      }
    } catch { /* Advisory allocation failure leaves an explicit unknown observation. */ }
    finally { support?.fill(0); permission?.fill(0); }
    this.#maskCoverage.set(output, Object.freeze({ taskId: output.taskId, intentEpoch: output.intentEpoch, outputId: output.outputId, sourceSha256: output.sourceSha256, candidatePixelDigest: output.candidatePixelDigest, protectionMaskSha256: output.protectionMaskSha256, scopeDigest: output.scopeDigest, effectiveMaskSha256: output.effectiveMaskSha256, measurement }));
  }

  #capturePartialApplication(output: GeneralImageWorkingOutputProof, candidate: GeneralImagePixels, effective: GeneralImagePixels | null): void {
    try {
      const diagnostics = measureGeneralImagePartialApplication({ source: this.#source, candidate, effectiveMask: effective, protectionMask: this.#mask });
      if (diagnostics && (diagnostics.enclosedIslandCount > 0 || diagnostics.boundaryFringeCount > 0)) {
        this.#partialApplication.set(output, Object.freeze({ taskId: output.taskId, intentEpoch: output.intentEpoch, outputId: output.outputId, sourceSha256: output.sourceSha256, candidatePixelDigest: output.candidatePixelDigest, protectionMaskSha256: output.protectionMaskSha256, scopeDigest: output.scopeDigest, effectiveMaskSha256: output.effectiveMaskSha256, diagnostics }));
      }
    } catch { /* Advisory partial-application measurement failure does not block output registration. */ }
  }

  #variantPinned(id: string): boolean { return [...this.#variantReservations.values()].some(reservation => reservation.outputs.has(id)); }
  #variantHeldSlots(): number { return [...this.#variantReservations.values()].reduce((sum, reservation) => sum + reservation.remaining, 0); }
  #outputPinned(id: string): boolean {
    return id === this.#latest || id === this.#activeHostSelection?.outputId || this.#variantPinned(id)
      || [...this.#executions.values()].some(execution => execution.outputId === id || execution.purpose === 'reviewed-local-integration' && execution.integrationOutputId === id)
      || [...this.#reviews.values()].some(review => review.output.outputId === id)
      || [...this.#batchReviews.values()].some(review => review.entries.some(entry => entry.output.outputId === id))
      || [...this.#pythonReferences.values()].some(reference => reference.output.outputId === id);
  }
  variantCandidateSlots(): number { return Math.max(0, GENERAL_IMAGE_LIMITS.maxCandidates - this.#variantHeldSlots() - [...this.#outputs.keys()].filter(id => this.#outputPinned(id)).length); }
  reserveVariantOutputs(count: number): WorkingInputVariantReservation | null {
    if (!this.#scope || !this.#live(this.#scope.intentEpoch) || !Number.isSafeInteger(count) || count < 1 || count > 3 || this.#variantReservations.size || this.variantCandidateSlots() < count) return null;
    while (this.#outputs.size + count > GENERAL_IMAGE_LIMITS.maxCandidates) {
      const victim = [...this.#outputs.keys()].find(id => !this.#outputPinned(id));
      if (!victim) return null;
      this.#outputs.delete(victim);
    }
    const token = Object.freeze({ reservationId: unique('variant_slots') });
    this.#variantReservations.set(token, { remaining: count, outputs: new Set() });
    return token;
  }
  releaseVariantOutputs(token: WorkingInputVariantReservation): void { this.#variantReservations.delete(token); }

  variantReviewRedundant(output: GeneralImageWorkingOutputProof): boolean {
    if (!this.#scope || !this.#live(this.#scope.intentEpoch) || this.#output(output.outputId) !== output) return false;
    if (output.candidatePixelDigest === output.sourceSha256) return true;
    return [...this.#outputs.values()].some(previous => previous !== output && previous.scopeDigest === output.scopeDigest && previous.candidatePixelDigest === output.candidatePixelDigest && ['accept','revise','reject'].includes(this.#repairDispositions.get(previous.outputId)?.state ?? ''));
  }

  /** Eligibility reads the latest canonical review and exact registered pixels, never caller acceptance. */
  async variantEligibility(output: GeneralImageWorkingOutputProof, pixels: GeneralImagePixels | null, signal: AbortSignal) {
    const scope = this.#scope, generation = this.#generation;
    const entry = [...this.#accepted.values()].reverse().find(item => item.output === output);
    const disposition = this.#repairDispositions.get(output.outputId);
    const selectedBase = this.#selectedBase;
    const selected = this.#selectedBase ? this.#accepted.get(this.#selectedBase.acceptedReviewId)?.review : null;
    const current = () => !!scope && this.#live(scope.intentEpoch, generation, signal) && this.#scope === scope && this.#output(output.outputId) === output && output.scopeDigest === this.#scopeDigest && this.#repairDispositions.get(output.outputId) === disposition && disposition?.state === 'accept' && this.#selectedBase === selectedBase && [...this.#accepted.values()].reverse().find(item => item.output === output) === entry && !!entry && this.#accepted.get(entry.review.acceptedReviewId) === entry;
    if (!current() || !entry || !entry.variantEvidence || !scope || selected && selected.metRequirementIds.some(id => !entry.review.metRequirementIds.includes(id))) return null;
    if (pixels) {
      const identity = await identities(pixels, signal);
      if (!identity || identity.pixels !== output.candidatePixelDigest || identity.png !== output.candidatePngDigest || !current()) return null;
    }
    return { scope, review: entry.review, coverage: entry.variantEvidence.coverage, detailAvailability: entry.variantEvidence.detailAvailability, current };
  }

  async registerOutput(raw: WorkingInputOutputRegistration, signal: AbortSignal): Promise<GeneralImageWorkingOutputProof | null> {
    const scope = this.#scope, digest = this.#scopeDigest, generation = this.#generation;
    const variantReservation = raw.variantReservation ? this.#variantReservations.get(raw.variantReservation) : null;
    if (raw.variantReservation && (!variantReservation || variantReservation.remaining < 1)) return null;
    if (!Object.hasOwn(raw, 'effectiveMask') || !scope || !digest || !this.#live(scope.intentEpoch, generation, signal) || raw.kind !== 'python' && raw.kind !== 'image-service') return null;
    const pixels = parseGeneralImagePixels(pixelData(raw.pixels)), input = parseGeneralImagePixels(pixelData(raw.input));
    const effective = raw.effectiveMask === null ? null : parseGeneralImagePixels(pixelData(raw.effectiveMask));
    const pythonReference = raw.pythonReference === undefined ? null : parseGeneralImageAsset(raw.pythonReference);
    const donorReference = raw.donorReference === undefined ? null : parseGeneralImageAsset(raw.donorReference);
    const localRepairBaseline = raw.localRepairBaseline === undefined ? null : parseGeneralImagePixels(pixelData(raw.localRepairBaseline));
    if ((raw.pythonReference === undefined) !== (raw.pythonReferenceToken === undefined) || raw.pythonReference !== undefined && (!pythonReference || raw.kind !== 'python' || raw.inputToken !== undefined)) return null;
    if ((raw.donorReference === undefined) !== (raw.donorReferenceToken === undefined) || raw.donorReference !== undefined && (!donorReference || raw.kind !== 'python' || raw.inputToken !== undefined)) return null;
    if (raw.localRepairBaseline !== undefined && (!localRepairBaseline || raw.kind !== 'python' || raw.inputToken === undefined)) return null;
    if (!pixels || !input || raw.effectiveMask !== null && !effective || (!raw.batch && Buffer.byteLength(JSON.stringify({ pixels, input, effective, pythonReference, donorReference }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) || !verifyWorkingImagePreservation(this.#source, localRepairBaseline ?? input, pixels, this.#mask, effective)) return null;
    const execution = raw.inputToken ? this.#executions.get(raw.inputToken) : null;
    if (raw.inputToken) this.#executions.delete(raw.inputToken);
    const reference = raw.pythonReferenceToken ? this.#pythonReferences.get(raw.pythonReferenceToken) : null;
    if (raw.pythonReferenceToken) this.#pythonReferences.delete(raw.pythonReferenceToken);
    const donor = raw.donorReferenceToken ? this.#pythonReferences.get(raw.donorReferenceToken) : null;
    if (raw.donorReferenceToken) this.#pythonReferences.delete(raw.donorReferenceToken);
    if (raw.inputToken && !execution || raw.pythonReferenceToken && !reference || raw.donorReferenceToken && !donor) return null;
    try {
      const [outputIdentity, inputIdentity, maskIdentity, referenceIdentity, donorIdentity, proposalIdentity] = await Promise.all([identities(pixels, signal), identities(input, signal), effective ? identities(effective, signal) : null, pythonReference ? identities(pythonReference, signal) : null, donorReference ? identities(donorReference, signal) : null, localRepairBaseline ? identities(localRepairBaseline, signal) : null]);
      if (!outputIdentity || !inputIdentity || !this.#live(scope.intentEpoch, generation, signal)) return null;
      if (reference && (!pythonReference || pythonReference.id !== 'previous-candidate' || pythonReference.name !== 'Previous candidate' || pythonReference.role !== 'reference' || pythonReference.width !== this.#source.width || pythonReference.height !== this.#source.height || reference.scopeDigest !== digest || !referenceIdentity || referenceIdentity.pixels !== reference.output.candidatePixelDigest || referenceIdentity.png !== reference.output.candidatePngDigest)) return null;
      if (donor && (!donorReference || donorReference.id !== 'donor-candidate' || donorReference.name !== 'Donor candidate' || donorReference.role !== 'reference' || donorReference.width !== this.#source.width || donorReference.height !== this.#source.height || donor.scopeDigest !== digest || !donorIdentity || donorIdentity.pixels !== donor.output.candidatePixelDigest || donorIdentity.png !== donor.output.candidatePngDigest)) return null;
      const consumed = execution;
      if (consumed?.purpose === 'reviewed-local-integration' && consumed.localRepairBaselineDigest) {
        if (!proposalIdentity || proposalIdentity.pixels !== consumed.localRepairBaselineDigest) return null;
      } else if (localRepairBaseline !== null) return null;
      if (consumed && consumed.purpose !== 'accepted-current' && (maskIdentity?.pixels ?? null) !== consumed.effectiveMaskSha256) return null;
      if (consumed?.purpose === 'accepted-current-region' && (!getWorkingInputAcceptedRasterIdentity(consumed.witness)||!consumed.regionCurrent())) return null;
      if (consumed && (raw.kind !== (consumed.purpose === 'reviewed-local-integration' || consumed.purpose === 'accepted-current-region' ? 'python' : 'image-service') || consumed.scopeDigest !== digest || inputIdentity.pixels !== consumed.digest) || !consumed && inputIdentity.pixels !== scope.sourceSha256) return null;
      const parent=consumed?.purpose==='reviewed-local-integration'?this.#output(consumed.integrationOutputId):consumed?.outputId?this.#output(consumed.outputId):reference?.output;
      if((consumed?.purpose==='reviewed-local-integration'||consumed?.outputId||reference)&&!parent)return null;
      if (donor && this.#output(donor.output.outputId) !== donor.output) return null;
      const output: GeneralImageWorkingOutputProof = Object.freeze({ version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: scope.taskId, intentEpoch: scope.intentEpoch, outputId: unique('output'), kind: raw.kind, sourceSha256: scope.sourceSha256, protectionMaskSha256: scope.protectionMaskSha256, scopeDigest: digest, serviceContextDigest: scope.serviceContextDigest, width: pixels.width, height: pixels.height, candidatePixelDigest: outputIdentity.pixels, candidatePngDigest: outputIdentity.png, effectiveMaskSha256: maskIdentity?.pixels ?? null });
      if (raw.variantReservation && this.#variantReservations.get(raw.variantReservation) !== variantReservation) return null;
      while (this.#outputs.size + this.#variantHeldSlots() - (variantReservation ? 1 : 0) >= GENERAL_IMAGE_LIMITS.maxCandidates) {
        const victim = [...this.#outputs.keys()].find(id => !this.#outputPinned(id));
        if (!victim) return null;
        this.#outputs.delete(victim);
        if (![...this.#accepted.values(), ...this.#repairReviews.values()].some(entry => entry.output.outputId === victim)) this.#repairDispositions.delete(victim);
      }
      if (variantReservation) { variantReservation.remaining--; variantReservation.outputs.add(output.outputId); }
      this.#footprints.set(output, Object.freeze(maskIdentity ? { kind: 'registered-effective-mask', maskSha256: maskIdentity.pixels } : { kind: 'original-permission', maskSha256: null }));
      if (consumed && (consumed.purpose === 'reviewed-repair' || consumed.purpose === 'reviewed-local-integration') && consumed.repairBaseSha256 !== undefined) this.#repairBase.set(output, consumed.repairBaseSha256);
      this.#lineage.set(output, Object.freeze({ parentOutputId: consumed?.outputId ?? null, acceptedReviewId: consumed?.acceptedReviewId ?? null, selectionRevision: consumed?.selectionRevision ?? null, inputPixelDigest: inputIdentity.pixels, ...(consumed?.purpose === 'accepted-current-region' ? { purpose: consumed.purpose, requiresExpertReview: consumed.requiresExpertReview, regionId: consumed.regionId, effectiveMaskSha256: consumed.effectiveMaskSha256 } : {}), ...(consumed && consumed.purpose !== 'accepted-current' && consumed.purpose !== 'accepted-current-region' ? { purpose: consumed.purpose, reviseReviewId: consumed.reviseReviewId, reviewSequence: consumed.reviewSequence, effectiveMaskSha256: consumed.effectiveMaskSha256, ...(consumed.purpose === 'reviewed-local-integration' ? { integrationOutputId: consumed.integrationOutputId, integrationPixelDigest: consumed.integrationPixelDigest } : {}) } : {}), ...(reference ? { pythonReferenceOutputId: reference.output.outputId, pythonReferencePixelDigest: reference.output.candidatePixelDigest } : {}), ...(donor ? { donorReferenceOutputId: donor.output.outputId, donorReferencePixelDigest: donor.output.candidatePixelDigest } : {}) }));
      this.#captureMaskCoverage(output, effective);
      this.#capturePartialApplication(output, pixels, effective);
      // These rectangles are inspection targets. Bind them to the new output so a
      // repair cannot inherit the prior candidate's visual verdict or skip its crops.
      const overlayPlates = raw.overlayPlates ?? (raw.kind === 'python' && parent ? this.#overlayPlates.get(parent)?.evidence : null);
      if (overlayPlates && (overlayPlates.plateRects.length > 0 || (overlayPlates.flatPanelRects?.length ?? 0) > 0)) {
        this.#overlayPlates.set(output, Object.freeze({
          taskId: output.taskId,
          intentEpoch: output.intentEpoch,
          outputId: output.outputId,
          sourceSha256: output.sourceSha256,
          candidatePixelDigest: output.candidatePixelDigest,
          width: output.width,
          height: output.height,
          evidence: overlayPlates,
        }));
      }
      this.#outputs.set(output.outputId, output); return output;
    } catch { return null; }
  }

  async prepareReview(raw: GeneralImageModelRequest, signal: AbortSignal): Promise<PreparedWorkingInputReview | null> {
    const request = parseGeneralImageModelRequest(raw), scope = this.#scope, scopeDigest = this.#scopeDigest, generation = this.#generation;
    const binding = request?.workingReview ? parseGeneralImageWorkingReviewBinding(request.workingReview) : null;
    const output = binding ? this.#output(binding.outputId) : null;
    if (!request || !binding || !output || !scope || !scopeDigest || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.routingPolicyId !== this.#policy.policyId || binding.scopeDigest !== scopeDigest || output.scopeDigest !== scopeDigest || request.routing.route !== 'critic' && request.routing.route !== 'expert-critic' || !this.#live(scope.intentEpoch, generation, signal) || this.#reviewCount >= this.#maxModelCalls) return null;
    const issuedLineage=this.#lineage.get(output);
    if (issuedLineage?.purpose === 'accepted-current-region' && (!request.continuationReview || issuedLineage.requiresExpertReview && (request.routing.route !== 'expert-critic' || request.routing.reason !== 'generative-review'))) return null;
    if (issuedLineage?.purpose === 'reviewed-local-integration' && (!request.continuationReview || request.routing.route !== 'expert-critic' || request.routing.reason !== 'generative-review')) return null;
    if (this.#reviewSequence >= Number.MAX_SAFE_INTEGER) return null;
    const sequence = ++this.#reviewSequence;
    this.#invalidateRepair(output.outputId, sequence, 'pending');
    try {
      const visual = scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }));
      if (request.goal !== scope.goal || !same(request.userDirections, scope.userDirections) || !same(request.requirements, visual) || Buffer.byteLength(JSON.stringify(raw), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
      const identity = await identities(binding.candidate, signal);
      if (!identity || identity.pixels !== output.candidatePixelDigest || identity.png !== output.candidatePngDigest || !this.#live(scope.intentEpoch, generation, signal)) return null;
      let parent: VerifiedWorkingInputParent | undefined;
      if (request.continuationReview) {
        const lineage = this.#lineage.get(output), requestedParent = request.continuationReview;
        const local = lineage?.purpose === 'reviewed-local-integration' && output.kind === 'python' && !!lineage.integrationOutputId;
        const regional=lineage?.purpose === 'accepted-current-region' && output.kind === 'python' && !!lineage.acceptedReviewId && !!lineage.regionId;
        const parentOutputId = lineage?.parentOutputId ?? (local && lineage?.inputPixelDigest === scope.sourceSha256 ? 'source' : null);
        if (!lineage || !parentOutputId || parentOutputId !== requestedParent.parentOutputId || lineage.selectionRevision === null || lineage.pythonReferenceOutputId || !local && !regional && output.kind !== 'image-service' || requestedParent.parent.width !== output.width || requestedParent.parent.height !== output.height) return null;
        const kind = regional ? 'accepted-current-region' : local ? 'reviewed-local-integration' : lineage.purpose === 'reviewed-repair' && lineage.reviseReviewId && lineage.acceptedReviewId === null ? 'reviewed-repair' : !lineage.purpose && lineage.acceptedReviewId ? 'accepted-current' : null;
        if (!kind) return null;
        const parentIdentity = await identities(requestedParent.parent, signal);
        if (!parentIdentity || parentIdentity.pixels !== lineage.inputPixelDigest || !this.#live(scope.intentEpoch, generation, signal) || this.#output(output.outputId) !== output || this.#lineage.get(output) !== lineage) return null;
        parent = { pixels: requestedParent.parent, binding: Object.freeze({ taskId: scope.taskId, intentEpoch: scope.intentEpoch, childOutputId: output.outputId, parentOutputId, kind, scopeDigest, sourceSha256: scope.sourceSha256, protectionMaskSha256: scope.protectionMaskSha256, parentPixelDigest: parentIdentity.pixels }) };
      }
      const canonical = await runWorkerRaster(signal, () => reconstructWorkingInputReview(request, this.#source, this.#mask, binding.candidate, () => this.#live(scope.intentEpoch, generation, signal), parent));
      if (!canonical || Buffer.byteLength(JSON.stringify(canonical), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const coverage = this.#maskCoverage.get(output);
      if (coverage) bindVerifiedMaskCoverageReview(canonical, coverage, () => this.#live(scope.intentEpoch, generation, signal) && this.#scope === scope && this.#scopeDigest === scopeDigest && this.#output(output.outputId) === output && this.#maskCoverage.get(output) === coverage);
      const partialApplication = this.#partialApplication.get(output);
      if (partialApplication) bindVerifiedPartialApplicationReview(canonical, partialApplication, () => this.#live(scope.intentEpoch, generation, signal) && this.#scope === scope && this.#scopeDigest === scopeDigest && this.#output(output.outputId) === output && this.#partialApplication.get(output) === partialApplication);
      const overlayPlates = this.#overlayPlates.get(output);
      if (overlayPlates) bindVerifiedOverlayPlateReview(canonical, overlayPlates, () => this.#live(scope.intentEpoch, generation, signal) && this.#scope === scope && this.#scopeDigest === scopeDigest && this.#output(output.outputId) === output && this.#overlayPlates.get(output) === overlayPlates);
      const continuation = getVerifiedContinuationReview(canonical);
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageModelContract(canonical));
      const inputDigest = await sha256Text(canonicalStableJson({ instructions: contract.instructions, metadata: contract.metadata, previews: contract.previews, turnMetadata: contract.turnMetadata, turnGuidance: contract.turnGuidance, schema: JSON.stringify(contract.schema), ...(canonical.qualityEvidence ? { qualityEvidence: canonical.qualityEvidence } : {}), ...(continuation ? { continuationReviewDigest: continuation.contextDigest } : {}), routingPolicyId: this.#policy.policyId, route: request.routing.route, model: this.#policy[request.routing.route].model }, jsonBudget), { domain: 'general-image-working-review-v1' });
      if (!this.#live(scope.intentEpoch, generation, signal)) return null;
      if (this.#reviewCount >= this.#maxModelCalls || this.#output(output.outputId) !== output) return null;
      const token = Object.freeze({ reviewId: unique('review') });
      this.#reviews.set(token, { variantEvidence: canonical.qualityEvidence && request.routing.route === 'expert-critic' && request.routing.reason === 'generative-review' ? Object.freeze({ coverage: generalImageQualityCoverage(canonical.qualityEvidence), detailAvailability: canonical.qualityEvidence.detailAvailability }) : null, sequence, output, scope, inputDigest, route: request.routing.route, model: this.#policy[request.routing.route].model }); this.#reviewCount += 1;
      return { request: canonical, token };
    } catch { return null; }
  }

  #invalidateRepair(outputId: string, sequence: number, state: RepairDisposition['state'], reviseReviewId?: string): void {
    const previous = this.#repairDispositions.get(outputId);
    if (previous && previous.sequence > sequence) return;
    this.#repairDispositions.set(outputId, Object.freeze({ sequence, state, ...(reviseReviewId ? { reviseReviewId } : {}) }));
    for (const [id, activation] of this.#repairActivations) if (activation.outputId === outputId) { this.#repairActivations.delete(id); if (this.#activeRepair === activation) this.#activeRepair = null; }
  }

  abandonReview(token: WorkingInputReviewToken): void {
    const pending = this.#reviews.get(token); this.#reviews.delete(token);
    if (pending) this.#invalidateRepair(pending.output.outputId, pending.sequence, 'blocked');
  }

  settleReview(token: WorkingInputReviewToken, raw: GeneralImageModelTurnResult, signal: AbortSignal): GeneralImageWorkingAcceptedReview | null {
    return this.settleReviewOutcome(token, raw, signal).workingAcceptedReview;
  }

  settleReviewOutcome(token: WorkingInputReviewToken, raw: GeneralImageModelTurnResult, signal: AbortSignal): WorkingInputReviewSettlement {
    const none: WorkingInputReviewSettlement = { workingAcceptedReview: null, workingRepairReview: null };
    const pending = this.#reviews.get(token); this.#reviews.delete(token);
    if (!pending) return none;
    this.#invalidateRepair(pending.output.outputId, pending.sequence, 'blocked');
    if (!this.#scope || !this.#live(pending.scope.intentEpoch, this.#generation, signal) || pending.output.scopeDigest !== this.#scopeDigest || this.#output(pending.output.outputId) !== pending.output) return none;
    const result = parseGeneralImageModelTurnResult(raw), receipt = result ? parseGeneralImageModelReceipt(result.receipt) : null;
    const verdict = result?.proposal;
    if (!receipt || !receipt.usage || !isModelUsageWithinPolicy(receipt.usage, this.#policy, pending.route) || receipt.taskId !== pending.scope.taskId || receipt.intentEpoch !== pending.scope.intentEpoch || receipt.policyId !== this.#policy.policyId || receipt.route !== pending.route || !receiptMatchesRouteProvider(receipt, this.#policy, pending.route) || receipt.model !== pending.model || receipt.reservedMicros > this.#policy[pending.route].maxCostMicrosPerCall || !verdict || verdict.kind !== 'critique') return none;
    this.#invalidateRepair(pending.output.outputId, pending.sequence, verdict.verdict);
    const met = verdict.metRequirementIds, unmet = verdict.unmetRequirementIds;
    const all = pending.scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id);
    if (!met || !unmet || met.length + unmet.length !== all.length || met.some(id => unmet.includes(id)) || new Set([...met, ...unmet]).size !== all.length || [...met, ...unmet].some(id => !all.includes(id))) return none;
    if (verdict.verdict === 'accept') {
      const accepted: GeneralImageWorkingAcceptedReview = Object.freeze({ version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: pending.scope.taskId, intentEpoch: pending.scope.intentEpoch, outputId: pending.output.outputId, acceptedReviewId: unique('accepted'), scopeDigest: pending.output.scopeDigest, candidatePixelDigest: pending.output.candidatePixelDigest, reviewInputDigest: pending.inputDigest, routingPolicyId: this.#policy.policyId, model: pending.model, metRequirementIds: Object.freeze([...met]), unmetRequirementIds: Object.freeze([...unmet]) });
      this.#accepted.set(accepted.acceptedReviewId, Object.freeze({ review: accepted, output: pending.output, variantEvidence: pending.variantEvidence })); this.#latest = accepted.outputId;
      return { workingAcceptedReview: accepted, workingRepairReview: null };
    }
    if (verdict.verdict !== 'revise' || unmet.length === 0 || this.#repairDispositions.get(pending.output.outputId)?.sequence !== pending.sequence || !this.#footprints.has(pending.output)) return none;
    const review: GeneralImageRepairReviewReceipt = Object.freeze({ version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: pending.scope.taskId, intentEpoch: pending.scope.intentEpoch, outputId: pending.output.outputId, reviseReviewId: unique('revise'), reviewSequence: pending.sequence, scopeDigest: pending.output.scopeDigest, candidatePixelDigest: pending.output.candidatePixelDigest, candidatePngDigest: pending.output.candidatePngDigest, effectiveMaskSha256: pending.output.effectiveMaskSha256, reviewInputDigest: pending.inputDigest, routingPolicyId: this.#policy.policyId, route: pending.route, model: pending.model, summary: verdict.summary, issues: Object.freeze([...verdict.issues]), metRequirementIds: Object.freeze([...met]), unmetRequirementIds: Object.freeze([...unmet]) });
    this.#repairReviews.set(review.reviseReviewId, Object.freeze({ review, output: pending.output }));
    this.#invalidateRepair(pending.output.outputId, pending.sequence, 'revise', review.reviseReviewId);
    return { workingAcceptedReview: null, workingRepairReview: review };
  }

  retainBatchReviewRasters(outcomes: readonly GeneralImageExperimentOutcome[], signal: AbortSignal): void {
    if (!this.#scope || !this.#live(this.#scope.intentEpoch, this.#generation, signal)) return;
    // The latest round keeps its already registered rasters live through the crop and verdict turns.
    this.#batchReviewRasters.clear();
    for (const outcome of outcomes) this.appendBatchReviewRaster(outcome, signal);
  }

  appendBatchReviewRaster(outcome: GeneralImageExperimentOutcome, signal: AbortSignal): void {
    if (!this.#scope || !this.#live(this.#scope.intentEpoch, this.#generation, signal)) return;
    if (outcome.kind === 'candidate' && outcome.workingOutput && this.#output(outcome.workingOutput.outputId) === outcome.workingOutput) {
      this.#batchReviewRasters.set(outcome.workingOutput.outputId, outcome.pixels.rgbaBase64);
    }
  }

  /** Rebuilds bound evidence from worker-cached rasters rather than trusting the submitted previews. */
  async prepareBatchReview(raw: GeneralImageModelRequest, signal: AbortSignal, readRaster: (digest: string) => string | undefined): Promise<PreparedWorkingInputReview | null> {
    const request = parseGeneralImageModelRequest(raw), scope = this.#scope, scopeDigest = this.#scopeDigest, generation = this.#generation;
    const bindings = request?.batchWorkingReviews;
    if (!request || !request.batchReview || !bindings || bindings.length === 0 || !scope || !scopeDigest || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.routingPolicyId !== this.#policy.policyId || (request.routing.route !== 'critic' && request.routing.route !== 'expert-critic') || !this.#live(scope.intentEpoch, generation, signal) || this.#reviewCount >= this.#maxModelCalls) return null;
    const visual = scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }));
    if (request.goal !== scope.goal || !same(request.userDirections, scope.userDirections) || !same(request.requirements, visual) || Buffer.byteLength(JSON.stringify(raw), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    const resolved: Array<{ label: GeneralImageMultiPlanLabel; candidateId: string; output: GeneralImageWorkingOutputProof; candidate: GeneralImagePixels }> = [];
    for (const binding of bindings) {
      const output = this.#output(binding.outputId);
      if (!output || binding.scopeDigest !== scopeDigest || output.scopeDigest !== scopeDigest || binding.candidatePixelDigest !== output.candidatePixelDigest || output.width !== scope.width || output.height !== scope.height) return null;
      if (this.#requiresExpertReview(output) && (request.routing.route !== 'expert-critic' || request.routing.reason !== 'generative-review')) return null;
      const rgbaBase64 = this.#batchReviewRasters.get(output.outputId) ?? readRaster(output.candidatePixelDigest);
      if (!rgbaBase64) return null;
      resolved.push({ label: binding.label, candidateId: binding.candidateId, output, candidate: { width: output.width, height: output.height, rgbaBase64 } });
    }
    try {
      const byCandidateId = new Map<string, GeneralImagePixels>();
      for (const item of resolved) {
        const identity = await identities(item.candidate, signal);
        if (!identity || identity.pixels !== item.output.candidatePixelDigest || identity.png !== item.output.candidatePngDigest || !this.#live(scope.intentEpoch, generation, signal)) return null;
        byCandidateId.set(item.candidateId, item.candidate);
      }
      let sourceBase = 0;
      const seenCandidateBase = new Set<string>();
      const canonicalPreviews: GeneralImageModelRequest['previews'][number][] = [];
      for (const requested of request.previews) {
        if (!this.#live(scope.intentEpoch, generation, signal)) return null;
        if (requested.role === 'source' && requested.assetId === this.#source.id) {
          if (!requested.crop) sourceBase += 1;
          const canonical = await runWorkerRaster(signal, () => requested.crop ? createGeneralImagePreviewCrop(this.#source, requested.assetId, requested.role, requested.crop, requested.crop.zoom) : createGeneralImagePreview(this.#source, requested.assetId, requested.role));
          if (!this.#live(scope.intentEpoch, generation, signal) || !same(requested, canonical)) return null;
          canonicalPreviews.push(Object.freeze(canonical));
        } else if (requested.role === 'candidate' && byCandidateId.has(requested.assetId)) {
          if (!requested.crop) seenCandidateBase.add(requested.assetId);
          const pixels = byCandidateId.get(requested.assetId)!;
          const canonical = await runWorkerRaster(signal, () => requested.crop ? createGeneralImagePreviewCrop(pixels, requested.assetId, requested.role, requested.crop, requested.crop.zoom) : createGeneralImagePreview(pixels, requested.assetId, requested.role));
          if (!this.#live(scope.intentEpoch, generation, signal) || !same(requested, canonical)) return null;
          canonicalPreviews.push(Object.freeze(canonical));
        } else {
          canonicalPreviews.push(requested);
        }
      }
      if (sourceBase !== 1 || resolved.some(item => !seenCandidateBase.has(item.candidateId))) return null;
      const { batchWorkingReviews: _bindings, ...rest } = request;
      const canonical: GeneralImageModelRequest = {
        ...rest,
        requirements: request.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })),
        previews: Object.freeze(canonicalPreviews),
      };
      if (Buffer.byteLength(JSON.stringify(canonical), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageModelContract(canonical));
      const inputDigest = await sha256Text(canonicalStableJson({
        instructions: contract.instructions,
        metadata: contract.metadata,
        previews: contract.previews,
        turnMetadata: contract.turnMetadata,
        turnGuidance: contract.turnGuidance,
        schema: JSON.stringify(contract.schema),
        routingPolicyId: this.#policy.policyId,
        route: request.routing.route,
        model: this.#policy[request.routing.route].model,
      }, jsonBudget), { domain: 'general-image-working-review-v1' });
      if (!this.#live(scope.intentEpoch, generation, signal)) return null;
      if (this.#reviewCount >= this.#maxModelCalls || resolved.some(entry => this.#output(entry.output.outputId) !== entry.output)) return null;
      if (this.#reviewSequence + resolved.length >= Number.MAX_SAFE_INTEGER) return null;
      const entries: BatchReviewEntry[] = resolved.map(item => {
        const sequence = ++this.#reviewSequence;
        this.#invalidateRepair(item.output.outputId, sequence, 'pending');
        return Object.freeze({ label: item.label, candidateId: item.candidateId, sequence, output: item.output });
      });
      const token = Object.freeze({ reviewId: unique('batch_review') });
      this.#batchReviews.set(token, Object.freeze({ entries: Object.freeze(entries), scope, inputDigest, route: request.routing.route, model: this.#policy[request.routing.route].model, requireIndividualReview: request.preservationReview === true }));
      this.#reviewCount += 1;
      return { request: canonical, token };
    } catch { return null; }
  }

  abandonBatchReview(token: WorkingInputReviewToken): void {
    const pending = this.#batchReviews.get(token); this.#batchReviews.delete(token);
    if (pending) {
      for (const entry of pending.entries) this.#invalidateRepair(entry.output.outputId, entry.sequence, 'blocked');
    }
  }

  settleBatchReviewOutcome(token: WorkingInputReviewToken, raw: GeneralImageModelTurnResult, signal: AbortSignal): WorkingInputBatchReviewSettlement {
    const none: WorkingInputBatchReviewSettlement = { batchWorkingAcceptedReviews: Object.freeze([]), batchWorkingRepairReviews: Object.freeze([]) };
    const pending = this.#batchReviews.get(token); this.#batchReviews.delete(token);
    if (!pending) return none;
    for (const entry of pending.entries) this.#invalidateRepair(entry.output.outputId, entry.sequence, 'blocked');
    if (!this.#scope || !this.#live(pending.scope.intentEpoch, this.#generation, signal)) return none;
    const result = parseGeneralImageModelTurnResult(raw), receipt = result ? parseGeneralImageModelReceipt(result.receipt) : null;
    const verdict = result?.proposal;
    if (!receipt || !receipt.usage || !isModelUsageWithinPolicy(receipt.usage, this.#policy, pending.route) || receipt.taskId !== pending.scope.taskId || receipt.intentEpoch !== pending.scope.intentEpoch || receipt.policyId !== this.#policy.policyId || receipt.route !== pending.route || !receiptMatchesRouteProvider(receipt, this.#policy, pending.route) || receipt.model !== pending.model || receipt.reservedMicros > this.#policy[pending.route].maxCostMicrosPerCall || !verdict || verdict.kind !== 'batch-critique') return none;
    const all = new Set(pending.scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
    const acceptedReviews: GeneralImageWorkingAcceptedReview[] = [];
    const repairReviews: GeneralImageRepairReviewReceipt[] = [];
    const acceptedByLabel = new Map<GeneralImageMultiPlanLabel, GeneralImageWorkingAcceptedReview>();
    for (const entry of pending.entries) {
      if (entry.output.scopeDigest !== this.#scopeDigest || this.#output(entry.output.outputId) !== entry.output) continue;
      const candReview = verdict.candidates.find(c => c.label === entry.label);
      if (!candReview || !batchCandidateReviewCoversRequirements(candReview, all)) continue;
      // A sheet ranks these candidates. Only the individual checklist review can authorize CURRENT reuse.
      if (candReview.verdict === 'accept' && pending.requireIndividualReview) continue;
      this.#invalidateRepair(entry.output.outputId, entry.sequence, candReview.verdict);
      const met = candReview.metRequirementIds, unmet = candReview.unmetRequirementIds;
      if (candReview.verdict === 'accept') {
        const accepted: GeneralImageWorkingAcceptedReview = Object.freeze({
          version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
          taskId: pending.scope.taskId,
          intentEpoch: pending.scope.intentEpoch,
          outputId: entry.output.outputId,
          acceptedReviewId: unique('accepted'),
          scopeDigest: entry.output.scopeDigest,
          candidatePixelDigest: entry.output.candidatePixelDigest,
          reviewInputDigest: pending.inputDigest,
          routingPolicyId: this.#policy.policyId,
          model: pending.model,
          metRequirementIds: Object.freeze([...met]),
          unmetRequirementIds: Object.freeze([...unmet]),
        });
        this.#accepted.set(accepted.acceptedReviewId, Object.freeze({ review: accepted, output: entry.output, variantEvidence: null }));
        acceptedReviews.push(accepted);
        acceptedByLabel.set(entry.label, accepted);
      } else if (candReview.verdict === 'revise' && unmet.length > 0 && this.#repairDispositions.get(entry.output.outputId)?.sequence === entry.sequence && this.#footprints.has(entry.output)) {
        const review: GeneralImageRepairReviewReceipt = Object.freeze({
          version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
          purpose: 'reviewed-repair',
          verdict: 'revise',
          taskId: pending.scope.taskId,
          intentEpoch: pending.scope.intentEpoch,
          outputId: entry.output.outputId,
          reviseReviewId: unique('revise'),
          reviewSequence: entry.sequence,
          scopeDigest: entry.output.scopeDigest,
          candidatePixelDigest: entry.output.candidatePixelDigest,
          candidatePngDigest: entry.output.candidatePngDigest,
          effectiveMaskSha256: entry.output.effectiveMaskSha256,
          reviewInputDigest: pending.inputDigest,
          routingPolicyId: this.#policy.policyId,
          route: pending.route,
          model: pending.model,
          summary: candReview.summary,
          issues: Object.freeze([...candReview.issues]),
          metRequirementIds: Object.freeze([...met]),
          unmetRequirementIds: Object.freeze([...unmet]),
        });
        this.#repairReviews.set(review.reviseReviewId, Object.freeze({ review, output: entry.output }));
        this.#invalidateRepair(entry.output.outputId, entry.sequence, 'revise', review.reviseReviewId);
        repairReviews.push(review);
      }
    }
    const topAcceptedLabel = verdict.ranking.find(label => acceptedByLabel.has(label));
    if (topAcceptedLabel) this.#latest = acceptedByLabel.get(topAcceptedLabel)!.outputId;
    return {
      batchWorkingAcceptedReviews: Object.freeze(acceptedReviews),
      batchWorkingRepairReviews: Object.freeze(repairReviews),
    };
  }

  #currentRepair(review: GeneralImageRepairReviewReceipt): boolean {
    const latest = this.#repairDispositions.get(review.outputId);
    return latest?.state === 'revise' && latest.sequence === review.reviewSequence && latest.reviseReviewId === review.reviseReviewId;
  }

  async activateRepair(raw: GeneralImageRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageRepairActivation | null> {
    return this.#activateRepair(parseGeneralImageRepairActivationRequest(raw), signal) as Promise<GeneralImageRepairActivation | null>;
  }

  async activateLocalRepair(raw: GeneralImageLocalRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageLocalRepairActivation | null> {
    return this.#activateRepair(parseGeneralImageLocalRepairActivationRequest(raw), signal) as Promise<GeneralImageLocalRepairActivation | null>;
  }

  /** Source-rooted on-device Python outputs are valid local-repair parents alongside image-service outputs. */
  #admitsPythonIntegrationParent(output: GeneralImageWorkingOutputProof, lineage: WorkingInputOutputLineage): boolean {
    if (output.kind !== 'python') return false;
    if (lineage.purpose === 'reviewed-local-integration' && lineage.integrationOutputId) return true;
    return lineage.purpose === undefined && lineage.parentOutputId === null;
  }

  #integrationParent(output: GeneralImageWorkingOutputProof): WorkingInputOutputLineage | null {
    const lineage = this.#lineage.get(output);
    if (!lineage || output.kind !== 'image-service' && !this.#admitsPythonIntegrationParent(output, lineage)) return null;
    if (lineage.parentOutputId === null) return lineage.inputPixelDigest === this.#scope?.sourceSha256 ? lineage : null;
    const parent = this.#output(lineage.parentOutputId);
    return parent && parent.scopeDigest === output.scopeDigest && parent.candidatePixelDigest === lineage.inputPixelDigest ? lineage : null;
  }

  async #activateRepair(request: GeneralImageRepairActivationRequest | GeneralImageLocalRepairActivationRequest | null, signal: AbortSignal): Promise<RepairActivation | null> {
    const scope = this.#scope, generation = this.#generation;
    if (!request || !scope || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.scopeDigest !== this.#scopeDigest || request.selectionRevision <= this.#repairSelectionRevision || !this.#imageService || !this.#live(scope.intentEpoch, generation, signal)) return null;
    const entry = this.#repairReviews.get(request.reviseReviewId), output = this.#output(request.outputId);
    const footprint = output ? this.#footprints.get(output) : null;
    if (!footprint || !entry || !output || request.purpose === 'reviewed-local-integration' && !this.#integrationParent(output) || entry.output !== output || entry.review.reviewSequence !== request.reviewSequence || request.effectiveMaskSha256 !== output.effectiveMaskSha256 || footprint.maskSha256 !== request.effectiveMaskSha256 || !this.#currentRepair(entry.review) || !this.#footprints.has(output)) return null;
    const digest = await digestGeneralImageWorkingScope(request).catch(() => null);
    if (digest !== this.#scopeDigest || !this.#live(scope.intentEpoch, generation, signal) || this.#repairReviews.get(request.reviseReviewId) !== entry || this.#output(request.outputId) !== output || this.#footprints.get(output) !== footprint || request.purpose === 'reviewed-local-integration' && !this.#integrationParent(output) || !this.#currentRepair(entry.review) || request.selectionRevision <= this.#repairSelectionRevision) return null;
    this.#repairSelectionRevision = request.selectionRevision; this.#repairActivations.clear();
    this.#activations.clear(); this.#activeHostSelection = null; this.#nativeBases.clear();
    const activation: RepairActivation = Object.freeze({ ...request, activationId: unique('repair'), candidatePixelDigest: output.candidatePixelDigest, candidatePngDigest: output.candidatePngDigest, expiresAt: this.#options.expiresAt });
    this.#repairActivations.set(activation.activationId, activation); this.#activeRepair = activation; return activation;
  }

  async consumeRepair(request: GeneralImageServiceRequest, signal: AbortSignal, personExclusion?: WorkingInputRepairPersonExclusion): Promise<ConsumedRepairInput | null> {
    const input = request.repairInput ? parseGeneralImageRepairServiceInput(request.repairInput) : null;
    const activation = input ? this.#repairActivations.get(input.activationId) : null;
    const scope = this.#scope, generation = this.#generation;
    const entry = activation ? this.#repairReviews.get(activation.reviseReviewId) : null;
    if (!input || !activation || activation.purpose !== 'reviewed-repair' || !entry || !scope || request.workingInput || request.method || request.targetRegionId || request.collectionBinding || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || input.selectionRevision !== activation.selectionRevision || input.scopeDigest !== this.#scopeDigest || this.#activeRepair !== activation || !this.#currentRepair(entry.review) || !same(request.imageService, this.#imageService) || !same(request.source, this.#source) || !same(request.mask, this.#mask) || !this.#live(scope.intentEpoch, generation, signal) || this.#executions.size >= GENERAL_IMAGE_LIMITS.maxExperiments || Buffer.byteLength(JSON.stringify(request), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    const parentOutput = this.#output(activation.outputId);
    // A chain keeps the first finding-scoped base, so a later finding outside a narrowed mask stays reachable.
    const inheritedBase = parentOutput && this.#repairBase.has(parentOutput) ? { sha256: this.#repairBase.get(parentOutput) as string | null } : null;
    let effectiveMask: GeneralImagePixels | null, scopedBase: GeneralImagePixels | null = null, expectedBase: string | null = null;
    const footprint = input.footprint, scoped = footprint.kind === 'finding-scoped' ? footprint : null;
    const excludePeople = personExclusion && personExclusion.masks.length > 0 ? personExclusion : null;
    const personMarginPx = excludePeople?.marginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
    if (footprint.kind === 'finding-scoped') {
      // The client names the base and boxes; the narrowed mask is always recomputed here with dilated people subtracted.
      expectedBase = inheritedBase ? inheritedBase.sha256 : activation.effectiveMaskSha256;
      if (!parentOutput || scope.width * scope.height * (2 + (this.#mask ? 1 : 0) + (footprint.base.kind === 'retained-mask' ? 1 : 0)) > GENERAL_IMAGE_LIMITS.maxTotalPixels) return null;
      if (footprint.base.kind === 'task-permission') { if (expectedBase !== scope.protectionMaskSha256) return null; }
      else { scopedBase = footprint.base.pixels; if (!this.#withinPermission(scopedBase)) return null; }
      effectiveMask = deriveGeneralImageFindingScopedMask({ base: scopedBase, permission: this.#mask, citedBoxes: footprint.boxes, ...(footprint.verifiedCleanBoxes && footprint.verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes: footprint.verifiedCleanBoxes } : {}), outwardPx: footprint.outwardPx, width: this.#source.width, height: this.#source.height, ...(excludePeople ? { personMasks: excludePeople.masks, personMarginPx } : {}) });
      if (!effectiveMask) return null;
    } else if (footprint.kind === 'task-permission') {
      if (activation.effectiveMaskSha256 !== scope.protectionMaskSha256) return null;
      effectiveMask = this.#mask;
    } else {
      effectiveMask = footprint.pixels;
      if (!this.#withinPermission(effectiveMask)) return null;
    }
    if (!verifyWorkingImagePreservation(this.#source, input.pixels, input.pixels, this.#mask, effectiveMask)) return null;
    const [identity, maskIdentity, baseIdentity] = await Promise.all([identities(input.pixels, signal), effectiveMask ? identities(effectiveMask, signal) : null, scopedBase ? identities(scopedBase, signal) : null]);
    if (scoped && (!maskIdentity || scopedBase && baseIdentity?.pixels !== expectedBase) || !scoped && (maskIdentity?.pixels ?? null) !== activation.effectiveMaskSha256) return null;
    let finalMask = effectiveMask;
    let finalMaskSha256 = scoped ? maskIdentity!.pixels : activation.effectiveMaskSha256;
    if (!scoped && finalMask && excludePeople) {
      const decoded = decodeGeneralImagePixels(finalMask);
      if (!decoded) return null;
      const pixelCount = finalMask.width * finalMask.height;
      const rawAlpha = new Uint8Array(pixelCount);
      for (let i = 0; i < pixelCount; i += 1) rawAlpha[i] = decoded[i * 4 + 3]!;
      const subtracted = subtractDilatedPersonMasks(rawAlpha, excludePeople.masks, finalMask.width, finalMask.height, personMarginPx, true);
      let any = false;
      let changed = false;
      for (let i = 0; i < pixelCount; i += 1) {
        if (subtracted[i]! > 0) any = true;
        if (subtracted[i]! !== rawAlpha[i]!) changed = true;
      }
      if (!any) { decoded.fill(0); rawAlpha.fill(0); subtracted.fill(0); return null; }
      if (changed) {
        for (let i = 0; i < pixelCount; i += 1) decoded[i * 4 + 3] = subtracted[i]!;
        const encoded = encodeGeneralImagePixels(finalMask.width, finalMask.height, decoded);
        if (!encoded) { decoded.fill(0); rawAlpha.fill(0); subtracted.fill(0); return null; }
        finalMask = encoded;
        const nextIdentity = await identities(finalMask, signal);
        if (!nextIdentity) { decoded.fill(0); rawAlpha.fill(0); subtracted.fill(0); return null; }
        finalMaskSha256 = nextIdentity.pixels;
      }
      decoded.fill(0); rawAlpha.fill(0); subtracted.fill(0);
    }
    if (!identity || identity.pixels !== activation.candidatePixelDigest || identity.png !== activation.candidatePngDigest || input.pixels.width !== scope.width || input.pixels.height !== scope.height || !this.#live(scope.intentEpoch, generation, signal) || this.#repairActivations.get(activation.activationId) !== activation || this.#activeRepair !== activation || this.#repairReviews.get(activation.reviseReviewId) !== entry || !this.#currentRepair(entry.review)) return null;
    this.#repairActivations.delete(activation.activationId);
    const token = Object.freeze({ executionId: unique('execution') });
    const repairBase = scoped ? { repairBaseSha256: expectedBase } : inheritedBase ? { repairBaseSha256: inheritedBase.sha256 } : {};
    this.#executions.set(token, Object.freeze({ purpose: 'reviewed-repair', outputId: activation.outputId, digest: activation.candidatePixelDigest, scopeDigest: activation.scopeDigest, selectionRevision: activation.selectionRevision, acceptedReviewId: null, reviseReviewId: activation.reviseReviewId, reviewSequence: activation.reviewSequence, effectiveMaskSha256: finalMaskSha256, ...repairBase }));
    return Object.freeze({ pixels: Object.freeze(pixelData(input.pixels)), effectiveMask: finalMask ? Object.freeze(pixelData(finalMask)) : null, token });
  }

  /** Frame-sized support whose alpha never exceeds the original task permission. */
  #withinPermission(support: GeneralImagePixels): boolean {
    if (support.width !== this.#source.width || support.height !== this.#source.height) return false;
    const bytes = decodeGeneralImagePixels(support), permission = this.#mask ? decodeGeneralImagePixels(this.#mask) : null;
    if (!bytes || this.#mask && !permission) { bytes?.fill(0); permission?.fill(0); return false; }
    let contained = true;
    for (let offset = 3; offset < bytes.length; offset += 4) if (bytes[offset]! > (permission?.[offset] ?? 255)) { contained = false; break; }
    bytes.fill(0); permission?.fill(0); return contained;
  }

  #localRepairRegionMaskPixels(request: GeneralImageExperimentRequest, scope: GeneralImageWorkingScope): number {
    return (request.maskRegionIds?.length ?? 0) * scope.width * scope.height;
  }

  /** Recomputes a local-repair footprint on the worker; finding-scoped narrows edits to cited defect boxes while preserving REPAIR outside them. */
  #resolveLocalRepairFootprint(
    footprint: NonNullable<ReturnType<typeof parseGeneralImageLocalRepairInput>>['footprint'],
    activation: RepairActivation,
    output: GeneralImageWorkingOutputProof,
    scope: GeneralImageWorkingScope,
    personExclusion?: WorkingInputRepairPersonExclusion,
  ): { effectiveMask: GeneralImagePixels | null; baseMask: GeneralImagePixels | null; scopedBase: GeneralImagePixels | null; expectedBase: string | null; extraMaskPixels: number; findingScoped: boolean } | null {
    const inheritedBase = this.#repairBase.has(output) ? { sha256: this.#repairBase.get(output) as string | null } : null;
    if (footprint.kind === 'finding-scoped') {
      const expectedBase = inheritedBase ? inheritedBase.sha256 : activation.effectiveMaskSha256;
      let scopedBase: GeneralImagePixels | null = null;
      if (footprint.base.kind === 'task-permission') {
        if (expectedBase !== scope.protectionMaskSha256) return null;
      } else {
        scopedBase = footprint.base.pixels;
        if (!this.#withinPermission(scopedBase)) return null;
      }
      const excludePeople = personExclusion && personExclusion.masks.length > 0 ? personExclusion : null;
      const personMarginPx = excludePeople?.marginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
      const effectiveMask = deriveGeneralImageFindingScopedMask({
        base: scopedBase,
        permission: this.#mask,
        citedBoxes: footprint.boxes,
        ...(footprint.verifiedCleanBoxes && footprint.verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes: footprint.verifiedCleanBoxes } : {}),
        outwardPx: footprint.outwardPx,
        width: this.#source.width,
        height: this.#source.height,
        ...(excludePeople ? { personMasks: excludePeople.masks, personMarginPx } : {}),
      });
      if (!effectiveMask) return null;
      const extraMaskPixels = scopedBase ? scopedBase.width * scopedBase.height : 0;
      return { effectiveMask, baseMask: scopedBase ?? this.#mask, scopedBase, expectedBase, extraMaskPixels, findingScoped: true };
    }
    if (footprint.kind === 'task-permission') {
      if (activation.effectiveMaskSha256 !== scope.protectionMaskSha256) return null;
      return { effectiveMask: this.#mask, baseMask: this.#mask, scopedBase: null, expectedBase: inheritedBase?.sha256 ?? null, extraMaskPixels: 0, findingScoped: false };
    }
    const effectiveMask = footprint.pixels;
    if (!this.#withinPermission(effectiveMask)) return null;
    return { effectiveMask, baseMask: effectiveMask, scopedBase: null, expectedBase: inheritedBase?.sha256 ?? null, extraMaskPixels: effectiveMask.width * effectiveMask.height, findingScoped: false };
  }

  /** Resolves the proposal and its actual consumed baseline without retaining another image store. */
  async consumeLocalRepair(request: GeneralImageExperimentRequest, signal: AbortSignal, personExclusion?: WorkingInputRepairPersonExclusion): Promise<ConsumedLocalRepairInput | null> {
    const input = request.localRepairInput ? parseGeneralImageLocalRepairInput(request.localRepairInput) : null;
    const activation = input ? this.#repairActivations.get(input.activationId) : null;
    const scope = this.#scope, generation = this.#generation;
    const entry = activation ? this.#repairReviews.get(activation.reviseReviewId) : null;
    const output = activation ? this.#output(activation.outputId) : null;
    const lineage = output ? this.#integrationParent(output) : null;
    if (!input || !activation || activation.purpose !== 'reviewed-local-integration' || !entry || !output || !lineage || !scope || request.method || request.targetRegionId || request.collectionBinding || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || input.selectionRevision !== activation.selectionRevision || input.scopeDigest !== this.#scopeDigest || this.#activeRepair !== activation || !this.#currentRepair(entry.review) || !same(request.assets, [this.#source, ...(this.#mask ? [this.#mask] : [])]) || !this.#live(scope.intentEpoch, generation, signal) || this.#executions.size >= GENERAL_IMAGE_LIMITS.maxExperiments || Buffer.byteLength(JSON.stringify(request), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    const parent = input.parent.kind === 'original' ? this.#source : input.parent.pixels;
    if (input.parent.kind === 'original' ? lineage.parentOutputId !== null || lineage.inputPixelDigest !== scope.sourceSha256 : input.parent.outputId !== lineage.parentOutputId) return null;
    const resolvedFootprint = this.#resolveLocalRepairFootprint(input.footprint, activation, output, scope, personExclusion);
    if (!resolvedFootprint) return null;
    const { effectiveMask, baseMask, scopedBase, expectedBase, extraMaskPixels, findingScoped } = resolvedFootprint;
    const chained = this.#repairBase.has(output);
    const preserveProposal = findingScoped || chained;
    const assets: GeneralImageAsset[] = [...request.assets, { ...input.pixels, id: 'REPAIR', name: 'Repair proposal', role: 'reference' }, ...(input.parent.kind === 'registered-parent' ? [{ ...parent, id: 'REPAIR_PARENT', name: 'Repair parent', role: 'reference' as const }] : [])];
    const inputPixels = assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + extraMaskPixels + this.#localRepairRegionMaskPixels(request, scope);
    // The exact registered proposal in a chain already contains changes from earlier masks.
    // The next mask limits writes against that proposal, while task permission still applies to both inputs.
    if (!parseGeneralImageAssets(assets) || inputPixels > GENERAL_IMAGE_LIMITS.maxTotalPixels || Buffer.byteLength(JSON.stringify({ version: request.version, taskId: request.taskId, intentEpoch: request.intentEpoch, program: request.program, assets }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !verifyWorkingImagePreservation(this.#source, parent, input.pixels, this.#mask, chained ? null : baseMask)) return null;
    const [identity, parentIdentity, maskIdentity, baseIdentity] = await Promise.all([identities(input.pixels, signal), identities(parent, signal), effectiveMask ? identities(effectiveMask, signal) : null, scopedBase ? identities(scopedBase, signal) : null]);
    if (!identity || !parentIdentity || identity.pixels !== activation.candidatePixelDigest || identity.png !== activation.candidatePngDigest || parentIdentity.pixels !== lineage.inputPixelDigest || (findingScoped ? (!maskIdentity || (scopedBase !== null && baseIdentity?.pixels !== expectedBase)) : (maskIdentity?.pixels ?? null) !== activation.effectiveMaskSha256) || !this.#live(scope.intentEpoch, generation, signal) || this.#repairActivations.get(activation.activationId) !== activation || this.#activeRepair !== activation || this.#repairReviews.get(activation.reviseReviewId) !== entry || !this.#currentRepair(entry.review) || this.#integrationParent(output) !== lineage) return null;
    this.#repairActivations.delete(activation.activationId);
    const token = Object.freeze({ executionId: unique('execution') });
    this.#executions.set(token, Object.freeze({ purpose: 'reviewed-local-integration', outputId: lineage.parentOutputId, digest: lineage.inputPixelDigest, scopeDigest: activation.scopeDigest, selectionRevision: activation.selectionRevision, acceptedReviewId: null, reviseReviewId: activation.reviseReviewId, reviewSequence: activation.reviewSequence, effectiveMaskSha256: findingScoped ? maskIdentity!.pixels : activation.effectiveMaskSha256, integrationOutputId: output.outputId, integrationPixelDigest: output.candidatePixelDigest, ...(preserveProposal ? { repairBaseSha256: expectedBase, localRepairBaselineDigest: identity.pixels } : {}) }));
    return Object.freeze({ pixels: Object.freeze(pixelData(parent)), proposal: Object.freeze(pixelData(input.pixels)), effectiveMask: effectiveMask ? Object.freeze(pixelData(effectiveMask)) : null, token, findingScoped, preserveProposal });
  }

  #requiresExpertReview(output: GeneralImageWorkingOutputProof, seen = new Set<string>()): boolean {
    if (seen.has(output.outputId)) return true;
    seen.add(output.outputId);
    const lineage=this.#lineage.get(output);
    if(output.kind==='image-service'||lineage?.purpose==='reviewed-local-integration'||lineage?.requiresExpertReview) return true;
    const parentIds = [lineage?.pythonReferenceOutputId, lineage?.donorReferenceOutputId].filter((id): id is string => typeof id === 'string');
    for (const parentId of parentIds) {
      const parent = this.#output(parentId);
      if (!parent || this.#requiresExpertReview(parent, new Set(seen))) return true;
    }
    return false;
  }

  /** Observation selection advances independently of CURRENT and REPAIR activation. */
  async resolveDiagnosticOutput(raw:unknown,taskId:string,intentEpoch:number,signal:AbortSignal):Promise<ResolvedDiagnosticOutput|null> {
    const input=readExactDataRecord(raw,{required:['outputId','scopeDigest','observationRevision','pixels']});
    const scope=this.#scope,generation=this.#generation,digest=this.#scopeDigest;
    if(!input||!scope||!digest||taskId!==scope.taskId||intentEpoch!==scope.intentEpoch||input.scopeDigest!==digest||typeof input.outputId!=='string'||!Number.isSafeInteger(input.observationRevision)||Number(input.observationRevision)<0||!this.#live(intentEpoch,generation,signal))return null;
    const revision=Number(input.observationRevision),output=this.#output(input.outputId),pixels=parseGeneralImagePixels(input.pixels);
    const matches=()=>{
      const cursor=this.#diagnosticCursor;
      return revision>this.#diagnosticRevision||revision===this.#diagnosticRevision&&cursor!==null&&cursor.output===output&&cursor.scopeDigest===digest;
    };
    const current=()=>this.#live(intentEpoch,generation,signal)&&this.#scope===scope&&this.#scopeDigest===digest&&!!output&&this.#output(output.outputId)===output;
    if(!output||!pixels||!matches()||!current()||!this.#footprints.has(output)||!this.#lineage.has(output)||output.scopeDigest!==digest||output.sourceSha256!==scope.sourceSha256||output.protectionMaskSha256!==scope.protectionMaskSha256||pixels.width!==scope.width||pixels.height!==scope.height||!verifyWorkingImagePreservation(this.#source,pixels,pixels,this.#mask,this.#mask))return null;
    const identity=await identities(pixels, signal);
    if(!identity||identity.pixels!==output.candidatePixelDigest||identity.png!==output.candidatePngDigest||!current()||!matches())return null;
    if(revision===this.#diagnosticRevision&&this.#diagnosticCursor)return Object.freeze({originalMask:this.#mask,pixels:Object.freeze(pixelData(pixels)),witness:this.#diagnosticCursor.witness});
    const witness:DiagnosticOutputReadWitness=Object.freeze({purpose:'diagnostic-output-read',basisId:`diagnostic-output-${randomBytes(16).toString('hex')}`});
    const cursor:DiagnosticCursor=Object.freeze({revision,output,scopeDigest:digest,witness});
    this.#diagnosticRevision=revision;this.#diagnosticCursor=cursor;
    diagnosticOutputs.set(witness,{identity:Object.freeze({taskId,intentEpoch,sourceDigest:scope.sourceSha256,permissionDigest:scope.protectionMaskSha256,outputId:output.outputId,scopeDigest:digest,observedPixelDigest:identity.pixels,observedPngDigest:identity.png,observationRevision:revision,width:scope.width,height:scope.height,basisId:witness.basisId}),current:()=>this.#live(intentEpoch,generation)&&this.#scope===scope&&this.#scopeDigest===digest&&this.#diagnosticCursor===cursor&&this.#output(output.outputId)===output});
    return Object.freeze({originalMask:this.#mask,pixels:Object.freeze(pixelData(pixels)),witness});
  }

  retireDiagnosticOutput(observationRevision:number):boolean {
    if(!Number.isSafeInteger(observationRevision)||observationRevision<0||observationRevision<this.#diagnosticRevision)return false;
    this.#diagnosticRevision=observationRevision;this.#diagnosticCursor=null;return true;
  }

  /** A private raster witness binds region lifetime to selection, independently of image-service dispatch. */
  async resolveCurrentRegionInput(raw: GeneralImageCurrentRegionInput, taskId: string, intentEpoch: number, signal: AbortSignal): Promise<ResolvedWorkingInputAcceptedRaster | null> {
    const input=parseGeneralImageCurrentRegionInput(raw), scope=this.#scope, generation=this.#generation;
    if(!input||!scope||taskId!==scope.taskId||intentEpoch!==scope.intentEpoch||input.scopeDigest!==this.#scopeDigest||!this.#matchesSelection(input)||!this.#live(intentEpoch,generation,signal)) return null;
    const entry=this.#accepted.get(input.acceptedReviewId),output=this.#output(input.outputId);
    if(!entry||!output||entry.output!==output||output.scopeDigest!==input.scopeDigest||entry.review.outputId!==input.outputId||input.pixels.width!==scope.width||input.pixels.height!==scope.height||!verifyWorkingImagePreservation(this.#source,input.pixels,input.pixels,this.#mask,this.#mask)) return null;
    const identity=await identities(input.pixels, signal);
    if(!identity||identity.pixels!==output.candidatePixelDigest||identity.png!==output.candidatePngDigest||!this.#live(intentEpoch,generation,signal)||this.#accepted.get(input.acceptedReviewId)!==entry||this.#output(input.outputId)!==output||!this.#matchesSelection(input)) return null;
    const selection=this.#select(input);
    if(!selection) return null;
    const witness=Object.freeze({rasterWitnessId:unique('raster')}),selectionId=this.#rasterSelectionId!;
    const current=()=>this.#live(intentEpoch,generation)&&this.#scope===scope&&this.#rasterSelectionId===selectionId&&this.#selectedBase?.outputId===selection.outputId&&this.#selectedBase.acceptedReviewId===selection.acceptedReviewId&&this.#accepted.get(input.acceptedReviewId)===entry&&this.#output(input.outputId)===output;
    acceptedRasters.set(witness,{identity:Object.freeze({taskId:scope.taskId,intentEpoch:scope.intentEpoch,originalSourceSha256:scope.sourceSha256,protectionMaskSha256:scope.protectionMaskSha256,outputId:output.outputId,acceptedReviewId:input.acceptedReviewId,selectionRevision:input.selectionRevision,selectionId,scopeDigest:input.scopeDigest,sourceSha256:identity.pixels,width:scope.width,height:scope.height}),current});
    return Object.freeze({source:Object.freeze({...pixelData(input.pixels),id:'CURRENT',name:'Current working image',role:'source'}),witness,requiresExpertReview:this.#requiresExpertReview(output)});
  }

  async #canReviewRegionalParent(resolved: ResolvedWorkingInputAcceptedRaster, scope: GeneralImageWorkingScope, signal: AbortSignal): Promise<boolean> {
    const current=()=>this.#live(scope.intentEpoch,this.#generation,signal)&&getWorkingInputAcceptedRasterIdentity(resolved.witness)!==null;
    try {
      const parentIdentity=getWorkingInputAcceptedRasterIdentity(resolved.witness);
      if(!parentIdentity||this.#reviewCount>=this.#maxModelCalls) return false;
      const route=resolved.requiresExpertReview?'expert-critic':'critic';
      const previews=await runWorkerRaster(signal, () => Promise.all([createGeneralImagePreview(this.#source,this.#source.id,'source'),createGeneralImagePreview(resolved.source,'regional-candidate','candidate')]));
      if(!current()) return false;
      const request: GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:scope.taskId,intentEpoch:scope.intentEpoch,role:'critic',routingPolicyId:this.#policy.policyId,routing:route==='expert-critic'?{route,reason:'generative-review'}:{route,reason:'critic'},maxModelCostMicros:this.#policy[route].maxCostMicrosPerCall,planAllowed:false,goal:scope.goal,assets:[this.#source,...(this.#mask?[this.#mask]:[])].map(({rgbaBase64:_pixels,...info})=>info),journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:0,observations:[],userDirections:scope.userDirections,remainingExperiments:0,imageServicesAllowed:false,maxImageCostMicros:0,requirements:scope.requirements.filter(requirement=>!requirement.proof||requirement.proof.kind==='visual').map(({id,text})=>({id,text})),step:1,workingReview:{outputId:'regional-output-preflight',scopeDigest:parentIdentity.scopeDigest,candidate:pixelData(resolved.source)},continuationReview:{version:'general-image-continuation-review-v1',parentOutputId:parentIdentity.outputId,parent:pixelData(resolved.source)}};
      if(!parseGeneralImageModelRequest(request)||Buffer.byteLength(JSON.stringify(request),'utf8')>GENERAL_IMAGE_MAX_WIRE_BYTES) return false;
      const canonical=await reconstructWorkingInputReview(request,this.#source,this.#mask,resolved.source,current,{pixels:resolved.source,binding:{taskId:scope.taskId,intentEpoch:scope.intentEpoch,childOutputId:'regional-output-preflight',parentOutputId:parentIdentity.outputId,kind:'accepted-current-region',scopeDigest:parentIdentity.scopeDigest,sourceSha256:scope.sourceSha256,protectionMaskSha256:scope.protectionMaskSha256,parentPixelDigest:parentIdentity.sourceSha256}});
      return !!canonical&&Buffer.byteLength(JSON.stringify(canonical),'utf8')<=GENERAL_IMAGE_MAX_WIRE_BYTES&&current();
    } catch { return false; }
  }

  async consumeCurrentRegion(request: GeneralImageExperimentRequest, regions: GeneralImageTaskRegionRegistry, signal: AbortSignal): Promise<ConsumedCurrentRegionInput | null> {
    const scope=this.#scope,generation=this.#generation;
    if(!scope||!request.currentRegionInput||!request.targetRegionId||request.method||request.collectionBinding||request.localRepairInput||request.taskId!==scope.taskId||request.intentEpoch!==scope.intentEpoch||!same(request.assets,[this.#source,...(this.#mask?[this.#mask]:[])])||Buffer.byteLength(JSON.stringify(request),'utf8')>GENERAL_IMAGE_MAX_WIRE_BYTES||this.#executions.size>=GENERAL_IMAGE_LIMITS.maxExperiments||this.#reviewCount>=this.#maxModelCalls||!this.#live(scope.intentEpoch,generation,signal)) return null;
    const resolved=await this.resolveCurrentRegionInput(request.currentRegionInput,request.taskId,request.intentEpoch,signal);
    if(!resolved||!this.#live(scope.intentEpoch,generation,signal)) return null;
    const reference=regions.reference(request.targetRegionId,resolved.witness),effectiveMask=regions.effectiveMaskAsset(request.targetRegionId,resolved.witness);
    if(!reference||!effectiveMask||reference.sourceAssetId!=='CURRENT'||reference.sourceSha256!==getWorkingInputAcceptedRasterIdentity(resolved.witness)?.sourceSha256) return null;
    const executionAssets=[{...this.#source,...pixelData(resolved.source)},effectiveMask];
    if(!parseGeneralImageAssets(executionAssets)||Buffer.byteLength(JSON.stringify({version:request.version,taskId:request.taskId,intentEpoch:request.intentEpoch,program:request.program,assets:executionAssets}),'utf8')>GENERAL_IMAGE_MAX_WIRE_BYTES||!await this.#canReviewRegionalParent(resolved,scope,signal)) return null;
    const identity=await identities(effectiveMask, signal);
    if(!identity||!this.#live(scope.intentEpoch,generation,signal)||!getWorkingInputAcceptedRasterIdentity(resolved.witness)||regions.reference(reference.id,resolved.witness)!==reference||!same(regions.effectiveMaskAsset(reference.id,resolved.witness),effectiveMask)) return null;
    const input=request.currentRegionInput,token=Object.freeze({executionId:unique('execution')});
    this.#executions.set(token,Object.freeze({purpose:'accepted-current-region',outputId:input.outputId,digest:reference.sourceSha256,scopeDigest:input.scopeDigest,selectionRevision:input.selectionRevision,acceptedReviewId:input.acceptedReviewId,effectiveMaskSha256:identity.pixels,requiresExpertReview:resolved.requiresExpertReview,regionId:reference.id,regionCurrent:()=>regions.reference(reference.id,resolved.witness)===reference,witness:resolved.witness}));
    return Object.freeze({pixels:Object.freeze(pixelData(resolved.source)),effectiveMask:Object.freeze(pixelData(effectiveMask)),token,requiresExpertReview:resolved.requiresExpertReview});
  }

  async activate(raw: GeneralImageWorkingActivationRequest, signal: AbortSignal): Promise<GeneralImageWorkingActivation | null> {
    const request = parseGeneralImageWorkingActivationRequest(raw), scope = this.#scope, generation = this.#generation;
    if (!request || !scope || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.scopeDigest !== this.#scopeDigest || request.selectionRevision <= this.#imageSelectionRevision || !this.#matchesSelection(request) || !this.#imageService || !this.#live(scope.intentEpoch, generation, signal)) return null;
    const acceptedEntry = this.#accepted.get(request.acceptedReviewId), accepted = acceptedEntry?.review, output = this.#output(request.outputId);
    if (!accepted || !output || accepted.outputId !== output.outputId || accepted.scopeDigest !== request.scopeDigest) return null;
    const digest = await digestGeneralImageWorkingScope(request).catch(() => null);
    if (digest !== this.#scopeDigest || !this.#live(scope.intentEpoch, generation, signal) || this.#accepted.get(request.acceptedReviewId) !== acceptedEntry || this.#output(request.outputId) !== output || request.selectionRevision <= this.#imageSelectionRevision || !this.#matchesSelection(request)) return null;
    if (!this.#select(request)) return null;
    this.#imageSelectionRevision = request.selectionRevision; this.#activations.clear();
    const activation: GeneralImageWorkingActivation = Object.freeze({ ...request, activationId: unique('activation'), candidatePixelDigest: output.candidatePixelDigest, width: output.width, height: output.height, expiresAt: this.#options.expiresAt });
    this.#activations.set(activation.activationId, activation); this.#activeHostSelection = activation; return activation;
  }

  /** Purpose-bound native eligibility does not consume an image-service activation. */
  async attestNativeBase(raw: GeneralImageNativeAdjustmentBaseRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseAttestation | null> {
    const request = parseGeneralImageNativeAdjustmentBaseRequest(raw), scope = this.#scope, generation = this.#generation;
    if (!request || !scope || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.scopeDigest !== this.#scopeDigest || request.selectionRevision <= this.#nativeSelectionRevision || !this.#matchesSelection(request) || this.#nativeIssued >= GENERAL_IMAGE_LIMITS.maxExperiments || !this.#live(scope.intentEpoch, generation, signal) || Buffer.byteLength(JSON.stringify(raw), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    const acceptedEntry = this.#accepted.get(request.acceptedReviewId), output = this.#output(request.outputId);
    const footprint = output ? this.#footprints.get(output) : null;
    if (!acceptedEntry || !output || acceptedEntry.output !== output || acceptedEntry.review.scopeDigest !== request.scopeDigest || !footprint || !same(request.footprint, footprint)) return null;
    try {
      const digest = await digestGeneralImageWorkingScope(request);
      const identity = await identities(request.candidate, signal);
      if (digest !== this.#scopeDigest || !identity || request.candidate.width !== output.width || request.candidate.height !== output.height || identity.pixels !== output.candidatePixelDigest || identity.png !== output.candidatePngDigest || !this.#live(scope.intentEpoch, generation, signal) || this.#accepted.get(request.acceptedReviewId) !== acceptedEntry || this.#output(request.outputId) !== output || this.#footprints.get(output) !== footprint || request.selectionRevision <= this.#nativeSelectionRevision || !this.#matchesSelection(request) || this.#nativeIssued >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
      const selection = this.#select(request);
      if (!selection) return null;
      this.#nativeSelectionRevision = request.selectionRevision; this.#nativeIssued += 1;
      const { candidate: _pixels, ...metadata } = request;
      const receipt: GeneralImageNativeAdjustmentBaseAttestation = Object.freeze({ ...metadata, attestationId: unique('native_base'), candidatePixelDigest: output.candidatePixelDigest, candidatePngDigest: output.candidatePngDigest, expiresAt: this.#options.expiresAt });
      this.#nativeBases.set(receipt.attestationId, { receipt, output, accepted: acceptedEntry.review, selection, generation });
      return receipt;
    } catch { return null; }
  }

  async consumeNativeBase(raw: GeneralImageNativeAdjustmentBaseConsumeRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseConsumption | null> {
    const request = parseGeneralImageNativeAdjustmentBaseConsumeRequest(raw);
    const record = request ? this.#nativeBases.get(request.attestationId) : null;
    if (!request || !record || request.taskId !== record.receipt.taskId || request.intentEpoch !== record.receipt.intentEpoch || request.selectionRevision !== record.receipt.selectionRevision || request.scopeDigest !== record.receipt.scopeDigest || this.#selectedBase !== record.selection || this.#scopeDigest !== record.receipt.scopeDigest || !this.#live(request.intentEpoch, record.generation, signal)) return null;
    try {
      const digest = await digestGeneralImageWorkingScope(record.receipt);
      if (digest !== this.#scopeDigest || !this.#live(request.intentEpoch, record.generation, signal) || this.#nativeBases.get(request.attestationId) !== record || this.#selectedBase !== record.selection || this.#output(record.output.outputId) !== record.output || this.#accepted.get(record.accepted.acceptedReviewId)?.review !== record.accepted || !same(this.#footprints.get(record.output), record.receipt.footprint)) return null;
      this.#nativeBases.delete(request.attestationId);
      return Object.freeze({ ...request, consumed: true });
    } catch { return null; }
  }

  canPlanOriginalReference(request:GeneralImageModelRequest):boolean {
    const scope=this.#scope;
    if(!scope||request.taskId!==scope.taskId||request.intentEpoch!==scope.intentEpoch||!this.#imageService||!this.#live(scope.intentEpoch))return false;
    const eligible=(output:GeneralImageWorkingOutputProof)=>output.scopeDigest===this.#scopeDigest&&this.#output(output.outputId)===output;
    const current=request.workingInput?.ready&&[...this.#accepted.values()].some(entry=>eligible(entry.output));
    const repair=request.repairInput&&[...this.#repairReviews.values()].some(entry=>eligible(entry.output)&&this.#currentRepair(entry.review)&&entry.review.summary===request.repairInput!.summary&&same(entry.review.issues,request.repairInput!.issues));
    return !!current||!!repair;
  }

  referenceImageExecution(token:WorkingInputExecutionToken):WorkingImageExecutionWitness|null {
    const execution=this.#executions.get(token),scope=this.#scope,generation=this.#generation;
    if(!execution||!scope||!this.#imageService||!scope.serviceContextDigest||!execution.outputId||(execution.purpose!=='accepted-current'&&execution.purpose!=='reviewed-repair')||execution.scopeDigest!==this.#scopeDigest||!this.#live(scope.intentEpoch,generation))return null;
    const serviceContextDigest=scope.serviceContextDigest;
    const output=this.#output(execution.outputId);
    const current=()=>this.#live(scope.intentEpoch,generation)&&this.#scope===scope&&this.#executions.get(token)===execution&&!!output&&this.#output(output.outputId)===output;
    if(!output||!current()||output.candidatePixelDigest!==execution.digest)return null;
    const witness=Object.freeze({executionWitnessId:unique('image_execution')});
    imageExecutionWitnesses.set(witness,{identity:Object.freeze({sourceSha256:scope.sourceSha256,protectionMaskSha256:scope.protectionMaskSha256,serviceContextDigest,taskId:scope.taskId,intentEpoch:scope.intentEpoch,outputId:output.outputId,scopeDigest:execution.scopeDigest,targetPixelDigest:execution.digest,effectiveMaskSha256:execution.purpose==='reviewed-repair'?execution.effectiveMaskSha256:scope.protectionMaskSha256,selectionRevision:execution.selectionRevision,reviewId:execution.purpose==='reviewed-repair'?execution.reviseReviewId:execution.acceptedReviewId,purpose:execution.purpose}),current});return witness;
  }

  discardInput(token: WorkingInputExecutionToken): void { this.#executions.delete(token); }

  async consume(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<ConsumedWorkingInput | null> {
    const input = request.workingInput ? parseGeneralImageWorkingServiceInput(request.workingInput) : null;
    const activation = input ? this.#activations.get(input.activationId) : null;
    const scope = this.#scope, generation = this.#generation;
    if (!input || !activation || !scope || request.repairInput || request.method || request.targetRegionId || request.collectionBinding || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || input.selectionRevision !== activation.selectionRevision || input.scopeDigest !== this.#scopeDigest || this.#activeHostSelection !== activation || !same(request.imageService, this.#imageService) || !same(request.source, this.#source) || !same(request.mask, this.#mask) || !this.#live(scope.intentEpoch, generation, signal) || this.#executions.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
    const original = this.#source;
    if (Buffer.byteLength(JSON.stringify(request), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !verifyWorkingImagePreservation(original, input.pixels, input.pixels, this.#mask, this.#mask)) return null;
    const identity = await identities(input.pixels, signal);
    if (!identity || identity.pixels !== activation.candidatePixelDigest || input.pixels.width !== activation.width || input.pixels.height !== activation.height || !this.#live(scope.intentEpoch, generation, signal) || this.#activations.get(activation.activationId) !== activation || this.#activeHostSelection !== activation) return null;
    this.#activations.delete(activation.activationId); const token = Object.freeze({ executionId: unique('execution') }); this.#executions.set(token, Object.freeze({ purpose: 'accepted-current', outputId: activation.outputId, digest: activation.candidatePixelDigest, scopeDigest: activation.scopeDigest, selectionRevision: activation.selectionRevision, acceptedReviewId: activation.acceptedReviewId }));
    return Object.freeze({ pixels: Object.freeze(pixelData(input.pixels)), token });
  }
}
