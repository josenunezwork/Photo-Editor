import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { parseGeneralImageMethodRegionPreparationResult, verifyGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageMethodSupportSetKey, generalImageMethodSupportSetBounds, parseGeneralImageMethodSupportSetCapability, renderGeneralImageMethodSupportSetGroups } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodSupportSetReceipt } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodSupportSetCapability, GeneralImageMethodSupportSetGroupProof, GeneralImageMethodSupportSetRegionLineage } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionReference, GeneralImageRegionResource, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageTaskRegionCapacityReservation, GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import type { MethodRegionPreparationHost } from './methodRegionPreparation';

export interface SupportSetOperationReservation {
  dispatch(operation: GeneralImageRegionOperation, maxNativeInstances?: number, capacity?: GeneralImageTaskRegionCapacityReservation): Promise<GeneralImageRegionResult | null>;
  release(): void;
}
type Proof = Pick<GeneralImageMethodSupportSetReceipt, 'target' | 'groups' | 'combinedRegion' | 'supportRegion' | 'logicalOperations' | 'logicalRegions'>;
interface Memo extends Proof { readonly supportKey: string; readonly effectiveMaskSha256: string; readonly originPreparationId: string }
interface Issued { readonly definition: GeneralImageMethodDefinition; readonly receipt: GeneralImageMethodSupportSetReceipt; readonly invocation: GeneralImageMethodRegionPreparationResult['invocation']; used: boolean }
const memoBudget = { maxDepth: 8, maxNodes: 240, maxStringCodeUnits: 4096, maxUtf8Bytes: 4096 };
const lineage = (region: GeneralImageRegionReference): GeneralImageMethodSupportSetRegionLineage => ({ id: region.id, version: region.version, maskSha256: region.maskSha256 });
function digest(value: GeneralImageMethodRegionPreparationRequest['source']): string | null {
  const bytes = decodeGeneralImagePixels(value);
  try { return bytes ? createHash('sha256').update(bytes).digest('hex') : null; } finally { bytes?.fill(0); }
}
function rawRegion(registry: GeneralImageTaskRegionRegistry, expected: GeneralImageMethodSupportSetRegionLineage, taskId: string, epoch: number, sourceSha256: string): GeneralImageRegionReference | null {
  const region = registry.reference(expected.id), bytes = registry.getRawMask(expected.id), source = registry.sourceAsset();
  try {
    return region && bytes && isDeepStrictEqual(lineage(region), expected) && bytes.length === source.width * source.height
      && createHash('sha256').update(bytes).digest('hex') === expected.maskSha256 && bytes.every(value => value === 0 || value === 255)
      && region.taskId === taskId && region.intentEpoch === epoch && region.sourceAssetId === source.id && region.sourceSha256 === sourceSha256
      && region.width === source.width && region.height === source.height && region.coverage > 0 ? region : null;
  } finally { bytes?.fill(0); }
}
function checkedProof(registry: GeneralImageTaskRegionRegistry, proof: Proof, taskId: string, epoch: number, sourceSha256: string, model: GeneralImageMethodSupportSetReceipt['model']): GeneralImageRegionReference | null {
  if (digest(registry.sourceAsset()) !== sourceSha256) return null;
  const ids = new Set<string>(); const groups: GeneralImageRegionReference[] = [];
  const read = (expected: GeneralImageMethodSupportSetRegionLineage, parents: readonly string[] | null) => {
    const region = rawRegion(registry, expected, taskId, epoch, sourceSha256);
    if (!region || ids.has(region.id)) return null;
    if (parents === null ? region.provenance !== 'model' || region.modelId !== model.modelId || region.checkpointSha256 !== model.checkpointSha256 || region.parentIds.length !== 0 : region.provenance !== 'derived' || !isDeepStrictEqual(region.parentIds, parents)) return null;
    ids.add(region.id); return region;
  };
  for (const group of proof.groups) {
    const native = group.nativeRegions.map(expected => read(expected, null));
    if (native.some(region => !region)) return null;
    const selected = native.length === 1 ? (isDeepStrictEqual(group.region, group.nativeRegions[0]) ? native[0] : null) : read(group.region, group.nativeRegions.map(region => region.id));
    if (!selected) return null; groups.push(selected);
  }
  const combined = groups.length === 1 ? (isDeepStrictEqual(proof.combinedRegion, lineage(groups[0]!)) ? groups[0] : null) : read(proof.combinedRegion, groups.map(region => region.id));
  if (!combined) return null;
  const support = proof.target === 'inside' ? (isDeepStrictEqual(proof.supportRegion, lineage(combined)) ? combined : null) : read(proof.supportRegion, [combined.id]);
  return support && ids.size === proof.logicalRegions ? support : null;
}

