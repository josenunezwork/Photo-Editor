import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createRoutingPolicy } from './providerRouting';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { reconstructWorkingInputReview } from './workingInputReview';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { verifyWorkerQualityReview } from './workingInputReview';
import { WorkingInputRegistry, getWorkingImageExecutionIdentity, getDiagnosticOutputReadIdentity } from './workingInputRegistry';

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
