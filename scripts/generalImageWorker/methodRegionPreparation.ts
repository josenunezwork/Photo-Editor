import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodInvocation, renderGeneralImageMethodRegionQuery } from '@/lib/automation/generalImage/methodProtocol';
import { verifyGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationCapability, GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionReference, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';

export const METHOD_REGION_PREPARATION_EXECUTION_REVISION = 'sam-text-region-preparation-v1' as const;
interface Prepared { readonly definition:GeneralImageMethodDefinition; readonly result:Pick<GeneralImageMethodRegionPreparationResult,'receipt'|'invocation'>; readonly region:GeneralImageRegionReference; used:boolean }
export interface MethodRegionPreparationHost {
  readonly registry: GeneralImageTaskRegionRegistry;
  readonly signal: AbortSignal;
  current(): boolean;
  capability(): Promise<GeneralImageMethodRegionPreparationCapability>;
  region(operation: GeneralImageRegionOperation): Promise<GeneralImageRegionResult | null>;
}
function rawDigest(value: Parameters<typeof decodeGeneralImagePixels>[0]): string | null {
  const bytes = decodeGeneralImagePixels(value);
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null;
}

/** Issued preparations are task-local capabilities; serialized receipts never recreate their authority. */
export class GeneralImageMethodRegionPreparations {
  private epoch: number | null = null;
  private revoked = false;
  private readonly attempted = new Set<string>();
  private readonly issued = new Map<string, Prepared>();
  constructor(private readonly taskId: string) {}
  useIntentEpoch(epoch: number): boolean {
    if (this.revoked || !Number.isSafeInteger(epoch) || epoch < 0 || (this.epoch !== null && epoch < this.epoch)) return false;
    if (this.epoch !== epoch) this.issued.clear();
    this.epoch = epoch;
    return true;
  }
  revoke(): void { this.revoked = true; this.issued.clear(); }
  async prepare(input: GeneralImageMethodRegionPreparationRequest, host: MethodRegionPreparationHost): Promise<GeneralImageMethodRegionPreparationResult | null> {
    if (!host.registry.matchesAssets([input.source, ...(input.protectionMask ? [input.protectionMask] : [])]) || input.taskId !== this.taskId || input.intentEpoch !== this.epoch || this.revoked || this.attempted.size >= 8 || host.signal.aborted || !host.current()) return null;
    const key = `${input.intentEpoch}:${input.method.contentDigest}:${input.invocationDigest}`;
    if (this.attempted.has(key)) return null;
    // Reserve a tombstone before hashing or native readiness can yield to another request.
    this.attempted.add(key);
    const request = structuredClone(input);
    const active = () => !this.revoked && this.epoch === request.intentEpoch && !host.signal.aborted && host.current();
    if (!await verifyGeneralImageMethodRegionPreparationRequest(request) || !active()) return null;
    const plan = request.method.definition.regionPreparation;
    const query = renderGeneralImageMethodRegionQuery(request.method.definition, request.invocation);
    if (!plan || !query) return null;
    const capability = await host.capability();
    if (!active() || !capability.ready || capability.executionRevision !== METHOD_REGION_PREPARATION_EXECUTION_REVISION || !capability.models.some(model => isDeepStrictEqual(model, plan.model))) return null;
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
      if (!union || union.regions.length !== 1) return null;
      selected = union.regions[0]!;
    }
    if (plan.target === 'outside') {
      const inverted = await dispatch({ kind: 'derive', operation: 'invert', regionIds: [selected.id] });
      if (!inverted || inverted.regions.length !== 1) return null;
      selected = inverted.regions[0]!;
    }
    const effectiveMask = host.registry.effectiveMaskAsset(selected.id);
    if (!effectiveMask || !active()) return null;
    const invocation = { ...request.invocation, targetRegionId: selected.id };
    const [sourceDigest, resolvedInvocationDigest] = await Promise.all([digestGeneralImagePixels(request.source), digestGeneralImageMethodInvocation(invocation)]);
    if (!active()) return null;
    const sourceSha256 = rawDigest(request.source), protectionDigest = request.protectionMask ? rawDigest(request.protectionMask) : null, effectiveMaskSha256 = rawDigest(effectiveMask);
    if (!sourceSha256 || !effectiveMaskSha256 || (request.protectionMask && !protectionDigest) || selected.sourceSha256 !== sourceSha256) return null;
    const receipt = {
      schema: 'general-image-method-region-preparation-v1' as const,
      preparationId: `preparation_${randomBytes(16).toString('hex')}`, taskId: this.taskId, intentEpoch: request.intentEpoch,
      methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest, sourceDigest, sourceSha256, protectionDigest, effectiveMaskSha256,
      model: plan.model, targetRegionId: selected.id, completedOperations,
    };
    const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation, region: selected, effectiveMask };
    const {alpha8Base64:_alpha,...reference}=selected;
    this.issued.set(receipt.preparationId, { definition:request.method.definition, result:structuredClone({receipt,invocation}), region:structuredClone(reference), used:false });
    return result;
  }
  /** One exact invocation consumes its issued result before any computation or paid reservation. */
  authorize(method: GeneralImageMethodExecution | undefined, epoch: number, registry: GeneralImageTaskRegionRegistry): boolean {
    if (method?.definition.schema !== 'general-image-method-v3') return method?.preparation === undefined;
    const receipt = method.preparation;
    const prepared = receipt ? this.issued.get(receipt.preparationId) : undefined;
    if (!receipt || !prepared || prepared.used || this.revoked || epoch !== this.epoch || receipt.intentEpoch !== epoch || receipt.taskId !== this.taskId || !isDeepStrictEqual(receipt, prepared.result.receipt) || !isDeepStrictEqual(method.definition, prepared.definition) || method.contentDigest !== prepared.result.receipt.methodContentDigest || method.invocationDigest !== receipt.resolvedInvocationDigest || !isDeepStrictEqual(method.invocation, prepared.result.invocation)) return false;
    const actualMask = registry.effectiveMaskAsset(receipt.targetRegionId);
    if (!actualMask || rawDigest(actualMask) !== receipt.effectiveMaskSha256 || !isDeepStrictEqual(registry.reference(receipt.targetRegionId), prepared.region)) return false;
    prepared.used = true;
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