/** V5 holds only proof metadata; registry-owned alpha is rechecked before every new one-use issuance. */
export class GeneralImageSupportSetPreparations {
  private epoch: number | null = null;
  private revoked = false;
  private registry: GeneralImageTaskRegionRegistry | null = null;
  private readonly registryIds = new WeakMap<object, string>();
  private capabilityIdentity: string | null = null;
  private readonly memo = new Map<string, Memo>();
  private readonly issued = new Map<string, Issued>();
  constructor(private readonly taskId: string) {}
  useIntentEpoch(epoch: number): void { if (epoch !== this.epoch) { this.invalidateMemo(); this.issued.clear(); } this.epoch = epoch; }
  invalidateMemo(): void { this.memo.clear(); this.capabilityIdentity = null; }
  revoke(): void { this.revoked = true; this.invalidateMemo(); this.issued.clear(); this.registry = null; }
  async prepare(request: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost): Promise<GeneralImageMethodRegionPreparationResult | null> {
    if (request.method.definition.schema !== 'general-image-method-v5' || request.collectionBinding || request.referencePreparation || !host.supportSetCapability || !host.reserveSupportSetOperations) return null;
    if (this.registry !== host.registry) { this.registry = host.registry; this.invalidateMemo(); this.issued.clear(); }
    const active = () => !this.revoked && this.epoch === request.intentEpoch && request.taskId === this.taskId && this.registry === host.registry && !host.signal.aborted && host.current()
      && host.registry.matchesAssets([request.source, ...(request.protectionMask ? [request.protectionMask] : [])]);
    let capacity: GeneralImageTaskRegionCapacityReservation | null = null, operations: SupportSetOperationReservation | null = null;
    try {
      const capability = parseGeneralImageMethodSupportSetCapability(await host.supportSetCapability());
      const recipe = request.method.definition.regionPreparation;
      if (!active() || !capability?.ready || !capability.models.some(model => isDeepStrictEqual(model, recipe.model)) || !await verifyGeneralImageMethodRegionPreparationRequest(request, undefined, capability) || !active()) return null;
      const groups = renderGeneralImageMethodSupportSetGroups(request.method.definition, request.invocation);
      if (!groups?.length) return null;
      const identity = canonicalStableJson(capability, memoBudget);
      if (identity !== this.capabilityIdentity) this.memo.clear(); this.capabilityIdentity = identity;
      let registryId = this.registryIds.get(host.registry);
      if (!registryId) { registryId = `registry_${randomBytes(16).toString('hex')}`; this.registryIds.set(host.registry, registryId); }
      const supportKey = await digestGeneralImageMethodSupportSetKey(request, registryId, capability);
      if (!active()) return null;
      const sourceSha256 = digest(request.source), protectionDigest = request.protectionMask ? digest(request.protectionMask) : null;
      if (!sourceSha256 || request.protectionMask && !protectionDigest) return null;
      const cached = this.memo.get(supportKey);
      if (cached) {
        const result = await this.issue(request, host, capability, cached, sourceSha256, protectionDigest, registryId, supportKey, active, cached.originPreparationId);
        if (result) { this.memo.delete(supportKey); this.memo.set(supportKey, cached); }
        return result;
      }
      const bounds = generalImageMethodSupportSetBounds(recipe);
      capacity = host.registry.reserveCapacity(bounds.regions);
      if (!capacity) return null;
      operations = host.reserveSupportSetOperations(bounds.operations);
      if (!operations || !active()) return null;
      const admission = capacity, heldOperations = operations;
      let completed = 0, instances = 0, registered = 0;
      const dispatch = async (operation: GeneralImageRegionOperation, maximum?: number) => {
        if (!active()) return null;
        completed += 1;
        const result = await heldOperations.dispatch(operation, maximum, admission);
        return active() ? result : null;
      };
      const derive = async (operation: 'union' | 'invert', ids: readonly string[]) => {
        const result = await dispatch({ kind: 'derive', operation, regionIds: ids });
        if (!result || result.outcome.kind !== 'derived' || result.outcome.hasMore || result.outcome.matchedCount !== 1 || result.outcome.returnedCount !== 1 || result.regions.length !== 1) return null;
        registered += 1; return result.regions[0]!;
      };
      const proofs: GeneralImageMethodSupportSetGroupProof[] = [], selectedGroups: GeneralImageRegionResource[] = [];
      for (const group of groups) {
        const preAdmitInstances = instances, preAdmitRegions = registered, operationsBefore = completed;
        const remaining = Math.min(group.matches === 'exactly-one' ? 1 : 4, 6 - instances);
        if (remaining < 1) return null;
        const result = await dispatch({ kind: 'segment', sourceAssetId: request.source.id, modelId: recipe.model.modelId, prompt: { kind: 'text', text: group.query, exemplarBox: null } }, remaining);
        if (!result || result.outcome.kind !== 'instances' || result.outcome.hasMore || result.outcome.returnedCount !== result.regions.length || result.outcome.matchedCount !== result.regions.length || result.regions.length < 1 || result.regions.length > remaining) return null;
        instances += result.regions.length; registered += result.regions.length;
        if (result.regions.some(region => region.provenance !== 'model' || region.modelId !== recipe.model.modelId || region.checkpointSha256 !== recipe.model.checkpointSha256 || !rawRegion(host.registry, lineage(region), request.taskId, request.intentEpoch, sourceSha256))) return null;
        const selected = result.regions.length === 1 ? result.regions[0]! : await derive('union', result.regions.map(region => region.id));
        if (!selected) return null; selectedGroups.push(selected);
        proofs.push({ ...group, matchedCount: result.regions.length, returnedCount: result.regions.length, hasMore: false, nativeRegions: result.regions.map(lineage), region: lineage(selected), preAdmitInstances, cumulativeInstances: instances, operationsBefore, cumulativeOperations: completed, preAdmitRegions, cumulativeRegions: registered });
      }
      const combined = selectedGroups.length === 1 ? selectedGroups[0]! : await derive('union', selectedGroups.map(region => region.id));
      if (!combined) return null;
      const support = recipe.target === 'inside' ? combined : await derive('invert', [combined.id]);
      if (!support || !active()) return null;
      const finalizedSupport = await host.finalizeRegion(support.id);
      if (!finalizedSupport || !active()) return null;
      const finalizedLineage = lineage(finalizedSupport);
      const refreshLineage = (entry: GeneralImageMethodSupportSetRegionLineage): GeneralImageMethodSupportSetRegionLineage =>
        entry.id === finalizedSupport.id ? finalizedLineage : entry;
      const finalizedProofs: GeneralImageMethodSupportSetGroupProof[] = proofs.map(group => ({
        ...group,
        nativeRegions: group.nativeRegions.map(refreshLineage),
        region: refreshLineage(group.region),
      }));
      const proof: Proof = {
        target: recipe.target,
        groups: finalizedProofs,
        combinedRegion: refreshLineage(lineage(combined)),
        supportRegion: finalizedLineage,
        logicalOperations: completed,
        logicalRegions: registered,
      };
      return await this.issue(request, host, capability, proof, sourceSha256, protectionDigest, registryId, supportKey, active);
    } finally { operations?.release(); if (capacity) host.registry.releaseCapacity(capacity); }
  }
  private async issue(request: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost, capability: GeneralImageMethodSupportSetCapability, proof: Proof, sourceSha256: string, protectionDigest: string | null, registryId: string, supportKey: string, active: () => boolean, originPreparationId?: string): Promise<GeneralImageMethodRegionPreparationResult | null> {
    const invocation = { ...request.invocation, targetRegionId: proof.supportRegion.id };
    const resolvedInvocationDigest = await digestGeneralImageMethodInvocation(invocation);
    if (!active()) return null;
    const selected = checkedProof(host.registry, proof, request.taskId, request.intentEpoch, sourceSha256, request.method.definition.regionPreparation!.model);
    const effectiveMask = host.registry.effectiveMaskAsset(proof.supportRegion.id);
    if (!selected || !effectiveMask) return null;
    const effectiveMaskSha256 = digest(effectiveMask);
    if (!effectiveMaskSha256 || ('effectiveMaskSha256' in proof && proof.effectiveMaskSha256 !== effectiveMaskSha256)) return null;
    const raw = host.registry.getRawMask(selected.id);
    if (!raw) return null;
    let region: GeneralImageRegionResource;
    try { region = { ...selected, alpha8Base64: Buffer.from(raw).toString('base64') }; } finally { raw.fill(0); }
    const preparationId = `preparation_${randomBytes(16).toString('hex')}`;
    const receipt: GeneralImageMethodSupportSetReceipt = { ...proof, schema: 'general-image-method-region-preparation-v4', proofRevision: 'sam-support-set-v1', preparationId, taskId: request.taskId, intentEpoch: request.intentEpoch, registryId,
      methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest, sourceDigest: sourceSha256, sourceSha256, protectionDigest, effectiveMaskSha256, model: request.method.definition.regionPreparation!.model,
      targetRegionId: selected.id, completedOperations: originPreparationId ? 0 : proof.logicalOperations, chargedRegionOperations: originPreparationId ? 0 : proof.logicalOperations, registeredRegions: originPreparationId ? 0 : proof.logicalRegions,
      supportOrigin: originPreparationId ? 'same-task-reuse' : 'computed', originPreparationId: originPreparationId ?? preparationId, supportKey };
    const result = parseGeneralImageMethodRegionPreparationResult({ receipt, invocation, region, effectiveMask }, undefined, capability);
    if (!result || !active()) return null;
    this.issued.set(preparationId, { definition: structuredClone(request.method.definition), receipt: structuredClone(receipt), invocation: structuredClone(invocation), used: false });
    if (!originPreparationId) {
      const memo: Memo = { target: proof.target, groups: structuredClone(proof.groups), combinedRegion: proof.combinedRegion, supportRegion: proof.supportRegion, logicalOperations: proof.logicalOperations, logicalRegions: proof.logicalRegions, supportKey, effectiveMaskSha256, originPreparationId: preparationId };
      try { canonicalStableJson(memo, memoBudget); while (this.memo.size >= 4) this.memo.delete(this.memo.keys().next().value!); this.memo.set(supportKey, memo); } catch { this.memo.delete(supportKey); }
    }
    return result;
  }
  authorize(method: GeneralImageMethodExecution, epoch: number, registry: GeneralImageTaskRegionRegistry): boolean {
    const receipt = method.preparation;
    if (method.definition.schema !== 'general-image-method-v5' || receipt?.proofRevision !== 'sam-support-set-v1') return false;
    const prepared = this.issued.get(receipt.preparationId);
    if (!prepared || prepared.used || this.revoked || epoch !== this.epoch || registry !== this.registry || !isDeepStrictEqual(receipt, prepared.receipt) || !isDeepStrictEqual(method.definition, prepared.definition) || !isDeepStrictEqual(method.invocation, prepared.invocation) || method.contentDigest !== receipt.methodContentDigest || method.invocationDigest !== receipt.resolvedInvocationDigest) return false;
    const sourceSha256 = digest(registry.sourceAsset()), effective = registry.effectiveMaskAsset(receipt.targetRegionId);
    if (sourceSha256 !== receipt.sourceSha256 || !checkedProof(registry, receipt, this.taskId, epoch, sourceSha256, receipt.model) || !effective || digest(effective) !== receipt.effectiveMaskSha256) return false;
    prepared.used = true; return true;
  }
}
