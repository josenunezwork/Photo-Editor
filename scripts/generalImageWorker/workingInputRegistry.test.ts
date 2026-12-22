import { describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImagePixels,
  type GeneralImageServiceRequest,
  type GeneralImageProposal,
  type GeneralImageExperimentRequest,
  type GeneralImageInspectionRect,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createRoutingPolicy } from './providerRouting';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import {
  reconstructWorkingInputReview,
  copyVerifiedContinuationReview,
  getVerifiedContinuationReview,
  getVerifiedOverlayPlateReview,
  type OverlayPlateEvidence,
} from './workingInputReview';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { verifyWorkerQualityReview } from './workingInputReview';
import {
  WorkingInputRegistry,
  getWorkingImageExecutionIdentity,
  getDiagnosticOutputReadIdentity,
  getWorkingInputAcceptedRasterIdentity,
  type WorkingInputAcceptedRasterWitness,
} from './workingInputRegistry';
import type {
  GeneralImageRepairActivation,
  GeneralImageRepairActivationRequest,
  GeneralImageRepairReviewReceipt,
  GeneralImageRepairServiceInput,
} from '@/lib/automation/generalImage/repairInputTypes';
import { createHash } from 'node:crypto';
import type { GeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import {
  deriveGeneralImageFindingScopedMask,
  GENERAL_IMAGE_FINDING_SCOPE_LIMITS as LIMITS,
} from '@/lib/automation/generalImage/findingScopedFootprint';
import { verifyWorkingImagePreservation } from './workingImagePreservation';
import type {
  GeneralImageLocalRepairActivation,
  GeneralImageLocalRepairActivationRequest,
} from '@/lib/automation/generalImage/localRepairInputTypes';
import type {
  GeneralImageNativeAdjustmentBaseAttestation,
  GeneralImageNativeAdjustmentBaseConsumeRequest,
  GeneralImageNativeAdjustmentBaseRequest,
} from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import type { GeneralImageWorkingActivationRequest } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { prepareGeneralImageModelContract } from './modelContract';

const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol');
const service = { provider: 'openai', model: 'test-image', executionRevision: 'openai-image-png-v2', maxCostMicrosPerCall: 1000 };
const signal = new AbortController().signal;
const pixels = (values: number[]): GeneralImagePixels => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
async function fixture() {
  const source: GeneralImageAsset = { ...pixels([10,20,30,255,40,50,60,255,80,90,100,1]), id:'source',name:'Source',role:'source' };
  const mask: GeneralImageAsset = { ...pixels([0,0,0,255,0,0,0,255,0,0,0,0]), id:'mask',name:'Mask',role:'mask' };
  const candidate = pixels([110,20,30,255,40,50,60,255,80,90,100,1]);
  let live = true, epoch = 0;
  const registry = new WorkingInputRegistry({ taskId:'task',source,mask,imageService:service,policy,expiresAt:Date.now()+600000,isCurrent: current => live && current === epoch });
  const infos = [source,mask].map(({rgbaBase64:_bytes,...info})=>info);
  const planner: GeneralImageModelRequest = {version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Change the two colored parts',assets:infos,journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:true,imageService:service,maxImageCostMicros:10000,requirements:[{id:'r1',text:'Change the first part',status:'open',proof:{kind:'visual'}},{id:'r2',text:'Change the second part',status:'open'}],step:1};
  const digest = await registry.useContext(planner); expect(digest).not.toBeNull();
  async function register(current = candidate, input: GeneralImagePixels = source, kind:'python'|'image-service'='python',inputToken?:import('./workingInputRegistry').WorkingInputExecutionToken) { return registry.registerOutput({kind,pixels:current,input,effectiveMask:mask,...(inputToken?{inputToken}:{})},signal); }
  async function review(output:GeneralImageWorkingOutputProof,current:GeneralImagePixels, verdict:'accept'|'reject'='accept',met=['r1'],unmet=['r2']) {
    const request: GeneralImageModelRequest = {...planner,intentEpoch:epoch,role:'critic',routing:{route:'critic',reason:'critic'},requirements:planner.requirements.map(({id,text})=>({id,text})),previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(current,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate:current}};
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    expect(await reconstructWorkingInputReview(parseGeneralImageModelRequest(request)!,source,mask,current,()=>true)).not.toBeNull();
    const prepared = await registry.prepareReview(request,signal);
    expect(prepared).not.toBeNull();
    const result:GeneralImageModelTurnResult = {proposal:{kind:'critique',verdict,summary:'Visible result',issues:[],metRequirementIds:met,unmetRequirementIds:unmet},receipt:{taskId:'task',intentEpoch:epoch,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}};
    return {request,prepared,result,accepted:prepared?registry.settleReview(prepared.token,result,signal):null};
  }
  async function activation(output:GeneralImageWorkingOutputProof,accepted:GeneralImageWorkingAcceptedReview, revision=1) { return registry.activate({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:epoch,width:source.width,height:source.height,sourceSha256:output.sourceSha256,protectionMaskSha256:output.protectionMaskSha256,serviceContextDigest:output.serviceContextDigest!,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})})),outputId:output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision:revision,scopeDigest:output.scopeDigest},signal); }
  const imageRequest = (activationId:string,current:GeneralImagePixels,scopeDigest:string,selectionRevision=1):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:epoch,prompt:'Change the other part',source,mask,maxCostMicros:1000,imageService:service,workingInput:{activationId,pixels:current,selectionRevision,scopeDigest}});
  return {registry,source,mask,candidate,planner,register,review,activation,imageRequest,stop:()=>{live=false;},advance:()=>{epoch+=1;}};
}

