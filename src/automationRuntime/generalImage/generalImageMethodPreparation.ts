import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { verifyGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationResult, parseGeneralImageMethodRegionPreparationCapability, summarizeGeneralImageMethodRegionPreparation, issueGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { verifiedGeneralImageRegion } from '@/lib/automation/generalImage/regionMeasurement';

export interface VerifiedGeneralImageMethodPreparation {
  readonly request: GeneralImageMethodRegionPreparationRequest;
  readonly result: GeneralImageMethodRegionPreparationResult;
  readonly summary: GeneralImageMethodRegionPreparationSummary;
}
const issued = new WeakSet<object>();
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

/** Only independently checked source-bound preparation can enter a browser method trial. */
export async function verifyGeneralImageMethodPreparation(requestValue: unknown, resultValue: unknown, capabilityValue: unknown, stillCurrent: () => boolean): Promise<VerifiedGeneralImageMethodPreparation | null> {
  const request = parseGeneralImageMethodRegionPreparationRequest(requestValue);
  const result = parseGeneralImageMethodRegionPreparationResult(resultValue);
  const capability = parseGeneralImageMethodRegionPreparationCapability(capabilityValue);
  if (!request || !result || !capability?.ready || !stillCurrent()) return null;
  if (!await verifyGeneralImageMethodRegionPreparationRequest(request) || !stillCurrent()) return null;
  const recipe = request.method.definition.regionPreparation;
  if (!recipe || !validateGeneralImageMethodPreparationInvocation(request.method.definition, request.invocation, [request.source]) || !capability.models.some(model => JSON.stringify(model) === JSON.stringify(recipe.model))) return null;
  const { receipt, region, effectiveMask, invocation } = result;
  const minimumOperations = recipe.target === 'outside' ? 2 : 1;
  const maximumOperations = minimumOperations + (recipe.matches === 'all-complete' ? 1 : 0);
  if (receipt.completedOperations < minimumOperations || receipt.completedOperations > maximumOperations) return null;
  const source = decodeGeneralImagePixels(request.source), protection = request.protectionMask === null ? null : decodeGeneralImagePixels(request.protectionMask), effective = decodeGeneralImagePixels(effectiveMask);
  if (!source || !effective || (request.protectionMask !== null && !protection) || effectiveMask.role !== 'mask' || effectiveMask.width !== request.source.width || effectiveMask.height !== request.source.height) return null;
  const verifiedRegion = await verifiedGeneralImageRegion(region, request.source);
  if (!stillCurrent() || !verifiedRegion) return null;
  const [sourceDigest, sourceSha256, protectionDigest, effectiveMaskSha256, originalInvocationDigest, resolvedInvocationDigest] = await Promise.all([
    digestGeneralImagePixels(request.source), sha256Bytes(source), protection ? sha256Bytes(protection) : Promise.resolve(null), sha256Bytes(effective), digestGeneralImageMethodInvocation(request.invocation), digestGeneralImageMethodInvocation(invocation),
  ]);
  if (!stillCurrent()) return null;
  if (receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.methodContentDigest !== request.method.contentDigest || receipt.originalInvocationDigest !== request.invocationDigest || receipt.originalInvocationDigest !== originalInvocationDigest || receipt.resolvedInvocationDigest !== resolvedInvocationDigest || receipt.sourceDigest !== sourceDigest || receipt.sourceSha256 !== sourceSha256 || receipt.protectionDigest !== protectionDigest || receipt.effectiveMaskSha256 !== effectiveMaskSha256 || JSON.stringify(receipt.model) !== JSON.stringify(recipe.model) || receipt.targetRegionId !== region.id || invocation.targetRegionId !== region.id || region.taskId !== request.taskId || region.intentEpoch !== request.intentEpoch || JSON.stringify({ ...invocation, targetRegionId: undefined }) !== JSON.stringify({ ...request.invocation, targetRegionId: undefined })) return null;
  let nonempty = false;
  for (let pixel = 0; pixel < verifiedRegion.alpha.length; pixel += 1) {
    const offset = pixel * 4;
    const expected = Math.min(verifiedRegion.alpha[pixel]!, protection?.[offset + 3] ?? 255);
    if (effective[offset] !== 0 || effective[offset + 1] !== 0 || effective[offset + 2] !== 0 || effective[offset + 3] !== expected) return null;
    if (expected !== 0) nonempty = true;
  }
  if (!nonempty || !stillCurrent()) return null;
  const summary = issueGeneralImageMethodRegionPreparationSummary(summarizeGeneralImageMethodRegionPreparation(receipt));
  if (!summary) return null;
  const token = freeze({ request, result, summary });
  issued.add(token);
  return token;
}

export function isVerifiedGeneralImageMethodPreparation(value: unknown): value is VerifiedGeneralImageMethodPreparation {
  return !!value && typeof value === 'object' && issued.has(value);
}

/** Snapshot the admitted inputs before yielding to the worker; cancellation is checked after every await. */
export async function prepareGeneralImageMethodRegion(
  worker: Readonly<{ prepareMethodRegion?: (request: GeneralImageMethodRegionPreparationRequest, signal: AbortSignal) => Promise<GeneralImageMethodRegionPreparationResult> }>,
  requestValue: GeneralImageMethodRegionPreparationRequest,
  capability: unknown,
  signal: AbortSignal,
  stillCurrent: () => boolean,
): Promise<VerifiedGeneralImageMethodPreparation | null> {
  const request = parseGeneralImageMethodRegionPreparationRequest(requestValue);
  if (!request || !worker.prepareMethodRegion || signal.aborted || !stillCurrent()) return null;
  freeze(request);
  const ready = parseGeneralImageMethodRegionPreparationCapability(capability);
  const recipe = request.method.definition.regionPreparation;
  if (!ready?.ready || !recipe || !ready.models.some(model => JSON.stringify(model) === JSON.stringify(recipe.model)) || !await verifyGeneralImageMethodRegionPreparationRequest(request) || signal.aborted || !stillCurrent()) return null;
  try {
    const result = await worker.prepareMethodRegion(request, signal);
    if (signal.aborted || !stillCurrent()) return null;
    return await verifyGeneralImageMethodPreparation(request, result, capability, () => !signal.aborted && stillCurrent());
  } catch { return null; }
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
