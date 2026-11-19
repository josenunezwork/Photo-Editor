import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { GeneralImageServiceScheduler } from './serviceScheduler';
import { ImageServiceFailure } from './imageServiceFailure';
import { WorkingInputRegistry } from './workingInputRegistry';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

const origin='http://127.0.0.1:38481',token='a'.repeat(64);
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const descriptor={provider:'fixture',model:'fixture',maxCostMicrosPerCall:100,executionRevision:'fixture-v1'};
const pixels=(values:number[])=>encodeGeneralImagePixels(values.length/4,1,Uint8Array.from(values))!;
const source={id:'source',name:'Source',role:'source' as const,...pixels([10,20,30,255,40,50,60,1,70,80,90,0])};
const mask={id:'mask',name:'Mask',role:'mask' as const,...pixels([0,0,0,255,0,0,0,255,0,0,0,0])};
const candidate=pixels([100,20,30,255,40,50,60,1,70,80,90,0]);
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
async function fixture(imageEnabled=false,parent:'python'|'image-service'='python',withMask=true){
 const assets=[source,...(withMask?[mask]:[])];
 const context:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000,planAllowed:true,goal:'Tint the first subject',assets:assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:imageEnabled,...(imageEnabled?{imageService:descriptor}:{}),maxImageCostMicros:imageEnabled?1000:0,requirements:[{id:'req-1',text:'Tint the first subject',status:'open'}],step:1};
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:imageEnabled?descriptor:null})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>({proposal:request.role==='critic'?{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}:{kind:'question',question:'Which tint?',options:[]},receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}})),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:candidate,summary:'Edited subject',measurements:{},chargedMicros:100,costStatus:'upper-bound'}))};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate',pixels:candidate,report:{summary:'Edited subject',measurements:{}}})),cancel:vi.fn(async()=>{})};
 const port=await new Promise<number>((resolve,reject)=>{const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const address=listener.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));listener.close(()=>resolve(address.port));});});
 service=createGeneralImageWorkerService({backend,runner,origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 expect((await call('turn',context)).status).toBe(200);
 const produced=parent==='python'?await call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets}):await call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint the first subject',source,mask:withMask?mask:null,...(withMask?{maskOrigin:'person' as const}:{}),imageService:descriptor,maxCostMicros:100});expect(produced.status).toBe(200);
 const output=(await produced.json()).workingOutput as GeneralImageWorkingOutputProof;expect(output).toMatchObject({kind:parent,serviceContextDigest:imageEnabled?expect.any(String):null});
 const review:GeneralImageModelRequest={...context,role:'critic',routing:parent==='image-service'?{route:'expert-critic',reason:'generative-review'}:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{id:'req-1',text:'Tint the first subject'}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate}};
 const accept=async()=>{const response=await call('turn',review);expect(response.status).toBe(200);const result=await response.json() as GeneralImageModelTurnResult;const accepted=result.workingAcceptedReview;expect(accepted).toMatchObject({outputId:output.outputId});return accepted!;};
 const request=(accepted:Pick<GeneralImageWorkingAcceptedReview,'acceptedReviewId'>,selectionRevision=1):GeneralImageNativeAdjustmentBaseRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'native-adjustment',taskId:'task',intentEpoch:0,outputId:output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision,scopeDigest:output.scopeDigest,sourceSha256:output.sourceSha256,protectionMaskSha256:output.protectionMaskSha256,serviceContextDigest:output.serviceContextDigest,width:source.width,height:source.height,goal:context.goal,userDirections:context.userDirections,requirements:context.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})})),candidate,footprint:output.effectiveMaskSha256===null?{kind:'original-permission',maskSha256:null}:{kind:'registered-effective-mask',maskSha256:output.effectiveMaskSha256}});
 const consume=(attestation:GeneralImageNativeAdjustmentBaseAttestation):GeneralImageNativeAdjustmentBaseConsumeRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'native-adjustment',taskId:attestation.taskId,intentEpoch:attestation.intentEpoch,attestationId:attestation.attestationId,selectionRevision:attestation.selectionRevision,scopeDigest:attestation.scopeDigest});
 return{backend,runner,call,context,output,review,accept,request,consume};
}

