import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE } from '@/lib/automation/generalImage/currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as version } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { getVerifiedContinuationReview } from './workingInputReview';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodMetadata } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkingActivationRequest, GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageComputeRunner, type Sam31WorkerRunner } from './service';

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
async function fixture(modelBudget=1000,catalog?:readonly GeneralImageMethodMetadata[],imageBudget=1000,narrow=false,images=true){
 const port=await new Promise<number>((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));server.close(()=>resolve(address.port));});});
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:images?descriptor:null})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>result(request,request.role==='critic'?{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}:{kind:'question',question:'Which tint?',options:[]})),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:candidate,summary:'Second edit',measurements:{},chargedMicros:100,costStatus:'upper-bound' as const}))};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate' as const,pixels:current,report:{summary:'First edit',measurements:{}}})),cancel:vi.fn(async()=>{})};
 const sam:Sam31WorkerRunner={status:vi.fn<Sam31WorkerRunner['status']>(async()=>({version:SAM31_VERSION,state:'ready',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',capabilities:['interactive','text']})),segment:vi.fn<Sam31WorkerRunner['segment']>(async request=>request.mode==='text'&&request.text==='person'?{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:3,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'text',masks:[],detectedCount:0,hasMore:false,elapsedMs:{encode:1,decode:1}}:{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:3,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'interactive',masks:[{alpha8Base64:Buffer.from([0,255,255]).toString('base64'),score:0.9,scoreKind:'predicted-iou'}],detectedCount:1,hasMore:false,elapsedMs:{encode:1,decode:1}}),close:vi.fn(async()=>{})};
 service=createGeneralImageWorkerService({backend,runner,...(narrow?{sam31:sam}:{}),origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 const admittedContext={...context,...(!images?{imageServicesAllowed:false,imageService:undefined}:{}),maxModelCostMicros:modelBudget,maxImageCostMicros:images?imageBudget:0,...(catalog?{methods:catalog}:{})};
 expect((await call('turn',admittedContext)).status).toBe(200);
 const computed=await call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask]});expect(computed.status).toBe(200);
 const output=(await computed.json()).workingOutput as GeneralImageWorkingOutputProof;expect(output).toMatchObject({kind:'python',taskId:'task',intentEpoch:0});
 const {methods:_catalog,...criticContext}=admittedContext;
 const review:GeneralImageModelRequest={...criticContext,role:'critic',routing:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{id:'req-1',text:'Tint both subjects'}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(current,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate:current}};
 const accept=async()=>{const response=await call('turn',review);expect(response.status).toBe(200);const accepted=(await response.json()).workingAcceptedReview as GeneralImageWorkingAcceptedReview;expect(accepted).toMatchObject({outputId:output.outputId,scopeDigest:output.scopeDigest});return accepted;};
 const activation=(accepted:GeneralImageWorkingAcceptedReview,selectionRevision=1):GeneralImageWorkingActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,outputId:output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision,scopeDigest:output.scopeDigest,sourceSha256:output.sourceSha256,protectionMaskSha256:output.protectionMaskSha256,serviceContextDigest:output.serviceContextDigest!,width:source.width,height:source.height,goal:context.goal,userDirections:context.userDirections,requirements:context.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})}))});
 const image=(activationId:string,selectionRevision=1):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint the second subject',source,mask,imageService:descriptor,maxCostMicros:100,workingInput:{activationId,selectionRevision,scopeDigest:output.scopeDigest,pixels:current}});
 return{backend,runner,sam,call,output,review,accept,activation,image};
}


