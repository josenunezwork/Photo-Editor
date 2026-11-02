import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageAsset, parseGeneralImageAssets, parseGeneralImageImageServiceDescriptor, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImagePixels } from '@/lib/automation/generalImage/protocol';
import { digestGeneralImageWorkingScope, parseGeneralImageWorkingActivationRequest, parseGeneralImageWorkingReviewBinding, parseGeneralImageWorkingServiceInput } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseConsumeRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import type { GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest, GeneralImageNativeAdjustmentBaseConsumption, GeneralImageNativeAdjustmentFootprint } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA, type GeneralImageWorkingAcceptedReview, type GeneralImageWorkingActivation, type GeneralImageWorkingActivationRequest, type GeneralImageWorkingOutputProof, type GeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageImageServiceDescriptor, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { reconstructWorkingInputReview } from './workingInputReview';
import { verifyWorkingImagePreservation } from './workingImagePreservation';

export interface WorkingInputRegistryOptions {
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly imageService: GeneralImageImageServiceDescriptor | null;
  readonly policy: GeneralImageModelRoutingPolicy;
  readonly expiresAt: number;
  readonly isCurrent: (intentEpoch: number) => boolean;
}
export interface WorkingInputOutputRegistration { readonly kind: 'python' | 'image-service'; readonly pixels: GeneralImagePixels; readonly input: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly inputToken?: WorkingInputExecutionToken; readonly pythonReference?: GeneralImageAsset; readonly pythonReferenceToken?: WorkingInputPythonReferenceToken }
/** Only the exact Node-held object is a pending review authority. */
export interface WorkingInputPythonReferenceToken { readonly pythonReferenceId: string }
export interface PreparedWorkingInputPythonReference { readonly asset: GeneralImageAsset; readonly token: WorkingInputPythonReferenceToken }
export interface WorkingInputExecutionToken { readonly executionId: string }
export interface WorkingInputOutputLineage { readonly parentOutputId: string | null; readonly acceptedReviewId: string | null; readonly selectionRevision: number | null; readonly inputPixelDigest: string; readonly pythonReferenceOutputId?: string; readonly pythonReferencePixelDigest?: string }
export interface ConsumedWorkingInput { readonly pixels: GeneralImagePixels; readonly token: WorkingInputExecutionToken }
export interface WorkingInputReviewToken { readonly reviewId: string }
export interface PreparedWorkingInputReview { readonly request: GeneralImageModelRequest; readonly token: WorkingInputReviewToken }
type HostSelection = Readonly<Pick<GeneralImageWorkingActivation, 'outputId' | 'acceptedReviewId' | 'scopeDigest' | 'selectionRevision'>>;
interface NativeBase { readonly receipt: GeneralImageNativeAdjustmentBaseAttestation; readonly output: GeneralImageWorkingOutputProof; readonly accepted: GeneralImageWorkingAcceptedReview; readonly selection: HostSelection; readonly generation: number }
interface Review { readonly output: GeneralImageWorkingOutputProof; readonly scope: GeneralImageWorkingScope; readonly inputDigest: string; readonly route: 'critic' | 'expert-critic'; readonly model: string }
const jsonBudget = { maxDepth: 30, maxNodes: 100000, maxStringCodeUnits: 40_000_000, maxUtf8Bytes: GENERAL_IMAGE_MAX_WIRE_BYTES };
const unique = (kind: string) => `${kind}_${randomBytes(16).toString('hex')}`;
const pixelData = (value: GeneralImagePixels) => ({ width: value.width, height: value.height, rgbaBase64: value.rgbaBase64 });
async function identities(pixels: GeneralImagePixels): Promise<{ pixels: string; png: string } | null> {
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) return null;
  let png: Uint8Array | null = null;
  try { png = encodeRgba8Png({ width: pixels.width, height: pixels.height, data: bytes }); const [pixelDigest, pngDigest] = await Promise.all([sha256Bytes(bytes), sha256Bytes(png)]); return { pixels: pixelDigest, png: pngDigest }; }
  finally { bytes.fill(0); png?.fill(0); }
}

