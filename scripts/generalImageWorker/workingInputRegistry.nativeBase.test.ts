import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest, GeneralImageNativeAdjustmentBaseRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingActivationRequest, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry } from './workingInputRegistry';

const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol');
const signal = new AbortController().signal;
const pixels = (values: number[]): GeneralImagePixels => encodeGeneralImagePixels(2, 1, new Uint8Array(values))!;
const service = { provider: 'openai', model: 'test-image', executionRevision: 'openai-image-png-v2', maxCostMicrosPerCall: 1000 };
async function fixture(imageEnabled = false, explicitNull = false) {
  const source: GeneralImageAsset = { ...pixels([10,20,30,255,40,50,60,1]), id:'source',name:'Source',role:'source' };
  const mask: GeneralImageAsset = { ...pixels([255,255,255,255,255,255,255,0]), id:'mask',name:'Mask',role:'mask' };
  const candidate = pixels([110,20,30,255,40,50,60,1]);
  let live = true, epoch = 0;
  const registry = new WorkingInputRegistry({taskId:'task',source,mask,imageService:imageEnabled?service:null,policy,expiresAt:Date.now()+600000,isCurrent: current=>live&&current===epoch});
  const planner: GeneralImageModelRequest = {version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Brighten the first part',assets:[source,mask].map(({rgbaBase64:_pixels,...info})=>info),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:imageEnabled,...(imageEnabled?{imageService:service}:{}),maxImageCostMicros:imageEnabled?10000:0,requirements:[{id:'r1',text:'Brighten the first part',status:'open'}],step:1};
  await registry.useContext(planner);
  const effectiveMask = explicitNull ? null : mask;
  const output = (await registry.registerOutput({kind:'python',pixels:candidate,input:source,effectiveMask},signal))!;
  const critic:GeneralImageModelRequest = {...planner,role:'critic',routing:{route:'critic',reason:'critic'},requirements:[{id:'r1',text:'Brighten the first part'}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate}};
  const pending = await registry.prepareReview(critic,signal);expect(pending).not.toBeNull();
  const result:GeneralImageModelTurnResult = {proposal:{kind:'critique',verdict:'accept',summary:'Visible progress',issues:[],metRequirementIds:['r1'],unmetRequirementIds:[]},receipt:{taskId:'task',intentEpoch:0,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}};
  const accepted = registry.settleReview(pending!.token,result,signal)!;expect(accepted).not.toBeNull();
  const request = (revision = 1, proof:GeneralImageWorkingOutputProof=output, review:GeneralImageWorkingAcceptedReview=accepted):GeneralImageNativeAdjustmentBaseRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'native-adjustment',taskId:'task',intentEpoch:epoch,width:2,height:1,sourceSha256:proof.sourceSha256,protectionMaskSha256:proof.protectionMaskSha256,serviceContextDigest:proof.serviceContextDigest,goal:planner.goal,userDirections:[],requirements:[{id:'r1',text:'Brighten the first part'}],outputId:proof.outputId,acceptedReviewId:review.acceptedReviewId,selectionRevision:revision,scopeDigest:proof.scopeDigest,candidate,footprint:proof.effectiveMaskSha256===null?{kind:'original-permission',maskSha256:null}:{kind:'registered-effective-mask',maskSha256:proof.effectiveMaskSha256}});
  const imageRequest = (activationId:string,revision=1):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:epoch,prompt:'Further brighten',source,mask,maxCostMicros:1000,imageService:service,workingInput:{activationId,selectionRevision:revision,scopeDigest:output.scopeDigest,pixels:candidate}});
  const activation = (revision=1):GeneralImageWorkingActivationRequest=>{const {purpose:_purpose,candidate:_pixels,footprint:_footprint,...metadata}=request(revision);return {...metadata,serviceContextDigest:output.serviceContextDigest!};};
  return {registry,source,mask,candidate,planner,output,accepted,critic,result,request,imageRequest,activation,effectiveMask,stop:()=>{live=false;},advance:()=>{epoch+=1;}};
}
function consume(attestation:GeneralImageNativeAdjustmentBaseAttestation):GeneralImageNativeAdjustmentBaseConsumeRequest { return {version:GENERAL_IMAGE_PROTOCOL,purpose:'native-adjustment',taskId:attestation.taskId,intentEpoch:attestation.intentEpoch,attestationId:attestation.attestationId,selectionRevision:attestation.selectionRevision,scopeDigest:attestation.scopeDigest}; }

