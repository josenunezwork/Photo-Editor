import { digestGeneralImageMethodSupportSetKey, matchesGeneralImageMethodSupportSetSummary, parseGeneralImageMethodSupportSetCapability, renderGeneralImageMethodSupportSetGroups } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { parseGeneralImageAsset } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodInvocation, renderGeneralImageMethodRegionQuery, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImagePreparedReferenceSupportKey, parseGeneralImageMethodPreparedReferenceCapability, verifyGeneralImageMethodRegionPreparationResult, digestGeneralImageMethodRegionPreparationSupportKey, verifyGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationResult, parseGeneralImageMethodRegionPreparationCapability, summarizeGeneralImageMethodRegionPreparation, issueGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { verifiedGeneralImageRegion } from '@/lib/automation/generalImage/regionMeasurement';

export interface VerifiedGeneralImageMethodPreparation {
  readonly request: GeneralImageMethodRegionPreparationRequest;
  readonly result: GeneralImageMethodRegionPreparationResult;
  readonly summary: GeneralImageMethodRegionPreparationSummary;
}
const issued = new WeakSet<object>();
interface ObservedSupport {
  readonly preparationId: string;
  readonly invocationDigest: string;
  readonly fingerprint: string;
}
interface PreparationLineage {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly signal: AbortSignal;
  capability: string;
  readonly onAbort: () => void;
  readonly supports: Map<string, ObservedSupport>;
  readonly preparationIds: Set<string>;
  readonly invocationAttempts: Set<string>;
  busy: boolean;
}
// Only current worker observations establish origin lineage; stored summaries never enter this map.
const observed = new WeakMap<object, PreparationLineage>();
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

function referenceMatchesRequest(request: GeneralImageMethodRegionPreparationRequest, reference: GeneralImageAsset | undefined): boolean {
  if (!reference || request.referencePreparation?.kind !== 'task-reference') return true;
  const requested = request.referencePreparation.reference;
  return reference.id === requested.id && reference.role === requested.role && reference.width === requested.width && reference.height === requested.height && reference.rgbaBase64 === requested.rgbaBase64;
}

/** Only independently checked source-bound preparation can enter a browser method trial. */
export async function verifyGeneralImageMethodPreparation(requestValue: unknown, resultValue: unknown, capabilityValue: unknown, stillCurrent: () => boolean, expectedReference?: GeneralImageAsset): Promise<VerifiedGeneralImageMethodPreparation | null> {
  return verifyPreparation(requestValue, resultValue, capabilityValue, stillCurrent, undefined, expectedReference);
}