/**
 * Memory-only provenance for ordinary worker-produced CURRENT inputs. Output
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
  #reviews = new Map<WorkingInputReviewToken, Review>();
  #accepted = new Map<string, Readonly<{ review: GeneralImageWorkingAcceptedReview; output: GeneralImageWorkingOutputProof }>>();
  #activations = new Map<string, GeneralImageWorkingActivation>();
  #latest: string | null = null;
  #activeHostSelection: GeneralImageWorkingActivation | null = null;
  #executions = new Map<WorkingInputExecutionToken, Readonly<{ outputId: string; digest: string; scopeDigest: string; selectionRevision: number; acceptedReviewId: string }>>();
  #pythonReferences = new Map<WorkingInputPythonReferenceToken, Readonly<{ output: GeneralImageWorkingOutputProof; scopeDigest: string }>>();
  #lineage = new WeakMap<GeneralImageWorkingOutputProof, WorkingInputOutputLineage>();
  #footprints = new WeakMap<GeneralImageWorkingOutputProof, GeneralImageNativeAdjustmentFootprint>();
  #nativeBases = new Map<string, NativeBase>();
  #nativeIssued = 0;
  #nativeSelectionRevision = -1;
  #imageSelectionRevision = -1;
  #selectedBase: HostSelection | null = null;
  #selectionRevision = -1;
  #reviewCount = 0;

  constructor(options: WorkingInputRegistryOptions) {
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
  #clear(): void { this.#generation += 1; this.#outputs.clear(); this.#reviews.clear(); this.#accepted.clear(); this.#activations.clear(); this.#latest = null; this.#activeHostSelection = null; this.#executions.clear(); this.#pythonReferences.clear(); this.#nativeBases.clear(); this.#selectedBase = null; this.#nativeSelectionRevision = -1; this.#imageSelectionRevision = -1; this.#selectionRevision = -1; }
  #live(epoch: number, generation = this.#generation, signal?: AbortSignal): boolean {
    if (this.#revoked || generation !== this.#generation || signal?.aborted || this.#intentEpoch >= 0 && epoch !== this.#intentEpoch) return false;
    let live = false;
    try { live = Date.now() < this.#options.expiresAt && this.#options.isCurrent(epoch); } catch { live = false; }
    if (!live) this.revoke();
    return live;
  }
  #output(id: string): GeneralImageWorkingOutputProof | undefined { return this.#outputs.get(id) ?? [...this.#accepted.values()].find(entry => entry.output.outputId === id)?.output; }
  outputLineage(output: GeneralImageWorkingOutputProof): WorkingInputOutputLineage | null { return this.#scope && this.#live(this.#scope.intentEpoch) && this.#output(output.outputId) === output ? this.#lineage.get(output) ?? null : null; }
  latestAcceptedOutputId(): string | null { return this.#scope && this.#live(this.#scope.intentEpoch) ? this.#latest : null; }

  #matchesSelection(request: HostSelection): boolean {
    const binding = { outputId: request.outputId, acceptedReviewId: request.acceptedReviewId, scopeDigest: request.scopeDigest, selectionRevision: request.selectionRevision };
    return request.selectionRevision > this.#selectionRevision || request.selectionRevision === this.#selectionRevision && same(binding, this.#selectedBase);
  }
  #select(request: HostSelection): HostSelection | null {
    if (!this.#matchesSelection(request)) return null;
    if (request.selectionRevision > this.#selectionRevision) {
      this.#selectionRevision = request.selectionRevision;
      this.#selectedBase = Object.freeze({ outputId: request.outputId, acceptedReviewId: request.acceptedReviewId, scopeDigest: request.scopeDigest, selectionRevision: request.selectionRevision });
      this.#activations.clear(); this.#activeHostSelection = null; this.#nativeBases.clear();
    }
    return this.#selectedBase;
  }

  async useContext(raw: GeneralImageModelRequest): Promise<string | null> {
    const request = parseGeneralImageModelRequest(raw);
    if (!request || request.taskId !== this.#options.taskId || request.routingPolicyId !== this.#policy.policyId || request.cohortBinding || request.collectionBinding || request.loadedMethod || request.intentEpoch < this.#intentEpoch) return null;
    const expectedAssets = [this.#source, ...(this.#mask ? [this.#mask] : [])].map(({ rgbaBase64: _pixels, ...info }) => info);
    if (!same(request.assets, expectedAssets)) return null;
    if (request.role === 'critic') {
      const visual = this.#scope?.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }));
      return this.#scope && request.intentEpoch === this.#intentEpoch && request.goal === this.#scope.goal && same(request.userDirections, this.#scope.userDirections) && same(request.requirements, visual) && this.#live(request.intentEpoch) ? this.#scopeDigest : null;
    }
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
  }

  /** A generated Python reference is continuity data, never accepted CURRENT authority. */
  async validatePythonReference(raw: GeneralImageAsset, signal: AbortSignal): Promise<PreparedWorkingInputPythonReference | null> {
    const scope = this.#scope, digest = this.#scopeDigest, generation = this.#generation;
    if (!scope || !digest || !this.#live(scope.intentEpoch, generation, signal) || this.#pythonReferences.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
    const asset = parseGeneralImageAsset(raw);
    if (!asset || asset.id !== 'previous-candidate' || asset.name !== 'Previous candidate' || asset.role !== 'reference' || asset.width !== this.#source.width || asset.height !== this.#source.height || !parseGeneralImageAssets([this.#source, ...(this.#mask ? [this.#mask] : []), asset]) || Buffer.byteLength(JSON.stringify({ assets: [this.#source, ...(this.#mask ? [this.#mask] : []), asset] }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
    try {
      const identity = await identities(asset);
      if (!identity || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const output = [...this.#outputs.values(), ...[...this.#accepted.values()].map(entry => entry.output)].find(proof => proof.taskId === scope.taskId && proof.intentEpoch === scope.intentEpoch && proof.sourceSha256 === scope.sourceSha256 && proof.protectionMaskSha256 === scope.protectionMaskSha256 && proof.scopeDigest === digest && proof.width === asset.width && proof.height === asset.height && proof.candidatePixelDigest === identity.pixels && proof.candidatePngDigest === identity.png);
      if (!output || this.#output(output.outputId) !== output || this.#pythonReferences.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
      const token = Object.freeze({ pythonReferenceId: unique('python_reference') });
      this.#pythonReferences.set(token, Object.freeze({ output, scopeDigest: digest }));
      return Object.freeze({ asset: Object.freeze(asset), token });
    } catch { return null; }
  }

  discardPythonReference(token: WorkingInputPythonReferenceToken): void { this.#pythonReferences.delete(token); }

  async registerOutput(raw: WorkingInputOutputRegistration, signal: AbortSignal): Promise<GeneralImageWorkingOutputProof | null> {
    const scope = this.#scope, digest = this.#scopeDigest, generation = this.#generation;
    if (!Object.hasOwn(raw, 'effectiveMask') || !scope || !digest || !this.#live(scope.intentEpoch, generation, signal) || raw.kind !== 'python' && raw.kind !== 'image-service') return null;
    const pixels = parseGeneralImagePixels(pixelData(raw.pixels)), input = parseGeneralImagePixels(pixelData(raw.input));
    const effective = raw.effectiveMask === null ? null : parseGeneralImagePixels(pixelData(raw.effectiveMask));
    const pythonReference = raw.pythonReference === undefined ? null : parseGeneralImageAsset(raw.pythonReference);
    if ((raw.pythonReference === undefined) !== (raw.pythonReferenceToken === undefined) || raw.pythonReference !== undefined && (!pythonReference || raw.kind !== 'python' || raw.inputToken !== undefined)) return null;
    if (!pixels || !input || raw.effectiveMask !== null && !effective || Buffer.byteLength(JSON.stringify({ pixels, input, effective, pythonReference }), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !verifyWorkingImagePreservation(this.#source, input, pixels, this.#mask, effective)) return null;
    const execution = raw.inputToken ? this.#executions.get(raw.inputToken) : null;
    if (raw.inputToken) this.#executions.delete(raw.inputToken);
    const reference = raw.pythonReferenceToken ? this.#pythonReferences.get(raw.pythonReferenceToken) : null;
    if (raw.pythonReferenceToken) this.#pythonReferences.delete(raw.pythonReferenceToken);
    if (raw.inputToken && !execution || raw.pythonReferenceToken && !reference) return null;
    try {
      const [outputIdentity, inputIdentity, maskIdentity, referenceIdentity] = await Promise.all([identities(pixels), identities(input), effective ? identities(effective) : null, pythonReference ? identities(pythonReference) : null]);
      if (!outputIdentity || !inputIdentity || !this.#live(scope.intentEpoch, generation, signal)) return null;
      if (reference && (!pythonReference || pythonReference.id !== 'previous-candidate' || pythonReference.name !== 'Previous candidate' || pythonReference.role !== 'reference' || pythonReference.width !== this.#source.width || pythonReference.height !== this.#source.height || reference.scopeDigest !== digest || !referenceIdentity || referenceIdentity.pixels !== reference.output.candidatePixelDigest || referenceIdentity.png !== reference.output.candidatePngDigest)) return null;
      const consumed = execution;
      if (consumed && (raw.kind !== 'image-service' || consumed.scopeDigest !== digest || inputIdentity.pixels !== consumed.digest) || !consumed && inputIdentity.pixels !== scope.sourceSha256) return null;
      const output: GeneralImageWorkingOutputProof = Object.freeze({ version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: scope.taskId, intentEpoch: scope.intentEpoch, outputId: unique('output'), kind: raw.kind, sourceSha256: scope.sourceSha256, protectionMaskSha256: scope.protectionMaskSha256, scopeDigest: digest, serviceContextDigest: scope.serviceContextDigest, width: pixels.width, height: pixels.height, candidatePixelDigest: outputIdentity.pixels, candidatePngDigest: outputIdentity.png, effectiveMaskSha256: maskIdentity?.pixels ?? null });
      while (this.#outputs.size >= GENERAL_IMAGE_LIMITS.maxCandidates) { const victim = [...this.#outputs.keys()].find(id => id !== this.#latest && id !== this.#activeHostSelection?.outputId && ![...this.#executions.values()].some(execution => execution.outputId === id) && ![...this.#reviews.values()].some(review => review.output.outputId === id) && ![...this.#pythonReferences.values()].some(reference => reference.output.outputId === id)); if (!victim) return null; this.#outputs.delete(victim); }
      this.#footprints.set(output, Object.freeze(maskIdentity ? { kind: 'registered-effective-mask', maskSha256: maskIdentity.pixels } : { kind: 'original-permission', maskSha256: null }));
      this.#lineage.set(output, Object.freeze({ parentOutputId: consumed?.outputId ?? null, acceptedReviewId: consumed?.acceptedReviewId ?? null, selectionRevision: consumed?.selectionRevision ?? null, inputPixelDigest: inputIdentity.pixels, ...(reference ? { pythonReferenceOutputId: reference.output.outputId, pythonReferencePixelDigest: reference.output.candidatePixelDigest } : {}) }));
      this.#outputs.set(output.outputId, output); return output;
    } catch { return null; }
  }

  async prepareReview(raw: GeneralImageModelRequest, signal: AbortSignal): Promise<PreparedWorkingInputReview | null> {
    const request = parseGeneralImageModelRequest(raw), scope = this.#scope, scopeDigest = this.#scopeDigest, generation = this.#generation;
    const binding = request?.workingReview ? parseGeneralImageWorkingReviewBinding(request.workingReview) : null;
    const output = binding ? this.#output(binding.outputId) : null;
    if (!request || !binding || !output || !scope || !scopeDigest || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || request.routingPolicyId !== this.#policy.policyId || binding.scopeDigest !== scopeDigest || output.scopeDigest !== scopeDigest || request.routing.route !== 'critic' && request.routing.route !== 'expert-critic' || !this.#live(scope.intentEpoch, generation, signal) || this.#reviewCount >= GENERAL_IMAGE_LIMITS.maxModelCalls) return null;
    try {
      const visual = scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }));
      if (request.goal !== scope.goal || !same(request.userDirections, scope.userDirections) || !same(request.requirements, visual) || Buffer.byteLength(JSON.stringify(raw), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
      const identity = await identities(binding.candidate);
      if (!identity || identity.pixels !== output.candidatePixelDigest || identity.png !== output.candidatePngDigest || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const canonical = await reconstructWorkingInputReview(request, this.#source, this.#mask, binding.candidate, () => this.#live(scope.intentEpoch, generation, signal));
      if (!canonical || !this.#live(scope.intentEpoch, generation, signal)) return null;
      const contract = prepareGeneralImageModelContract(canonical);
      const inputDigest = await sha256Text(canonicalStableJson({ instructions: contract.instructions, metadata: contract.metadata, previews: contract.previews, schema: JSON.stringify(contract.schema), routingPolicyId: this.#policy.policyId, route: request.routing.route, model: this.#policy[request.routing.route].model }, jsonBudget), { domain: 'general-image-working-review-v1' });
      if (!this.#live(scope.intentEpoch, generation, signal)) return null;
      const token = Object.freeze({ reviewId: unique('review') });
      this.#reviews.set(token, { output, scope, inputDigest, route: request.routing.route, model: this.#policy[request.routing.route].model }); this.#reviewCount += 1;
      return { request: canonical, token };
    } catch { return null; }
  }

  settleReview(token: WorkingInputReviewToken, raw: GeneralImageModelTurnResult, signal: AbortSignal): GeneralImageWorkingAcceptedReview | null {
    const pending = this.#reviews.get(token); this.#reviews.delete(token);
    if (!pending || !this.#scope || !this.#live(pending.scope.intentEpoch, this.#generation, signal) || pending.output.scopeDigest !== this.#scopeDigest || this.#output(pending.output.outputId) !== pending.output) return null;
    const result = parseGeneralImageModelTurnResult(raw), receipt = result ? parseGeneralImageModelReceipt(result.receipt) : null;
    const verdict = result?.proposal;
    if (!receipt || !receipt.usage || receipt.usage.inputTokens > this.#policy.maxInputTokens || receipt.usage.outputTokens > this.#policy.maxOutputTokens || receipt.taskId !== pending.scope.taskId || receipt.intentEpoch !== pending.scope.intentEpoch || receipt.policyId !== this.#policy.policyId || receipt.route !== pending.route || receipt.model !== pending.model || receipt.reservedMicros > this.#policy[pending.route].maxCostMicrosPerCall || !verdict || verdict.kind !== 'critique' || verdict.verdict !== 'accept') return null;
    const met = verdict.metRequirementIds, unmet = verdict.unmetRequirementIds;
    const all = pending.scope.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id);
    if (!met || !unmet || met.length + unmet.length !== all.length || met.some(id => unmet.includes(id)) || new Set([...met, ...unmet]).size !== all.length || [...met, ...unmet].some(id => !all.includes(id))) return null;
    const accepted: GeneralImageWorkingAcceptedReview = Object.freeze({ version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: pending.scope.taskId, intentEpoch: pending.scope.intentEpoch, outputId: pending.output.outputId, acceptedReviewId: unique('accepted'), scopeDigest: pending.output.scopeDigest, candidatePixelDigest: pending.output.candidatePixelDigest, reviewInputDigest: pending.inputDigest, routingPolicyId: this.#policy.policyId, model: pending.model, metRequirementIds: Object.freeze([...met]), unmetRequirementIds: Object.freeze([...unmet]) });
    this.#accepted.set(accepted.acceptedReviewId, Object.freeze({ review: accepted, output: pending.output })); this.#latest = accepted.outputId; return accepted;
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
      const identity = await identities(request.candidate);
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

  discardInput(token: WorkingInputExecutionToken): void { this.#executions.delete(token); }

  async consume(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<ConsumedWorkingInput | null> {
    const input = request.workingInput ? parseGeneralImageWorkingServiceInput(request.workingInput) : null;
    const activation = input ? this.#activations.get(input.activationId) : null;
    const scope = this.#scope, generation = this.#generation;
    if (!input || !activation || !scope || request.method || request.targetRegionId || request.collectionBinding || request.taskId !== scope.taskId || request.intentEpoch !== scope.intentEpoch || input.selectionRevision !== activation.selectionRevision || input.scopeDigest !== this.#scopeDigest || this.#activeHostSelection !== activation || !same(request.imageService, this.#imageService) || !same(request.source, this.#source) || !same(request.mask, this.#mask) || !this.#live(scope.intentEpoch, generation, signal) || this.#executions.size >= GENERAL_IMAGE_LIMITS.maxExperiments) return null;
    const original = this.#source;
    if (Buffer.byteLength(JSON.stringify(request), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES || !verifyWorkingImagePreservation(original, input.pixels, input.pixels, this.#mask, this.#mask)) return null;
    const identity = await identities(input.pixels);
    if (!identity || identity.pixels !== activation.candidatePixelDigest || input.pixels.width !== activation.width || input.pixels.height !== activation.height || !this.#live(scope.intentEpoch, generation, signal) || this.#activations.get(activation.activationId) !== activation || this.#activeHostSelection !== activation) return null;
    this.#activations.delete(activation.activationId); const token = Object.freeze({ executionId: unique('execution') }); this.#executions.set(token, Object.freeze({ outputId: activation.outputId, digest: activation.candidatePixelDigest, scopeDigest: activation.scopeDigest, selectionRevision: activation.selectionRevision, acceptedReviewId: activation.acceptedReviewId }));
    return Object.freeze({ pixels: Object.freeze(pixelData(input.pixels)), token });
  }
}