describe('purpose-bound accepted native-base provenance',()=>{
  it('attests an accepted Python result with image services disabled and consumes its native proof once',async()=>{
    const f=await fixture();expect(f.output.serviceContextDigest).toBeNull();
    const attested=await f.registry.attestNativeBase(f.request(),signal);expect(attested).not.toBeNull();
    expect(attested!.purpose).toBe('native-adjustment');expect(attested!.footprint).toEqual({kind:'registered-effective-mask',maskSha256:f.output.effectiveMaskSha256});
    expect('candidate' in attested!).toBe(false);
    expect(await f.registry.activate(f.activation(),signal)).toBeNull();
    const results=await Promise.all([f.registry.consumeNativeBase(consume(attested!),signal),f.registry.consumeNativeBase(consume(attested!),signal)]);
    expect(results.filter(Boolean)).toHaveLength(1);expect(results.find(Boolean)).toMatchObject({attestationId:attested!.attestationId,consumed:true});
    expect(await f.registry.attestNativeBase(f.request(),signal)).toBeNull();
  });
  it('distinguishes actual explicit-null permission from omitted or substituted footprint',async()=>{
    const explicit=await fixture(false,true);expect((await explicit.registry.attestNativeBase(explicit.request(),signal))!.footprint).toEqual({kind:'original-permission',maskSha256:null});
    const f=await fixture();
    expect(await f.registry.attestNativeBase({...f.request(),footprint:{kind:'original-permission',maskSha256:null}},signal)).toBeNull();
    expect(await f.registry.attestNativeBase({...f.request(),footprint:{kind:'registered-effective-mask',maskSha256:'a'.repeat(64)}},signal)).toBeNull();
    const {footprint:_footprint,...missing}=f.request();expect(await f.registry.attestNativeBase(missing as GeneralImageNativeAdjustmentBaseRequest,signal)).toBeNull();
    expect(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source} as unknown as Parameters<WorkingInputRegistry['registerOutput']>[0],signal)).toBeNull();
  });
  it('rejects forged acceptance, mismatched current pixels, native geometry and original authority',async()=>{
    const f=await fixture();
    for(const patch of [{acceptedReviewId:'forged'},{outputId:'forged'},{candidate:f.source},{candidate:{...f.candidate,width:1,height:2}},{sourceSha256:'a'.repeat(64)},{protectionMaskSha256:null},{serviceContextDigest:'a'.repeat(64)},{goal:'Other goal'}])expect(await f.registry.attestNativeBase({...f.request(),...patch},signal)).toBeNull();
    const unaccepted=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.mask},signal))!;
    expect(await f.registry.attestNativeBase(f.request(1,unaccepted),signal)).toBeNull();
    expect(await f.registry.consumeNativeBase({...consume({taskId:'task',intentEpoch:0,attestationId:'forged',selectionRevision:1,scopeDigest:f.output.scopeDigest} as GeneralImageNativeAdjustmentBaseAttestation)},signal)).toBeNull();
  });
  it('keeps native and image purpose tokens independent at the same exact selected base',async()=>{
    const f=await fixture(true);const image=await f.registry.activate(f.activation(),signal);expect(image).not.toBeNull();
    const native=await f.registry.attestNativeBase(f.request(),signal);expect(native).not.toBeNull();
    expect(await f.registry.consumeNativeBase(consume(native!),signal)).not.toBeNull();
    expect(await f.registry.consume(f.imageRequest(image!.activationId),signal)).not.toBeNull();
    const reverse=await fixture(true);const first=await reverse.registry.attestNativeBase(reverse.request(),signal);expect(first).not.toBeNull();
    const second=await reverse.registry.activate(reverse.activation(),signal);expect(second).not.toBeNull();
    expect(await reverse.registry.consume(reverse.imageRequest(second!.activationId),signal)).not.toBeNull();
    expect(await reverse.registry.consumeNativeBase(consume(first!),signal)).not.toBeNull();
  });
  it('rejects cross-purpose same-revision relabelling and invalidates older purpose tokens on a newer selection',async()=>{
    const f=await fixture(true);const image=(await f.registry.activate(f.activation(),signal))!;
    const old=(await f.registry.attestNativeBase(f.request(),signal))!;
    const other=(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:f.mask},signal))!;
    const pending=(await f.registry.prepareReview({...f.critic,workingReview:{outputId:other.outputId,scopeDigest:other.scopeDigest,candidate:f.candidate}},signal))!;
    const accepted=f.registry.settleReview(pending.token,f.result,signal)!;
    expect(await f.registry.attestNativeBase(f.request(1,other,accepted),signal)).toBeNull();
    const newer=await f.registry.attestNativeBase(f.request(2,other,accepted),signal);expect(newer).not.toBeNull();
    expect(await f.registry.consumeNativeBase(consume(old),signal)).toBeNull();expect(await f.registry.consume(f.imageRequest(image.activationId),signal)).toBeNull();
    expect(await f.registry.consumeNativeBase(consume(newer!),signal)).not.toBeNull();
  });
  it('rechecks native issuance and consumption after awaits, intent changes and Stop',async()=>{
    const f=await fixture();const pending=f.registry.attestNativeBase(f.request(),signal);f.stop();expect(await pending).toBeNull();
    const g=await fixture();const issued=(await g.registry.attestNativeBase(g.request(),signal))!;const consuming=g.registry.consumeNativeBase(consume(issued),signal);g.stop();expect(await consuming).toBeNull();
    const h=await fixture();const old=(await h.registry.attestNativeBase(h.request(),signal))!;h.advance();await h.registry.useContext({...h.planner,intentEpoch:1});expect(await h.registry.consumeNativeBase(consume(old),signal)).toBeNull();
    expect(await h.registry.attestNativeBase({...h.request(),purpose:'image-edit'} as unknown as GeneralImageNativeAdjustmentBaseRequest,signal)).toBeNull();
    expect(await h.registry.registerOutput({kind:'native',pixels:h.candidate,input:h.source,effectiveMask:h.mask} as unknown as Parameters<WorkingInputRegistry['registerOutput']>[0],signal)).toBeNull();
  });
});
