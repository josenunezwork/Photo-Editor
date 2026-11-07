import { describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivation, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt, type GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { prepareGeneralImageModelContract } from './modelContract';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry, getWorkingImageExecutionIdentity } from './workingInputRegistry';

const policy=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol');
const service={provider:'openai',model:'test-image',executionRevision:'openai-image-png-v2',maxCostMicrosPerCall:1000};
const signal=new AbortController().signal;
const px=(values:number[]):GeneralImagePixels=>encodeGeneralImagePixels(3,1,new Uint8Array(values))!;
async function fixture(task='task',maskless=false) {
  const source:GeneralImageAsset={...px([10,20,30,255,40,50,60,255,80,90,100,1]),id:'source',name:'Source',role:'source'};
  const mask:GeneralImageAsset|null=maskless?null:{...px([255,255,255,255,255,255,255,255,255,255,255,0]),id:'mask',name:'Mask',role:'mask'};
  const footprint=px([255,255,255,255,255,255,255,0,255,255,255,0]);
  const candidate=px([110,20,30,255,40,50,60,255,80,90,100,1]);
  let live=true,epoch=0;
  const registry=new WorkingInputRegistry({taskId:task,source,mask,imageService:service,policy,expiresAt:Date.now()+600000,isCurrent:current=>live&&current===epoch});
  const planner:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Change the two colored parts',assets:[source,...(mask?[mask]:[])].map(({rgbaBase64:_pixels,...info})=>info),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:true,imageService:service,maxImageCostMicros:10000,requirements:[{id:'r1',text:'Change the first part',status:'open'},{id:'r2',text:'Preserve the second part',status:'open'}],step:1};
  await registry.useContext(planner);
  const output=(await registry.registerOutput({kind:'python',pixels:candidate,input:source,effectiveMask:footprint},signal))!;
  const scope=(proof:GeneralImageWorkingOutputProof=output)=>({taskId:task,intentEpoch:epoch,width:3,height:1,sourceSha256:proof.sourceSha256,protectionMaskSha256:proof.protectionMaskSha256,serviceContextDigest:proof.serviceContextDigest!,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text,proof:requirementProof})=>({id,text,...(requirementProof?{proof:requirementProof}:{})}))});
  async function prepare(proof=output,pixels=candidate) { const request:GeneralImageModelRequest={...planner,intentEpoch:epoch,role:'critic',routing:{route:'critic',reason:'critic'},requirements:planner.requirements.map(({id,text})=>({id,text})),previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(pixels,'candidate','candidate')],workingReview:{outputId:proof.outputId,scopeDigest:proof.scopeDigest,candidate:pixels}};return {request,pending:await registry.prepareReview(request,signal)}; }
  const result=(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',patch:Partial<Extract<GeneralImageProposal,{kind:'critique'}>>={}):GeneralImageModelTurnResult=>({proposal:{kind:'critique',verdict,...(verdict==='uncertain'?{uncertainReason:'ambiguous-result' as const}:{}),summary:'The first part needs another adjustment',issues:['Preserve the visible edge'],metRequirementIds:['r2'],unmetRequirementIds:['r1'],...patch},receipt:{taskId:task,intentEpoch:epoch,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}});
  async function review(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',proof=output,pixels=candidate) { const prepared=await prepare(proof,pixels);expect(prepared.pending).not.toBeNull();return {prepared,...registry.settleReviewOutcome(prepared.pending!.token,result(verdict),signal)}; }
  const activationRequest=(review:GeneralImageRepairReviewReceipt,revision=1):GeneralImageRepairActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'reviewed-repair',...scope(),outputId:review.outputId,reviseReviewId:review.reviseReviewId,reviewSequence:review.reviewSequence,selectionRevision:revision,scopeDigest:review.scopeDigest,effectiveMaskSha256:review.effectiveMaskSha256});
  const imageRequest=(activation:GeneralImageRepairActivation,pixels=candidate,retained:GeneralImageRepairServiceInput['footprint']={kind:'retained-mask',pixels:footprint}):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:epoch,prompt:'Repair the first part',source,mask,maxCostMicros:1000,imageService:service,repairInput:{purpose:'reviewed-repair',activationId:activation.activationId,selectionRevision:activation.selectionRevision,scopeDigest:activation.scopeDigest,pixels,footprint:retained}});
  const currentRequest=(accepted:GeneralImageWorkingAcceptedReview,proof=output,revision=1)=>({version:GENERAL_IMAGE_PROTOCOL,...scope(proof),outputId:accepted.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision:revision,scopeDigest:accepted.scopeDigest});
  return {registry,source,mask,footprint,candidate,planner,output,scope,prepare,result,review,activationRequest,imageRequest,currentRequest,stop:()=>{live=false;},advance:()=>{epoch+=1;}};
}

