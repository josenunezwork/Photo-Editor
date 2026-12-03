import {describe,expect,it} from 'vitest';
import {parseGeneralImageModelReceipt} from '@/lib/automation/generalImage/modelRouting';
import {GeneralImageModelTurnError} from '@/lib/automation/generalImage/errors';
import type {GeneralImageModelRoutingPolicy} from '@/lib/automation/generalImage/types';
import {observedGeneralImageModelCost, reportedGeneralImageModelCost} from './modelObservedCost';
const policy:GeneralImageModelRoutingPolicy={policyId:'a'.repeat(64),plannerProvider:'gemini',plannerAdapterRevision:'gemini-generate-content-v1',routine:{model:'routine',maxCostMicrosPerCall:50},repair:{model:'repair',maxCostMicrosPerCall:50},critic:{model:'critic',maxCostMicrosPerCall:50},'expert-critic':{model:'expert',maxCostMicrosPerCall:50},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const request={taskId:'task',intentEpoch:0,routing:{route:'routine' as const,reason:'routine' as const}};
const receipt={taskId:'task',intentEpoch:0,policyId:policy.policyId,route:'routine' as const,model:'routine',reservedMicros:50,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};
describe('model accounting after execution token refusal',()=>{
 it('retains settled amounts and over-ceiling costs beside recovered diagnostics', () => {
  const proposalDiagnostics = [{ path: 'proposal.reframe.expand', reason: 'incompatible-fields' }];
  const value = { ...receipt, proposalDiagnostics };
  expect(reportedGeneralImageModelCost(value, request, policy, 50)).toBe(75);
  expect(observedGeneralImageModelCost(value, request, policy, 50)).toBe(75);
  expect(reportedGeneralImageModelCost({ ...value, usage: { ...value.usage, estimatedCostMicros: 0 } }, request, policy, 50)).toBe(0);
  expect(reportedGeneralImageModelCost({ ...value, proposalDiagnostics: [{ path: 'proposal.secretKey', reason: 'invalid-value' }] }, request, policy, 50)).toBeNull();
 });
 it.each([{inputTokens:64001,outputTokens:10},{inputTokens:10,outputTokens:8193}])('retains full observed cost for over-limit usage %j',tokens=>{const value={...receipt,usage:{...receipt.usage,...tokens}};expect(parseGeneralImageModelReceipt(value)).toBeNull();expect(observedGeneralImageModelCost(value,request,policy,50)).toBe(75);const error=new GeneralImageModelTurnError('provider-refused',value);expect(observedGeneralImageModelCost(error.receipt,request,policy,50)).toBe(75);});
 it('retains safe known amounts beyond ordinary receipt bounds without clamping',()=>{expect(observedGeneralImageModelCost({...receipt,usage:{...receipt.usage,inputTokens:100000000,estimatedCostMicros:100000001}},request,policy,50)).toBe(100000001);});
 it('keeps the full conservative ceiling for foreign identity or invalid accounting',()=>{for(const value of [{...receipt,taskId:'foreign'},{...receipt,intentEpoch:1},{...receipt,policyId:'b'.repeat(64)},{...receipt,route:'critic'},{...receipt,model:'other'},{...receipt,reservedMicros:49},{...receipt,usage:{...receipt.usage,inputTokens:-1}},{...receipt,usage:{...receipt.usage,estimatedCostMicros:NaN}},{...receipt,usage:{...receipt.usage,cachedInputTokens:11}},{...receipt,usage:{...receipt.usage,estimatedCostMicros:Number.MAX_SAFE_INTEGER+1}}])expect(observedGeneralImageModelCost(value,request,policy,50)).toBe(50);});
});
