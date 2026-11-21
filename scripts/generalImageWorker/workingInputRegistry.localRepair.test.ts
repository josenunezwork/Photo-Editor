import type { GeneralImageLocalRepairActivation, GeneralImageLocalRepairActivationRequest } from '@/lib/automation/generalImage/localRepairInputTypes';
import type { GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { getVerifiedContinuationReview, getVerifiedOverlayPlateReview, type OverlayPlateEvidence } from './workingInputReview';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { type GeneralImageRepairActivation, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt, type GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry } from './workingInputRegistry';

const policy=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol');
const service={provider:'openai',model:'test-image',executionRevision:'openai-image-png-v2',maxCostMicrosPerCall:1000};
const signal=new AbortController().signal;
const px=(values:number[]):GeneralImagePixels=>encodeGeneralImagePixels(3,1,new Uint8Array(values))!;
async function fixture(task='task',maskless=false,overlayPlates?: OverlayPlateEvidence) {
  const source:GeneralImageAsset={...px([10,20,30,255,40,50,60,255,80,90,100,1]),id:'source',name:'Source',role:'source'};
  const mask:GeneralImageAsset|null=maskless?null:{...px([255,255,255,255,255,255,255,255,255,255,255,0]),id:'mask',name:'Mask',role:'mask'};
  const footprint=px([255,255,255,255,255,255,255,0,255,255,255,0]);
  const candidate=px([110,20,30,255,40,50,60,255,80,90,100,1]);
  let live=true,epoch=0;
  const registry=new WorkingInputRegistry({taskId:task,source,mask,imageService:service,policy,expiresAt:Date.now()+600000,isCurrent:current=>live&&current===epoch});
  const planner:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Change the two colored parts',assets:[source,...(mask?[mask]:[])].map(({rgbaBase64:_pixels,...info})=>info),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:true,imageService:service,maxImageCostMicros:10000,requirements:[{id:'r1',text:'Change the first part',status:'open'},{id:'r2',text:'Preserve the second part',status:'open'}],step:1};
  await registry.useContext(planner);
  const output=(await registry.registerOutput({kind:'image-service',pixels:candidate,input:source,effectiveMask:footprint,...(overlayPlates ? {overlayPlates} : {})},signal))!;
  const scope=(proof:GeneralImageWorkingOutputProof=output)=>({taskId:task,intentEpoch:epoch,width:3,height:1,sourceSha256:proof.sourceSha256,protectionMaskSha256:proof.protectionMaskSha256,serviceContextDigest:proof.serviceContextDigest!,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text,proof:requirementProof})=>({id,text,...(requirementProof?{proof:requirementProof}:{})}))});
  async function prepare(proof=output,pixels=candidate) { const request:GeneralImageModelRequest={...planner,intentEpoch:epoch,role:'critic',routing:{route:'critic',reason:'critic'},requirements:planner.requirements.map(({id,text})=>({id,text})),previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(pixels,'candidate','candidate')],workingReview:{outputId:proof.outputId,scopeDigest:proof.scopeDigest,candidate:pixels}};return {request,pending:await registry.prepareReview(request,signal)}; }
  const result=(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',patch:Partial<Extract<GeneralImageProposal,{kind:'critique'}>>={}):GeneralImageModelTurnResult=>({proposal:{kind:'critique',verdict,...(verdict==='uncertain'?{uncertainReason:'ambiguous-result' as const}:{}),summary:'The first part needs another adjustment',issues:['Preserve the visible edge'],metRequirementIds:['r2'],unmetRequirementIds:['r1'],...patch},receipt:{taskId:task,intentEpoch:epoch,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}});
  async function review(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',proof=output,pixels=candidate) { const prepared=await prepare(proof,pixels);expect(prepared.pending).not.toBeNull();return {prepared,...registry.settleReviewOutcome(prepared.pending!.token,result(verdict),signal)}; }
  const activationRequest=(review:GeneralImageRepairReviewReceipt,revision=1):GeneralImageRepairActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'reviewed-repair',...scope(),outputId:review.outputId,reviseReviewId:review.reviseReviewId,reviewSequence:review.reviewSequence,selectionRevision:revision,scopeDigest:review.scopeDigest,effectiveMaskSha256:review.effectiveMaskSha256});
  const imageRequest=(activation:GeneralImageRepairActivation,pixels=candidate,retained:GeneralImageRepairServiceInput['footprint']={kind:'retained-mask',pixels:footprint}):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:epoch,prompt:'Repair the first part',source,mask,maxCostMicros:1000,imageService:service,repairInput:{purpose:'reviewed-repair',activationId:activation.activationId,selectionRevision:activation.selectionRevision,scopeDigest:activation.scopeDigest,pixels,footprint:retained}});
  const currentRequest=(accepted:GeneralImageWorkingAcceptedReview,proof=output,revision=1)=>({version:GENERAL_IMAGE_PROTOCOL,...scope(proof),outputId:accepted.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision:revision,scopeDigest:accepted.scopeDigest});
  return {registry,source,mask,footprint,candidate,planner,output,scope,prepare,result,review,activationRequest,imageRequest,currentRequest,stop:()=>{live=false;},advance:()=>{epoch+=1;}};
}