describe('private canonical REVISE repair input',()=>{
  it('issues actual REVISE separately and consumes exact parent pixels/footprint once',async()=>{
    const f=await fixture();const reviewed=await f.review();expect(reviewed.workingAcceptedReview).toBeNull();const receipt=reviewed.workingRepairReview!;expect(receipt).toMatchObject({verdict:'revise',outputId:f.output.outputId,summary:'The first part needs another adjustment',issues:['Preserve the visible edge']});
    const activation=(await f.registry.activateRepair(f.activationRequest(receipt),signal))!;expect(activation).not.toBeNull();expect('acceptedReviewId' in activation).toBe(false);
    const request=f.imageRequest(activation);const calls=await Promise.all([f.registry.consumeRepair(request,signal),f.registry.consumeRepair(request,signal)]);const consumed=calls.find(Boolean)!;expect(calls.filter(Boolean)).toHaveLength(1);expect(consumed.pixels).toEqual(f.candidate);expect(consumed.effectiveMask).toEqual(f.footprint);
    const witness=f.registry.referenceImageExecution(consumed.token)!;expect(witness).not.toBeNull();expect(getWorkingImageExecutionIdentity(witness)).toMatchObject({purpose:'reviewed-repair',outputId:f.output.outputId,serviceContextDigest:f.output.serviceContextDigest,reviewId:receipt.reviseReviewId});
    expect(f.registry.referenceImageExecution({...consumed.token})).toBeNull();
    const childPixels=px([120,20,30,255,40,50,60,255,80,90,100,1]);const child=await f.registry.registerOutput({kind:'image-service',pixels:childPixels,input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal);expect(child).not.toBeNull();expect(getWorkingImageExecutionIdentity(witness)).toBeNull();expect(f.registry.outputLineage(child!)).toMatchObject({purpose:'reviewed-repair',parentOutputId:f.output.outputId,acceptedReviewId:null,reviseReviewId:receipt.reviseReviewId,reviewSequence:receipt.reviewSequence,effectiveMaskSha256:f.output.effectiveMaskSha256});
    expect(await f.registry.registerOutput({kind:'image-service',pixels:childPixels,input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal)).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(receipt),signal)).toBeNull();
  });
  it('refuses unreviewed, ACCEPT, REJECT, UNCERTAIN, incomplete coverage and forged canonical evidence',async()=>{
    for(const verdict of ['accept','reject','uncertain'] as const){const f=await fixture();expect((await f.review(verdict)).workingRepairReview).toBeNull();}
    const f=await fixture();const bad=(await f.prepare()).pending!;expect(f.registry.settleReviewOutcome(bad.token,f.result('revise',{metRequirementIds:[],unmetRequirementIds:['r1']}),signal).workingRepairReview).toBeNull();
    const prepared=await f.prepare();expect(f.registry.settleReviewOutcome({...prepared.pending!.token},f.result(),signal).workingRepairReview).toBeNull();
    const unrelated={...prepared.request,previews:[prepared.request.previews[0]!,await createGeneralImagePreview(f.source,'candidate','candidate')]};expect(await f.registry.prepareReview(unrelated,signal)).toBeNull();
    const receipt=(await f.review()).workingRepairReview!;expect(await f.registry.activateRepair({...f.activationRequest(receipt),outputId:'unregistered'},signal)).toBeNull();expect(await f.registry.activateRepair({...f.activationRequest(receipt),reviseReviewId:'forged'},signal)).toBeNull();
  });
  it('invalidates stale REVISE immediately on pending, abandoned, invalid or newer disposition',async()=>{
    for(const verdict of ['accept','reject','uncertain'] as const){const f=await fixture();const first=(await f.review()).workingRepairReview!;const activation=(await f.registry.activateRepair(f.activationRequest(first),signal))!;const next=await f.prepare();expect(await f.registry.consumeRepair(f.imageRequest(activation),signal)).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(first,2),signal)).toBeNull();f.registry.settleReviewOutcome(next.pending!.token,f.result(verdict),signal);expect(await f.registry.activateRepair(f.activationRequest(first,2),signal)).toBeNull();}
    const f=await fixture();const first=(await f.review()).workingRepairReview!;const abandoned=await f.prepare();f.registry.abandonReview(abandoned.pending!.token);expect(await f.registry.activateRepair(f.activationRequest(first),signal)).toBeNull();expect(f.registry.settleReviewOutcome(abandoned.pending!.token,f.result(),signal).workingRepairReview).toBeNull();
    const invalid=await f.prepare();expect(f.registry.settleReviewOutcome(invalid.pending!.token,{...f.result(),receipt:{...f.result().receipt,usage:null}},signal).workingRepairReview).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(first),signal)).toBeNull();
  });
  it('rejects older out-of-order settlement without invalidating a newer actual REVISE',async()=>{
    const f=await fixture();const older=await f.prepare();const newer=await f.prepare();const latest=f.registry.settleReviewOutcome(newer.pending!.token,f.result(),signal).workingRepairReview!;expect(latest).not.toBeNull();expect(f.registry.settleReviewOutcome(older.pending!.token,f.result(),signal).workingRepairReview).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(latest),signal)).not.toBeNull();
  });
  it('isolates another output review and keeps accepted CURRENT eligibility while unused capabilities revoke',async()=>{
    const f=await fixture();const accepted=(await f.review('accept')).workingAcceptedReview!;const current=(await f.registry.activate(f.currentRequest(accepted),signal))!;
    const other=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.footprint},signal))!;const repair=(await f.review('revise',other)).workingRepairReview!;const activation=(await f.registry.activateRepair({...f.activationRequest(repair),...f.scope(other)},signal))!;expect(activation).not.toBeNull();
    expect(await f.registry.consume({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source:f.source,mask:f.mask,maxCostMicros:1000,imageService:service,workingInput:{activationId:current.activationId,selectionRevision:current.selectionRevision,scopeDigest:current.scopeDigest,pixels:f.candidate}},signal)).toBeNull();
    await f.review('reject');expect(await f.registry.consumeRepair(f.imageRequest(activation),signal)).not.toBeNull();
    const restored=await f.registry.activate(f.currentRequest(accepted,f.output,2),signal);expect(restored).not.toBeNull();
    const nextRepair=(await f.registry.activateRepair({...f.activationRequest(repair,2),...f.scope(other)},signal))!;expect(nextRepair).not.toBeNull();expect(await f.registry.activate(f.currentRequest(accepted,f.output,3),signal)).not.toBeNull();expect(await f.registry.consumeRepair(f.imageRequest(nextRepair),signal)).toBeNull();
  });
  it('requires exact inherited support and refuses widening, missing masks and permission escape',async()=>{
    const f=await fixture();const receipt=(await f.review()).workingRepairReview!;const activation=(await f.registry.activateRepair(f.activationRequest(receipt),signal))!;
    expect(await f.registry.consumeRepair(f.imageRequest(activation,f.candidate,{kind:'task-permission'}),signal)).toBeNull();expect(await f.registry.consumeRepair(f.imageRequest(activation,f.candidate,{kind:'retained-mask',pixels:f.mask!}),signal)).toBeNull();expect(await f.registry.consumeRepair(f.imageRequest(activation,f.source),signal)).toBeNull();
    const consumed=(await f.registry.consumeRepair(f.imageRequest(activation),signal))!;const child=px([120,20,30,255,40,50,60,255,80,90,100,1]);expect(await f.registry.registerOutput({kind:'image-service',pixels:child,input:consumed.pixels,inputToken:consumed.token,effectiveMask:f.mask},signal)).toBeNull();
    const badParent=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:px([255,255,255,255,255,255,255,0,255,255,255,255])},signal))!;const badReview=(await f.review('revise',badParent)).workingRepairReview!;const badActivation=(await f.registry.activateRepair({...f.activationRequest(badReview,2),...f.scope(badParent)},signal))!;expect(await f.registry.consumeRepair(f.imageRequest(badActivation,f.candidate,{kind:'retained-mask',pixels:px([255,255,255,255,255,255,255,0,255,255,255,255])}),signal)).toBeNull();
  });
  it('permits task permission only when its exact private parent mask matches original authority',async()=>{
    const f=await fixture();const parent=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.mask},signal))!;const review=(await f.review('revise',parent)).workingRepairReview!;const activation=(await f.registry.activateRepair({...f.activationRequest(review),...f.scope(parent)},signal))!;expect(await f.registry.consumeRepair(f.imageRequest(activation,f.candidate,{kind:'task-permission'}),signal)).toMatchObject({effectiveMask:{rgbaBase64:f.mask!.rgbaBase64}});
  });
  it('pins consumed repair lineage across later selection and revokes on intent, expiry or Stop awaits',async()=>{
    const f=await fixture();const receipt=(await f.review()).workingRepairReview!;const activation=(await f.registry.activateRepair(f.activationRequest(receipt),signal))!;const consumed=(await f.registry.consumeRepair(f.imageRequest(activation),signal))!;
    const other=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.mask},signal))!;const accepted=(await f.review('accept',other)).workingAcceptedReview!;await f.registry.activate(f.currentRequest(accepted,other,1),signal);
    const child=await f.registry.registerOutput({kind:'image-service',pixels:px([120,20,30,255,40,50,60,255,80,90,100,1]),input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal);expect(f.registry.outputLineage(child!)?.reviseReviewId).toBe(receipt.reviseReviewId);
    const stop=await fixture();const sr=(await stop.review()).workingRepairReview!;const pending=stop.registry.activateRepair(stop.activationRequest(sr),signal);stop.stop();expect(await pending).toBeNull();
    const next=await fixture();const nr=(await next.review()).workingRepairReview!;const na=(await next.registry.activateRepair(next.activationRequest(nr),signal))!;const consuming=next.registry.consumeRepair(next.imageRequest(na),signal);next.stop();expect(await consuming).toBeNull();
    f.advance();await f.registry.useContext({...f.planner,intentEpoch:1});expect(await f.registry.activateRepair(f.activationRequest(receipt,2),signal)).toBeNull();
  });
  it('blocks older repair after bad preparation without consuming successful canonical review capacity',async()=>{
    const f=await fixture();const initial=(await f.review()).workingRepairReview!;const prepared=await f.prepare();f.registry.abandonReview(prepared.pending!.token);
    const wrong={...prepared.request,previews:[prepared.request.previews[0]!,await createGeneralImagePreview(f.source,'candidate','candidate')]};expect(await f.registry.prepareReview(wrong,signal)).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(initial),signal)).toBeNull();
    const next=(await f.review()).workingRepairReview!;expect(next.reviewSequence).toBeGreaterThan(initial.reviewSequence+1);
    const capacity=await fixture();const base=await capacity.prepare();capacity.registry.abandonReview(base.pending!.token);
    for(let index=0;index<3;index+=1)expect(await capacity.registry.prepareReview({...base.request,previews:[base.request.previews[0]!,await createGeneralImagePreview(capacity.source,'candidate','candidate')]},signal)).toBeNull();
    for(let index=1;index<24;index+=1){const valid=await capacity.prepare();expect(valid.pending).not.toBeNull();capacity.registry.abandonReview(valid.pending!.token);}
    expect((await capacity.prepare()).pending).toBeNull();
  });
  it('permits explicit null task permission and rejects serialized history on a new registry',async()=>{
    const f=await fixture('task',true);const parent=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:null},signal))!;const receipt=(await f.review('revise',parent)).workingRepairReview!;expect(receipt.effectiveMaskSha256).toBeNull();expect(parent.protectionMaskSha256).toBeNull();
    const activation=(await f.registry.activateRepair({...f.activationRequest(receipt),...f.scope(parent)},signal))!;expect(await f.registry.consumeRepair(f.imageRequest(activation,f.candidate,{kind:'task-permission'}),signal)).toMatchObject({effectiveMask:null});
    const fresh=await fixture('task',true);expect(await fresh.registry.activateRepair({...fresh.activationRequest(receipt),...fresh.scope(parent)},signal)).toBeNull();
  });
  it('keeps local REPAIR negotiation out of canonical provider instructions, metadata and previews',async()=>{
    const f=await fixture();const prepared=await f.prepare();const base=prepareGeneralImageModelContract(prepared.pending!.request);const flagged=prepareGeneralImageModelContract({...prepared.pending!.request,repairReviewVersion:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA} as GeneralImageModelRequest);expect(flagged).toEqual(base);f.registry.abandonReview(prepared.pending!.token);
  });

  it('preserves earlier parent edits outside the inherited repair footprint instead of restoring ORIGINAL',async()=>{
    const f=await fixture();const a=px([10,20,30,255,140,50,60,255,80,90,100,1]);const ao=(await f.registry.registerOutput({kind:'python',pixels:a,input:f.source,effectiveMask:f.mask},signal))!;const accepted=(await f.review('accept',ao,a)).workingAcceptedReview!;const selected=(await f.registry.activate(f.currentRequest(accepted,ao,1),signal))!;
    const current=(await f.registry.consume({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Edit first part',source:f.source,mask:f.mask,maxCostMicros:1000,imageService:service,workingInput:{activationId:selected.activationId,selectionRevision:1,scopeDigest:ao.scopeDigest,pixels:a}},signal))!;
    const b=px([110,20,30,255,140,50,60,255,80,90,100,1]);const bo=(await f.registry.registerOutput({kind:'image-service',pixels:b,input:current.pixels,inputToken:current.token,effectiveMask:f.footprint},signal))!;const review=(await f.review('revise',bo,b)).workingRepairReview!;const activation=(await f.registry.activateRepair({...f.activationRequest(review),...f.scope(bo)},signal))!;const consumed=(await f.registry.consumeRepair(f.imageRequest(activation,b),signal))!;
    const restored=px([120,20,30,255,40,50,60,255,80,90,100,1]);expect(await f.registry.registerOutput({kind:'image-service',pixels:restored,input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal)).toBeNull();f.registry.discardInput(consumed.token);
    const next=(await f.registry.activateRepair({...f.activationRequest(review,2),...f.scope(bo)},signal))!;const exact=(await f.registry.consumeRepair(f.imageRequest(next,b),signal))!;const kept=px([120,20,30,255,140,50,60,255,80,90,100,1]);expect(await f.registry.registerOutput({kind:'image-service',pixels:kept,input:exact.pixels,inputToken:exact.token,effectiveMask:exact.effectiveMask},signal)).not.toBeNull();
  });
  it('expires repair activation under the original task deadline without issuing a replacement capability',async()=>{
    vi.useFakeTimers();try {const f=await fixture();const receipt=(await f.review()).workingRepairReview!;const activation=(await f.registry.activateRepair(f.activationRequest(receipt),signal))!;vi.setSystemTime(Date.now()+600001);expect(await f.registry.consumeRepair(f.imageRequest(activation),signal)).toBeNull();expect(await f.registry.activateRepair(f.activationRequest(receipt,2),signal)).toBeNull();} finally {vi.useRealTimers();}
  });

});
