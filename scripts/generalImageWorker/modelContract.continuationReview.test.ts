import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry } from './workingInputRegistry';
import { copyVerifiedContinuationReview, getVerifiedContinuationReview } from './workingInputReview';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelMetadata, modelMetadataText, modelText } from './modelContractTestView';

const policy=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol'),signal=new AbortController().signal;
const service={provider:'openai',model:'test-image',executionRevision:'openai-image-png-v2',maxCostMicrosPerCall:1000};
const pixels=(red:number)=>encodeGeneralImagePixels(3,1,Uint8Array.from([red,20,30,255,40,50,60,255,80,90,100,1]))!;
async function fixture(kind:'accepted-current'|'reviewed-repair',localized=false,goal='Keep useful scene context while correcting the visible seam'){
 const source={id:'source',name:'Source',role:'source' as const,...pixels(10)},parent=pixels(100),child=pixels(120);
 const planner:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal,assets:[source].map(({rgbaBase64:_pixels,...asset})=>asset),journal:[],previews:[],feedback:'planner-only-context',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:true,imageService:service,maxImageCostMicros:10000,requirements:[{id:'req-1',text:'Correct the seam and preserve required source identity',status:'open'}],step:1};
 const registry=new WorkingInputRegistry({taskId:'task',source,mask:null,imageService:service,policy,expiresAt:Date.now()+600000,isCurrent:()=>true});await registry.useContext(planner);
 const parentOutput=(await registry.registerOutput({kind:'python',pixels:parent,input:source,effectiveMask:null},signal))!;
 const review=async(output:typeof parentOutput,candidate:typeof parent):Promise<GeneralImageModelRequest>=>({...planner,role:'critic',routing:{route:'critic',reason:'critic'},requirements:planner.requirements.map(({id,text})=>({id,text})),previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate}});
 const prepared=(await registry.prepareReview(await review(parentOutput,parent),signal))!;expect(prepared).not.toBeNull();
 const actual:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:kind==='accepted-current'?'accept':'revise',summary:'private-old-review-summary',issues:kind==='accepted-current'?[]:['private-old-review-issue'],metRequirementIds:kind==='accepted-current'?['req-1']:[],unmetRequirementIds:kind==='accepted-current'?[]:['req-1']},receipt:{taskId:'task',intentEpoch:0,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}};
 const outcome=registry.settleReviewOutcome(prepared.token,actual,signal),scope={taskId:'task',intentEpoch:0,width:3,height:1,sourceSha256:parentOutput.sourceSha256,protectionMaskSha256:null,serviceContextDigest:parentOutput.serviceContextDigest!,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text})=>({id,text})),scopeDigest:parentOutput.scopeDigest,selectionRevision:1};
 let input:GeneralImageServiceRequest;
 if(kind==='accepted-current'){const activation=(await registry.activate({version:GENERAL_IMAGE_PROTOCOL,...scope,outputId:parentOutput.outputId,acceptedReviewId:outcome.workingAcceptedReview!.acceptedReviewId},signal))!;input={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Correct the seam',source,mask:null,imageService:service,maxCostMicros:1000,workingInput:{activationId:activation.activationId,selectionRevision:1,scopeDigest:parentOutput.scopeDigest,pixels:parent}};}
 else{const receipt=outcome.workingRepairReview!,activation=(await registry.activateRepair({version:GENERAL_IMAGE_PROTOCOL,purpose:'reviewed-repair',...scope,outputId:parentOutput.outputId,reviseReviewId:receipt.reviseReviewId,reviewSequence:receipt.reviewSequence,effectiveMaskSha256:null},signal))!;input={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Correct the seam',source,mask:null,imageService:service,maxCostMicros:1000,repairInput:{purpose:'reviewed-repair',activationId:activation.activationId,selectionRevision:1,scopeDigest:parentOutput.scopeDigest,pixels:parent,footprint:{kind:'task-permission'}}};}
 const consumed=kind==='accepted-current'?await registry.consume(input,signal):await registry.consumeRepair(input,signal);expect(consumed).not.toBeNull();
 const childOutput=(await registry.registerOutput({kind:'image-service',pixels:child,input:consumed!.pixels,inputToken:consumed!.token,effectiveMask:null},signal))!;expect(childOutput).not.toBeNull();
 let request=await review(childOutput,child);
 if(localized){const quality=await createGeneralImageQualityReviewContext({taskId:'task',intentEpoch:0,reviewUnitId:'candidate',sourceSha256:childOutput.sourceSha256,candidateSha256:childOutput.candidatePixelDigest,sourceWidth:3,sourceHeight:1},request.previews,[{viewId:'original-full',previewIndex:0,kind:'individual-full'},{viewId:'result-full',previewIndex:1,kind:'individual-full'}]);expect(quality).not.toBeNull();request={...request,qualityEvidence:quality!};}
 const binding={version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,parentOutputId:parentOutput.outputId,parent},raw={...request,continuationReview:binding},canonical=(await registry.prepareReview(raw,signal))!;expect(canonical).not.toBeNull();
 return{planner,request,raw,canonical:canonical.request,parentOutput,source,parent,child};
}

function comparison(){return{revision:'source-comparison-v2',reviewScope:'individual-item',edgeEvidence:'sufficient',requirements:[{requirementId:'req-1',sourceObservation:'The original source identity remains visible.',candidateObservation:'The result corrects the seam while preserving useful parent context.',result:'met'}],preservation:{sourceLandmarks:['Required source geometry'],candidateDifferences:['The requested setting changes intentionally.'],result:'preserved'}};}
const inspect={proposal:{kind:'inspect',views:[{assetId:GENERAL_IMAGE_CONTINUATION_PARENT_ID,rect:{x:0,y:0,width:1,height:1}}]}};

describe('private parent-aware model contract',()=>{
 it.each(['accepted-current','reviewed-repair'] as const)('keeps actual %s lineage private while projecting neutral parent context',async kind=>{
  const f=await fixture(kind),contract=prepareGeneralImageModelContract(f.canonical),metadata=modelMetadata(contract),context=getVerifiedContinuationReview(f.canonical)!;
  expect(metadata.continuationReview).toMatchObject({assetId:GENERAL_IMAGE_CONTINUATION_PARENT_ID,width:3,height:1,parentPixelDigest:context.parentPixelDigest,contextDigest:context.contextDigest,sourceComparisonBasis:'original-to-result'});expect(contract.previews.map(preview=>JSON.parse(preview.metadata).role)).toEqual(['source','candidate','reference']);expect(contract.previews.at(-1)!.dataUrl).toBe((await createGeneralImagePreview(f.parent,GENERAL_IMAGE_CONTINUATION_PARENT_ID,'reference')).dataUrl);
  expect(context.kind).toBe(kind);expect(metadata.continuationReview).not.toHaveProperty('kind');
  for(const excluded of ['accepted-current','reviewed-repair','private-old-review-summary','private-old-review-issue','planner-only-context',f.parentOutput.outputId,'parentOutputId','acceptedReviewId','reviseReviewId','metRequirementIds','unmetRequirementIds','status'])expect(modelMetadataText(contract)).not.toContain(excluded);
  expect(modelText(contract)).toContain('Judge ORIGINAL source identity and every original obligation independently against RESULT');expect(modelText(contract)).toContain('Do not freeze parent defects');expect(modelText(contract)).toContain('intentionally remove, replace or relocate');expect(modelText(contract)).toContain('neutral, positive and intentional changes are not blocking issues');
 });
 it('uses the same neutral critic guidance and parent metadata shape for both private input dispositions',async()=>{
  const current=await fixture('accepted-current'),repair=await fixture('reviewed-repair'),a=prepareGeneralImageModelContract(current.canonical),b=prepareGeneralImageModelContract(repair.canonical);expect(modelText(a)).toBe(modelText(b));expect(Object.keys(modelMetadata(a).continuationReview)).toEqual(Object.keys(modelMetadata(b).continuationReview));for(const text of [modelText(a),modelText(b),modelMetadataText(a),modelMetadataText(b)]){expect(text).not.toContain('accepted-current');expect(text).not.toContain('reviewed-repair');}expect(modelText(a)).toContain('or infer that any requirement is met from the reference alone');
 });
 it('admits exactly the reserved read-only parent inspect ID only on a verified canonical request',async()=>{
  const f=await fixture('accepted-current'),contract=prepareGeneralImageModelContract(f.canonical);expect(modelMetadata(contract).inspectionAssetIds).toContain(GENERAL_IMAGE_CONTINUATION_PARENT_ID);expect(validateGeneralImageModelProposal(inspect,f.canonical).kind).toBe('inspect');expect(()=>validateGeneralImageModelProposal(inspect,f.request)).toThrow();expect(()=>validateGeneralImageModelProposal(inspect,{...f.canonical,remainingInspections:0})).toThrow();
 });
 it('refuses serialized bindings, reserved preview forgery and cloned context without trusted transfer',async()=>{
  const f=await fixture('reviewed-repair');expect(()=>prepareGeneralImageModelContract(f.raw)).toThrow();expect(()=>prepareGeneralImageModelContract({...f.request,previews:[...f.request.previews,f.canonical.previews.at(-1)!]})).toThrow();expect(()=>prepareGeneralImageModelContract({...f.canonical})).toThrow();
  const copied={...f.canonical};copyVerifiedContinuationReview(f.canonical,copied);expect(modelMetadataText(prepareGeneralImageModelContract(copied))).toBe(modelMetadataText(prepareGeneralImageModelContract(f.canonical)));
  const replaced={...f.canonical,previews:[...f.canonical.previews]};copyVerifiedContinuationReview(f.canonical,replaced);expect(()=>prepareGeneralImageModelContract(replaced)).toThrow();
 });
 it('keeps localized evidence and its schema ORIGINAL-to-RESULT only',async()=>{
  const f=await fixture('accepted-current',true),contract=prepareGeneralImageModelContract(f.canonical),metadata=modelMetadata(contract);expect(metadata.qualityEvidence.views.map((view:{assetId:string})=>view.assetId)).toEqual(['source','candidate']);
  const evidence={version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,viewSetDigest:f.canonical.qualityEvidence!.viewSetDigest,findings:[{requirementId:'req-1',viewIds:['original-full','result-full'],bbox:{x:0,y:0,width:1,height:1},category:'contact',sourceObservation:'The original boundary is visible.',candidateObservation:'The result corrects the boundary.',origin:'inherited',disposition:'nonissue',severity:'none',confidence:'high',suggestedIntervention:'none'}]};
  const proposal={kind:'critique',verdict:'accept',uncertainReason:null,summary:'Checked independently.',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],sourceComparison:{...comparison(),localizedEvidence:evidence}};
  expect(validateGeneralImageModelProposal({proposal},f.canonical)).toMatchObject({verdict:'accept',qualityEvidence:evidence});expect(validateGeneralImageModelProposal({proposal:{...proposal,sourceComparison:{...proposal.sourceComparison,localizedEvidence:{...evidence,findings:[{...evidence.findings[0],viewIds:['original-full',GENERAL_IMAGE_CONTINUATION_PARENT_ID]}]}}}},f.canonical)).toMatchObject({verdict:'accept',qualityEvidence:{findings:[]}});
 });
 it.each([
  ['Remove the obsolete sign from the parent setting while preserving the original object','The obsolete parent sign is intentionally removed.'],
  ['Correct the parent halo while preserving its useful scene context','The inherited parent halo is corrected and useful scene context remains.'],
 ])('permits the actual goal %s without treating parent differences as automatic blockers',async(goal,observation)=>{
  const f=await fixture('reviewed-repair',false,goal),sourceComparison={...comparison(),requirements:[{...comparison().requirements[0],candidateObservation:observation}],preservation:{...comparison().preservation,candidateDifferences:[observation]}};const proposal={kind:'critique',verdict:'accept',uncertainReason:null,summary:'The requested correction is visible.',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],sourceComparison};expect(modelMetadata(prepareGeneralImageModelContract(f.canonical)).goal).toBe(goal);expect(validateGeneralImageModelProposal({proposal},f.canonical)).toMatchObject({verdict:'accept',issues:[],metRequirementIds:['req-1']});
 });
 it('leaves unnegotiated critic metadata and inspection schema free of a parent claim',async()=>{
  const f=await fixture('accepted-current'),contract=prepareGeneralImageModelContract(f.request);expect(modelMetadata(contract)).not.toHaveProperty('continuationReview');expect(modelText(contract)).not.toContain('Node-verified working-parent reference');expect(JSON.stringify(contract.schema)).not.toContain(GENERAL_IMAGE_CONTINUATION_PARENT_ID);
 });
 it('separates protection, identity, mixed boundaries and useful working context in existing planner guidance',async()=>{
  const f=await fixture('reviewed-repair'),contract=prepareGeneralImageModelContract(f.planner);expect(modelText(contract)).toContain('Source-safe exterior is not automatically disposable CURRENT content');expect(modelText(contract)).toContain('mixed source/background boundary pixels');expect(modelText(contract)).toContain('correcting a parent defect is allowed');expect(modelText(contract)).toContain('Without admitted currentRegionInput, SAM and region handles are bound to ORIGINAL, not CURRENT or REPAIR');expect(modelText(contract)).toContain('A contextual parent preview is read-only evidence, not a new Python input');expect(modelMetadata(contract)).not.toHaveProperty('continuationReview');
 });
});