describe('local native adjustment base attestation over authenticated HTTP',()=>{
 it('advertises only real native handlers independently from image consent and provider availability',async()=>{
  const f=await fixture(),status=await(await f.call('status')).json();expect(status.nativeAdjustmentStep).toEqual({version:'general-image-native-adjustment-step-v1',executionRevision:'native-adjustment-continuation-v1',ready:true});expect(status.workingInput.ready).toBe(false);
  const accepted=await f.accept(),calls=vi.mocked(f.backend.status).mock.calls.length,models=vi.mocked(f.backend.propose).mock.calls.length,experiments=vi.mocked(f.runner.experiment).mock.calls.length;
  vi.mocked(f.backend.status).mockRejectedValue(new Error('Provider unavailable'));
  const response=await f.call('native-adjustment/attest-base',f.request(accepted));expect(response.status).toBe(200);const attestation=await response.json() as GeneralImageNativeAdjustmentBaseAttestation;expect(attestation.serviceContextDigest).toBeNull();expect(attestation).not.toHaveProperty('candidate');
  const consumed=await f.call('native-adjustment/consume-base',f.consume(attestation));expect(consumed.status).toBe(200);expect(await consumed.json()).toEqual({...f.consume(attestation),consumed:true});expect((await f.call('native-adjustment/consume-base',f.consume(attestation))).status).toBe(409);
  expect((await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Unauthorized image edit',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId:attestation.attestationId,selectionRevision:1,scopeDigest:attestation.scopeDigest,pixels:candidate}})).status).toBe(409);
  expect(f.backend.status).toHaveBeenCalledTimes(calls);expect(f.backend.propose).toHaveBeenCalledTimes(models);expect(f.runner.experiment).toHaveBeenCalledTimes(experiments);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it.each([false,true])('attests the actual registered footprint, including explicit original permission (masked=%s)',async withMask=>{
  const f=await fixture(false,'python',withMask),accepted=await f.accept(),response=await f.call('native-adjustment/attest-base',f.request(accepted));expect(response.status).toBe(200);const attestation=await response.json();expect(attestation.footprint).toEqual(withMask?{kind:'registered-effective-mask',maskSha256:f.output.effectiveMaskSha256}:{kind:'original-permission',maskSha256:null});
 });
 it('accepts an independently reviewed image parent without issuing or consuming image activation',async()=>{
  const f=await fixture(true,'image-service'),accepted=await f.accept(),calls=vi.mocked(f.backend.imageEdit).mock.calls.length;
  const response=await f.call('native-adjustment/attest-base',f.request(accepted));expect(response.status).toBe(200);const attestation=await response.json() as GeneralImageNativeAdjustmentBaseAttestation;expect((await f.call('native-adjustment/consume-base',f.consume(attestation))).status).toBe(200);expect(f.backend.imageEdit).toHaveBeenCalledTimes(calls);
  const image:GeneralImageServiceRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint again',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId:attestation.attestationId,selectionRevision:attestation.selectionRevision,scopeDigest:attestation.scopeDigest,pixels:candidate}};
  expect((await f.call('image-edit',image)).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(calls);
 });
 it('keeps native consumption independent from an equal-revision image activation',async()=>{
  const f=await fixture(true),accepted=await f.accept(),nativeRequest=f.request(accepted),issued=await f.call('native-adjustment/attest-base',nativeRequest);expect(issued.status).toBe(200);const attestation=await issued.json() as GeneralImageNativeAdjustmentBaseAttestation;
  const {candidate:_pixels,footprint:_mask,purpose:_purpose,...activationRequest}=nativeRequest;
  const activated=await f.call('working-input/activate',activationRequest);expect(activated.status).toBe(200);const activation=await activated.json();
  expect((await f.call('native-adjustment/consume-base',f.consume(attestation))).status).toBe(200);
  expect((await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint again',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId:activation.activationId,selectionRevision:1,scopeDigest:nativeRequest.scopeDigest,pixels:candidate}})).status).toBe(200);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('preserves the global uncertainty fence after an unknown paid image outcome',async()=>{
  const f=await fixture(true),accepted=await f.accept(),nativeRequest=f.request(accepted),issued=await f.call('native-adjustment/attest-base',nativeRequest);expect(issued.status).toBe(200);const attestation=await issued.json() as GeneralImageNativeAdjustmentBaseAttestation;
  const {candidate:_pixels,footprint:_mask,purpose:_purpose,...activationRequest}=nativeRequest;
  const activated=await f.call('working-input/activate',activationRequest);expect(activated.status).toBe(200);const activation=await activated.json();
  vi.mocked(f.backend.imageEdit).mockRejectedValue(new ImageServiceFailure('unknown','unknown'));
  expect((await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint again',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId:activation.activationId,selectionRevision:1,scopeDigest:nativeRequest.scopeDigest,pixels:candidate}})).status).toBe(422);
  expect((await f.call('native-adjustment/consume-base',f.consume(attestation))).status).toBe(409);expect((await f.call('native-adjustment/attest-base',f.request(accepted,2))).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('revokes older native purpose authority when a newer image selection is activated',async()=>{
  const f=await fixture(true),accepted=await f.accept(),nativeRequest=f.request(accepted),issued=await f.call('native-adjustment/attest-base',nativeRequest);expect(issued.status).toBe(200);const attestation=await issued.json() as GeneralImageNativeAdjustmentBaseAttestation;
  const {candidate:_pixels,footprint:_mask,purpose:_purpose,...activationRequest}=nativeRequest;
  expect((await f.call('working-input/activate',{...activationRequest,selectionRevision:2})).status).toBe(200);expect((await f.call('native-adjustment/consume-base',f.consume(attestation))).status).toBe(409);
 });
 it.each(['missing-context','wrong-base','insufficient-slots','unknown-requirement'] as const)('refuses a native model proposal outside admitted planning context (%s)',async invalid=>{
  const f=await fixture(),operation={adjustment:'brightness-contrast' as const,values:{brightness:0.1,contrast:0},name:'Light'};
  vi.mocked(f.backend.propose).mockImplementationOnce(async request=>({proposal:{kind:'native-adjustment-step',base:'CURRENT',operations:invalid==='insufficient-slots'?[operation,operation]:[operation],explanation:'Adjust the accepted image',requirementIds:[invalid==='unknown-requirement'?'foreign':'req-1']},receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:10,usage:null}}));
  const planning={version:'general-image-native-adjustment-step-v1',bases:invalid==='wrong-base'?['ORIGINAL']:['CURRENT'],remainingOperations:1};
  expect((await f.call('turn',{...f.context,...(invalid==='missing-context'?{}:{nativeAdjustmentStep:planning})})).status).toBe(502);expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('returns a valid bounded native proposal without executing any adjustment in the worker',async()=>{
  const f=await fixture();await f.accept();
  vi.mocked(f.backend.propose).mockImplementationOnce(async request=>({proposal:{kind:'native-adjustment-step',base:'CURRENT',operations:[{adjustment:'brightness-contrast',values:{brightness:0.1,contrast:0},name:'Light'}],explanation:'Adjust the accepted image',requirementIds:['req-1']},receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:10,usage:null}}));
  const response=await f.call('turn',{...f.context,nativeAdjustmentStep:{version:'general-image-native-adjustment-step-v1',bases:['CURRENT'],remainingOperations:1}});expect(response.status).toBe(200);expect((await response.json()).proposal).toMatchObject({kind:'native-adjustment-step',base:'CURRENT'});expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('reports update required when its real attestation handler is absent',async()=>{
  const f=await fixture(),accepted=await f.accept(),original=WorkingInputRegistry.prototype.attestNativeBase;
  Reflect.set(WorkingInputRegistry.prototype,'attestNativeBase',undefined);
  try{const models=vi.mocked(f.backend.propose).mock.calls.length;expect((await(await f.call('status')).json()).nativeAdjustmentStep.ready).toBe(false);expect((await f.call('native-adjustment/attest-base',f.request(accepted))).status).toBe(426);expect((await f.call('turn',{...f.context,nativeAdjustmentStep:{version:'general-image-native-adjustment-step-v1',bases:['ORIGINAL'],remainingOperations:4}})).status).toBe(426);expect(f.backend.propose).toHaveBeenCalledTimes(models);}finally{WorkingInputRegistry.prototype.attestNativeBase=original;}
 });
 it('retains the existing per-task mutex through local attestation',async()=>{
  const f=await fixture(),accepted=await f.accept();let entered!:()=>void,release!:()=>void,queued!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),waiting=new Promise<void>(resolve=>{queued=resolve;});
  const original=WorkingInputRegistry.prototype.attestNativeBase;
  vi.spyOn(WorkingInputRegistry.prototype,'attestNativeBase').mockImplementation(async function(this:WorkingInputRegistry,...args){const result=await original.apply(this,args);entered();await gate;return result;});
  const pending=f.call('native-adjustment/attest-base',f.request(accepted));await started;
  const acquire=GeneralImageServiceScheduler.prototype.acquireTask;
  vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireTask').mockImplementation(function(this:GeneralImageServiceScheduler,...args){queued();return acquire.apply(this,args);});
  const experiment=f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask]});await waiting;expect(f.runner.experiment).toHaveBeenCalledTimes(1);release();expect((await pending).status).toBe(200);expect((await experiment).status).toBe(200);expect(f.runner.experiment).toHaveBeenCalledTimes(2);
 });
 it('refuses unreviewed output and arbitrary accepted-review identifiers',async()=>{
  const f=await fixture(),request={...f.request({acceptedReviewId:'invented'})};
  expect((await f.call('native-adjustment/attest-base',request)).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it.each(['pixels','footprint','scope','source','permission','service','purpose','intent'] as const)('refuses substituted %s without provider or local execution',async changed=>{
  const f=await fixture(),accepted=await f.accept(),request=f.request(accepted),statusCalls=vi.mocked(f.backend.status).mock.calls.length,models=vi.mocked(f.backend.propose).mock.calls.length;
  const altered=changed==='pixels'?{...request,candidate:pixels([101,20,30,255,40,50,60,1,70,80,90,0])}:changed==='footprint'?{...request,footprint:{kind:'original-permission',maskSha256:null}}:changed==='scope'?{...request,scopeDigest:'f'.repeat(64)}:changed==='source'?{...request,sourceSha256:'f'.repeat(64)}:changed==='permission'?{...request,protectionMaskSha256:null}:changed==='service'?{...request,serviceContextDigest:'f'.repeat(64)}:changed==='purpose'?{...request,purpose:'image-service'}:{...request,intentEpoch:1};
  expect((await f.call('native-adjustment/attest-base',altered)).status).toBe(409);expect(f.backend.status).toHaveBeenCalledTimes(statusCalls);expect(f.backend.propose).toHaveBeenCalledTimes(models);expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('revokes an older native attestation when the host selection advances',async()=>{
  const f=await fixture(),accepted=await f.accept(),first=await(await f.call('native-adjustment/attest-base',f.request(accepted,1))).json() as GeneralImageNativeAdjustmentBaseAttestation;
  expect((await f.call('native-adjustment/attest-base',f.request(accepted,2))).status).toBe(200);expect((await f.call('native-adjustment/consume-base',f.consume(first))).status).toBe(409);expect((await f.call('native-adjustment/attest-base',f.request(accepted,1))).status).toBe(409);
 });
 it.each(['attestNativeBase','consumeNativeBase'] as const)('Stop suppresses late %s authority',async phase=>{
  const f=await fixture(),accepted=await f.accept(),issued=await f.call('native-adjustment/attest-base',f.request(accepted,1));expect(issued.status).toBe(200);const attestation=await issued.json() as GeneralImageNativeAdjustmentBaseAttestation;
  let entered!:()=>void,release!:()=>void,revoked!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),stopped=new Promise<void>(resolve=>{revoked=resolve;});
  const revoke=WorkingInputRegistry.prototype.revoke;vi.spyOn(WorkingInputRegistry.prototype,'revoke').mockImplementation(function(this:WorkingInputRegistry){revoke.call(this);revoked();});
  const hold=async<T>(pending:Promise<T>):Promise<T>=>{const result=await pending;entered();await gate;return result;};
  if(phase==='attestNativeBase'){const original=WorkingInputRegistry.prototype.attestNativeBase;vi.spyOn(WorkingInputRegistry.prototype,'attestNativeBase').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  else{const original=WorkingInputRegistry.prototype.consumeNativeBase;vi.spyOn(WorkingInputRegistry.prototype,'consumeNativeBase').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  const pending=phase==='attestNativeBase'?f.call('native-adjustment/attest-base',f.request(accepted,2)):f.call('native-adjustment/consume-base',f.consume(attestation));await started;const stop=f.call('cancel',{taskId:'task'});await stopped;release();expect((await pending).status).toBe(409);expect((await stop).status).toBe(200);
 });
});
