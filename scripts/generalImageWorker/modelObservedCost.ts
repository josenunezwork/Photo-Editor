import { parseGeneralImageModelReceipt, receiptMatchesRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelRequest, GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';

const count=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
/** Identity-bound accounting survives token-limit refusal; this value never admits a model decision. */
export function reportedGeneralImageModelCost(raw:unknown,request:Pick<GeneralImageModelRequest,'taskId'|'intentEpoch'|'routing'>,policy:GeneralImageModelRoutingPolicy,ceiling:number):number | null {
  const receipt=readExactDataRecord(raw,{required:['taskId','intentEpoch','policyId','route','model','reservedMicros','usage'],optional:['provider','proposalDiagnostics']});
  const usage=receipt?readExactDataRecord(receipt.usage,{required:['inputTokens','outputTokens','cachedInputTokens','cacheWriteTokens','estimatedCostMicros']}):null;
  const identity=receipt?parseGeneralImageModelReceipt({...receipt,usage:null}):null;
  if(!identity||!usage||!count(ceiling)||ceiling<1||identity.reservedMicros>ceiling||identity.taskId!==request.taskId||identity.intentEpoch!==request.intentEpoch||identity.policyId!==policy.policyId||identity.route!==request.routing.route||!receiptMatchesRouteProvider(identity,policy,request.routing.route)||identity.model!==policy[request.routing.route].model||!count(usage.inputTokens)||!count(usage.outputTokens)||!count(usage.cachedInputTokens)||!count(usage.cacheWriteTokens)||!Number.isSafeInteger(usage.cachedInputTokens+usage.cacheWriteTokens)||usage.cachedInputTokens+usage.cacheWriteTokens>usage.inputTokens||!count(usage.estimatedCostMicros))return null;
  if (identity.reservedMicros < ceiling && usage.estimatedCostMicros > identity.reservedMicros) return null;
  return usage.estimatedCostMicros;
}

export function observedGeneralImageModelCost(raw:unknown,request:Pick<GeneralImageModelRequest,'taskId'|'intentEpoch'|'routing'>,policy:GeneralImageModelRoutingPolicy,ceiling:number):number {
  return Math.max(ceiling, reportedGeneralImageModelCost(raw, request, policy, ceiling) ?? ceiling);
}
