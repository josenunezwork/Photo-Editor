import { expect, it } from 'vitest';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantsRevokeResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { generalImageVariantsRevokeRelease } from './generalImageVariants';

const batch = {identity:{taskId:'task',intentEpoch:0,requestId:'request'},count:1,ceiling:100};
const usage = {textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1};
function acknowledgment(chargedMicros: number, actual = true) {
 return {version:GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,...batch.identity,revoked:true,drained:true,generationAdmitted:true,drainedAt:20,imageReceipts:[{taskId:'task',intentEpoch:0,batchId:'batch',variantId:'variant',ordinal:0,reservedMicros:100,retainedMicros:chargedMicros,dispatch:'sent',dispatchedAt:10,settledAt:20,...(actual?{actual:{costStatus:'actual',reservedMicros:100,chargedMicros,usage:{...usage}}}:{})}]};
}
it('requires usage-bearing actual receipts to change a dispatched reservation on revocation',()=>{
 expect(parseGeneralImageImageVariantsRevokeResult(acknowledgment(40,false))).toBeNull();
 expect(parseGeneralImageImageVariantsRevokeResult(acknowledgment(120,false))).toBeNull();
 expect(parseGeneralImageImageVariantsRevokeResult(acknowledgment(100,false))).not.toBeNull();
 const value=acknowledgment(40);value.imageReceipts[0]!.actual!.usage.cachedImageInputTokens=2;
 expect(parseGeneralImageImageVariantsRevokeResult(value)).toBeNull();
});
it.each([40,120])('reconciles %i actual microdollars after the batch drains, without freeing a dispatched call slot',charged=>{
 const value=acknowledgment(charged);
 expect(generalImageVariantsRevokeRelease(batch,value)).toMatchObject({admitted:true,assignmentMicros:100-charged,ceilingMicros:100-charged,calls:0,actualReceipts:[{chargedMicros:charged,reservedMicros:100,costStatus:'actual',usage}]});
 const substituted=structuredClone(value);substituted.imageReceipts[0]!.actual!.reservedMicros=99;
 expect(generalImageVariantsRevokeRelease(batch,substituted)).toBeNull();
});
