import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { GeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry, getWorkingInputAcceptedRasterIdentity, type WorkingInputAcceptedRasterWitness } from './workingInputRegistry';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import { getVerifiedContinuationReview } from './workingInputReview';

const signal=new AbortController().signal;
const policy=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol');
const service={provider:'openai',model:'image-fixture',executionRevision:'fixture-v1',maxCostMicrosPerCall:100};
const px=(values:number[])=>encodeGeneralImagePixels(4,1,Uint8Array.from(values))!;
const source:GeneralImageAsset={id:'source',name:'Original',role:'source',...px([10,20,30,255,40,50,60,255,0,0,0,255,70,80,90,0])};
const mask:GeneralImageAsset={id:'mask',name:'Permission',role:'mask',...px([0,0,0,0,0,0,0,255,0,0,0,255,0,0,0,0])};
const current=px([10,20,30,255,110,50,60,255,20,150,30,255,70,80,90,0]);
const final=px([10,20,30,255,110,50,60,255,180,30,30,255,70,80,90,0]);
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

async function fixture(withService=true){
 let live=true;
 const working=new WorkingInputRegistry({taskId:'task',source,mask,imageService:withService?service:null,policy,expiresAt:Date.now()+600000,isCurrent:epoch=>live&&epoch===0});
 const planner:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Recolor the new planter',assets:[source,mask].map(({rgbaBase64:_bytes,...info})=>info),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:16,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:withService,...(withService?{imageService:service}:{}),maxImageCostMicros:withService?1000:0,requirements:[{id:'r1',text:'Red planter, same wall and protected chair',status:'open'}],step:1};
 await working.useContext(planner);
 async function critic(output:GeneralImageWorkingOutputProof,pixels:GeneralImagePixels,expert=true){return {...planner,role:'critic' as const,routing:expert?{route:'expert-critic' as const,reason:'generative-review' as const}:{route:'critic' as const,reason:'critic' as const},requirements:[{id:'r1',text:planner.requirements[0]!.text}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(pixels,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate:pixels}};}
 async function accept(output:GeneralImageWorkingOutputProof,pixels:GeneralImagePixels){const request=await critic(output,pixels);const pending=await working.prepareReview(request,signal);expect(pending).not.toBeNull();return working.settleReviewOutcome(pending!.token,{proposal:{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['r1'],unmetRequirementIds:[]},receipt:{taskId:'task',intentEpoch:0,policyId:policy.policyId,route:'expert-critic',model:policy['expert-critic'].model,reservedMicros:100,usage:{inputTokens:1,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}},signal).workingAcceptedReview!;}
 const output=(await working.registerOutput({kind:withService?'image-service':'python',pixels:current,input:source,effectiveMask:mask},signal))!;
 const accepted=await accept(output,current);
 const binding=(proof=output,review:GeneralImageWorkingAcceptedReview=accepted,pixels=current,revision=1):GeneralImageCurrentRegionInput=>({purpose:'accepted-current-region',outputId:proof.outputId,acceptedReviewId:review.acceptedReviewId,selectionRevision:revision,scopeDigest:proof.scopeDigest,pixels});
 const resolved=(await working.resolveCurrentRegionInput(binding(),'task',0,signal))!;expect(resolved).not.toBeNull();
 const regions=new GeneralImageTaskRegionRegistry('task',[source,mask]);regions.useIntentEpoch(0);
 const resource=(id:string,alpha:number[],witness?:WorkingInputAcceptedRasterWitness,parentIds:string[]=[]):GeneralImageRegionResource=>({id,taskId:'task',intentEpoch:0,sourceAssetId:witness?'CURRENT':'source',sourceSha256:witness?getWorkingInputAcceptedRasterIdentity(witness)!.sourceSha256:output.sourceSha256,maskSha256:sha(Uint8Array.from(alpha)),width:4,height:1,provenance:'model',modelId:'sam',checkpointSha256:'a'.repeat(64),version:1,bounds:{x:0,y:0,width:4,height:1},coverage:1,parentIds,overlayPreviewId:null,score:1,scoreKind:'predicted-iou',alpha8Base64:Buffer.from(alpha).toString('base64')});
 regions.admitNative([resource('planter',[255,0,255,0],resolved.witness)],undefined,4,resolved.witness);
 const request=(input=binding(),targetRegionId='planter'):GeneralImageExperimentRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask],targetRegionId,currentRegionInput:input});
 return{working,regions,output,accepted,resolved,binding,resource,request,accept,critic,planner,stop:()=>{live=false;}};
}

