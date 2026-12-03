/** Collection sampling uses neutral provider cells while all parent and source identities stay local. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isModelUsageWithinPolicy, receiptMatchesRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImageCollectionSamplePng, parseGeneralImageCollectionSampleModelResult } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { verifyGeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import type { GeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import type { GeneralImageCollectionSampleModelResult } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';

/** Header agreement alone cannot admit malformed PNG pixels to the one disclosed model call. */
export async function verifyCollectionSelectionSheet(request:GeneralImageCollectionSelectionRequest,manifest:GeneralImageCollectionManifest):Promise<boolean> {
  if(!await verifyGeneralImageCollectionSelectionRequest(request,manifest))return false;
  const bytes=decodeGeneralImageCollectionSamplePng(request.sheetPngBase64),policy=manifest.canaryPolicy;
  if(!bytes||policy.kind!=='sample-trial')return false;
  try{const pixels=await decodePngPixels(bytes);return pixels.width===policy.sheet.width&&pixels.height===policy.sheet.height;}catch{return false;}
}
/** Settled usage must satisfy the exact parent routine route and all admitted ceilings. */
export function boundCollectionSelectionModelResult(value:unknown,manifest:GeneralImageCollectionManifest,selectionId:string):GeneralImageCollectionSampleModelResult|null {
  const policy=manifest.canaryPolicy;
  if(policy.kind!=='sample-trial')return null;
  const result=parseGeneralImageCollectionSampleModelResult(value,policy.memberIds.length);
  if(!result)return null;
  const receipt=result.receipt,usage=receipt.usage;
  return usage&&receipt.taskId===selectionId&&receipt.intentEpoch===0&&receipt.policyId===policy.routingPolicyId&&receipt.route==='routine'&&receiptMatchesRouteProvider(receipt,manifest.routingPolicy,'routine')&&receipt.model===policy.model&&receipt.reservedMicros===policy.modelCeilingMicros&&isModelUsageWithinPolicy(usage,manifest.routingPolicy,'routine')&&usage.estimatedCostMicros<=policy.modelCeilingMicros?result:null;
}
/** Known costs survive token-limit rejection and never authorize a sample choice. */
export function observedCollectionSelectionCost(value:unknown,manifest:GeneralImageCollectionManifest,selectionId:string):number|null {
  const receipt=readExactDataRecord(value,{required:['taskId','intentEpoch','policyId','route','model','reservedMicros','usage'],optional:['provider','proposalDiagnostics']}),selection=manifest.canaryPolicy,policy=manifest.routingPolicy;
  if(!receipt||selection.kind!=='sample-trial'||selection.routingPolicyId!==policy.policyId||selection.model!==policy.routine.model||selection.modelCeilingMicros!==policy.routine.maxCostMicrosPerCall||receipt.taskId!==selectionId||receipt.intentEpoch!==0||receipt.policyId!==selection.routingPolicyId||receipt.route!=='routine'||receipt.model!==selection.model||receipt.reservedMicros!==selection.modelCeilingMicros)return null;
  return observedGeneralImageModelCost(value,{taskId:selectionId,intentEpoch:0,routing:{route:'routine',reason:'routine'}},policy,selection.modelCeilingMicros);
}
