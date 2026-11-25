import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodMetadata } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkingActivationRequest, GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
import { ImageServiceFailure } from './imageServiceFailure';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageComputeRunner } from './service';

const origin='http://127.0.0.1:38481',token='a'.repeat(64);
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const descriptor={provider:'fixture',model:'fixture',maxCostMicrosPerCall:100,executionRevision:'fixture-v1'};
const pixels=(values:number[])=>encodeGeneralImagePixels(values.length/4,1,Uint8Array.from(values))!;
const source={id:'source',name:'Source',role:'source' as const,...pixels([10,20,30,255,40,50,60,1,70,80,90,0])};
const mask={id:'mask',name:'Mask',role:'mask' as const,...pixels([0,0,0,255,0,0,0,255,0,0,0,0])};
const current=pixels([100,20,30,255,40,50,60,1,70,80,90,0]);
const candidate=pixels([100,20,30,255,140,50,60,1,70,80,90,0]);
const context:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000,planAllowed:true,goal:'Tint both subjects',assets:[source,mask].map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:true,imageService:descriptor,maxImageCostMicros:1000,requirements:[{id:'req-1',text:'Tint both subjects',status:'open'}],step:1};
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
function result(request:GeneralImageModelRequest,proposal:GeneralImageProposal):GeneralImageModelTurnResult{return{proposal,receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};}
async function fixture(modelBudget=1000,catalog?:readonly GeneralImageMethodMetadata[], raster={source,mask,current,candidate}){
 const {source,mask,current,candidate}=raster;
 const port=await new Promise<number>((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));server.close(()=>resolve(address.port));});});
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:descriptor})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>result(request,request.role==='critic'?{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}:{kind:'question',question:'Which tint?',options:[]})),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:candidate,summary:'Second edit',measurements:{},chargedMicros:100,costStatus:'upper-bound' as const}))};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate' as const,pixels:current,report:{summary:'First edit',measurements:{}}})),cancel:vi.fn(async()=>{})};
 service=createGeneralImageWorkerService({backend,runner,origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 const admittedContext={...context,assets:[source,mask].map(({id,name,role,width,height})=>({id,name,role,width,height})),maxModelCostMicros:modelBudget,...(catalog?{methods:catalog}:{})};
 expect((await call('turn',admittedContext)).status).toBe(200);
 const computed=await call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask]});expect(computed.status).toBe(200);
 const output=(await computed.json()).workingOutput as GeneralImageWorkingOutputProof;expect(output).toMatchObject({kind:'python',taskId:'task',intentEpoch:0});
 const {methods:_catalog,...criticContext}=admittedContext;
 const review:GeneralImageModelRequest={...criticContext,role:'critic',routing:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{id:'req-1',text:'Tint both subjects'}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(current,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate:current}};
 const accept=async()=>{const response=await call('turn',review);expect(response.status).toBe(200);const accepted=(await response.json()).workingAcceptedReview as GeneralImageWorkingAcceptedReview;expect(accepted).toMatchObject({outputId:output.outputId,scopeDigest:output.scopeDigest});return accepted;};
 const activation=(accepted:GeneralImageWorkingAcceptedReview,selectionRevision=1):GeneralImageWorkingActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,outputId:output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision,scopeDigest:output.scopeDigest,sourceSha256:output.sourceSha256,protectionMaskSha256:output.protectionMaskSha256,serviceContextDigest:output.serviceContextDigest!,width:source.width,height:source.height,goal:context.goal,userDirections:context.userDirections,requirements:context.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})}))});
 const image=(activationId:string,selectionRevision=1):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint the second subject',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId,selectionRevision,scopeDigest:output.scopeDigest,pixels:current}});
 return{backend,runner,call,output,review,accept,activation,image};
}