describe('private accepted CURRENT region registry',()=>{
 it('binds an object absent from ORIGINAL, preserves accepted context and requires exact actual-parent expert review',async()=>{
  const f=await fixture();expect(f.resolved.source).toMatchObject({id:'CURRENT',rgbaBase64:current.rgbaBase64});expect(f.resolved.requiresExpertReview).toBe(true);
  expect(f.regions.reference('planter')).toBeNull();expect([...f.regions.getEffectiveMask('planter',f.resolved.witness)!]).toEqual([0,0,255,0]);
  const consumed=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;expect(consumed).not.toBeNull();expect(consumed.pixels).toEqual(current);
  const child=(await f.working.registerOutput({kind:'python',pixels:final,input:consumed.pixels,effectiveMask:consumed.effectiveMask,inputToken:consumed.token},signal))!;expect(child).not.toBeNull();expect(f.working.outputLineage(child)).toMatchObject({purpose:'accepted-current-region',parentOutputId:f.output.outputId,acceptedReviewId:f.accepted.acceptedReviewId,requiresExpertReview:true,regionId:'planter'});
  expect(await f.working.registerOutput({kind:'python',pixels:final,input:consumed.pixels,effectiveMask:consumed.effectiveMask,inputToken:consumed.token},signal)).toBeNull();
  const base=await f.critic(child,final);expect(await f.working.prepareReview(base,signal)).toBeNull();
  const request={...base,continuationReview:{version:'general-image-continuation-review-v1' as const,parentOutputId:f.output.outputId,parent:current}};
  expect(await f.working.prepareReview({...request,routing:{route:'critic',reason:'critic'}},signal)).toBeNull();
  expect(await f.working.prepareReview({...request,continuationReview:{...request.continuationReview,parent:source}},signal)).toBeNull();
  const pending=await f.working.prepareReview(request,signal);expect(pending).not.toBeNull();expect(getVerifiedContinuationReview(pending!.request)?.kind).toBe('accepted-current-region');
 });
 it('reuses valid masks after execution-token renewal without another SAM registration',async()=>{
  const f=await fixture();const first=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;f.working.discardInput(first.token);
  const second=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;expect(second).not.toBeNull();expect(second.token).not.toEqual(first.token);expect(f.regions.capacity().regions).toBe(1);
  const newerBinding=f.binding(f.output,f.accepted,current,2),refreshed=(await f.working.resolveCurrentRegionInput(newerBinding,'task',0,signal))!;expect(f.regions.reference('planter',refreshed.witness)).not.toBeNull();expect(await f.working.consumeCurrentRegion(f.request(newerBinding),f.regions,signal)).not.toBeNull();
 });
 it('refuses forged pixels/acceptance/witnesses, ORIGINAL fallback and cross-source algebra',async()=>{
  const f=await fixture();for(const bad of [{...f.binding(),pixels:source},{...f.binding(),acceptedReviewId:'forged'},{...f.binding(),scopeDigest:'f'.repeat(64)}])expect(await f.working.resolveCurrentRegionInput(bad,'task',0,signal)).toBeNull();
  expect(f.regions.reference('planter',{...f.resolved.witness})).toBeNull();
  f.regions.admitNative([f.resource('original',[0,255,0,0])]);
  expect(()=>f.regions.derive({kind:'derive',operation:'union',regionIds:['original','planter']})).toThrow();expect(()=>f.regions.derive({kind:'derive',operation:'union',regionIds:['original','planter']},undefined,f.resolved.witness)).toThrow();
  expect(f.regions.effectiveMaskAsset('planter')).toBeNull();expect(f.regions.reserveRefine('planter')).toBe(false);expect(await f.working.consumeCurrentRegion(f.request(f.binding(),'original'),f.regions,signal)).toBeNull();
 });
 it('shares original/current record capacity and enforces refinement bounds',async()=>{
  const f=await fixture();f.regions.admitNative([f.resource('original',[0,255,0,0])]);
  for(let index=0;index<10;index++)f.regions.derive({kind:'derive',operation:'invert',regionIds:['original']});
  expect(f.regions.capacity()).toMatchObject({regions:12,remainingRegions:0});expect(f.regions.reference('planter',f.resolved.witness)).not.toBeNull();
  f.regions.admitNative([f.resource('overflow',[0,0,255,0],f.resolved.witness)],undefined,4,f.resolved.witness);
  expect(f.regions.lastEvictedRegionIds()).toEqual([expect.stringMatching(/^region_/)]);expect(f.regions.capacity()).toMatchObject({regions:12,remainingRegions:0});expect(f.regions.reference('original')).not.toBeNull();
  expect(f.regions.reserveRefine('planter',f.resolved.witness)).toBe(true);expect(f.regions.reserveRefine('planter',f.resolved.witness)).toBe(true);expect(f.regions.reserveRefine('planter',f.resolved.witness)).toBe(false);
  const consumed=await f.working.consumeCurrentRegion(f.request(),f.regions,signal);expect(consumed).not.toBeNull();
 });
 it('invalidates changed selection, intent and Stop after asynchronous admission, without reviving old handles',async()=>{
  const f=await fixture();const next=(await f.working.registerOutput({kind:'python',pixels:final,input:source,effectiveMask:mask},signal))!,review=await f.accept(next,final);
  const resolved=await f.working.resolveCurrentRegionInput(f.binding(next,review,final,2),'task',0,signal);expect(resolved).not.toBeNull();expect(f.regions.reference('planter',f.resolved.witness)).toBeNull();expect(f.regions.capacity().regions).toBe(0);expect(await f.working.resolveCurrentRegionInput(f.binding(),'task',0,signal)).toBeNull();
  const returning=await f.working.resolveCurrentRegionInput(f.binding(f.output,f.accepted,current,3),'task',0,signal);expect(returning).not.toBeNull();expect(f.regions.reference('planter',returning!.witness)).toBeNull();
  const stop=await fixture();const pending=stop.working.consumeCurrentRegion(stop.request(),stop.regions,signal);stop.stop();expect(await pending).toBeNull();expect(stop.regions.reference('planter',stop.resolved.witness)).toBeNull();
  const intent=await fixture();intent.regions.useIntentEpoch(1);expect(await intent.working.consumeCurrentRegion(intent.request(),intent.regions,signal)).toBeNull();
 });
 it("allows a new CURRENT region beyond the accepted parent's older effective edit footprint",async()=>{
  const f=await fixture();
  const activation=await f.working.activate({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,width:4,height:1,sourceSha256:f.output.sourceSha256,protectionMaskSha256:f.output.protectionMaskSha256,serviceContextDigest:f.output.serviceContextDigest!,goal:f.planner.goal,userDirections:[],requirements:[{id:'r1',text:f.planner.requirements[0]!.text}],outputId:f.output.outputId,acceptedReviewId:f.accepted.acceptedReviewId,selectionRevision:2,scopeDigest:f.output.scopeDigest},signal);
  const consumed=(await f.working.consume({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Adjust wall only',source,mask,imageService:service,maxCostMicros:100,workingInput:{activationId:activation!.activationId,selectionRevision:2,scopeDigest:f.output.scopeDigest,pixels:current}},signal))!;
  const wallOnly=px([0,0,0,0,0,0,0,255,0,0,0,0,0,0,0,0]),nextPixels=px([10,20,30,255,120,50,60,255,20,150,30,255,70,80,90,0]);
  const next=(await f.working.registerOutput({kind:'image-service',pixels:nextPixels,input:current,effectiveMask:wallOnly,inputToken:consumed.token},signal))!,accepted=await f.accept(next,nextPixels),binding=f.binding(next,accepted,nextPixels,3),resolved=(await f.working.resolveCurrentRegionInput(binding,'task',0,signal))!;
  f.regions.admitNative([f.resource('new-planter',[0,0,255,0],resolved.witness)],undefined,4,resolved.witness);
  const regional=await f.working.consumeCurrentRegion(f.request(binding,'new-planter'),f.regions,signal);expect(regional).not.toBeNull();expect(regional!.effectiveMask).not.toEqual(wallOnly);
 });
 it('keeps local accepted Python usable without any image service while recording mandatory parent evidence',async()=>{
  const f=await fixture(false);expect(f.resolved.requiresExpertReview).toBe(false);
  const consumed=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;expect(consumed).not.toBeNull();
  expect(f.working.referenceImageExecution(consumed.token)).toBeNull();
  const output=await f.working.registerOutput({kind:'python',pixels:final,input:consumed.pixels,effectiveMask:consumed.effectiveMask,inputToken:consumed.token},signal);
  expect(output).not.toBeNull();expect(output!.serviceContextDigest).toBeNull();
 });
 it('rejects protected pixels, parent context loss, alpha drift and tokens invalidated after consumption',async()=>{
  for(const bad of [px([11,20,30,255,110,50,60,255,180,30,30,255,70,80,90,0]),px([10,20,30,255,40,50,60,255,180,30,30,255,70,80,90,0]),px([10,20,30,255,110,50,60,255,180,30,30,254,70,80,90,0])]){const f=await fixture(),consumed=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;expect(await f.working.registerOutput({kind:'python',pixels:bad,input:consumed.pixels,effectiveMask:consumed.effectiveMask,inputToken:consumed.token},signal)).toBeNull();f.working.discardInput(consumed.token);}
  const f=await fixture(),consumed=(await f.working.consumeCurrentRegion(f.request(),f.regions,signal))!;f.regions.useIntentEpoch(1);expect(await f.working.registerOutput({kind:'python',pixels:final,input:consumed.pixels,effectiveMask:consumed.effectiveMask,inputToken:consumed.token},signal)).toBeNull();
 });
});