describe('private ordinary working-input provenance',()=>{
  it('binds actual output and canonical accepted review before one-use activation',async()=>{
    const f=await fixture();const output=await f.register();expect(output).not.toBeNull();
    const reviewed=await f.review(output!,f.candidate);expect(reviewed.accepted).not.toBeNull();
    expect(reviewed.prepared?.request.workingReview).toBeUndefined();
    const activation=await f.activation(output!,reviewed.accepted!);expect(activation).not.toBeNull();
    const request=f.imageRequest(activation!.activationId,f.candidate,output!.scopeDigest);
    expect((await f.registry.consume(request,signal))?.pixels).toEqual(f.candidate);
    expect(await f.registry.consume(request,signal)).toBeNull();
    expect(f.registry.settleReview(reviewed.prepared!.token,reviewed.result,signal)).toBeNull();
  });
  it('rejects forged output, review and activation records and unrelated preview bytes',async()=>{
    const f=await fixture();const output=(await f.register())!;
    const reviewed=await f.review(output,f.candidate);
    expect(f.registry.settleReview({...reviewed.prepared!.token},reviewed.result,signal)).toBeNull();
    expect(await f.registry.prepareReview({...reviewed.request,workingReview:{...reviewed.request.workingReview!,outputId:'forged'}},signal)).toBeNull();
    expect(await f.registry.prepareReview({...reviewed.request,previews:[reviewed.request.previews[0]!,await createGeneralImagePreview(f.source,'candidate','candidate')]},signal)).toBeNull();
    expect(await f.registry.prepareReview({...reviewed.request,workingReview:{...reviewed.request.workingReview!,candidate:f.source}},signal)).toBeNull();
    expect(await f.activation(output,{...reviewed.accepted!,acceptedReviewId:'forged'})).toBeNull();
    expect(await f.registry.consume(f.imageRequest('forged',f.candidate,output.scopeDigest),signal)).toBeNull();
  });
  it('reconstructs requested canonical crops and refuses substituted crop pixels',async()=>{
    const f=await fixture();const output=(await f.register())!;const base=await f.review(output,f.candidate);
    const crop=await createGeneralImagePreviewCrop(f.candidate,'candidate','candidate',{x:0,y:0,width:1,height:1});
    const good=await f.registry.prepareReview({...base.request,previews:[...base.request.previews,crop]},signal);expect(good).not.toBeNull();
    expect(await f.registry.prepareReview({...base.request,previews:[...base.request.previews,{...crop,dataUrl:base.request.previews[0]!.dataUrl}]},signal)).toBeNull();
  });
  it('requires complete actual critic acceptance with exact recipient and retains the incumbent after rejection',async()=>{
    const f=await fixture();const first=(await f.register())!;const a=await f.review(first,f.candidate);expect(a.accepted).not.toBeNull();
    const other=pixels([120,20,30,255,40,50,60,255,80,90,100,1]);const second=(await f.register(other))!;
    const rejected=await f.review(second,other,'reject');expect(rejected.accepted).toBeNull();expect(f.registry.latestAcceptedOutputId()).toBe(first.outputId);
    const partial=await f.review(second,other,'accept',['r1'],[]);expect(partial.accepted).toBeNull();
    const pending=await f.registry.prepareReview(rejected.request,signal);expect(pending).not.toBeNull();
    expect(f.registry.settleReview(pending!.token,{...rejected.result,proposal:{kind:'critique',verdict:'accept',summary:'Result',issues:[],metRequirementIds:['r1'],unmetRequirementIds:['r2']},receipt:{...rejected.result.receipt,model:'other-model'}},signal)).toBeNull();
    const next=await f.review(second,other);expect(next.accepted).not.toBeNull();expect(f.registry.latestAcceptedOutputId()).toBe(second.outputId);
    expect(await f.activation(first,a.accepted!)).not.toBeNull();
  });
  it('consumes once under races and rejects pixel, alpha, permission and selection substitution',async()=>{
    const f=await fixture();const output=(await f.register())!;const accepted=(await f.review(output,f.candidate)).accepted!;const activation=(await f.activation(output,accepted))!;
    expect(await f.registry.consume(f.imageRequest(activation.activationId,f.source,output.scopeDigest),signal)).toBeNull();
    expect(await f.registry.consume(f.imageRequest(activation.activationId,f.candidate,output.scopeDigest,2),signal)).toBeNull();
    const results=await Promise.all([f.registry.consume(f.imageRequest(activation.activationId,f.candidate,output.scopeDigest),signal),f.registry.consume(f.imageRequest(activation.activationId,f.candidate,output.scopeDigest),signal)]);
    expect(results.filter(Boolean)).toHaveLength(1);expect(await f.activation(output,accepted,1)).toBeNull();
    expect(await f.register(pixels([10,20,30,255,40,50,60,255,80,90,100,2]))).toBeNull();
    expect(await f.register(pixels([10,20,30,255,40,50,60,255,81,90,100,1]))).toBeNull();
  });
  it('retains a previous accepted edit while a later CURRENT edit changes another permitted part',async()=>{
    const f=await fixture();const first=(await f.register())!;const accepted=(await f.review(first,f.candidate)).accepted!;const activation=(await f.activation(first,accepted))!;
    const current=(await f.registry.consume(f.imageRequest(activation.activationId,f.candidate,first.scopeDigest),signal))!;
    const second=pixels([110,20,30,255,140,50,60,255,80,90,100,1]);expect(await f.register(second,current.pixels,'image-service',current.token)).not.toBeNull();
    expect(await f.register(second,current.pixels,'image-service',current.token)).toBeNull();
    expect(await f.register(second,current.pixels,'image-service')).toBeNull();
    expect(decodeGeneralImagePixels(second)!.slice(0,4)).toEqual(decodeGeneralImagePixels(f.candidate)!.slice(0,4));
    expect(decodeGeneralImagePixels(second)!.slice(8)).toEqual(decodeGeneralImagePixels(f.source)!.slice(8));
  });
  it('revokes outstanding records after intent change, Stop and asynchronous currentness loss',async()=>{
    const f=await fixture();const output=(await f.register())!;const reviewed=await f.review(output,f.candidate);const activation=(await f.activation(output,reviewed.accepted!))!;
    f.advance();expect(await f.registry.useContext({...f.planner,intentEpoch:1,userDirections:['New direction']})).not.toBeNull();
    expect(await f.registry.consume(f.imageRequest(activation.activationId,f.candidate,output.scopeDigest),signal)).toBeNull();
    expect(await f.registry.useContext(f.planner)).toBeNull();expect(await f.registry.useContext({...f.planner,intentEpoch:1,userDirections:['New direction']})).not.toBeNull();
    const stopped=await fixture();const pending=stopped.register();stopped.stop();expect(await pending).toBeNull();expect(stopped.registry.latestAcceptedOutputId()).toBeNull();
    f.registry.revoke();expect(await f.register()).toBeNull();
  });
  it('keeps host-selected accepted A current when equal-coverage B is accepted later',async()=>{
    const f=await fixture();const a=(await f.register())!;const ar=(await f.review(a,f.candidate)).accepted!;
    const activation=(await f.activation(a,ar,1))!;
    const bp=pixels([120,20,30,255,40,50,60,255,80,90,100,1]);const b=(await f.register(bp))!;const br=(await f.review(b,bp)).accepted!;
    expect(f.registry.latestAcceptedOutputId()).toBe(b.outputId);
    const consumed=(await f.registry.consume(f.imageRequest(activation.activationId,f.candidate,a.scopeDigest),signal))!;
    expect(consumed).not.toBeNull();
    const next=pixels([110,20,30,255,140,50,60,255,80,90,100,1]);
    const descended=await f.register(next,consumed.pixels,'image-service',consumed.token);expect(descended).not.toBeNull();
    expect(f.registry.outputLineage(descended!)).toMatchObject({parentOutputId:a.outputId,acceptedReviewId:ar.acceptedReviewId,selectionRevision:1,inputPixelDigest:a.candidatePixelDigest});
    const selectedA=(await f.activation(a,ar,2))!;const selectedB=(await f.activation(b,br,3))!;
    expect(await f.registry.consume(f.imageRequest(selectedA.activationId,f.candidate,a.scopeDigest,2),signal)).toBeNull();
    expect(await f.registry.consume(f.imageRequest(selectedB.activationId,bp,b.scopeDigest,3),signal)).not.toBeNull();
  });
  it('retains accepted eligibility independently of the six-output transient history',async()=>{
    const f=await fixture();const a=(await f.register())!;const ar=(await f.review(a,f.candidate)).accepted!;
    const bp=pixels([120,20,30,255,40,50,60,255,80,90,100,1]);const b=(await f.register(bp))!;await f.review(b,bp);
    for(let index=0;index<8;index+=1)expect(await f.register(pixels([130+index,20,30,255,40,50,60,255,80,90,100,1]))).not.toBeNull();
    const activated=await f.activation(a,ar,1);expect(activated).not.toBeNull();
    expect(await f.registry.consume(f.imageRequest(activated!.activationId,f.candidate,a.scopeDigest),signal)).not.toBeNull();
  });

  it('allows advisory available methods without admitting a loaded or executed method context',async()=>{
    const f=await fixture();
    const metadata={methodId:'advisory',version:1,contentDigest:'a'.repeat(64),name:'Available technique',purpose:'Optional planning hint',appliesWhen:'Suitable photo',excludes:'',parameters:[],referenceSlots:[],artifactKind:'python' as const};
    const original=await f.registry.useContext(f.planner);
    expect(await f.registry.useContext({...f.planner,methods:[]})).toBe(original);
    expect(await f.registry.useContext({...f.planner,methods:[metadata]})).toBe(original);
    const output=(await f.register())!;expect((await f.review(output,f.candidate)).accepted).not.toBeNull();
    const loaded={...f.planner,methods:[metadata],loadedMethod:{methodId:metadata.methodId,version:1,contentDigest:metadata.contentDigest,parentDigest:null,provenance:{model:policy.routine.model,route:'routine' as const},definition:{schema:'general-image-method-v1' as const,name:metadata.name,purpose:metadata.purpose,appliesWhen:metadata.appliesWhen,excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python' as const,program:'result = source.copy()'}}}};
    expect(parseGeneralImageModelRequest(loaded)).not.toBeNull();
    expect(await f.registry.useContext(loaded)).toBeNull();
    const {rgbaBase64:_pixels,...referenceInfo}={...f.source,id:'user-reference',name:'User reference',role:'reference' as const};
    expect(await f.registry.useContext({...f.planner,assets:[...f.planner.assets,referenceInfo]})).toBeNull();
  });
  it('binds an unaccepted internal Python predecessor separately from accepted CURRENT input',async()=>{
    const f=await fixture();const predecessor=(await f.register())!;
    const reference:GeneralImageAsset={...f.candidate,id:'previous-candidate',name:'Previous candidate',role:'reference'};
    const verified=await f.registry.validatePythonReference(reference,signal);expect(verified).not.toBeNull();
    expect(Object.isFrozen(verified!.asset)).toBe(true);expect(f.registry.latestAcceptedOutputId()).toBeNull();
    const next=pixels([110,20,30,255,140,50,60,255,80,90,100,1]);
    const output=await f.registry.registerOutput({kind:'python',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:verified!.asset,pythonReferenceToken:verified!.token},signal);expect(output).not.toBeNull();
    expect(f.registry.outputLineage(output!)).toEqual({parentOutputId:null,acceptedReviewId:null,selectionRevision:null,inputPixelDigest:predecessor.sourceSha256,pythonReferenceOutputId:predecessor.outputId,pythonReferencePixelDigest:predecessor.candidatePixelDigest});
    expect(await f.registry.registerOutput({kind:'python',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:verified!.asset,pythonReferenceToken:verified!.token},signal)).toBeNull();
    expect(await f.activation(output!,{acceptedReviewId:'forged'} as GeneralImageWorkingAcceptedReview)).toBeNull();
    const accepted=(await f.review(output!,next,'accept',['r1','r2'],[])).accepted!;
    expect(await f.activation(output!,accepted)).not.toBeNull();
  });
  it('rejects external, altered, stale and forged internal Python predecessor proofs',async()=>{
    const f=await fixture();await f.register();
    const reference:GeneralImageAsset={...f.candidate,id:'previous-candidate',name:'Previous candidate',role:'reference'};
    for(const changed of [{...reference,id:'external'},{...reference,name:'Other reference'},{...reference,role:'source' as const},{...reference,...f.source,id:'previous-candidate',name:'Previous candidate',role:'reference' as const},{...reference,width:1,height:3}])expect(await f.registry.validatePythonReference(changed,signal)).toBeNull();
    const verified=(await f.registry.validatePythonReference(reference,signal))!;
    const next=pixels([110,20,30,255,140,50,60,255,80,90,100,1]);
    expect(await f.registry.registerOutput({kind:'python',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:reference,pythonReferenceToken:{...verified.token}},signal)).toBeNull();
    expect(await f.registry.registerOutput({kind:'image-service',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:reference,pythonReferenceToken:verified.token},signal)).toBeNull();
    f.registry.discardPythonReference(verified.token);
    expect(await f.registry.registerOutput({kind:'python',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:reference,pythonReferenceToken:verified.token},signal)).toBeNull();
    const another=(await f.registry.validatePythonReference(reference,signal))!;f.advance();await f.registry.useContext({...f.planner,intentEpoch:1});
    expect(await f.registry.registerOutput({kind:'python',pixels:next,input:f.source,effectiveMask:f.mask,pythonReference:reference,pythonReferenceToken:another.token},signal)).toBeNull();
    expect(await f.registry.validatePythonReference(reference,signal)).toBeNull();
  });
  it('rechecks internal Python continuity after asynchronous hashing and revokes on Stop',async()=>{
    const f=await fixture();await f.register();
    const reference:GeneralImageAsset={...f.candidate,id:'previous-candidate',name:'Previous candidate',role:'reference'};
    const pending=f.registry.validatePythonReference(reference,signal);f.stop();expect(await pending).toBeNull();
  });

});

describe('canonical worker quality binding', () => {
  async function quality() {
    const f = await fixture(), output = (await f.register())!;
    const reviewed = await f.review(output, f.candidate);
    const request = reviewed.request;
    const identity = { taskId: request.taskId, intentEpoch: request.intentEpoch, reviewUnitId: 'candidate', sourceSha256: await sha256Bytes(decodeGeneralImagePixels(f.source)!), candidateSha256: output.candidatePixelDigest, sourceWidth: f.source.width, sourceHeight: f.source.height };
    const context = (await createGeneralImageQualityReviewContext(identity, request.previews, [{ viewId: 'source-full', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' }]))!;
    return { f, request: { ...request, qualityEvidence: context }, identity, reviewed };
  }
  it('retains exact negotiated context in canonical review and its private input digest', async () => {
    const { f, request, reviewed } = await quality();
    expect(await verifyWorkerQualityReview(request, f.source, f.candidate, () => true)).toEqual(request.qualityEvidence);
    const prepared = (await f.registry.prepareReview(request, signal))!;
    expect(prepared.request.qualityEvidence).toEqual(request.qualityEvidence);
    const accepted = f.registry.settleReview(prepared.token, reviewed.result, signal)!;
    expect(accepted.reviewInputDigest).not.toBe(reviewed.accepted!.reviewInputDigest);
  });
  it('refuses self-consistent forged identities and substituted pixels before review issuance', async () => {
    const { f, request, identity } = await quality();
    for (const patch of [{ sourceSha256: 'a'.repeat(64) }, { candidateSha256: 'b'.repeat(64) }, { reviewUnitId: 'other' }, { taskId: 'other' }, { intentEpoch: 1 }]) {
      const context = await createGeneralImageQualityReviewContext({ ...identity, ...patch }, request.previews, [{ viewId: 'source-full', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' }]);
      expect(context).not.toBeNull();
      expect(await f.registry.prepareReview({ ...request, qualityEvidence: context! }, signal)).toBeNull();
    }
    expect(await verifyWorkerQualityReview(request, f.source, f.source, () => true)).toBeNull();
  });
  it('verifies matched native crop bytes against retained full pixels', async () => {
    const { f, request, identity } = await quality();
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    const previews = [...request.previews, await createGeneralImagePreviewCrop(f.source, 'source', 'source', rect), await createGeneralImagePreviewCrop(f.candidate, 'candidate', 'candidate', rect)];
    const qualityEvidence = (await createGeneralImageQualityReviewContext(identity, previews, [{ viewId: 'source-full', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' }, { viewId: 'source-detail', previewIndex: 2, kind: 'native-detail' }, { viewId: 'candidate-detail', previewIndex: 3, kind: 'native-detail' }]))!;
    expect(await f.registry.prepareReview({ ...request, previews, qualityEvidence }, signal)).not.toBeNull();
    const substituted = [...previews.slice(0, 3), { ...previews[3]!, dataUrl: previews[2]!.dataUrl }];
    expect(await verifyWorkerQualityReview({ ...request, previews: substituted, qualityEvidence }, f.source, f.candidate, () => true)).toBeNull();
  });
  it('refuses forged PNG payloads, crop substitution, duplicate full units and Stop races', async () => {
    const { f, request } = await quality();
    expect(await verifyWorkerQualityReview({ ...request, previews: [request.previews[0]!, { ...request.previews[1]!, dataUrl: request.previews[0]!.dataUrl }] }, f.source, f.candidate, () => true)).toBeNull();
    expect(await verifyWorkerQualityReview({ ...request, previews: [...request.previews, request.previews[1]!] }, f.source, f.candidate, () => true)).toBeNull();
    let checks = 0;
    expect(await verifyWorkerQualityReview(request, f.source, f.candidate, () => ++checks < 3)).toBeNull();
    const pending = f.registry.prepareReview(request, signal); f.stop(); expect(await pending).toBeNull();
  });
});


describe('image execution witness and diagnostic cursor preservation', () => {
  it('binds a CURRENT witness to its exact token, service scope and live intent', async () => {
    const f = await fixture(), output = (await f.register())!;
    const accepted = (await f.review(output, f.candidate)).accepted!;
    const activation = (await f.activation(output, accepted))!;
    const consumed = (await f.registry.consume(f.imageRequest(activation.activationId, f.candidate, output.scopeDigest), signal))!;
    const witness = f.registry.referenceImageExecution(consumed.token)!;
    expect(witness).not.toBeNull();
    expect(getWorkingImageExecutionIdentity(witness)).toMatchObject({ purpose: 'accepted-current', outputId: output.outputId, serviceContextDigest: output.serviceContextDigest, targetPixelDigest: output.candidatePixelDigest });
    expect(f.registry.referenceImageExecution({ ...consumed.token })).toBeNull();
    expect(getWorkingImageExecutionIdentity({ ...witness })).toBeNull();
    f.registry.discardInput(consumed.token);
    expect(getWorkingImageExecutionIdentity(witness)).toBeNull();
    expect(f.registry.referenceImageExecution(consumed.token)).toBeNull();
    const next = (await f.activation(output, accepted, 2))!;
    const second = (await f.registry.consume(f.imageRequest(next.activationId, f.candidate, output.scopeDigest, 2), signal))!;
    const live = f.registry.referenceImageExecution(second.token)!;
    f.advance();
    expect(getWorkingImageExecutionIdentity(live)).toBeNull();
    expect(f.registry.referenceImageExecution(second.token)).toBeNull();
    f.registry.revoke();
    expect(f.registry.referenceImageExecution(second.token)).toBeNull();
  });

  it('admits a first diagnostic revision without a cursor, reuses an equal exact cursor and rejects stale selections', async () => {
    const f = await fixture(), output = (await f.register())!;
    const selection = { outputId: output.outputId, scopeDigest: output.scopeDigest, observationRevision: 0, pixels: f.candidate };
    const first = (await f.registry.resolveDiagnosticOutput(selection, 'task', 0, signal))!;
    expect(first).not.toBeNull();
    const equal = (await f.registry.resolveDiagnosticOutput(selection, 'task', 0, signal))!;
    expect(equal.witness).toBe(first.witness);
    const otherPixels = pixels([120,20,30,255,40,50,60,255,80,90,100,1]);
    const other = (await f.register(otherPixels))!;
    const different = { ...selection, outputId: other.outputId, pixels: otherPixels };
    expect(await f.registry.resolveDiagnosticOutput(different, 'task', 0, signal)).toBeNull();
    expect(await f.registry.resolveDiagnosticOutput({ ...selection, scopeDigest: 'f'.repeat(64) }, 'task', 0, signal)).toBeNull();
    const newer = (await f.registry.resolveDiagnosticOutput({ ...different, observationRevision: 1 }, 'task', 0, signal))!;
    expect(newer).not.toBeNull();
    expect(getDiagnosticOutputReadIdentity(first.witness)).toBeNull();
    expect(getDiagnosticOutputReadIdentity(newer.witness)).toMatchObject({ outputId: other.outputId, observationRevision: 1 });
    expect(await f.registry.resolveDiagnosticOutput(selection, 'task', 0, signal)).toBeNull();
    const pending = f.registry.resolveDiagnosticOutput({ ...different, observationRevision: 2 }, 'task', 0, signal);
    f.registry.revoke();
    expect(await pending).toBeNull();
    expect(getDiagnosticOutputReadIdentity(newer.witness)).toBeNull();
    expect(await f.registry.resolveDiagnosticOutput(selection, 'task', 0, signal)).toBeNull();
  });

  it('records both python primary and donor parents in lineage and inherits expert-review requirement from a generative donor', async () => {
    const f = await fixture();
    const pyPixels = pixels([120, 20, 30, 255, 40, 50, 60, 255, 80, 90, 100, 1]);
    const paidPixels = pixels([150, 20, 30, 255, 40, 50, 60, 255, 80, 90, 100, 1]);
    const mergedPixels = pixels([135, 20, 30, 255, 40, 50, 60, 255, 80, 90, 100, 1]);

    const pyPrimary = (await f.registry.registerOutput({ kind: 'python', pixels: pyPixels, input: f.source, effectiveMask: f.mask }, signal))!;
    const paidDonor = (await f.registry.registerOutput({ kind: 'image-service', pixels: paidPixels, input: f.source, effectiveMask: f.mask }, signal))!;
    expect(pyPrimary).not.toBeNull();
    expect(paidDonor).not.toBeNull();

    const primaryRef = (await f.registry.validatePythonReference({ id: 'previous-candidate', name: 'Previous candidate', role: 'reference', ...pyPixels }, signal))!;
    const donorRef = (await f.registry.validatePythonReference({ id: 'donor-candidate', name: 'Donor candidate', role: 'reference', ...paidPixels }, signal))!;
    expect(primaryRef).not.toBeNull();
    expect(donorRef).not.toBeNull();

    const merged = (await f.registry.registerOutput({
      kind: 'python',
      pixels: mergedPixels,
      input: f.source,
      effectiveMask: f.mask,
      pythonReference: primaryRef.asset,
      pythonReferenceToken: primaryRef.token,
      donorReference: donorRef.asset,
      donorReferenceToken: donorRef.token,
    }, signal))!;
    expect(merged).not.toBeNull();
    expect(f.registry.outputLineage(merged)).toMatchObject({
      pythonReferenceOutputId: pyPrimary.outputId,
      pythonReferencePixelDigest: pyPrimary.candidatePixelDigest,
      donorReferenceOutputId: paidDonor.outputId,
      donorReferencePixelDigest: paidDonor.candidatePixelDigest,
    });

    // Accept the merged candidate, then verify resolveCurrentRegionInput marks requiresExpertReview === true
    // because the donor parent is generative ('image-service').
    const accepted = (await f.review(merged, mergedPixels)).accepted!;
    expect(accepted).not.toBeNull();
    const resolved = await f.registry.resolveCurrentRegionInput({
      purpose: 'accepted-current-region',
      outputId: merged.outputId,
      acceptedReviewId: accepted.acceptedReviewId,
      selectionRevision: 1,
      scopeDigest: merged.scopeDigest,
      pixels: mergedPixels,
    }, 'task', 0, signal);
    expect(resolved).not.toBeNull();
    expect(resolved!.requiresExpertReview).toBe(true);
  });
});

describe('workingInputRegistry.continuation', () => {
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


  describe('private consumed-parent continuation review', () => {
    async function child(kind: 'accepted-current' | 'reviewed-repair') {
      const f = await fixture();
      const actual = await f.review(kind === 'accepted-current' ? 'accept' : 'revise');
      const consumed = kind === 'accepted-current'
        ? await f.registry.consume({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Change', source: f.source, mask: f.mask, maxCostMicros: 1000, imageService: service, workingInput: { activationId: (await f.registry.activate(f.currentRequest(actual.workingAcceptedReview!), signal))!.activationId, selectionRevision: 1, scopeDigest: f.output.scopeDigest, pixels: f.candidate } }, signal)
        : await f.registry.consumeRepair(f.imageRequest((await f.registry.activateRepair(f.activationRequest(actual.workingRepairReview!), signal))!), signal);
      expect(consumed).not.toBeNull();
      const pixels = px([120,20,30,255,40,50,60,255,80,90,100,1]);
      const output = (await f.registry.registerOutput({ kind: 'image-service', pixels, input: consumed!.pixels, inputToken: consumed!.token, effectiveMask: f.footprint }, signal))!;
      expect(output).not.toBeNull();
      const base = await f.prepare(output, pixels);
      const request = { ...base.request, continuationReview: { version: 'general-image-continuation-review-v1' as const, parentOutputId: f.output.outputId, parent: f.candidate } };
      return { f, output, request, base };
    }
    for (const kind of ['accepted-current', 'reviewed-repair'] as const) it(`binds actual ${kind} parent, exact canonical views and private digest`, async () => {
      const { f, request, base } = await child(kind);
      const prepared = (await f.registry.prepareReview(request, signal))!;
      expect(prepared).not.toBeNull();
      expect(prepared.request.continuationReview).toBeUndefined();
      expect(prepared.request.assets).toEqual(base.request.assets);
      expect(prepared.request.previews.at(-1)).toEqual(await createGeneralImagePreview(f.candidate, 'working-parent', 'reference'));
      expect(getVerifiedContinuationReview(prepared.request)).toMatchObject({ kind, assetId: 'working-parent', width: 3, height: 1 });
      expect(getVerifiedContinuationReview(request)).toBeNull();
      const baseline = f.registry.settleReviewOutcome(base.pending!.token, f.result('accept'), signal).workingAcceptedReview!;
      const accepted = f.registry.settleReviewOutcome(prepared.token, f.result('accept'), signal).workingAcceptedReview!;
      expect(accepted.reviewInputDigest).not.toBe(baseline.reviewInputDigest);
      const projected = { ...prepared.request }; copyVerifiedContinuationReview(prepared.request, projected);
      expect(getVerifiedContinuationReview(projected)).toEqual(getVerifiedContinuationReview(prepared.request));
      const replaced = { ...prepared.request, previews: [...prepared.request.previews] }; copyVerifiedContinuationReview(prepared.request, replaced);
      expect(getVerifiedContinuationReview(replaced)).toBeNull();
    });
    it('derives read-only parent crops from exact requested child crops', async () => {
      const { f, request } = await child('accepted-current');
      const crop = await createGeneralImagePreviewCrop(request.workingReview!.candidate, 'candidate', 'candidate', { x: 0, y: 0, width: 1, height: 1 });
      const prepared = (await f.registry.prepareReview({ ...request, previews: [...request.previews, crop] }, signal))!;
      expect(prepared.request.previews.at(-1)).toEqual(await createGeneralImagePreviewCrop(f.candidate, 'working-parent', 'reference', { x: 0, y: 0, width: 1, height: 1 }));
      expect(await f.registry.prepareReview({ ...request, previews: [...request.previews, { ...crop, dataUrl: request.previews[0]!.dataUrl }] }, signal)).toBeNull();
    });
    it('refuses wrong parent identity, pixels, dimensions, caller previews and unconsumed Python ancestry', async () => {
      const { f, request } = await child('reviewed-repair');
      for (const binding of [{ ...request.continuationReview, parentOutputId: 'forged' }, { ...request.continuationReview, parent: f.source }, { ...request.continuationReview, parent: { ...f.candidate, width: 1, height: 3 } }]) expect(await f.registry.prepareReview({ ...request, continuationReview: binding }, signal)).toBeNull();
      expect(await f.registry.prepareReview({ ...request, previews: [...request.previews, await createGeneralImagePreview(f.candidate, 'working-parent', 'reference')] }, signal)).toBeNull();
      const plain = (await f.prepare()).request;
      expect(await f.registry.prepareReview({ ...plain, continuationReview: request.continuationReview }, signal)).toBeNull();
    });
    it('keeps legacy canonical digest unchanged and refuses Stop-raced lineage resolution', async () => {
      const { f, request, base } = await child('accepted-current');
      const again = (await f.registry.prepareReview(base.request, signal))!;
      const first = f.registry.settleReviewOutcome(base.pending!.token, f.result('accept'), signal).workingAcceptedReview!;
      const second = f.registry.settleReviewOutcome(again.token, f.result('accept'), signal).workingAcceptedReview!;
      expect(first.reviewInputDigest).toBe(second.reviewInputDigest);
      expect(getVerifiedContinuationReview(again.request)).toBeNull();
      const pending = f.registry.prepareReview(request, signal); f.stop(); expect(await pending).toBeNull();
    });
    it('refuses changed critic scope, injected or deleted fields, and accessor projections', async () => {
      const { f, request } = await child('accepted-current');
      const prepared = (await f.registry.prepareReview(request, signal))!.request;
      for (const patch of [{ goal: 'Different goal' }, { requirements: [] }, { userDirections: ['Different direction'] }, { shareEvidence: false }, { feedback: 'Injected feedback' }, { journal: [] }, { remainingInspections: 0 }, { extraCriticInput: true }, { assets: [...prepared.assets] }, { previews: [...prepared.previews] }]) {
        const changed = { ...prepared, ...patch };
        copyVerifiedContinuationReview(prepared, changed);
        expect(getVerifiedContinuationReview(changed)).toBeNull();
      }
      const deleted = { ...prepared };
      Reflect.deleteProperty(deleted, 'goal');
      copyVerifiedContinuationReview(prepared, deleted);
      expect(getVerifiedContinuationReview(deleted)).toBeNull();
      const accessor = { ...prepared };
      Object.defineProperty(accessor, 'goal', { get: () => prepared.goal, enumerable: true });
      copyVerifiedContinuationReview(prepared, accessor);
      expect(getVerifiedContinuationReview(accessor)).toBeNull();
      const hidden = { ...prepared };
      Object.defineProperty(hidden, 'goal', { value: prepared.goal, enumerable: false });
      copyVerifiedContinuationReview(prepared, hidden);
      expect(getVerifiedContinuationReview(hidden)).toBeNull();
      for (const injected of [{ ...prepared, extra: undefined }, { ...prepared, [Symbol('extra')]: undefined }, Object.assign(Object.create({ inherited: true }), prepared) as GeneralImageModelRequest]) {
        copyVerifiedContinuationReview(prepared, injected);
        expect(getVerifiedContinuationReview(injected)).toBeNull();
      }
    });
    it('freezes the canonical evidence graph and preserves only sanctioned service projections', async () => {
      const { f, request } = await child('reviewed-repair');
      const crop = await createGeneralImagePreviewCrop(request.workingReview!.candidate, 'candidate', 'candidate', { x: 0, y: 0, width: 1, height: 1 });
      const prepared = (await f.registry.prepareReview({ ...request, repairReviewVersion: 'general-image-repair-input-v1', previews: [...request.previews, crop] }, signal))!.request;
      expect(Object.isFrozen(prepared)).toBe(true);
      expect(Reflect.set(prepared, 'previews', [])).toBe(false);
      expect(Reflect.set(prepared.assets[0]!, 'width', 1)).toBe(false);
      expect(Reflect.set(prepared.requirements[0]!, 'text', 'Changed')).toBe(false);
      expect(Reflect.set(prepared.userDirections, '0', 'Changed')).toBe(false);
      for (const preview of prepared.previews.filter(view => view.crop)) expect(Reflect.set(preview.crop!, 'x', 1)).toBe(false);
      const { repairReviewVersion: _removed, ...projected } = prepared;
      copyVerifiedContinuationReview(prepared, projected);
      expect(getVerifiedContinuationReview(projected)).toEqual(getVerifiedContinuationReview(prepared));
      expect(Object.isFrozen(projected)).toBe(true);
      const tightened = { ...projected, imageServicesAllowed: false };
      copyVerifiedContinuationReview(projected, tightened);
      expect(getVerifiedContinuationReview(tightened)).toEqual(getVerifiedContinuationReview(prepared));
      expect(Reflect.set(tightened, 'shareEvidence', false)).toBe(false);
      const widened = { ...tightened, imageServicesAllowed: true };
      copyVerifiedContinuationReview(tightened, widened);
      expect(getVerifiedContinuationReview(widened)).toBeNull();
      const reintroduced = { ...projected, repairReviewVersion: 'general-image-repair-input-v1' as const };
      copyVerifiedContinuationReview(projected, reintroduced);
      expect(getVerifiedContinuationReview(reintroduced)).toBeNull();
    });

  });
});

describe('workingInputRegistry.currentRegion', () => {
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
});

describe('workingInputRegistry.findingScoped', () => {
const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol');
const service = { provider: 'openai', model: 'test-image', executionRevision: 'openai-image-png-v2', maxCostMicrosPerCall: 1000 };
const signal = new AbortController().signal;
type Footprint = GeneralImageRepairServiceInput['footprint'];

const image = (width: number, height: number, pixel: (x: number, y: number) => readonly number[]): GeneralImagePixels => {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set(pixel(x, y), (y * width + x) * 4);
  return encodeGeneralImagePixels(width, height, rgba)!;
};
const alphaOnly = (width: number, height: number, inside: (x: number, y: number) => number) => image(width, height, (x, y) => [0, 0, 0, inside(x, y)]);
const bytes = (pixels: GeneralImagePixels) => decodeGeneralImagePixels(pixels)!;
const digest = async (pixels: GeneralImagePixels) => sha256Bytes(bytes(pixels));
/** Paints `paint` into every pixel the mask admits; alpha always stays the original's. */
const paste = (parent: GeneralImagePixels, mask: GeneralImagePixels, original: GeneralImagePixels, paint: (x: number, y: number) => readonly number[]) => {
  const p = bytes(parent), m = bytes(mask), o = bytes(original);
  return image(parent.width, parent.height, (x, y) => { const i = (y * parent.width + x) * 4; return m[i + 3]! > 0 ? [...paint(x, y).slice(0, 3), o[i + 3]!] : [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!]; });
};
const inPadded = (x: number, y: number, boxes: readonly GeneralImageInspectionRect[]) => boxes.some(box => x >= box.x - LIMITS.boxPadPx && x < box.x + box.width + LIMITS.boxPadPx && y >= box.y - LIMITS.boxPadPx && y < box.y + box.height + LIMITS.boxPadPx);

interface Frame { width: number; height: number; source: GeneralImageAsset; mask: GeneralImageAsset | null; footprint: GeneralImagePixels | null; parent: GeneralImagePixels }
function frame(width = 48, height = 32, options: { maskless?: boolean; taskPermissionParent?: boolean; permission?: (x: number, y: number) => number; base?: (x: number, y: number) => boolean } = {}): Frame {
  const source: GeneralImageAsset = { ...image(width, height, (x, y) => [(x * 5) % 256, (y * 7) % 256, (x + y) % 256, x === 0 && y === 0 ? 1 : 255]), id: 'source', name: 'Source', role: 'source' };
  const permission = options.permission ?? ((x: number) => x < width - 4 ? 255 : 0);
  const mask: GeneralImageAsset | null = options.maskless ? null : { ...alphaOnly(width, height, permission), id: 'mask', name: 'Mask', role: 'mask' };
  const p = mask ? bytes(mask) : null;
  const inBase = options.base ?? ((x: number, y: number) => x >= 8 && x < 24 && y >= 6 && y < 26);
  const footprint = options.taskPermissionParent ? mask : alphaOnly(width, height, (x, y) => inBase(x, y) ? (p ? p[(y * width + x) * 4 + 3]! : 255) : 0);
  const parent = paste(source, footprint ?? alphaOnly(width, height, () => 255), source, (x, y) => [200, (x * 3) % 256, (y * 11) % 256]);
  return { width, height, source, mask, footprint, parent };
}

async function registryFor(f: Frame) {
  const task = 'task';
  const registry = new WorkingInputRegistry({ taskId: task, source: f.source, mask: f.mask, imageService: service, policy, expiresAt: Date.now() + 600000, isCurrent: epoch => epoch === 0 });
  const planner: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000000, planAllowed: false, goal: 'Clean the subject edge', assets: [f.source, ...(f.mask ? [f.mask] : [])].map(({ rgbaBase64: _pixels, ...info }) => info), journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 8, imageServicesAllowed: true, imageService: service, maxImageCostMicros: 10000, requirements: [{ id: 'r1', text: 'Clean the edge', status: 'open' }, { id: 'r2', text: 'Preserve the rest', status: 'open' }], step: 1 };
  await registry.useContext(planner);
  const parent = (await registry.registerOutput({ kind: 'python', pixels: f.parent, input: f.source, effectiveMask: f.footprint }, signal))!;
  expect(parent).not.toBeNull();
  const scope = (proof: GeneralImageWorkingOutputProof) => ({ taskId: task, intentEpoch: 0, width: f.width, height: f.height, sourceSha256: proof.sourceSha256, protectionMaskSha256: proof.protectionMaskSha256, serviceContextDigest: proof.serviceContextDigest!, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text }) => ({ id, text })) });
  const result: GeneralImageModelTurnResult = { proposal: { kind: 'critique', verdict: 'revise', summary: 'The rim remains', issues: ['Pale rim by the leg'], metRequirementIds: ['r2'], unmetRequirementIds: ['r1'] }, receipt: { taskId: task, intentEpoch: 0, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: policy.critic.maxCostMicrosPerCall, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 30 } } };
  let revision = 0;
  async function revise(proof: GeneralImageWorkingOutputProof, pixels: GeneralImagePixels, local = false): Promise<GeneralImageRepairActivation> {
    const chainedLocal = registry.outputLineage(proof)?.purpose === 'reviewed-local-integration';
    const routing = chainedLocal ? { route: 'expert-critic', reason: 'generative-review' } as const : { route: 'critic', reason: 'critic' } as const;
    const { width, height, rgbaBase64 } = f.source;
    const request: GeneralImageModelRequest = { ...planner, role: 'critic', routing, requirements: planner.requirements.map(({ id, text }) => ({ id, text })), previews: [await createGeneralImagePreview(f.source, 'source', 'source'), await createGeneralImagePreview(pixels, 'candidate', 'candidate')], workingReview: { outputId: proof.outputId, scopeDigest: proof.scopeDigest, candidate: pixels }, ...(chainedLocal ? { continuationReview: { version: 'general-image-continuation-review-v1' as const, parentOutputId: 'source', parent: { width, height, rgbaBase64 } } } : {}) };
    const pending = (await registry.prepareReview(request, signal))!;
    expect(pending).not.toBeNull();
    const review: GeneralImageRepairReviewReceipt = registry.settleReviewOutcome(pending.token, { ...result, receipt: { ...result.receipt, route: routing.route, model: policy[routing.route].model, reservedMicros: policy[routing.route].maxCostMicrosPerCall } }, signal).workingRepairReview!;
    expect(review).not.toBeNull();
    revision += 1;
    const body = { version: GENERAL_IMAGE_PROTOCOL, ...scope(proof), outputId: review.outputId, reviseReviewId: review.reviseReviewId, reviewSequence: review.reviewSequence, selectionRevision: revision, scopeDigest: review.scopeDigest, effectiveMaskSha256: review.effectiveMaskSha256 };
    const activation = (local ? await registry.activateLocalRepair({ ...body, purpose: 'reviewed-local-integration' }, signal) as unknown as GeneralImageRepairActivation : await registry.activateRepair({ ...body, purpose: 'reviewed-repair' }, signal))!;
    expect(activation).not.toBeNull();
    return activation;
  }
  const request = (activation: GeneralImageRepairActivation, pixels: GeneralImagePixels, footprint: Footprint): GeneralImageServiceRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: 0, prompt: 'Remove the rim', source: f.source, mask: f.mask, maxCostMicros: 1000, imageService: service, repairInput: { purpose: 'reviewed-repair', activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels, footprint } });
  return { registry, parent, revise, request };
}
const scoped = (boxes: GeneralImageInspectionRect[], base: Footprint = { kind: 'task-permission' }, outwardPx = 6): Footprint => ({ kind: 'finding-scoped', base: base as Extract<Footprint, { kind: 'task-permission' | 'retained-mask' }>, boxes, outwardPx });

describe('finding-scoped REPAIR through the working-input registry', () => {
  it('admits a finding-scoped repair whose recomputed mask stays inside permission and binds the child to it', async () => {
    const f = frame(48, 32, { permission: (x, y) => x < 44 ? (y % 3 ? 255 : 128) : 0 });
    const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
    const box = { x: 25, y: 12, width: 4, height: 4 };
    const consumed = (await r.registry.consumeRepair(r.request(activation, f.parent, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(consumed).not.toBeNull();
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 48, height: 32 })!;
    expect(consumed.effectiveMask).toEqual({ width: derived.width, height: derived.height, rgbaBase64: derived.rgbaBase64 });
    const m = bytes(consumed.effectiveMask!), p = bytes(f.mask!);
    for (let i = 3; i < m.length; i += 4) expect(m[i]!).toBeLessThanOrEqual(p[i]!);
    expect([m[(13 * 48 + 26) * 4 + 3], m[(12 * 48 + 26) * 4 + 3]]).toEqual([255, 128]); // the box, just outside the parent's footprint, is now editable at permission alpha
    const child = paste(f.parent, consumed.effectiveMask!, f.source, () => [10, 20, 30]);
    const output = (await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    expect(output).not.toBeNull();
    expect(output.effectiveMaskSha256).toBe(await digest(derived));
    expect(r.registry.outputLineage(output)).toMatchObject({ purpose: 'reviewed-repair', parentOutputId: r.parent.outputId, effectiveMaskSha256: await digest(derived) });
  });

  it('property: 200 random masks, permissions and boxes admit only support inside padded boxes and permission, and preserve the parent outside them', async () => {
    let seed = 11; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let admitted = 0;
    for (let trial = 0; trial < 200; trial += 1) {
      const W = 24 + Math.floor(random() * 24), H = 16 + Math.floor(random() * 24);
      const cx = W * random(), cy = H * random(), radius = 3 + random() * 10, hole = random() * W;
      const f = frame(W, H, { maskless: random() < 0.2, taskPermissionParent: random() < 0.25, permission: (x, y) => Math.abs(x - hole) < 2 ? 0 : (x * 31 + y * 17) % 5 === 0 ? 90 : 255, base: (x, y) => Math.hypot(x - cx, y - cy) < radius });
      if (!f.footprint && !f.mask && trial % 2) continue;
      const boxes = Array.from({ length: 1 + Math.floor(random() * 4) }, () => { const width = 1 + Math.floor(random() * 6), height = 1 + Math.floor(random() * 6); return { x: Math.floor(random() * (W - width)), y: Math.floor(random() * (H - height)), width, height }; });
      const base: Footprint = f.footprint === f.mask ? { kind: 'task-permission' } : { kind: 'retained-mask', pixels: f.footprint! };
      const outwardPx = 4 + Math.floor(random() * 17);
      const derived = deriveGeneralImageFindingScopedMask({ base: base.kind === 'retained-mask' ? f.footprint : null, permission: f.mask, citedBoxes: boxes, outwardPx, width: W, height: H });
      const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
      const consumed = await r.registry.consumeRepair(r.request(activation, f.parent, scoped(boxes, base, outwardPx)), signal);
      if (!derived) { expect(consumed).toBeNull(); continue; }
      admitted += 1;
      expect(consumed!.effectiveMask).toEqual({ width: W, height: H, rgbaBase64: derived.rgbaBase64 });
      const mask = bytes(derived), permission = f.mask ? bytes(f.mask) : null;
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const a = mask[(y * W + x) * 4 + 3]!;
        if (a) { expect(inPadded(x, y, boxes)).toBe(true); expect(a).toBe(permission ? permission[(y * W + x) * 4 + 3]! : 255); }
      }
      const child = paste(f.parent, derived, f.source, (x, y) => [(x * 13) % 256, 255 - y, 77]);
      expect(verifyWorkingImagePreservation(f.source, f.parent, child, f.mask, derived)).toBe(true);
      const c = bytes(child), parent = bytes(f.parent), source = bytes(f.source);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        expect(c[i + 3]).toBe(source[i + 3]);
        if (!inPadded(x, y, boxes)) expect([c[i], c[i + 1], c[i + 2]]).toEqual([parent[i], parent[i + 1], parent[i + 2]]);
      }
      const output = await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed!.pixels, inputToken: consumed!.token, effectiveMask: consumed!.effectiveMask }, signal);
      expect(output?.effectiveMaskSha256).toBe(await digest(derived));
      // One byte changed outside the derived mask is refused.
      const outside = Array.from({ length: W * H }, (_, index) => index).find(index => mask[index * 4 + 3] === 0 && (!permission || permission[index * 4 + 3]! > 0));
      if (outside !== undefined) { const tampered = bytes(child); tampered[outside * 4] = (tampered[outside * 4]! + 1) % 256; expect(verifyWorkingImagePreservation(f.source, f.parent, encodeGeneralImagePixels(W, H, tampered)!, f.mask, derived)).toBe(false); }
    }
    expect(admitted).toBeGreaterThan(100);
  }, 60_000);

  it('chains finding-scoped repairs from the first base, not the narrowed mask', async () => {
    const f = frame(64, 40, { base: (x, y) => x >= 8 && x < 40 && y >= 4 && y < 36 });
    const r = await registryFor(f); const first = await r.revise(r.parent, f.parent);
    const near = { x: 10, y: 6, width: 4, height: 4 };
    const consumed = (await r.registry.consumeRepair(r.request(first, f.parent, scoped([near], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const childPixels = paste(f.parent, consumed.effectiveMask!, f.source, () => [1, 2, 3]);
    const child = (await r.registry.registerOutput({ kind: 'image-service', pixels: childPixels, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    // A later finding inside the original base but far outside the narrowed mask.
    const far = { x: 34, y: 28, width: 4, height: 4 };
    const narrowed = bytes(consumed.effectiveMask!); expect(narrowed[(29 * 64 + 35) * 4 + 3]).toBe(0);
    const second = await r.revise(child, childPixels);
    expect(await r.registry.consumeRepair(r.request(second, childPixels, scoped([far], { kind: 'retained-mask', pixels: consumed.effectiveMask! })), signal)).toBeNull();
    const third = await r.revise(child, childPixels);
    const chained = (await r.registry.consumeRepair(r.request(third, childPixels, scoped([far], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(chained).not.toBeNull();
    expect(bytes(chained.effectiveMask!)[(29 * 64 + 35) * 4 + 3]).toBe(255);
    const grandPixels = paste(childPixels, chained.effectiveMask!, f.source, () => [4, 5, 6]);
    const grand = (await r.registry.registerOutput({ kind: 'image-service', pixels: grandPixels, input: chained.pixels, inputToken: chained.token, effectiveMask: chained.effectiveMask }, signal))!;
    // A plain retained-mask repair of a scoped output stays on its own narrowed mask, and keeps the base for later.
    const fourth = await r.revise(grand, grandPixels);
    expect(await r.registry.consumeRepair(r.request(fourth, grandPixels, { kind: 'retained-mask', pixels: f.footprint! }), signal)).toBeNull();
    const fifth = await r.revise(grand, grandPixels);
    const plain = (await r.registry.consumeRepair(r.request(fifth, grandPixels, { kind: 'retained-mask', pixels: chained.effectiveMask! }), signal))!;
    expect(plain).not.toBeNull();
    const greatPixels = paste(grandPixels, plain.effectiveMask!, f.source, () => [7, 8, 9]);
    const great = (await r.registry.registerOutput({ kind: 'image-service', pixels: greatPixels, input: plain.pixels, inputToken: plain.token, effectiveMask: plain.effectiveMask }, signal))!;
    const sixth = await r.revise(great, greatPixels);
    expect(await r.registry.consumeRepair(r.request(sixth, greatPixels, scoped([near], { kind: 'retained-mask', pixels: f.footprint! })), signal)).not.toBeNull();
  });

  it('chains a task-permission base and admits it only where the parent truly used task permission', async () => {
    const f = frame(48, 32, { taskPermissionParent: true });
    const r = await registryFor(f); const first = await r.revise(r.parent, f.parent);
    const consumed = (await r.registry.consumeRepair(r.request(first, f.parent, scoped([{ x: 30, y: 20, width: 3, height: 3 }])), signal))!;
    expect(consumed).not.toBeNull();
    const childPixels = paste(f.parent, consumed.effectiveMask!, f.source, () => [9, 9, 9]);
    const child = (await r.registry.registerOutput({ kind: 'image-service', pixels: childPixels, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    const second = await r.revise(child, childPixels);
    expect(await r.registry.consumeRepair(r.request(second, childPixels, scoped([{ x: 4, y: 4, width: 3, height: 3 }])), signal)).not.toBeNull();
    const g = frame(48, 32); const s = await registryFor(g); const activation = await s.revise(s.parent, g.parent);
    expect(await s.registry.consumeRepair(s.request(activation, g.parent, scoped([{ x: 10, y: 10, width: 3, height: 3 }])), signal)).toBeNull();
  });

  it('refuses tampered bases, permission escape, a client-substituted narrowed mask, out-of-mask edits and finding-scoped local repair', async () => {
    const f = frame(48, 32); const box = { x: 25, y: 12, width: 4, height: 4 };
    const tamperedBase = bytes(f.footprint!); tamperedBase[(20 * 48 + 30) * 4 + 3] = 255;
    const escape = bytes(f.footprint!); escape[(10 * 48 + 46) * 4 + 3] = 255;
    for (const base of [encodeGeneralImagePixels(48, 32, tamperedBase)!, encodeGeneralImagePixels(48, 32, escape)!, f.mask!]) {
      const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
      expect(await r.registry.consumeRepair(r.request(activation, f.parent, scoped([box], { kind: 'retained-mask', pixels: base })), signal)).toBeNull();
    }
    const r = await registryFor(f);
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 48, height: 32 })!;
    const activation = await r.revise(r.parent, f.parent);
    expect(await r.registry.consumeRepair(r.request(activation, f.parent, { kind: 'retained-mask', pixels: derived }), signal)).toBeNull();
    const again = await r.revise(r.parent, f.parent);
    const consumed = (await r.registry.consumeRepair(r.request(again, f.parent, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const child = paste(f.parent, f.footprint!, f.source, () => [50, 60, 70]);
    // Edits across the whole retained footprint fall outside the recomputed mask, under either mask claim.
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal)).toBeNull();
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: f.footprint }, signal)).toBeNull();
    const inside = paste(f.parent, consumed.effectiveMask!, f.source, () => [50, 60, 70]);
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: inside, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal)).toBeNull();
  });

  it('admits finding-scoped local REPAIR integration, preserves REPAIR outside finding_mask, and refuses tampered outputs', async () => {
    const f = frame(64, 40, { base: (x, y) => x >= 8 && x < 56 && y >= 4 && y < 36 }); const box = { x: 10, y: 10, width: 4, height: 4 };
    const local = await registryFor(f);
    const generated = paste(f.source, f.footprint!, f.source, () => [90, 90, 90]);
    const output = (await local.registry.registerOutput({ kind: 'image-service', pixels: generated, input: f.source, effectiveMask: f.footprint }, signal))!;
    const request = (activation: GeneralImageRepairActivation, footprint: Footprint) => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'print(1)', assets: [f.source, f.mask!], localRepairInput: { purpose: 'reviewed-local-integration' as const, activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels: generated, footprint, parent: { kind: 'original' as const } } });
    const scopedActivation = await local.revise(output, generated, true);
    const consumed = (await local.registry.consumeLocalRepair(request(scopedActivation, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(consumed).not.toBeNull();
    expect(consumed.findingScoped).toBe(true);
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 64, height: 40 })!;
    expect(consumed.effectiveMask).toEqual({ width: 64, height: 40, rgbaBase64: derived.rgbaBase64 });
    // An edit that modifies pixels inside finding_mask while preserving REPAIR outside finding_mask registers cleanly.
    const refined = paste(generated, consumed.effectiveMask!, f.source, () => [120, 40, 200]);
    const registered = await local.registry.registerOutput({ kind: 'python', pixels: refined, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask, localRepairBaseline: consumed.proposal }, signal);
    expect(registered).not.toBeNull();
    expect(registered!.effectiveMaskSha256).toBe(await digest(derived));
    // Tampering with pixels outside finding_mask (e.g. x=45 inside wider footprint) is refused.
    const escapedActivation = await local.revise(output, generated, true);
    const escapedConsumed = (await local.registry.consumeLocalRepair(request(escapedActivation, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const wideEdit = paste(generated, f.footprint!, f.source, () => [250, 250, 250]);
    expect(await local.registry.registerOutput({ kind: 'python', pixels: wideEdit, input: escapedConsumed.pixels, inputToken: escapedConsumed.token, effectiveMask: escapedConsumed.effectiveMask, localRepairBaseline: escapedConsumed.proposal }, signal)).toBeNull();
    // Plain retained-mask local repair still works when full-mask scope is requested.
    const plain = await local.revise(output, generated, true);
    expect(await local.registry.consumeLocalRepair(request(plain, { kind: 'retained-mask', pixels: f.footprint! }), signal)).not.toBeNull();
  });

  it('binds chained local repair to the reviewed REPAIR bytes when the request falls back to the last registered mask', async () => {
    const f = frame(100, 80, { base: (x, y) => x >= 12 && x < 80 && y >= 20 && y < 70 });
    const local = await registryFor(f);
    const request = (activation: GeneralImageRepairActivation, pixels: GeneralImagePixels, footprint: Footprint) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task',
      intentEpoch: 0,
      program: 'def edit(images, context): return images["REPAIR"]',
      assets: [f.source, f.mask!],
      repairScope: 'finding-boxes' as const,
      localRepairInput: { purpose: 'reviewed-local-integration' as const, activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels, footprint, parent: { kind: 'original' as const } },
    });
    const firstBox = { x: 11, y: 24, width: 2, height: 2 };
    const activate = await local.revise(local.parent, f.parent, true);
    const first = (await local.registry.consumeLocalRepair(request(activate, f.parent, scoped([firstBox], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(first).not.toBeNull();
    const narrowMask = first.effectiveMask!;
    const repaired = paste(f.parent, narrowMask, f.source, () => [90, 40, 10]);
    const child = (await local.registry.registerOutput({ kind: 'python', pixels: repaired, input: first.pixels, inputToken: first.token, effectiveMask: narrowMask, localRepairBaseline: first.proposal }, signal))!;
    expect(child).not.toBeNull();
    const next = await local.revise(child, repaired, true);
    const inherited = { kind: 'retained-mask' as const, pixels: narrowMask };
    expect(await local.registry.consumeLocalRepair(request(next, repaired, { kind: 'retained-mask', pixels: f.footprint! }), signal)).toBeNull();
    expect(await local.registry.consumeLocalRepair(request(next, f.parent, inherited), signal)).toBeNull();
    const continued = (await local.registry.consumeLocalRepair(request(next, repaired, inherited), signal))!;
    expect(continued).toMatchObject({ proposal: repaired, effectiveMask: narrowMask, preserveProposal: true, findingScoped: false });
    const final = paste(repaired, narrowMask, f.source, () => [99, 40, 10]);
    const registration = { kind: 'python' as const, input: continued.pixels, inputToken: continued.token, effectiveMask: narrowMask, localRepairBaseline: continued.proposal };
    const erased = paste(f.source, narrowMask, f.source, () => [99, 40, 10]);
    expect(await local.registry.registerOutput({ ...registration, pixels: erased }, signal)).toBeNull();
    const grandchild = (await local.registry.registerOutput({ ...registration, pixels: final }, signal))!;
    expect(local.registry.outputLineage(grandchild)).toMatchObject({ parentOutputId: null, integrationOutputId: child.outputId, effectiveMaskSha256: child.effectiveMaskSha256 });

    const later = await local.revise(grandchild, final, true);
    const farBox = { x: 64, y: 54, width: 3, height: 3 };
    const far = await local.registry.consumeLocalRepair(request(later, final, scoped([farBox], { kind: 'retained-mask', pixels: f.footprint! })), signal);
    expect(far).toMatchObject({ proposal: final, preserveProposal: true, findingScoped: true });
    const offset = (farBox.y * f.width + farBox.x) * 4 + 3;
    expect(bytes(narrowMask)[offset]).toBe(0);
    expect(bytes(far!.effectiveMask!)[offset]).toBe(255);
  });

  it('subtracts dilated person masks (default 4 px margin) from finding-scoped and retained-mask repairs while registering the post-subtraction digest', async () => {
    const W = 48, H = 32;
    const f = frame(W, H, { maskless: true, base: (x, y) => x >= 6 && x < 24 && y >= 6 && y < 26 });
    const person = new Uint8Array(W * H);
    for (let y = 10; y < 22; y += 1) for (let x = 26; x < 38; x += 1) person[y * W + x] = 255;

    const r = await registryFor(f);
    const activation = await r.revise(r.parent, f.parent);
    const seamBox = { x: 18, y: 10, width: 14, height: 12 };
    const consumed = (await r.registry.consumeRepair(
      r.request(activation, f.parent, scoped([seamBox], { kind: 'retained-mask', pixels: f.footprint! }, 10)),
      signal,
      { masks: [person] },
    ))!;
    expect(consumed).not.toBeNull();
    const m = bytes(consumed.effectiveMask!);
    // Nothing inside person (x=26..37, y=10..21) or within 4 px of it (x=22..41, y=6..25) may remain editable.
    for (let y = 6; y < 26; y += 1) {
      for (let x = 22; x < 42; x += 1) {
        expect(m[(y * W + x) * 4 + 3], `pixel (${x},${y}) within 4 px of person`).toBe(0);
      }
    }
    // Editable pixels clear of the 4 px person margin (e.g. x=18, y=14) remain active.
    expect(m[(14 * W + 18) * 4 + 3]).toBe(255);
    const child = paste(f.parent, consumed.effectiveMask!, f.source, () => [12, 34, 56]);
    const output = await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal);
    expect(output).not.toBeNull();
    expect(output!.effectiveMaskSha256).toBe(await digest(consumed.effectiveMask!));
  });
});
});

describe('workingInputRegistry.localRepair', () => {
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
});

describe('workingInputRegistry.nativeBase', () => {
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
});

describe('workingInputRegistry.repair', () => {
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
      const escaping=px([255,255,255,255,255,255,255,0,255,255,255,255]);
      expect(await f.registry.registerOutput({kind:'python',pixels:f.candidate,input:f.source,effectiveMask:escaping},signal)).toBeNull();
      expect(await f.registry.consumeRepair(f.imageRequest(activation,f.candidate,{kind:'retained-mask',pixels:escaping}),signal)).toBeNull();
      const consumed=await f.registry.consumeRepair(f.imageRequest(activation),signal);expect(consumed).not.toBeNull();const child=px([120,20,30,255,40,50,60,255,80,90,100,1]);expect(await f.registry.registerOutput({kind:'image-service',pixels:child,input:consumed!.pixels,inputToken:consumed!.token,effectiveMask:f.mask},signal)).toBeNull();
      expect(await f.registry.consumeRepair(f.imageRequest(activation),signal)).toBeNull();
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
});

describe('workingImagePreservation', () => {
  const pixels = (values: number[]) => encodeGeneralImagePixels(values.length / 4, 1, Uint8Array.from(values))!;

  describe('working image dual preservation', () => {
    const original = pixels([10, 20, 30, 255, 40, 50, 60, 1, 70, 80, 90, 0]);
    const permission = pixels([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0]);
    const secondEdit = pixels([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0]);
    const incumbent = pixels([100, 20, 30, 255, 40, 50, 60, 1, 70, 80, 90, 0]);
    const result = pixels([100, 20, 30, 255, 140, 50, 60, 1, 70, 80, 90, 0]);

    it('retains the earlier accepted edit outside the later edit without restoring ORIGINAL', () => {
      expect(verifyWorkingImagePreservation(original, incumbent, result, permission, secondEdit)).toBe(true);
      expect(verifyWorkingImagePreservation(original, incumbent, original, permission, secondEdit)).toBe(false);
    });

    it('checks ORIGINAL permission independently of the later effective support', () => {
      const unbounded = pixels([100, 20, 30, 255, 140, 50, 60, 1, 71, 80, 90, 0]);
      expect(verifyWorkingImagePreservation(original, incumbent, unbounded, permission, null)).toBe(false);
      expect(verifyWorkingImagePreservation(original, unbounded, result, permission, secondEdit)).toBe(false);
    });

    it('preserves protected hidden RGB and exact low alpha without a canvas round trip', () => {
      const changedAlpha = pixels([100, 20, 30, 255, 140, 50, 60, 2, 70, 80, 90, 0]);
      expect(verifyWorkingImagePreservation(original, incumbent, changedAlpha, permission, secondEdit)).toBe(false);
      expect(verifyWorkingImagePreservation(original, changedAlpha, result, permission, secondEdit)).toBe(false);
    });

    it('refuses malformed pixels and every substituted geometry', () => {
      expect(verifyWorkingImagePreservation(original, { ...incumbent, rgbaBase64: '?' }, result, permission, secondEdit)).toBe(false);
      for (const position of ['current', 'candidate', 'permission', 'effective'] as const) {
        const wrong = pixels([1, 2, 3, 255]);
        expect(verifyWorkingImagePreservation(original, position === 'current' ? wrong : incumbent, position === 'candidate' ? wrong : result, position === 'permission' ? wrong : permission, position === 'effective' ? wrong : secondEdit)).toBe(false);
      }
    });
  });
});