describe('ordinary CURRENT image input over authenticated HTTP',()=>{
 it('uses registered canonical CriticV2 acceptance and forwards CURRENT without local provenance',async()=>{
  const f=await fixture(),accepted=await f.accept();
  const reviewRequest=vi.mocked(f.backend.propose).mock.calls.at(-1)![0];expect(reviewRequest).not.toHaveProperty('workingReview');expect(reviewRequest.previews).toEqual(f.review.previews);
  const activated=await f.call('working-input/activate',f.activation(accepted));expect(activated.status).toBe(200);const activation=await activated.json();
  const response=await f.call('image-edit',f.image(activation.activationId));expect(response.status).toBe(200);expect(await response.json()).toMatchObject({pixels:candidate,workingOutput:{kind:'image-service'}});
  const forwarded=vi.mocked(f.backend.imageEdit).mock.calls[0]![0];expect(forwarded.source).toEqual({...source,...current});expect(forwarded.mask).toEqual(mask);expect(forwarded).not.toHaveProperty('workingInput');
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('rebuilds 1024 px overviews from the registered output before forwarding the critic turn', async () => {
   const width = 1200, height = 50;
   const expand = (input: typeof current) => {
     const row = decodeGeneralImagePixels(input)!;
     const bytes = new Uint8Array(width * height * 4);
     for (let offset = 0; offset < bytes.length; offset += row.length) bytes.set(row, offset);
     return encodeGeneralImagePixels(width, height, bytes)!;
   };
   const raster = { source: { ...source, ...expand(source) }, mask: { ...mask, ...expand(mask) }, current: expand(current), candidate: expand(candidate) };
   const f = await fixture(1000, undefined, raster);
   const before = await createGeneralImagePreview(raster.source, 'source', 'source', true);
   const after = await createGeneralImagePreview(raster.current, 'candidate', 'candidate', true);
   expect([before.width, after.width]).toEqual([1024, 1024]);
   const forged = await createGeneralImagePreview(raster.candidate, 'candidate', 'candidate', true);
   const calls = vi.mocked(f.backend.propose).mock.calls.length;
   expect((await f.call('turn', { ...f.review, previews: [before, forged] })).status).toBe(409);
   expect(f.backend.propose).toHaveBeenCalledTimes(calls);
   const accepted = await f.call('turn', { ...f.review, previews: [before, after] });
   expect(accepted.status).toBe(200);
   expect(vi.mocked(f.backend.propose).mock.calls.at(-1)![0].previews).toEqual([before, after]);
   expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('registers Python continuity only through a private actual predecessor and independently reviews its new output',async()=>{
  const f=await fixture(),reference={id:'previous-candidate',name:'Previous candidate',role:'reference' as const,...current};
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Continued local edit',measurements:{}}});
  const response=await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask,reference]});expect(response.status).toBe(200);const output=(await response.json()).workingOutput as GeneralImageWorkingOutputProof;expect(output).toMatchObject({kind:'python',taskId:'task',scopeDigest:f.output.scopeDigest});expect(output.outputId).not.toBe(f.output.outputId);
  expect(vi.mocked(f.runner.experiment).mock.calls.at(-1)![0].assets.find(asset=>asset.role==='reference')).toEqual(reference);
  const review=await f.call('turn',{...f.review,previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate}});expect(review.status).toBe(200);const accepted=(await review.json()).workingAcceptedReview as GeneralImageWorkingAcceptedReview;expect(accepted.outputId).toBe(output.outputId);
  const activated=await f.call('working-input/activate',{...f.activation(accepted),outputId:output.outputId});expect(activated.status).toBe(200);const activation=await activated.json(),image=f.image(activation.activationId);
  expect((await f.call('image-edit',{...image,workingInput:{...image.workingInput!,pixels:candidate}})).status).toBe(200);expect(vi.mocked(f.backend.imageEdit).mock.calls[0]![0].source).toEqual({...source,...candidate});
 });
 it.each(['pixels','name','id'] as const)('keeps legacy Python output without CURRENT proof for an unproved internal reference (%s)',async changed=>{
  const f=await fixture(),reference={id:changed==='id'?'invented':'previous-candidate',name:changed==='name'?'Invented':'Previous candidate',role:'reference' as const,...(changed==='pixels'?candidate:current)};
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Legacy result',measurements:{}}});
  const response=await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask,reference]});expect(response.status).toBe(200);const result=await response.json();expect(result.pixels).toEqual(candidate);expect(result).not.toHaveProperty('workingOutput');
 });
 it('Stop revokes a validated Python predecessor before dispatch',async()=>{
  const f=await fixture(),reference={id:'previous-candidate',name:'Previous candidate',role:'reference' as const,...current};
  let entered!:()=>void,release!:()=>void,revoked!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),stopped=new Promise<void>(resolve=>{revoked=resolve;});
  const validate=WorkingInputRegistry.prototype.validatePythonReference,revoke=WorkingInputRegistry.prototype.revoke;
  vi.spyOn(WorkingInputRegistry.prototype,'validatePythonReference').mockImplementation(async function(this:WorkingInputRegistry,...args){const value=await validate.apply(this,args);entered();await gate;return value;});
  vi.spyOn(WorkingInputRegistry.prototype,'revoke').mockImplementation(function(this:WorkingInputRegistry){revoke.call(this);revoked();});
  const pending=f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask,reference]});await started;const stopping=f.call('cancel',{taskId:'task'});await stopped;release();
  expect((await pending).status).toBe(409);expect((await stopping).status).toBe(200);expect(f.runner.experiment).toHaveBeenCalledTimes(1);
 });
 it('keeps an advisory available-method catalog separate from actual method execution',async()=>{
  const catalog:readonly GeneralImageMethodMetadata[]=[{methodId:'available',version:1,contentDigest:'f'.repeat(64),name:'Available method',purpose:'An optional method',appliesWhen:'A matching photo',excludes:'',parameters:[],referenceSlots:[],artifactKind:'python'}];
  const f=await fixture(1000,catalog),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));expect(activated.status).toBe(200);const activation=await activated.json();
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(200);expect(vi.mocked(f.backend.propose).mock.calls[0]![0].methods).toEqual(catalog);expect(vi.mocked(f.backend.imageEdit).mock.calls[0]![0]).not.toHaveProperty('method');
 });
 it('returns a successful legacy ORIGINAL result with a noncanonical source ID without attaching CURRENT proof',async()=>{
  const f=await fixture(),legacySource={...source,id:'input'};
  expect((await f.call('turn',{...context,taskId:'legacy',assets:[legacySource,mask].map(({id,name,role,width,height})=>({id,name,role,width,height}))})).status).toBe(200);
  const response=await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'legacy',intentEpoch:0,prompt:'Tint the second subject',source:legacySource,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100});
  expect(response.status).toBe(200);const result=await response.json();expect(result.pixels).toEqual(candidate);expect(result).not.toHaveProperty('workingOutput');
  expect(vi.mocked(f.backend.imageEdit).mock.calls.at(-1)![0].source).toEqual(legacySource);
 });
 it('advertises the implemented generative expert reason and dispatches it only through the expert seat',async()=>{
  const f=await fixture(),status=await(await f.call('status')).json();
  expect(status.generativeReview).toEqual({version:'general-image-generative-review-v1',executionRevision:'direct-expert-generative-review-v1',ready:true});
  const {workingReview:_local,...review}=f.review;
  const response=await f.call('turn',{...review,routing:{route:'expert-critic',reason:'generative-review'}});expect(response.status).toBe(200);
  expect((await response.json()).receipt).toMatchObject({route:'expert-critic',model:'expert',reservedMicros:20});
  expect(vi.mocked(f.backend.propose).mock.calls.at(-1)![0].routing).toEqual({route:'expert-critic',reason:'generative-review'});expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('rejects the generative reason on the routine critic before model dispatch',async()=>{
  const f=await fixture(),calls=vi.mocked(f.backend.propose).mock.calls.length;
  expect((await f.call('turn',{...f.review,routing:{route:'critic',reason:'generative-review'}})).status).toBe(400);expect(f.backend.propose).toHaveBeenCalledTimes(calls);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('reports update required before model dispatch when no expert handler exists',async()=>{
  const f=await fixture();Reflect.set(f.backend,'propose',undefined);
  expect((await(await f.call('status')).json()).generativeReview.ready).toBe(false);
  expect((await f.call('turn',{...f.review,routing:{route:'expert-critic',reason:'generative-review'}})).status).toBe(426);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('retains the existing model allowance when the generative expert seat is unaffordable',async()=>{
  const f=await fixture(15),calls=vi.mocked(f.backend.propose).mock.calls.length;
  expect((await f.call('turn',{...f.review,routing:{route:'expert-critic',reason:'generative-review'}})).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(calls);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('refuses stale host activation without revoking the newer active selection',async()=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted,2));expect(activated.status).toBe(200);const activation=await activated.json();
  expect((await f.call('working-input/activate',f.activation(accepted,1))).status).toBe(409);
  expect((await f.call('image-edit',f.image(activation.activationId,2))).status).toBe(200);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('refuses arbitrary activations and unrelated review bytes before provider dispatch',async()=>{
  const f=await fixture(),calls=vi.mocked(f.backend.propose).mock.calls.length;
  expect((await f.call('image-edit',f.image('invented'))).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
  const wrong={...f.review,previews:[f.review.previews[0]!,await createGeneralImagePreview(candidate,'candidate','candidate')]};expect((await f.call('turn',wrong)).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
 it.each(['scope','intent','selection','source','mask','region'] as const)('refuses changed %s before reserving or invoking an image service',async field=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));expect(activated.status).toBe(200);const activation=await activated.json(),request=f.image(activation.activationId);
  const changed=field==='scope'?{...request,workingInput:{...request.workingInput!,scopeDigest:'f'.repeat(64)}}:field==='intent'?{...request,intentEpoch:1}:field==='selection'?{...request,workingInput:{...request.workingInput!,selectionRevision:2}}:field==='source'?{...request,source:{...source,...current}}:field==='mask'?{...request,mask:{...mask,...pixels([0,0,0,255,0,0,0,255,0,0,0,255])}}:{...request,targetRegionId:'region_1'};
  expect((await f.call('image-edit',changed)).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('retains the consumed paid hold and fences unknown-outcome retry',async()=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));const activation=await activated.json();
  vi.mocked(f.backend.imageEdit).mockRejectedValue(new ImageServiceFailure('unknown','unknown'));
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(422);
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(409);expect((await f.call('working-input/activate',f.activation(accepted,2))).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('revokes old acceptance when a new direction reaches the planner',async()=>{
  const f=await fixture(),accepted=await f.accept();
  expect((await f.call('turn',{...context,userDirections:['Keep the first subject neutral']})).status).toBe(200);
  expect((await f.call('working-input/activate',f.activation(accepted))).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it.each(['activate','consume','prepareReview','registerOutput'] as const)('Stop suppresses late %s authority',async phase=>{
  const f=await fixture(),accepted=await f.accept();
  const activated=await f.call('working-input/activate',f.activation(accepted));expect(activated.status).toBe(200);const activation=await activated.json();
  let entered!:()=>void,release!:()=>void,revoked!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),stopped=new Promise<void>(resolve=>{revoked=resolve;});
  const revoke=WorkingInputRegistry.prototype.revoke;
  vi.spyOn(WorkingInputRegistry.prototype,'revoke').mockImplementation(function(this:WorkingInputRegistry){revoke.call(this);revoked();});
  const hold=async<T>(pending:Promise<T>):Promise<T>=>{const value=await pending;entered();await gate;return value;};
  if(phase==='activate'){const original=WorkingInputRegistry.prototype.activate;vi.spyOn(WorkingInputRegistry.prototype,'activate').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  if(phase==='consume'){const original=WorkingInputRegistry.prototype.consume;vi.spyOn(WorkingInputRegistry.prototype,'consume').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  if(phase==='prepareReview'){const original=WorkingInputRegistry.prototype.prepareReview;vi.spyOn(WorkingInputRegistry.prototype,'prepareReview').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  if(phase==='registerOutput'){const original=WorkingInputRegistry.prototype.registerOutput;vi.spyOn(WorkingInputRegistry.prototype,'registerOutput').mockImplementation(function(this:WorkingInputRegistry,...args){return hold(original.apply(this,args));});}
  const pending=phase==='activate'?f.call('working-input/activate',f.activation(accepted,2)):phase==='prepareReview'?f.call('turn',f.review):f.call('image-edit',f.image(activation.activationId));
  await started;const cancelling=f.call('cancel',{taskId:'task'});await stopped;release();
  expect((await pending).status).toBe(409);expect((await cancelling).status).toBe(200);
  if(phase!=='registerOutput')expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('rechecks the selected recipient after activation consumption and before reservation',async()=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));const activation=await activated.json();
  const consume=WorkingInputRegistry.prototype.consume;
  vi.spyOn(WorkingInputRegistry.prototype,'consume').mockImplementation(async function(this:WorkingInputRegistry,request,signal){
   const value=await consume.call(this,request,signal);
   vi.mocked(f.backend.status).mockResolvedValue({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:{...descriptor,model:'changed'}});return value;
  });
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('fences CURRENT retry when post-dispatch provider readiness throws after a successful paid edit',async()=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));const activation=await activated.json(),ready=await f.backend.status(new AbortController().signal);
  vi.mocked(f.backend.imageEdit).mockImplementation(async()=>{vi.mocked(f.backend.status).mockResolvedValue({...ready,providerReady:false});return{pixels:candidate,summary:'Completed edit',measurements:{},chargedMicros:100,costStatus:'upper-bound'};});
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(503);
  vi.mocked(f.backend.status).mockResolvedValue(ready);
  expect((await f.call('working-input/activate',f.activation(accepted,2))).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('does not accept altered alpha or protected hidden RGB from the adapter',async()=>{
  const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted));const activation=await activated.json();
  vi.mocked(f.backend.imageEdit).mockResolvedValue({pixels:pixels([100,20,30,255,140,50,60,2,71,80,90,0]),summary:'Invalid output',measurements:{},chargedMicros:100,costStatus:'upper-bound'});
  expect((await f.call('image-edit',f.image(activation.activationId))).status).toBe(502);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
});

it.each([80,120])('settles %i before rejecting a CURRENT preservation failure',async chargedMicros=>{
 const f=await fixture(),accepted=await f.accept(),activated=await f.call('working-input/activate',f.activation(accepted)),activation=await activated.json();
 const receipt={chargedMicros,reservedMicros:100,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:4}};
 vi.mocked(f.backend.imageEdit).mockResolvedValue({...receipt,pixels:pixels([100,20,30,255,140,50,60,2,71,80,90,0]),summary:'Invalid alpha',measurements:{}});
 const response=await f.call('image-edit',f.image(activation.activationId));
 expect(response.status).toBe(502);expect(await response.json()).toMatchObject({code:'image-service-failed',receipt});
 if(chargedMicros>100){
  expect((await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100})).status).toBe(409);
  expect(f.backend.imageEdit).toHaveBeenCalledOnce();
 }
});