const localActivation=(f:Awaited<ReturnType<typeof fixture>>,review:GeneralImageRepairReviewReceipt,revision=1):GeneralImageLocalRepairActivationRequest=>({...f.activationRequest(review,revision),purpose:'reviewed-local-integration'});
const localRequest=(f:Awaited<ReturnType<typeof fixture>>,activation:GeneralImageLocalRepairActivation,parent:NonNullable<GeneralImageExperimentRequest['localRepairInput']>['parent']={kind:'original'}):GeneralImageExperimentRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source,...(f.mask?[f.mask]:[])],localRepairInput:{purpose:'reviewed-local-integration',activationId:activation.activationId,selectionRevision:activation.selectionRevision,scopeDigest:activation.scopeDigest,pixels:f.candidate,footprint:{kind:'retained-mask',pixels:f.footprint},parent}});

describe('private reviewed local integration lineage',()=>{
  it('binds original as actual baseline, distinct proposal, inherited footprint and one private Python token',async()=>{
    const plateRects = [{ x: 0, y: 0, width: 1, height: 1 }];
    const flatPanelRects = [{ x: 1, y: 0, width: 2, height: 1 }];
    const f=await fixture('task', false, { platesRecovered: 1, restoreApplied: true, hasDropShadow: false, plateRects, flatPanelRects }),review=(await f.review()).workingRepairReview!;
    const activation=(await f.registry.activateLocalRepair(localActivation(f,review),signal))!;
    const results=await Promise.all([f.registry.consumeLocalRepair(localRequest(f,activation),signal),f.registry.consumeLocalRepair(localRequest(f,activation),signal)]);
    expect(results.filter(Boolean)).toHaveLength(1);const consumed=results.find(Boolean)!;
    expect(consumed.pixels).toEqual({width:f.source.width,height:f.source.height,rgbaBase64:f.source.rgbaBase64});expect(consumed.proposal).toEqual(f.candidate);expect(consumed.effectiveMask).toEqual(f.footprint);
    const final=px([120,20,30,255,40,50,60,255,80,90,100,1]);
    expect(await f.registry.registerOutput({kind:'python',pixels:final,input:consumed.pixels,inputToken:{...consumed.token},effectiveMask:consumed.effectiveMask},signal)).toBeNull();
    const output=(await f.registry.registerOutput({kind:'python',pixels:final,input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal))!;
    expect(f.registry.outputLineage(output)).toMatchObject({purpose:'reviewed-local-integration',parentOutputId:null,inputPixelDigest:f.output.sourceSha256,integrationOutputId:f.output.outputId,integrationPixelDigest:f.output.candidatePixelDigest,effectiveMaskSha256:f.output.effectiveMaskSha256});
    expect(await f.registry.registerOutput({kind:'python',pixels:final,input:consumed.pixels,inputToken:consumed.token,effectiveMask:consumed.effectiveMask},signal)).toBeNull();
    const base=await f.prepare(output,final);expect(base.pending).toBeNull();
    const request={...base.request,routing:{route:'expert-critic' as const,reason:'generative-review' as const},continuationReview:{version:'general-image-continuation-review-v1' as const,parentOutputId:'source',parent:{width:f.source.width,height:f.source.height,rgbaBase64:f.source.rgbaBase64}}};
    const canonical=await f.registry.prepareReview(request,signal);expect(canonical).not.toBeNull();expect(getVerifiedContinuationReview(canonical!.request)?.kind).toBe('reviewed-local-integration');
    expect(getVerifiedOverlayPlateReview(canonical!.request)).toMatchObject({ outputId: output.outputId, plateRects, flatPanelRects });
    const actual=f.result();const childReview=f.registry.settleReviewOutcome(canonical!.token,{...actual,receipt:{...actual.receipt,route:'expert-critic',model:policy['expert-critic'].model,reservedMicros:policy['expert-critic'].maxCostMicrosPerCall}},signal).workingRepairReview!;expect(childReview).not.toBeNull();
    const next=await f.registry.activateLocalRepair({...localActivation(f,childReview,2),...f.scope(output)},signal);expect(next).not.toBeNull();
    const descendant=localRequest(f,next!);expect(await f.registry.consumeLocalRepair({...descendant,localRepairInput:{...descendant.localRepairInput!,pixels:final}},signal)).not.toBeNull();
  });
  it('admits source-rooted Python outputs as local repair parents while rejecting forged parent kind, bytes, support and stale disposition',async()=>{
    const f=await fixture();const python=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.footprint},signal))!;
    const pythonRevise=(await f.review('revise',python)).workingRepairReview!;
    const pythonActivation=await f.registry.activateLocalRepair({...localActivation(f,pythonRevise,1),...f.scope(python)},signal);
    expect(pythonActivation).not.toBeNull();
    const pythonConsumed=await f.registry.consumeLocalRepair(localRequest(f,pythonActivation!),signal);
    expect(pythonConsumed).not.toBeNull();
    expect(pythonConsumed!.pixels).toEqual({width:f.source.width,height:f.source.height,rgbaBase64:f.source.rgbaBase64});
    expect(pythonConsumed!.proposal).toEqual(f.candidate);
    f.registry.discardInput(pythonConsumed!.token);
    const review=(await f.review()).workingRepairReview!,activation=(await f.registry.activateLocalRepair(localActivation(f,review,2),signal))!;
    const request=localRequest(f,activation);
    expect(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput!,parent:{kind:'registered-parent',outputId:f.output.outputId,pixels:f.candidate}}},signal)).toBeNull();
    expect(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput!,pixels:px([111,20,30,255,40,50,60,255,80,90,100,1])}},signal)).toBeNull();
    expect(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput!,footprint:{kind:'task-permission'}}},signal)).toBeNull();
    const pending=await f.prepare();f.registry.abandonReview(pending.pending!.token);
    expect(await f.registry.consumeLocalRepair(request,signal)).toBeNull();expect(await f.registry.activateLocalRepair(localActivation(f,review,3),signal)).toBeNull();
  });
  it('uses exact registered consumed parent while preserving its older context outside proposal support',async()=>{
    const f=await fixture(),parent=px([10,20,30,255,140,50,60,255,80,90,100,1]);
    const po=(await f.registry.registerOutput({kind:'python',pixels:parent,input:f.source,effectiveMask:f.mask},signal))!;
    const accepted=(await f.review('accept',po,parent)).workingAcceptedReview!,active=(await f.registry.activate(f.currentRequest(accepted,po),signal))!;
    const consumed=(await f.registry.consume({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Edit first',source:f.source,mask:f.mask,maxCostMicros:1000,imageService:service,workingInput:{activationId:active.activationId,selectionRevision:active.selectionRevision,scopeDigest:po.scopeDigest,pixels:parent}},signal))!;
    const proposal=px([110,20,30,255,140,50,60,255,80,90,100,1]);const output=(await f.registry.registerOutput({kind:'image-service',pixels:proposal,input:parent,inputToken:consumed.token,effectiveMask:f.footprint},signal))!;
    const reviewed=(await f.review('revise',output,proposal)).workingRepairReview!,activation=(await f.registry.activateLocalRepair({...localActivation(f,reviewed),...f.scope(output)},signal))!;
    const request={...localRequest(f,activation),localRepairInput:{...localRequest(f,activation).localRepairInput!,pixels:proposal,parent:{kind:'registered-parent' as const,outputId:po.outputId,pixels:parent}}};
    expect(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput,parent:{kind:'original'}}},signal)).toBeNull();
    expect(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput,parent:{kind:'registered-parent',outputId:po.outputId,pixels:f.source}}},signal)).toBeNull();
    const pair=(await f.registry.consumeLocalRepair(request,signal))!;expect(pair.pixels).toEqual(parent);expect(pair.effectiveMask).toEqual(f.footprint);
    const erased=px([120,20,30,255,40,50,60,255,80,90,100,1]);expect(await f.registry.registerOutput({kind:'python',pixels:erased,input:pair.pixels,inputToken:pair.token,effectiveMask:pair.effectiveMask},signal)).toBeNull();f.registry.discardInput(pair.token);
    const next=(await f.registry.activateLocalRepair({...localActivation(f,reviewed,2),...f.scope(output)},signal))!;
    const exact=(await f.registry.consumeLocalRepair({...request,localRepairInput:{...request.localRepairInput,activationId:next.activationId,selectionRevision:2}},signal))!;
    const final=px([120,20,30,255,140,50,60,255,80,90,100,1]);const child=(await f.registry.registerOutput({kind:'python',pixels:final,input:exact.pixels,inputToken:exact.token,effectiveMask:exact.effectiveMask},signal))!;
    expect(f.registry.outputLineage(child)).toMatchObject({parentOutputId:po.outputId,integrationOutputId:output.outputId,effectiveMaskSha256:output.effectiveMaskSha256});
    const pending=await f.prepare(child,final);const critic={...pending.request,routing:{route:'expert-critic' as const,reason:'generative-review' as const},continuationReview:{version:'general-image-continuation-review-v1' as const,parentOutputId:po.outputId,parent}};
    expect(await f.registry.prepareReview(critic,signal)).not.toBeNull();
  });
  it('refuses alpha drift, Stop during hashing, expired grants and disposed tokens',async()=>{
    const f=await fixture(),review=(await f.review()).workingRepairReview!,activation=(await f.registry.activateLocalRepair(localActivation(f,review),signal))!;
    const pending=f.registry.consumeLocalRepair(localRequest(f,activation),signal);f.stop();expect(await pending).toBeNull();
    const live=await fixture(),r=(await live.review()).workingRepairReview!,a=(await live.registry.activateLocalRepair(localActivation(live,r),signal))!,input=(await live.registry.consumeLocalRepair(localRequest(live,a),signal))!;
    expect(await live.registry.registerOutput({kind:'python',pixels:px([120,20,30,254,40,50,60,255,80,90,100,1]),input:input.pixels,inputToken:input.token,effectiveMask:input.effectiveMask},signal)).toBeNull();live.registry.discardInput(input.token);
    expect(await live.registry.registerOutput({kind:'python',pixels:live.candidate,input:input.pixels,inputToken:input.token,effectiveMask:input.effectiveMask},signal)).toBeNull();
    vi.useFakeTimers();try{const x=await fixture(),rr=(await x.review()).workingRepairReview!,aa=(await x.registry.activateLocalRepair(localActivation(x,rr),signal))!;vi.setSystemTime(Date.now()+600001);expect(await x.registry.consumeLocalRepair(localRequest(x,aa),signal)).toBeNull();}finally{vi.useRealTimers();}
  });
});