const fullFeatures=[GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,version,GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA].join(',');
async function regionalFixture(modelBudget=1000,images=true) {
 const f=await fixture(modelBudget,undefined,1000,true,images),accepted=await f.accept();
 const binding={purpose:GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE,outputId:f.output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision:1,scopeDigest:f.output.scopeDigest,pixels:current};
 const segment=(input=binding)=>f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],currentRegionInput:input,operation:{kind:'segment',sourceAssetId:'CURRENT',modelId:SAM31_MODEL_ID,prompt:{kind:'geometric',foreground:[[0.5,0.5]],background:[],box:null}}});
 const experiment=(targetRegionId:string,input=binding)=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return images[context["sourceAssetId"]]',assets:[source,mask],targetRegionId,currentRegionInput:input});
 return{...f,binding,segment,experiment};
}
describe('accepted CURRENT SAM and regional Python service',()=>{
 it('sends actual CURRENT to SAM and Docker, retains the wall and original protection, and registers actual parent review',async()=>{
  const f=await regionalFixture();
  const status=await(await f.call(`status?features=${fullFeatures}`)).json();expect(status.currentRegionInput).toEqual({version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:true});
  const segmented=await f.segment();expect(segmented.status).toBe(200);const region=(await segmented.json()).regions[0];expect(region.sourceAssetId).toBe('CURRENT');
  expect(vi.mocked(f.sam.segment).mock.calls.at(-1)![0].source.rgbaBase64).toBe(current.rgbaBase64);
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Tint current object',measurements:{}}});
  const response=await f.call('experiment',f.experiment(region.id));expect(response.status).toBe(200);const child=await response.json();expect(child.pixels).toEqual(candidate);expect(child.workingOutput).toMatchObject({kind:'python'});
  const actual=vi.mocked(f.runner.experiment).mock.calls.at(-1)![0];expect(actual).not.toHaveProperty('currentRegionInput');expect(actual.assets.find(asset=>asset.role==='source')).toMatchObject({...current,id:'source'});expect(actual.assets.find(asset=>asset.role==='mask')).toMatchObject(pixels([0,0,0,0,0,0,0,255,0,0,0,0]));expect(parseGeneralImageExperimentRequest(actual)).not.toBeNull();
  const final={...f.review,routing:{route:'expert-critic',reason:'generative-review'},workingReview:{outputId:child.workingOutput.outputId,scopeDigest:child.workingOutput.scopeDigest,candidate},continuationReview:{version,parentOutputId:f.output.outputId,parent:current},previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')]};
  expect((await f.call('turn',final)).status).toBe(200);expect(getVerifiedContinuationReview(vi.mocked(f.backend.propose).mock.calls.at(-1)![0])).not.toBeNull();
 });
 it('refuses forged or stale accepted bindings and cross-source region use before Python',async()=>{
  const f=await regionalFixture();const calls=vi.mocked(f.sam.segment).mock.calls.length;
  expect((await f.segment({...f.binding,acceptedReviewId:'forged'})).status).toBe(409);expect((await f.segment({...f.binding,pixels:source})).status).toBe(409);expect(f.sam.segment).toHaveBeenCalledTimes(calls);
  const segmented=await f.segment(),region=(await segmented.json()).regions[0];
  const n=vi.mocked(f.runner.experiment).mock.calls.length;
  const {currentRegionInput:_binding,...original}=f.experiment(region.id);expect((await f.call('experiment',original)).status).toBe(409);
  expect((await f.call('experiment',f.experiment(region.id,{...f.binding,selectionRevision:0}))).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(n);
 });
 for(const invalid of [pixels([10,20,30,255,140,50,60,1,70,80,90,0]),pixels([100,20,30,254,140,50,60,1,70,80,90,0]),pixels([100,20,30,255,140,50,60,1,71,80,90,0])])it('refuses an actual Python result that loses CURRENT wall, original alpha or protected bytes',async()=>{
  const f=await regionalFixture(),region=(await(await f.segment()).json()).regions[0];
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:invalid,report:{summary:'Invalid result',measurements:{}}});expect((await f.call('experiment',f.experiment(region.id))).status).toBe(502);
 });
 it('keeps valid handles reusable with fresh execution tokens and remains independent of image recipient availability',async()=>{
  const f=await regionalFixture(),region=(await(await f.segment()).json()).regions[0];
  const status=await f.backend.status(new AbortController().signal);vi.mocked(f.backend.status).mockResolvedValue({...status,imageService:null});
  const outputs:GeneralImageWorkingOutputProof[]=[];
  for(let i=0;i<2;i++){vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Local current edit',measurements:{}}});const response=await f.call('experiment',f.experiment(region.id));expect(response.status).toBe(200);outputs.push((await response.json()).workingOutput);}
  expect(outputs[0]!.outputId).not.toBe(outputs[1]!.outputId);
  const proof=outputs[1]!;
  expect((await f.call('turn',{...f.review,routing:{route:'expert-critic',reason:'generative-review'},workingReview:{outputId:proof.outputId,scopeDigest:proof.scopeDigest,candidate},continuationReview:{version,parentOutputId:f.output.outputId,parent:current},previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')]})).status).toBe(200);
  expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('keeps new readiness opt-in and strips backend-injected readiness',async()=>{
  const f=await regionalFixture();const old=fullFeatures.split(',').slice(0,-1).join(',');
  const status=await f.backend.status(new AbortController().signal);
  vi.mocked(f.backend.status).mockResolvedValue({...status,currentRegionInput:{version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:true}});
  for(const query of ['',`?features=${old}`,`?features=${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`,`?features=${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},unknown`,`?features=${fullFeatures.split(',').reverse().join(',')}`])expect(await(await f.call(`status${query}`)).json()).not.toHaveProperty('currentRegionInput');
  const selected=`status?features=${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`;
  expect((await(await f.call(selected)).json()).currentRegionInput).toEqual({version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:true});
  vi.mocked(f.runner.available).mockResolvedValue(false);
  expect((await(await f.call(selected)).json()).currentRegionInput.ready).toBe(false);
  vi.mocked(f.runner.available).mockResolvedValue(true);
  vi.mocked(f.backend.status).mockResolvedValue({...status,providerReady:false,currentRegionInput:{version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:true}});
  expect((await(await f.call(selected)).json()).currentRegionInput.ready).toBe(false);
  vi.mocked(f.backend.status).mockResolvedValue({...status,currentRegionInput:{version:GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,ready:true}});
  vi.mocked(f.sam.status).mockResolvedValue({version:SAM31_VERSION,state:'unavailable',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:null,capabilities:['interactive']});
  expect((await(await f.call(selected)).json()).currentRegionInput.ready).toBe(false);
 });
 it('preflights independent critic capacity before Python without requiring another image call',async()=>{
  const f=await regionalFixture(25),region=(await(await f.segment()).json()).regions[0];const calls=vi.mocked(f.runner.experiment).mock.calls.length;
  expect((await f.call('experiment',f.experiment(region.id))).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(calls);
 });
 it('refuses ORIGINAL and CURRENT region algebra mixing and keeps the single operation quota',async()=>{
  const f=await regionalFixture(),currentRegion=(await(await f.segment()).json()).regions[0];
  const originalResponse=await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],operation:{kind:'segment',sourceAssetId:'source',modelId:SAM31_MODEL_ID,prompt:{kind:'geometric',foreground:[[0.5,0.5]],background:[],box:null}}});expect(originalResponse.status).toBe(200);const original=(await originalResponse.json()).regions[0];expect(vi.mocked(f.sam.segment).mock.calls.at(-1)![0].source.rgbaBase64).toBe(source.rgbaBase64);
  expect((await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],currentRegionInput:f.binding,operation:{kind:'derive',operation:'union',regionIds:[original.id,currentRegion.id]}})).status).toBe(409);
  for(let i=0;i<5;i++)expect((await f.segment()).status).toBe(200);
  expect((await f.segment()).status).toBe(409);
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Reuse admitted handle',measurements:{}}});expect((await f.call('experiment',f.experiment(currentRegion.id))).status).toBe(200);
 });

 for(const stage of ['SAM','Python'] as const)it(`Stop at the actual ${stage} await prevents region or child publication`,async()=>{
  const f=await regionalFixture();let regionId='';if(stage==='Python')regionId=(await(await f.segment()).json()).regions[0].id;
  let entered!:()=>void,release!:()=>void,activeSignal:AbortSignal|undefined;
  const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  if(stage==='SAM'){const original=vi.mocked(f.sam.segment).getMockImplementation()!;vi.mocked(f.sam.segment).mockImplementationOnce(async(request,signal)=>{activeSignal=signal;entered();await gate;return original(request,signal);});}
  else vi.mocked(f.runner.experiment).mockImplementationOnce(async(_request,signal)=>{activeSignal=signal;entered();await gate;return{kind:'candidate',pixels:candidate,report:{summary:'Late result',measurements:{}}};});
  const pending=stage==='SAM'?f.segment():f.call('experiment',f.experiment(regionId));await started;
  const stopped=new Promise<void>(resolve=>{if(activeSignal!.aborted)resolve();else activeSignal!.addEventListener('abort',()=>resolve(),{once:true});});
  const stop=f.call('cancel',{taskId:'task'});await stopped;release();expect((await stop).status).toBe(200);expect((await pending).status).toBe(409);
  expect((await f.segment()).status).toBe(409);
 });

 it('refines a CURRENT handle only with its exact accepted-raster witness under existing refinement limits',async()=>{
  const f=await regionalFixture();let region=(await(await f.segment()).json()).regions[0];
  const refine=(id:string,binding:typeof f.binding|undefined=f.binding)=>f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],...(binding?{currentRegionInput:binding}:{}),operation:{kind:'refine',regionId:id,prompt:{kind:'geometric',foreground:[[0.5,0.5]],background:[],box:null}}});
  expect((await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],operation:{kind:'refine',regionId:region.id,prompt:{kind:'geometric',foreground:[[0.5,0.5]],background:[],box:null}}})).status).toBe(409);
  region=(await(await refine(region.id)).json()).regions[0];
  region=(await(await refine(region.id)).json()).regions[0];
  expect((await refine(region.id)).status).toBe(409);
 });

 it('supports a source-only task with image services disabled and null service context from admission',async()=>{
  const f=await regionalFixture(1000,false);expect(f.output.serviceContextDigest).toBeNull();
  expect((await(await f.call(`status?features=${fullFeatures}`)).json()).currentRegionInput.ready).toBe(true);
  const region=(await(await f.segment()).json()).regions[0];
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Local only result',measurements:{}}});
  expect((await f.call('experiment',f.experiment(region.id))).status).toBe(200);expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });

 it('keeps image-derived ancestry on the expert route after regional Python',async()=>{
  const f=await regionalFixture();
  const generated=await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Add a new object',source,mask,imageService:descriptor,maxCostMicros:100});expect(generated.status).toBe(200);const image=await generated.json();
  const parentReview={...f.review,routing:{route:'expert-critic',reason:'generative-review'},workingReview:{outputId:image.workingOutput.outputId,scopeDigest:image.workingOutput.scopeDigest,candidate},previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')]};
  const reviewed=await f.call('turn',parentReview);expect(reviewed.status).toBe(200);const accepted=(await reviewed.json()).workingAcceptedReview;
  const binding={...f.binding,outputId:image.workingOutput.outputId,acceptedReviewId:accepted.acceptedReviewId,pixels:candidate,selectionRevision:2};
  const segmented=await f.segment(binding);expect(segmented.status).toBe(200);const region=(await segmented.json()).regions[0];
  const final=pixels([100,20,30,255,150,50,60,1,70,80,90,0]);vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:final,report:{summary:'Regional image-derived refinement',measurements:{}}});
  const executed=await f.call('experiment',f.experiment(region.id,binding));expect(executed.status).toBe(200);const child=(await executed.json()).workingOutput;
  const review={...parentReview,workingReview:{outputId:child.outputId,scopeDigest:child.scopeDigest,candidate:final},continuationReview:{version,parentOutputId:image.workingOutput.outputId,parent:candidate},previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(final,'candidate','candidate')]};
  const count=vi.mocked(f.backend.propose).mock.calls.length;
  expect((await f.call('turn',{...review,routing:{route:'critic',reason:'critic'}})).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(count);
  expect((await f.call('turn',review)).status).toBe(200);
 });

 it('returns no candidate when actual parent registration is unavailable after Python',async()=>{
  const f=await regionalFixture(),region=(await(await f.segment()).json()).regions[0];
  vi.spyOn(WorkingInputRegistry.prototype,'registerOutput').mockResolvedValueOnce(null);
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Unassociated local result',measurements:{}}});
  const response=await f.call('experiment',f.experiment(region.id));expect(response.status).toBe(502);expect(await response.json()).toEqual({code:'invalid-worker-result'});
 });
 it('refuses CURRENT SAM when the local runtime or pinned native model is unavailable',async()=>{
  const f=await regionalFixture();const calls=vi.mocked(f.sam.segment).mock.calls.length;
  vi.mocked(f.runner.available).mockResolvedValueOnce(false);expect((await f.segment()).status).toBe(409);
  const native=await f.sam.status(new AbortController().signal);vi.mocked(f.sam.status).mockResolvedValue({...native,checkpointSha256:'f'.repeat(64) as typeof SAM31_CHECKPOINT_SHA256});
  expect((await f.segment()).status).toBe(409);expect(f.sam.segment).toHaveBeenCalledTimes(calls);
  expect((await(await f.call(`status?features=${fullFeatures}`)).json()).currentRegionInput.ready).toBe(false);
 });

 it('Stop at actual child registration consumes no reusable proof and publishes no result',async()=>{
  const f=await regionalFixture(),region=(await(await f.segment()).json()).regions[0];
  let entered!:()=>void,release!:()=>void,activeSignal:AbortSignal|undefined;
  const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const original=WorkingInputRegistry.prototype.registerOutput;
  vi.spyOn(WorkingInputRegistry.prototype,'registerOutput').mockImplementationOnce(async function(this:WorkingInputRegistry,request,signal){activeSignal=signal;entered();await gate;return original.call(this,request,signal);});
  vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Late associated result',measurements:{}}});
  const pending=f.call('experiment',f.experiment(region.id));await started;
  const stopped=new Promise<void>(resolve=>{if(activeSignal!.aborted)resolve();else activeSignal!.addEventListener('abort',()=>resolve(),{once:true});});
  const stop=f.call('cancel',{taskId:'task'});await stopped;release();expect((await stop).status).toBe(200);expect((await pending).status).toBe(409);
 });

});