async function verifyPreparation(requestValue: unknown, resultValue: unknown, capabilityValue: unknown, stillCurrent: () => boolean, lineage?: PreparationLineage, expectedReference?: GeneralImageAsset): Promise<VerifiedGeneralImageMethodPreparation | null> {
  const admittedReference = expectedReference === undefined ? undefined : parseGeneralImageAsset(expectedReference) ?? undefined;
  if (expectedReference !== undefined && !admittedReference) return null;
  const referenceCapability = parseGeneralImageMethodPreparedReferenceCapability(capabilityValue);
  const supportSetCapability = parseGeneralImageMethodSupportSetCapability(capabilityValue);
  const request = parseGeneralImageMethodRegionPreparationRequest(requestValue, referenceCapability, supportSetCapability);
  const result = parseGeneralImageMethodRegionPreparationResult(resultValue, referenceCapability, supportSetCapability);
  const capability = supportSetCapability ?? referenceCapability ?? parseGeneralImageMethodRegionPreparationCapability(capabilityValue);
  if (!request || !result || !capability?.ready || !stillCurrent() || !referenceMatchesRequest(request, admittedReference)) return null;
  if (!await verifyGeneralImageMethodRegionPreparationRequest(request, referenceCapability, supportSetCapability) || !stillCurrent()) return null;
  const preparedReference = request.method.definition.schema === 'general-image-method-v4', supportSet = request.method.definition.schema === 'general-image-method-v5';
  if (preparedReference !== (referenceCapability !== null) || supportSet !== (supportSetCapability !== null) || supportSet && admittedReference) return null;
  const reference = request.referencePreparation?.kind === 'task-reference' ? request.referencePreparation.reference : admittedReference;
  const recipe = request.method.definition.regionPreparation;
  if (preparedReference && (!referenceCapability?.ready || !reference || !await verifyGeneralImageMethodRegionPreparationResult(request, result, { capability: referenceCapability, reference }) || !stillCurrent())) return null;
  if (!recipe || !validateGeneralImageMethodPreparationInvocation(request.method.definition, request.invocation, preparedReference && reference ? [request.source, reference] : [request.source]) || !capability.models.some(model => JSON.stringify(model) === JSON.stringify(recipe.model))) return null;
  const { receipt, region, effectiveMask, invocation } = result;
  if (lineage && (lineage.preparationIds.size >= 8 || lineage.preparationIds.has(receipt.preparationId))) return null;
  if (supportSet) {
    if (receipt.proofRevision !== 'sam-support-set-v1' || !matchesGeneralImageMethodSupportSetSummary(request.method.definition, summarizeGeneralImageMethodRegionPreparation(receipt, undefined, supportSetCapability), request.invocation)
      || !await verifyGeneralImageMethodRegionPreparationResult(request, result, { supportSetCapability }) || !stillCurrent()) return null;
    if (receipt.supportRegion.id !== region.id || receipt.supportRegion.version !== region.version || receipt.supportRegion.maskSha256 !== region.maskSha256) return null;
    const parents = receipt.target === 'outside' ? [receipt.combinedRegion.id] : receipt.groups.length > 1 ? receipt.groups.map(group => group.region.id) : receipt.groups[0]!.nativeRegions.length > 1 ? receipt.groups[0]!.nativeRegions.map(native => native.id) : [];
    if (JSON.stringify(region.parentIds) !== JSON.stringify(parents) || (parents.length === 0 ? region.provenance !== 'model' || region.modelId !== receipt.model.modelId || region.checkpointSha256 !== receipt.model.checkpointSha256 : region.provenance !== 'derived')) return null;
  } else {
    if (recipe.kind !== 'sam-text') return null;
    const minimumOperations = recipe.target === 'outside' ? 2 : 1;
    const maximumOperations = minimumOperations + (recipe.matches === 'all-complete' ? 1 : 0);
    if (receipt.proofRevision !== (preparedReference ? 'sam-source-reference-v1' : 'sam-support-reuse-v1') || (preparedReference && receipt.supportOrigin !== 'computed') || receipt.logicalOperations < minimumOperations || receipt.logicalOperations > maximumOperations) return null;
  }
  if (receipt.supportOrigin === 'computed'
    ? receipt.completedOperations !== receipt.logicalOperations || receipt.originPreparationId !== receipt.preparationId
    : receipt.completedOperations !== 0 || receipt.originPreparationId === receipt.preparationId || !lineage || !!request.collectionBinding || !!request.cohortBinding) return null;
  const source = decodeGeneralImagePixels(request.source), protection = request.protectionMask === null ? null : decodeGeneralImagePixels(request.protectionMask), effective = decodeGeneralImagePixels(effectiveMask);
  if (!source || !effective || (request.protectionMask !== null && !protection) || effectiveMask.role !== 'mask' || effectiveMask.width !== request.source.width || effectiveMask.height !== request.source.height) return null;
  const verifiedRegion = await verifiedGeneralImageRegion(region, request.source);
  if (!stillCurrent() || !verifiedRegion || region.sourceAssetId !== request.source.id || region.width !== request.source.width || region.height !== request.source.height) return null;
  const [sourceDigest, sourceSha256, protectionDigest, effectiveMaskSha256, originalInvocationDigest, resolvedInvocationDigest, supportKey] = await Promise.all([
    digestGeneralImagePixels(request.source), sha256Bytes(source), protection ? sha256Bytes(protection) : Promise.resolve(null), sha256Bytes(effective), digestGeneralImageMethodInvocation(request.invocation), digestGeneralImageMethodInvocation(invocation), receipt.proofRevision === 'sam-support-set-v1' ? digestGeneralImageMethodSupportSetKey(request, receipt.registryId, supportSetCapability) : receipt.proofRevision === 'sam-source-reference-v1' ? digestGeneralImagePreparedReferenceSupportKey(request, receipt.registryId, receipt.referenceWitness, referenceCapability) : digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId),
  ]);
  if (!stillCurrent() || supportKey !== receipt.supportKey) return null;
  if (receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.methodContentDigest !== request.method.contentDigest || receipt.originalInvocationDigest !== request.invocationDigest || receipt.originalInvocationDigest !== originalInvocationDigest || receipt.resolvedInvocationDigest !== resolvedInvocationDigest || receipt.sourceDigest !== sourceDigest || receipt.sourceSha256 !== sourceSha256 || receipt.protectionDigest !== protectionDigest || receipt.effectiveMaskSha256 !== effectiveMaskSha256 || JSON.stringify(receipt.model) !== JSON.stringify(recipe.model) || receipt.targetRegionId !== region.id || invocation.targetRegionId !== region.id || region.taskId !== request.taskId || region.intentEpoch !== request.intentEpoch || JSON.stringify({ ...invocation, targetRegionId: undefined }) !== JSON.stringify({ ...request.invocation, targetRegionId: undefined })) return null;
  let nonempty = false;
  for (let pixel = 0; pixel < verifiedRegion.alpha.length; pixel += 1) {
    const offset = pixel * 4;
    const expected = Math.min(verifiedRegion.alpha[pixel]!, protection?.[offset + 3] ?? 255);
    if (effective[offset] !== 0 || effective[offset + 1] !== 0 || effective[offset + 2] !== 0 || effective[offset + 3] !== expected) return null;
    if (expected !== 0) nonempty = true;
  }
  if (!nonempty || !stillCurrent()) return null;
  const fingerprint = await sha256Text(JSON.stringify({
    supportKey, regionId: region.id, version: region.version, regionMask: region.maskSha256,
    effectiveMaskSha256, logicalOperations: receipt.logicalOperations,
    query: supportSet ? renderGeneralImageMethodSupportSetGroups(request.method.definition, request.invocation) : renderGeneralImageMethodRegionQuery(request.method.definition, request.invocation, reference ? [request.source, reference] : [request.source]),
    ...(receipt.proofRevision === 'sam-support-set-v1' ? { groups: receipt.groups, combinedRegion: receipt.combinedRegion, supportRegion: receipt.supportRegion, logicalRegions: receipt.logicalRegions } : {}),
  }));
  if (!stillCurrent()) return null;
  const origin = lineage?.supports.get(supportKey);
  if (receipt.supportOrigin === 'same-task-reuse' && (!origin || origin.preparationId !== receipt.originPreparationId || origin.invocationDigest === originalInvocationDigest || origin.fingerprint !== fingerprint)) return null;
  const summary = issueGeneralImageMethodRegionPreparationSummary(summarizeGeneralImageMethodRegionPreparation(receipt, referenceCapability, supportSetCapability), referenceCapability, supportSetCapability);
  if (!summary) return null;
  const token = freeze({ request, result, summary });
  issued.add(token);
  lineage?.preparationIds.add(receipt.preparationId);
  if (lineage && !preparedReference && receipt.supportOrigin === 'computed') {
    lineage.supports.delete(supportKey);
    lineage.supports.set(supportKey, { preparationId: receipt.preparationId, invocationDigest: originalInvocationDigest, fingerprint });
    while (lineage.supports.size > 4) lineage.supports.delete(lineage.supports.keys().next().value!);
  } else if (lineage && !preparedReference && origin) {
    lineage.supports.delete(supportKey);
    lineage.supports.set(supportKey, origin);
  }
  return token;
}

