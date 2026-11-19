import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodInvocation, renderGeneralImageMethodRegionQuery } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageMethodRegionPreparationSupportKey, digestGeneralImagePreparedReferenceSupportKey, verifyGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodPreparedReferenceCapability, GeneralImageMethodRegionPreparationCapability, GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionReference, GeneralImageRegionResource, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { GeneralImageSupportSetPreparations, type SupportSetOperationReservation } from './supportSetPreparation';
import type { GeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import { prepareMethodReference, matchesPreparedMethodReference, type PreparedMethodReference } from './methodPreparedReference';

export const METHOD_REGION_PREPARATION_EXECUTION_REVISION = 'sam-text-region-preparation-v2' as const;
interface SupportMemo {
  readonly supportKey: string;
  readonly region: GeneralImageRegionReference;
  readonly effectiveMaskSha256: string;
  readonly originPreparationId: string;
  readonly logicalOperations: number;
}
const memoBudget = { maxDepth: 8, maxNodes: 160, maxStringCodeUnits: 4096, maxUtf8Bytes: 4096 };
interface Prepared { readonly definition:GeneralImageMethodDefinition; readonly result:Pick<GeneralImageMethodRegionPreparationResult,'receipt'|'invocation'>; readonly region:GeneralImageRegionReference; used:boolean }
export interface MethodRegionPreparationHost {
  readonly registry: GeneralImageTaskRegionRegistry;
  readonly signal: AbortSignal;
  current(): boolean;
  reserveReusedOperations?(count: number): boolean;
  supportSetCapability?(): Promise<GeneralImageMethodSupportSetCapability>;
  reserveSupportSetOperations?(count: number): SupportSetOperationReservation | null;
  readonly assets?: readonly GeneralImageAsset[];
  preparedReferenceCapability?(): Promise<GeneralImageMethodPreparedReferenceCapability>;
  resolvePreparedReference?(request: GeneralImageMethodRegionPreparationRequest): Promise<GeneralImageAsset | null>;
  capability(): Promise<GeneralImageMethodRegionPreparationCapability>;
  region(operation: GeneralImageRegionOperation): Promise<GeneralImageRegionResult | null>;
  finalizeRegion(regionId: string): Promise<GeneralImageRegionResource | null>;
}
function rawDigest(value: Parameters<typeof decodeGeneralImagePixels>[0]): string | null {
  const bytes = decodeGeneralImagePixels(value);
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null;
}

/** Issued preparations are task-local capabilities; serialized receipts never recreate their authority. */
export class GeneralImageMethodRegionPreparations {
  private epoch: number | null = null;
  private revoked = false;
  private preparing = false;
  private registry: GeneralImageTaskRegionRegistry | null = null;
  private readonly registryIds = new WeakMap<GeneralImageTaskRegionRegistry, string>();
  private capabilityIdentity: string | null = null;
  private readonly supportMemo = new Map<string, SupportMemo>();
  private readonly attempted = new Set<string>();
  private readonly issued = new Map<string, Prepared>();
  private readonly supportSets: GeneralImageSupportSetPreparations;
  constructor(private readonly taskId: string) { this.supportSets = new GeneralImageSupportSetPreparations(taskId); }
  useIntentEpoch(epoch: number): boolean {
    if (this.revoked || !Number.isSafeInteger(epoch) || epoch < 0 || (this.epoch !== null && epoch < this.epoch)) return false;
    if (this.epoch !== epoch) { this.issued.clear(); this.supportMemo.clear(); this.capabilityIdentity = null; }
    this.epoch = epoch; this.supportSets.useIntentEpoch(epoch);
    return true;
  }
  revoke(): void { this.supportSets.revoke(); this.revoked = true; this.issued.clear(); this.supportMemo.clear(); this.registry = null; this.capabilityIdentity = null; }
  async prepare(input: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost): Promise<GeneralImageMethodRegionPreparationResult | null> {
    if (this.preparing) { this.supportMemo.clear(); this.supportSets.invalidateMemo(); return null; }
    this.preparing = true;
    try {
      const result = await this.prepareExclusive(input, host);
      if (!result) { this.supportMemo.clear(); this.supportSets.invalidateMemo(); }
      return result;
    } catch (error) { this.supportMemo.clear(); this.supportSets.invalidateMemo(); throw error; } finally { this.preparing = false; }
  }
  private async prepareExclusive(input: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost): Promise<GeneralImageMethodRegionPreparationResult | null> {
    if (this.registry !== host.registry) { this.supportMemo.clear(); this.issued.clear(); this.registry = host.registry; this.capabilityIdentity = null; }
    if (!host.registry.matchesAssets([input.source, ...(input.protectionMask ? [input.protectionMask] : [])]) || input.taskId !== this.taskId || input.intentEpoch !== this.epoch || this.revoked || this.attempted.size >= 8 || host.signal.aborted || !host.current()) { this.supportMemo.clear(); return null; }
    const key = `${input.intentEpoch}:${input.method.contentDigest}:${input.invocationDigest}`;
    if (this.attempted.has(key)) return null;
    // Reserve a tombstone before hashing or native readiness can yield to another request.
    this.attempted.add(key);
    const request = structuredClone(input);
    if (request.method.definition.schema === 'general-image-method-v5') { this.supportMemo.clear(); return await this.supportSets.prepare(request, host); }
    this.supportSets.invalidateMemo();
    const active = () => {
      const current = !this.revoked && this.registry === host.registry && this.epoch === request.intentEpoch && !host.signal.aborted && host.current();
      if (!current) this.supportMemo.clear();
      return current;
    };
    const usesReference = request.method.definition.schema === 'general-image-method-v4';
    const referenceCapability = usesReference ? await host.preparedReferenceCapability?.() : undefined;
    if (!active() || usesReference && (!referenceCapability || !host.assets)) return null;
    if (!await verifyGeneralImageMethodRegionPreparationRequest(request, referenceCapability) || !active()) { this.supportMemo.clear(); return null; }
    const plan = request.method.definition.regionPreparation;
    const query = renderGeneralImageMethodRegionQuery(request.method.definition, request.invocation, host.assets);
    if (!plan || !query) { this.supportMemo.clear(); return null; }
    const reference = usesReference ? await prepareMethodReference(request, host.assets!, host.resolvePreparedReference, active) : null;
    if ((usesReference && !reference) || !active()) return null;
    const capability = referenceCapability ?? await host.capability();
    if (!active() || (usesReference ? capability.version !== 'general-image-method-prepared-reference-v1' || capability.executionRevision !== 'sam-source-reference-preparation-v1' : capability.version !== 'general-image-method-region-preparation-v2' || capability.executionRevision !== METHOD_REGION_PREPARATION_EXECUTION_REVISION) || !capability.ready || !capability.models.some(model => isDeepStrictEqual(model, plan.model))) { this.supportMemo.clear(); this.capabilityIdentity = null; return null; }
    const capabilityIdentity = canonicalStableJson(capability, memoBudget);
    if (this.capabilityIdentity !== capabilityIdentity) this.supportMemo.clear();
    this.capabilityIdentity = capabilityIdentity;
    const sourceSha256 = rawDigest(request.source), protectionDigest = request.protectionMask ? rawDigest(request.protectionMask) : null;
    if (!sourceSha256 || (request.protectionMask && !protectionDigest)) { this.supportMemo.clear(); return null; }
    let registryId = this.registryIds.get(host.registry);
    if (!registryId) { registryId = `registry_${randomBytes(16).toString('hex')}`; this.registryIds.set(host.registry, registryId); }
    const supportKey = reference && referenceCapability
      ? await digestGeneralImagePreparedReferenceSupportKey(request, registryId, reference.witness, referenceCapability)
      : await digestGeneralImageMethodRegionPreparationSupportKey(request, registryId);
    if (!active()) return null;
    const memo = !usesReference && host.reserveReusedOperations && !request.collectionBinding ? this.supportMemo.get(supportKey) : undefined;
    if (memo) {
      const reference = host.registry.reference(memo.region.id);
      const raw = host.registry.getRawMask(memo.region.id);
      const effectiveMask = host.registry.effectiveMaskAsset(memo.region.id);
      if (!reference || !raw || !effectiveMask || !isDeepStrictEqual(reference, memo.region) || createHash('sha256').update(raw).digest('hex') !== reference.maskSha256 || rawDigest(effectiveMask) !== memo.effectiveMaskSha256) { this.supportMemo.clear(); return null; }
      if (!active() || !host.reserveReusedOperations!(memo.logicalOperations) || !active()) return null;
      const selected = { ...reference, alpha8Base64: Buffer.from(raw).toString('base64') };
      const result = await this.issue(request, host, selected, effectiveMask, sourceSha256, protectionDigest, supportKey, 0, memo.logicalOperations, memo.originPreparationId, active);
      if (result) { this.supportMemo.delete(supportKey); this.supportMemo.set(supportKey, memo); }
      return result;
    }
    let completedOperations = 0;
    const dispatch = async (operation: GeneralImageRegionOperation) => {
      if (!active()) return null;
      completedOperations += 1;
      const result = await host.region(operation);
      return active() ? result : null;
    };
    const segmented = await dispatch({ kind: 'segment', sourceAssetId: request.source.id, modelId: plan.model.modelId, prompt: { kind: 'text', text: query, exemplarBox: null } });
    if (!segmented || segmented.outcome.kind !== 'instances' || segmented.outcome.hasMore || segmented.outcome.returnedCount !== segmented.regions.length || segmented.outcome.matchedCount !== segmented.regions.length || segmented.regions.length < 1 || segmented.regions.length > 4 || (plan.matches === 'exactly-one' && segmented.regions.length !== 1)) return null;
    if (segmented.regions.some(region => region.provenance !== 'model' || region.modelId !== plan.model.modelId || region.checkpointSha256 !== plan.model.checkpointSha256 || region.taskId !== request.taskId || region.intentEpoch !== request.intentEpoch || region.coverage <= 0 || !host.registry.reference(region.id))) return null;
    let selected = segmented.regions[0]!;
    if (segmented.regions.length > 1) {
      const union = await dispatch({ kind: 'derive', operation: 'union', regionIds: segmented.regions.map(region => region.id) });
      if (!union || union.outcome.kind !== 'derived' || union.outcome.hasMore || union.outcome.matchedCount !== 1 || union.outcome.returnedCount !== 1 || union.regions.length !== 1) return null;
      selected = union.regions[0]!;
    }
    if (plan.target === 'outside') {
      const inverted = await dispatch({ kind: 'derive', operation: 'invert', regionIds: [selected.id] });
      if (!inverted || inverted.outcome.kind !== 'derived' || inverted.outcome.hasMore || inverted.outcome.matchedCount !== 1 || inverted.outcome.returnedCount !== 1 || inverted.regions.length !== 1) return null;
      selected = inverted.regions[0]!;
    }
    const finalized = await host.finalizeRegion(selected.id);
    if (!finalized || !active()) return null;
    selected = finalized;
    const effectiveMask = host.registry.effectiveMaskAsset(selected.id);
    if (!effectiveMask || !active()) return null;
    return await this.issue(request, host, selected, effectiveMask, sourceSha256, protectionDigest, supportKey, completedOperations, completedOperations, null, active, reference);
  }
  private async issue(request: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost, selected: GeneralImageMethodRegionPreparationResult['region'], effectiveMask: GeneralImageMethodRegionPreparationResult['effectiveMask'], sourceSha256: string, protectionDigest: string | null, supportKey: string, completedOperations: number, logicalOperations: number, originPreparationId: string | null, active: () => boolean, preparedReference: PreparedMethodReference | null = null): Promise<GeneralImageMethodRegionPreparationResult | null> {
    if (preparedReference && (!host.assets || host.assets.filter(asset => asset.role === 'reference').length !== 1 || !host.assets.some(asset => isDeepStrictEqual(asset, preparedReference.asset)))) return null;
    const invocation = { ...request.invocation, targetRegionId: selected.id };
    const [sourceDigest, resolvedInvocationDigest] = await Promise.all([digestGeneralImagePixels(request.source), digestGeneralImageMethodInvocation(invocation)]);
    if (!active() || preparedReference && !host.assets?.some(asset => isDeepStrictEqual(asset, preparedReference.asset))) return null;
    const effectiveMaskSha256 = rawDigest(effectiveMask);
    const {alpha8Base64:_alpha,...reference}=selected;
    const currentMask = host.registry.effectiveMaskAsset(selected.id);
    const currentRaw = host.registry.getRawMask(selected.id);
    if (!currentRaw || createHash('sha256').update(currentRaw).digest('hex') !== reference.maskSha256 || Buffer.from(currentRaw).toString('base64') !== selected.alpha8Base64 || !currentMask || !effectiveMaskSha256 || selected.sourceSha256 !== sourceSha256 || !isDeepStrictEqual(host.registry.reference(selected.id), reference) || rawDigest(currentMask) !== effectiveMaskSha256) return null;
    const preparationId = `preparation_${randomBytes(16).toString('hex')}`;
    const baseReceipt = {
      schema: 'general-image-method-region-preparation-v2' as const,
      preparationId, taskId: this.taskId, intentEpoch: request.intentEpoch,
      methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest, sourceDigest, sourceSha256, protectionDigest, effectiveMaskSha256,
      model: request.method.definition.regionPreparation!.model, targetRegionId: selected.id, completedOperations,
      proofRevision: 'sam-support-reuse-v1' as const, logicalOperations, supportKey, registryId: this.registryIds.get(host.registry)!,
      supportOrigin: originPreparationId === null ? 'computed' as const : 'same-task-reuse' as const, originPreparationId: originPreparationId ?? preparationId,
    };
    const receipt = preparedReference ? {
      ...baseReceipt, schema: 'general-image-method-region-preparation-v3' as const,
      proofRevision: 'sam-source-reference-v1' as const,
      supportOrigin: 'computed' as const, originPreparationId: preparationId,
      referenceWitness: preparedReference.witness, referenceWitnessDigest: preparedReference.witnessDigest,
    } : baseReceipt;
    const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation, region: selected, effectiveMask };
    this.issued.set(receipt.preparationId, { definition:request.method.definition, result:structuredClone({receipt,invocation}), region:structuredClone(reference), used:false });
    if (!preparedReference && originPreparationId === null && host.reserveReusedOperations && !request.collectionBinding) {
      const memo: SupportMemo = { supportKey, region: structuredClone(reference), effectiveMaskSha256, originPreparationId: preparationId, logicalOperations };
      try {
        canonicalStableJson(memo, memoBudget);
        this.supportMemo.delete(supportKey);
        while (this.supportMemo.size >= 4) this.supportMemo.delete(this.supportMemo.keys().next().value!);
        this.supportMemo.set(supportKey, memo);
      } catch { this.supportMemo.delete(supportKey); }
    }
    return result;
  }
  /** One exact invocation consumes its issued result before any computation or paid reservation. */
  authorize(method: GeneralImageMethodExecution | undefined, epoch: number, registry: GeneralImageTaskRegionRegistry): boolean {
    if (method?.definition.schema === 'general-image-method-v5') return this.supportSets.authorize(method, epoch, registry);
    if (method?.definition.schema === 'general-image-method-v4') return false;
    if (method?.definition.schema !== 'general-image-method-v3') return method?.preparation === undefined;
    const receipt = method.preparation;
    const prepared = receipt ? this.issued.get(receipt.preparationId) : undefined;
    if (!receipt || !prepared || prepared.used || this.revoked || registry !== this.registry || epoch !== this.epoch || receipt.intentEpoch !== epoch || receipt.taskId !== this.taskId || !isDeepStrictEqual(receipt, prepared.result.receipt) || !isDeepStrictEqual(method.definition, prepared.definition) || method.contentDigest !== prepared.result.receipt.methodContentDigest || method.invocationDigest !== receipt.resolvedInvocationDigest || !isDeepStrictEqual(method.invocation, prepared.result.invocation)) return false;
    const actualMask = registry.effectiveMaskAsset(receipt.targetRegionId);
    if (!actualMask || rawDigest(actualMask) !== receipt.effectiveMaskSha256 || !isDeepStrictEqual(registry.reference(receipt.targetRegionId), prepared.region)) return false;
    prepared.used = true;
    return true;
  }
  /** Reference verification yields; every issuance and currentness fence is checked again before use. */
  async authorizePreparedReference(method: GeneralImageMethodExecution | undefined, epoch: number, registry: GeneralImageTaskRegionRegistry, assets: readonly GeneralImageAsset[], current: () => boolean): Promise<boolean> {
    if (method?.definition.schema !== 'general-image-method-v4' || method.preparation?.schema !== 'general-image-method-region-preparation-v3') return false;
    const receipt = structuredClone(method.preparation);
    const invocation = structuredClone(method.invocation);
    const prepared = this.issued.get(receipt.preparationId);
    const exact = () => !!prepared && !prepared.used && !this.revoked && registry === this.registry && epoch === this.epoch && receipt.intentEpoch === epoch && receipt.taskId === this.taskId && current()
      && this.issued.get(receipt.preparationId) === prepared && isDeepStrictEqual(method.preparation, receipt) && isDeepStrictEqual(receipt, prepared.result.receipt)
      && isDeepStrictEqual(method.definition, prepared.definition) && method.contentDigest === receipt.methodContentDigest && method.invocationDigest === receipt.resolvedInvocationDigest && isDeepStrictEqual(method.invocation, invocation) && isDeepStrictEqual(invocation, prepared.result.invocation);
    const binding = invocation.referenceBindings[0];
    if (!exact() || invocation.referenceBindings.length !== 1 || !binding || binding.name !== receipt.referenceWitness.slotName) return false;
    const snapshot = structuredClone(assets);
    if (!await matchesPreparedMethodReference(receipt.referenceWitness, receipt.referenceWitnessDigest, binding.assetId, snapshot) || !exact() || !isDeepStrictEqual(assets, snapshot)) return false;
    const actualMask = registry.effectiveMaskAsset(receipt.targetRegionId);
    if (!actualMask || rawDigest(actualMask) !== receipt.effectiveMaskSha256 || !isDeepStrictEqual(registry.reference(receipt.targetRegionId), prepared!.region) || !exact()) return false;
    prepared!.used = true;
    return true;
  }

}

/** Review pixels are reconstructed from retained source and effective support, never browser narrative. */
export function methodRegionPreparationOverlay(source: GeneralImageMethodRegionPreparationRequest['source'], mask: GeneralImageMethodRegionPreparationResult['effectiveMask']) {
  const pixels=decodeGeneralImagePixels(source), support=decodeGeneralImagePixels(mask);
  if (!pixels || !support || source.width!==mask.width || source.height!==mask.height) return null;
  const result=pixels.slice();
  for(let offset=0;offset<result.length;offset+=4) {
    const strength=support[offset+3]!/510;
    result[offset]=Math.round(result[offset]!*(1-strength)+59*strength);
    result[offset+1]=Math.round(result[offset+1]!*(1-strength)+130*strength);
    result[offset+2]=Math.round(result[offset+2]!*(1-strength)+246*strength);
  }
  return encodeGeneralImagePixels(source.width,source.height,result);
}
