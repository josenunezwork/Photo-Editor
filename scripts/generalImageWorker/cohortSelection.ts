import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImageCohortSelectionPng, parseGeneralImageCohortSelectionModelResult, verifyGeneralImageCohortSelectionRequest } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import type { GeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageCohortSelectionRequest, GeneralImageCohortSelectionModelResult } from '@/lib/automation/generalImage/cohortSelectionTypes';

/** The full PNG decoder verifies bounded encoded pixels before the provider receives the frozen sheet. */
export async function verifyCohortSelectionSheet(request:GeneralImageCohortSelectionRequest,manifest:GeneralImageCohortManifest):Promise<boolean> {
  if (!await verifyGeneralImageCohortSelectionRequest(request,manifest)) return false;
  const bytes=decodeGeneralImageCohortSelectionPng(request.sheetPngBase64);
  const policy=manifest.canarySelectionPolicy;
  if (!bytes || policy?.kind!=='representative') return false;
  try { const pixels=await decodePngPixels(bytes);return pixels.width===policy.sheet.width && pixels.height===policy.sheet.height; } catch { return false; }
}
/** A settled decision cannot relax route identity, token ceilings or the complete retained reservation. */
export function boundCohortSelectionModelResult(value:unknown,manifest:GeneralImageCohortManifest,selectionId:string):GeneralImageCohortSelectionModelResult|null {
  const result=parseGeneralImageCohortSelectionModelResult(value,manifest.items.length), policy=manifest.canarySelectionPolicy;
  if(!result || policy?.kind!=='representative') return null;
  const receipt=result.receipt, usage=receipt.usage;
  if(!usage || receipt.taskId!==selectionId || receipt.intentEpoch!==0 || receipt.policyId!==policy.routingPolicyId || receipt.route!=='routine' || receipt.model!==policy.model || receipt.reservedMicros!==policy.modelCeilingMicros || usage.inputTokens>manifest.routingPolicy.maxInputTokens || usage.outputTokens>manifest.routingPolicy.maxOutputTokens || usage.estimatedCostMicros>receipt.reservedMicros) return null;
  return result;
}

/** Identity-bound observed overage remains accounting evidence even though it cannot authorize a choice. */
export function observedCohortSelectionCost(value:unknown,manifest:GeneralImageCohortManifest,selectionId:string):number|null {
  const v=readExactDataRecord(value,{required:['taskId','intentEpoch','policyId','route','model','reservedMicros','usage']}),policy=manifest.canarySelectionPolicy;
  const usage=v ? readExactDataRecord(v.usage,{required:['inputTokens','outputTokens','cachedInputTokens','cacheWriteTokens','estimatedCostMicros']}) : null;
  if(!v || !usage || policy?.kind!=='representative' || v.reservedMicros!==policy.modelCeilingMicros || typeof usage.estimatedCostMicros!=='number' || !Number.isSafeInteger(usage.estimatedCostMicros) || usage.estimatedCostMicros<0 || usage.estimatedCostMicros>100_000_000) return null;
  const parsed=parseGeneralImageModelReceipt({...v,reservedMicros:Math.max(policy.modelCeilingMicros,usage.estimatedCostMicros)});
  if(!parsed?.usage || parsed.taskId!==selectionId || parsed.intentEpoch!==0 || parsed.route!=='routine' || parsed.policyId!==policy.routingPolicyId || parsed.model!==policy.model || parsed.usage.inputTokens>manifest.routingPolicy.maxInputTokens || parsed.usage.outputTokens>manifest.routingPolicy.maxOutputTokens) return null;
  return Math.max(policy.modelCeilingMicros,parsed.usage.estimatedCostMicros);
}