export function isVerifiedGeneralImageMethodPreparation(value: unknown): value is VerifiedGeneralImageMethodPreparation {
  return !!value && typeof value === 'object' && issued.has(value);
}

/** Snapshot the admitted inputs before yielding to the worker; cancellation is checked after every await. */
export async function prepareGeneralImageMethodRegion(
  worker: Readonly<{ prepareMethodRegion?: (request: GeneralImageMethodRegionPreparationRequest, signal: AbortSignal, preparedReferenceCapability?: unknown, supportSetCapability?: unknown) => Promise<GeneralImageMethodRegionPreparationResult> }>,
  requestValue: GeneralImageMethodRegionPreparationRequest,
  capability: unknown,
  signal: AbortSignal,
  stillCurrent: () => boolean,
  expectedReference?: GeneralImageAsset,
): Promise<VerifiedGeneralImageMethodPreparation | null> {
  const invalidate = (previous: PreparationLineage | undefined) => {
    if (!previous || observed.get(worker) !== previous) return;
    previous.signal.removeEventListener('abort', previous.onAbort);
    previous.supports.clear(); previous.preparationIds.clear(); previous.invocationAttempts.clear();
    observed.delete(worker);
  };
  const clearOrigins = (previous: PreparationLineage) => { if (observed.get(worker) === previous) previous.supports.clear(); };
  const admittedReference = expectedReference === undefined ? undefined : parseGeneralImageAsset(expectedReference) ?? undefined;
  if (expectedReference !== undefined && !admittedReference) return null;
  if (admittedReference) freeze(admittedReference);
  const referenceCapability = parseGeneralImageMethodPreparedReferenceCapability(capability);
  const supportSetCapability = parseGeneralImageMethodSupportSetCapability(capability);
  const request = parseGeneralImageMethodRegionPreparationRequest(requestValue, referenceCapability, supportSetCapability);
  if (!request || !worker.prepareMethodRegion || signal.aborted || !stillCurrent() || (request.method.definition.schema === 'general-image-method-v4') !== (referenceCapability !== null) || (request.method.definition.schema === 'general-image-method-v5') !== (supportSetCapability !== null) || request.method.definition.schema === 'general-image-method-v5' && admittedReference !== undefined || !referenceMatchesRequest(request, admittedReference)) return null;
  freeze(request);
  const ready = supportSetCapability ?? referenceCapability ?? parseGeneralImageMethodRegionPreparationCapability(capability);
  const recipe = request.method.definition.regionPreparation;
  if (!ready?.ready || !recipe || !ready.models.some(model => JSON.stringify(model) === JSON.stringify(recipe.model))) {
    const previous = observed.get(worker);
    if (previous?.taskId === request.taskId && previous.intentEpoch === request.intentEpoch && previous.signal === signal) clearOrigins(previous);
    return null;
  }
  const capabilityIdentity = JSON.stringify(ready);
  let lineage = observed.get(worker);
  if (lineage?.busy) return null;
  if (!lineage || lineage.taskId !== request.taskId || lineage.intentEpoch !== request.intentEpoch || lineage.signal !== signal) {
    invalidate(lineage);
    lineage = { taskId: request.taskId, intentEpoch: request.intentEpoch, signal, capability: capabilityIdentity, supports: new Map(), preparationIds: new Set(), invocationAttempts: new Set(), busy: false, onAbort: () => invalidate(currentLineage) };
    observed.set(worker, lineage);
    const currentLineage = lineage;
    signal.addEventListener('abort', currentLineage.onAbort, { once: true });
  }
  if (lineage.capability !== capabilityIdentity) { clearOrigins(lineage); lineage.capability = capabilityIdentity; }
  const currentLineage = lineage;
  const current = () => !signal.aborted && stillCurrent() && observed.get(worker) === currentLineage;
  const attempt = `${request.method.contentDigest}:${request.invocationDigest}`;
  if (currentLineage.invocationAttempts.size >= 8 || currentLineage.invocationAttempts.has(attempt)) return null;
  currentLineage.invocationAttempts.add(attempt);
  currentLineage.busy = true;
  try {
    if (!await verifyGeneralImageMethodRegionPreparationRequest(request, referenceCapability, supportSetCapability) || !current()) { clearOrigins(currentLineage); return null; }
    const result = await (supportSetCapability ? worker.prepareMethodRegion(request, signal, undefined, supportSetCapability) : referenceCapability ? worker.prepareMethodRegion(request, signal, referenceCapability) : worker.prepareMethodRegion(request, signal));
    if (!current()) { clearOrigins(currentLineage); return null; }
    const verified = await verifyPreparation(request, result, capability, current, currentLineage, admittedReference);
    if (!verified || !current()) { clearOrigins(currentLineage); return null; }
    return verified;
  } catch { clearOrigins(currentLineage); return null; }
  finally { currentLineage.busy = false; }
}

/** The support overlay displays the final permitted mask without changing its worker-issued region. */
export function generalImageMethodPreparationOverlay(source: GeneralImageAsset, mask: GeneralImageAsset): GeneralImagePixels | null {
  const before = decodeGeneralImagePixels(source), support = decodeGeneralImagePixels(mask);
  if (!before || !support || source.width !== mask.width || source.height !== mask.height) return null;
  const overlay = new Uint8Array(before);
  for (let offset = 0; offset < overlay.length; offset += 4) {
    const strength = support[offset + 3]! / 510;
    overlay[offset] = Math.round(overlay[offset]! * (1 - strength) + 59 * strength);
    overlay[offset + 1] = Math.round(overlay[offset + 1]! * (1 - strength) + 130 * strength);
    overlay[offset + 2] = Math.round(overlay[offset + 2]! * (1 - strength) + 246 * strength);
  }
  return encodeGeneralImagePixels(source.width, source.height, overlay);
}
