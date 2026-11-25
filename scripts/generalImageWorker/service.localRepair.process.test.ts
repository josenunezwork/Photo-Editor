import { ImageServiceFailure } from './imageServiceFailure';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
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
const defaultFrame = { source, mask, current, candidate, context };
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
function result(request:GeneralImageModelRequest,proposal:GeneralImageProposal):GeneralImageModelTurnResult{return{proposal,receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};}
async function fixture(modelBudget=1000,catalog?:readonly GeneralImageMethodMetadata[],imageBudget=1000,narrow=false,frame=defaultFrame){
 const { source, mask, current, candidate, context } = frame;
 const port=await new Promise<number>((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));server.close(()=>resolve(address.port));});});
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:descriptor})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>result(request,request.role==='critic'?{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}:{kind:'question',question:'Which tint?',options:[]})),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:candidate,summary:'Second edit',measurements:{},chargedMicros:100,costStatus:'upper-bound' as const}))};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate' as const,pixels:current,report:{summary:'First edit',measurements:{}}})),cancel:vi.fn(async()=>{})};
 const sam:Sam31WorkerRunner={status:vi.fn<Sam31WorkerRunner['status']>(async()=>({version:SAM31_VERSION,state:'ready',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',capabilities:['interactive','text']})),segment:vi.fn<Sam31WorkerRunner['segment']>(async request=>request.mode==='text'&&request.text==='person'?{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:3,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'text',masks:[],detectedCount:0,hasMore:false,elapsedMs:{encode:1,decode:1}}:{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:3,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'interactive',masks:[{alpha8Base64:Buffer.from([255,0,0]).toString('base64'),score:0.9,scoreKind:'predicted-iou'}],detectedCount:1,hasMore:false,elapsedMs:{encode:1,decode:1}}),close:vi.fn(async()=>{})};
 service=createGeneralImageWorkerService({backend,runner,...(narrow?{sam31:sam}:{}),origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 const admittedContext={...context,maxModelCostMicros:modelBudget,maxImageCostMicros:imageBudget,...(catalog?{methods:catalog}:{})};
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

async function localFixture(registered=false,modelBudget=1000,narrow=false,imageBudget=100,frame=defaultFrame){
 const { source, mask, current } = frame;
 const f=await fixture(modelBudget,undefined,imageBudget,narrow,frame);
 let parentOutputId:string|null=null;
 let workingInput:GeneralImageServiceRequest['workingInput'];
 if(registered){const accepted=await f.accept(),response=await f.call('working-input/activate',f.activation(accepted));expect(response.status).toBe(200);const active=await response.json();workingInput=f.image(active.activationId).workingInput;parentOutputId=f.output.outputId;}
 let targetRegionId:string|undefined;
 if(narrow){const response=await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],operation:{kind:'segment',sourceAssetId:'source',modelId:SAM31_MODEL_ID,prompt:{kind:'geometric',foreground:[[0.5,0.5]],background:[],box:null}}});expect(response.status).toBe(200);targetRegionId=(await response.json()).regions[0].id;}
 const image=await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Try tint',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,...(workingInput?{workingInput}:{}),...(targetRegionId?{targetRegionId}:{})});expect(image.status).toBe(200);const imageResult=await image.json(),proposal=imageResult.workingOutput as GeneralImageWorkingOutputProof,proposalPixels=imageResult.pixels;
 vi.mocked(f.backend.propose).mockImplementationOnce(async request=>result(request,{kind:'critique',verdict:'revise',summary:'Needs a local refinement',issues:['Adjust the tint'],metRequirementIds:[],unmetRequirementIds:['req-1']}));
 const review={...f.review,workingReview:{outputId:proposal.outputId,scopeDigest:proposal.scopeDigest,candidate:proposalPixels},previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(proposalPixels,'candidate','candidate')],repairReviewVersion:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA};
 const revised=await f.call('turn',review);expect(revised.status).toBe(200);const revise=(await revised.json()).workingRepairReview;
 const activationRequest={...f.activation({} as GeneralImageWorkingAcceptedReview),acceptedReviewId:undefined,outputId:proposal.outputId,purpose:'reviewed-local-integration',reviseReviewId:revise.reviseReviewId,reviewSequence:revise.reviewSequence,effectiveMaskSha256:proposal.effectiveMaskSha256};
 const activate=()=>f.call('repair-input/local-activate',activationRequest);
 const request=(activationId:string)=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:"def edit(images, context): return images['REPAIR']",assets:[source,mask],localRepairInput:{purpose:'reviewed-local-integration',activationId,selectionRevision:1,scopeDigest:proposal.scopeDigest,pixels:proposalPixels,footprint:narrow?{kind:'retained-mask',pixels:pixels([0,0,0,255,0,0,0,0,0,0,0,0])}:{kind:'task-permission'},parent:registered?{kind:'registered-parent',outputId:parentOutputId,pixels:current}:{kind:'original'}}});
 return {...f,proposal,review,activate,activationRequest,request,parentOutputId};
}
const fullFeatures=[GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,version,GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA].join(',');
describe('reviewed local integration loopback service',()=>{
 for(const registered of [false,true])it(`injects exact ${registered?'registered':'original'} baseline, strips activation metadata and registers independently reviewable Python`,async()=>{
   const f=await localFixture(registered);const status=await f.backend.status(new AbortController().signal);
   vi.mocked(f.backend.status).mockResolvedValue({...status,imageService:null});
   expect((await (await f.call(`status?features=${fullFeatures}`)).json()).localRepairInput).toEqual({version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:true});
   const activated=await f.activate();expect(activated.status).toBe(200);const activation=await activated.json();
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Local refinement',measurements:{}}});
   const integrated=await f.call('experiment',f.request(activation.activationId));expect(integrated.status).toBe(200);const child=(await integrated.json()).workingOutput as GeneralImageWorkingOutputProof;expect(child).toMatchObject({kind:'python'});
   const actual=vi.mocked(f.runner.experiment).mock.calls.at(-1)![0];expect(actual).not.toHaveProperty('localRepairInput');expect(parseGeneralImageExperimentRequest(actual)).not.toBeNull();expect(actual.assets.map(asset=>asset.id)).toEqual(registered?['source','mask','REPAIR','REPAIR_PARENT']:['source','mask','REPAIR']);expect(actual.assets.filter(asset=>asset.id==='source')).toHaveLength(1);expect(actual.assets.find(asset=>asset.id==='REPAIR')!.rgbaBase64).toBe(candidate.rgbaBase64);if(registered)expect(actual.assets.find(asset=>asset.id==='REPAIR_PARENT')!.rgbaBase64).toBe(current.rgbaBase64);
   const paid=vi.mocked(f.backend.propose).mock.calls.length;
   const critic={...f.review,routing:{route:'expert-critic',reason:'generative-review'},workingReview:{outputId:child.outputId,scopeDigest:child.scopeDigest,candidate},continuationReview:{version,parentOutputId:f.parentOutputId??'source',parent:registered?current:pixels([10,20,30,255,40,50,60,1,70,80,90,0])}};
   expect((await f.call('turn',critic)).status).toBe(200);expect(f.backend.propose).toHaveBeenCalledTimes(paid+1);expect(getVerifiedContinuationReview(vi.mocked(f.backend.propose).mock.calls.at(-1)![0])?.kind).toBe('reviewed-local-integration');
   expect((await f.call('experiment',f.request(activation.activationId))).status).toBe(409);
 });
 it('keeps capability opt-in and refuses byte substitution, mask drift and alpha drift without a result proof',async()=>{
   const f=await localFixture(); const status=await f.backend.status(new AbortController().signal);
   vi.mocked(f.backend.status).mockResolvedValue({...status,localRepairInput:{version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:true}});
   for(const query of ['',`?features=${fullFeatures.split(',').slice(0,-1).join(',')}`,`?features=${fullFeatures}&features=${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA}`,`?features=${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA}`,`?features=${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},unknown`,`?features=${fullFeatures.split(',').reverse().join(',')}`])expect(await(await f.call(`status${query}`)).json()).not.toHaveProperty('localRepairInput');
   const selected=`status?features=${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA}`;
   expect((await(await f.call(selected)).json()).localRepairInput).toEqual({version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:true});
   vi.mocked(f.runner.available).mockResolvedValue(false);
   expect((await(await f.call(selected)).json()).localRepairInput.ready).toBe(false);
   vi.mocked(f.runner.available).mockResolvedValue(true);
   vi.mocked(f.backend.status).mockResolvedValue({...status,providerReady:false,localRepairInput:{version:GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,ready:true}});
   expect((await(await f.call(selected)).json()).localRepairInput.ready).toBe(false);
   vi.mocked(f.backend.status).mockResolvedValue(status);
   const a=await(await f.activate()).json(),request=f.request(a.activationId);const calls=vi.mocked(f.runner.experiment).mock.calls.length;
   expect((await f.call('experiment',{...request,localRepairInput:{...request.localRepairInput,pixels:current}})).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(calls);
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:pixels([100,20,30,254,140,50,60,1,70,80,90,0]),report:{summary:'Invalid alpha',measurements:{}}});expect((await f.call('experiment',request)).status).toBe(502);
   expect((await f.call('experiment',request)).status).toBe(409);
 });
 it('supplies exact retained proposal support as the ordinary Python mask without widening original permission',async()=>{
   const f=await localFixture(false,1000,true),a=await(await f.activate()).json();
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:current,report:{summary:'Narrow local refinement',measurements:{}}});
   const response=await f.call('experiment',f.request(a.activationId));expect(response.status).toBe(200);
   const actual=vi.mocked(f.runner.experiment).mock.calls.at(-1)![0];expect(actual.assets.find(asset=>asset.role==='mask')).toMatchObject(pixels([0,0,0,255,0,0,0,0,0,0,0,0]));expect(parseGeneralImageExperimentRequest(actual)).not.toBeNull();
 });
 it('runs a chained local repair on the retained mask and locks the reviewed proposal outside it', async () => {
   const row = (left: number, right: number) => pixels(Array.from({ length: 80 }, (_, x) => [x === 10 ? left : x === 50 ? right : 10, 20, 30, 255]).flat());
   const original = row(10, 10);
   const permission = pixels(Array.from({ length: 80 }, (_, x) => [0, 0, 0, x < 70 ? 255 : 0]).flat());
   const photo = { ...source, ...original };
   const area = { ...mask, ...permission };
   const photoContext = { ...context, assets: context.assets.map(asset => ({ ...asset, width: 80 })) };
   const f = await localFixture(false, 1000, false, 100, { source: photo, mask: area, current: original, candidate: row(100, 100), context: photoContext });
   const first = await f.activate();
   expect(first.status).toBe(200);
   const activation = await first.json();
   const initial = f.request(activation.activationId);
   const scoped = { ...initial, localRepairInput: { ...initial.localRepairInput, footprint: { kind: 'finding-scoped', base: { kind: 'task-permission' }, boxes: [{ x: 10, y: 0, width: 1, height: 1 }], outwardPx: 6 } } };
   const refined = row(110, 100);
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: refined, report: { summary: 'First local repair', measurements: {} } });
   const firstResult = await f.call('experiment', scoped);
   expect(firstResult.status).toBe(200);
   const { workingOutput: child, pixels: childPixels } = await firstResult.json();
   expect(childPixels).toEqual(refined);
   const retained = vi.mocked(f.runner.experiment).mock.calls.at(-1)![0].assets.find(asset => asset.role === 'mask')!;

   vi.mocked(f.backend.propose).mockImplementationOnce(async request => result(request, { kind: 'critique', verdict: 'revise', summary: 'Refine left tint', issues: ['The left tint is faint'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }));
   const reviewed = await f.call('turn', {
     ...f.review,
     routing: { route: 'expert-critic', reason: 'generative-review' },
     workingReview: { outputId: child.outputId, scopeDigest: child.scopeDigest, candidate: childPixels },
     continuationReview: { version, parentOutputId: 'source', parent: original },
     previews: [await createGeneralImagePreview(photo, 'source', 'source'), await createGeneralImagePreview(refined, 'candidate', 'candidate')],
   });
   expect(reviewed.status).toBe(200);
   const { workingRepairReview: review } = await reviewed.json();
   const next = await f.call('repair-input/local-activate', {
     ...f.activationRequest, selectionRevision: 2, outputId: child.outputId, effectiveMaskSha256: child.effectiveMaskSha256,
     reviseReviewId: review.reviseReviewId, reviewSequence: review.reviewSequence,
   });
   expect(next.status).toBe(200);
   const selected = await next.json();
   const request = {
     ...initial,
     repairScope: 'finding-boxes',
     localRepairInput: {
       ...initial.localRepairInput, activationId: selected.activationId, selectionRevision: 2, pixels: childPixels,
       footprint: { kind: 'retained-mask', pixels: { width: retained.width, height: retained.height, rgbaBase64: retained.rgbaBase64 } },
     },
   };
   // The runner attempts to erase the right tint outside the last mask.
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: row(120, 10), report: { summary: 'Second local repair', measurements: {} } });
   const secondResult = await f.call('experiment', request);
   expect(secondResult.status).toBe(200);
   expect(await secondResult.json()).toMatchObject({ kind: 'candidate', pixels: row(120, 100), workingOutput: { kind: 'python', effectiveMaskSha256: child.effectiveMaskSha256 } });
   const secondAssets = vi.mocked(f.runner.experiment).mock.calls.at(-1)![0].assets;
   expect(secondAssets.find(asset => asset.id === 'REPAIR')).toMatchObject(refined);
   expect(secondAssets.find(asset => asset.role === 'mask')).toEqual(retained);
   expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('binds read-only SAM maskRegionIds during repair-integration while keeping write permission clamped to inherited support',async()=>{
   const f=await localFixture(false,1000,true);
   const regionRes=await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[source,mask],operation:{kind:'derive',operation:'invert',regionIds:['region_1_1']}});
   expect(regionRes.status).toBe(200);
   const widerRegionId=(await regionRes.json()).regions[0].id as string;
   const a=await(await f.activate()).json();
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:current,report:{summary:'Narrow refinement using SAM mask',measurements:{}}});
   const ok=await f.call('experiment',{...f.request(a.activationId),maskRegionIds:['region_1_1',widerRegionId]});
   expect(ok.status).toBe(200);
   const actual=vi.mocked(f.runner.experiment).mock.calls.at(-1)![0];
   expect(actual).not.toHaveProperty('maskRegionIds');
   expect(actual.assets.map(asset=>asset.id)).toEqual(['source','mask','REPAIR','region_1_1',widerRegionId]);
   expect(actual.assets.find(asset=>asset.id===widerRegionId)?.role).toBe('reference');
   const a2=await(await f.call('repair-input/local-activate',{...f.activationRequest,selectionRevision:2})).json();
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Spilled into read-only maskRegionId',measurements:{}}});
   const spilled=await f.call('experiment',{...f.request(a2.activationId),localRepairInput:{...f.request(a2.activationId).localRepairInput,selectionRevision:2},maskRegionIds:[widerRegionId]});
   expect(spilled.status).toBe(502);
 });
 it('preflights final expert review cost without requiring room for another image call',async()=>{
   const f=await localFixture(false,30);const activated=await f.activate();expect(activated.status).toBe(200);const active=await activated.json(),count=vi.mocked(f.runner.experiment).mock.calls.length;
   expect((await f.call('experiment',f.request(active.activationId))).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(count);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 for(const kind of ['auth','billing','model-unavailable'] as const)for(const activateBeforeFailure of [false,true])it(`continues local work after conclusive ${kind} refusal with activation ${activateBeforeFailure?'before':'after'} refusal while image calls stay blocked`,async()=>{
   const f=await localFixture(false,1000,false,1000);
   let activation=activateBeforeFailure?await(await f.activate()).json():null;
   vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure(kind,'notSent'));
   const image={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Another image option',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100};
   const refused=await f.call('image-edit',image);expect(refused.status).toBe(422);expect(await refused.json()).toMatchObject({kind,dispatch:'notSent'});
   const imageCalls=vi.mocked(f.backend.imageEdit).mock.calls.length;
   expect((await f.call('image-edit',image)).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(imageCalls);
   if(!activation){const response=await f.activate();expect(response.status).toBe(200);activation=await response.json();}
   vi.mocked(f.runner.experiment).mockResolvedValueOnce({kind:'candidate',pixels:candidate,report:{summary:'Local refinement',measurements:{}}});
   const response=await f.call('experiment',f.request(activation.activationId));expect(response.status).toBe(200);const child=(await response.json()).workingOutput as GeneralImageWorkingOutputProof;expect(child.kind).toBe('python');
   const critic={...f.review,routing:{route:'expert-critic',reason:'generative-review'},workingReview:{outputId:child.outputId,scopeDigest:child.scopeDigest,candidate},continuationReview:{version,parentOutputId:'source',parent:pixels([10,20,30,255,40,50,60,1,70,80,90,0])}};
   expect((await f.call('turn',critic)).status).toBe(200);const provider=vi.mocked(f.backend.propose).mock.calls.at(-1)![0];expect(provider.imageServicesAllowed).toBe(false);expect(getVerifiedContinuationReview(provider)?.kind).toBe('reviewed-local-integration');
   expect((await f.call('image-edit',image)).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(imageCalls);
 });
 for(const dispatch of ['unknown','sent'] as const)it(`refuses higher-revision local activation after ${dispatch} CURRENT failure revokes private lineage`,async()=>{
   const f=await localFixture(false,1000,false,1000),local=await(await f.activate()).json();
   const accepted=await f.accept(),response=await f.call('working-input/activate',f.activation(accepted));expect(response.status).toBe(200);const currentActivation=await response.json();
   vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('auth',dispatch));
   const failed=await f.call('image-edit',f.image(currentActivation.activationId));expect(failed.status).toBe(422);expect(await failed.json()).toMatchObject({kind:'auth',dispatch});
   const count=vi.mocked(f.runner.experiment).mock.calls.length;expect((await f.call('repair-input/local-activate',{...f.activationRequest,selectionRevision:2})).status).toBe(409);
   // CURRENT selection already invalidates the cached local activation; the higher-revision request isolates registry revocation.
   expect((await f.call('experiment',f.request(local.activationId))).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(count);
 });
 for(const dispatch of ['unknown','sent'] as const)it(`refuses local continuation after ${dispatch} REPAIR failure revokes private lineage`,async()=>{
   const f=await localFixture(false,1000,false,1000),local=await(await f.activate()).json();
   const response=await f.call('repair-input/activate',{...f.activationRequest,purpose:'reviewed-repair',selectionRevision:2});expect(response.status).toBe(200);const repair=await response.json();
   vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('auth',dispatch));
   const failed=await f.call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Repair tint',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,repairInput:{purpose:'reviewed-repair',activationId:repair.activationId,selectionRevision:2,scopeDigest:f.proposal.scopeDigest,pixels:candidate,footprint:{kind:'task-permission'}}});expect(failed.status).toBe(422);expect(await failed.json()).toMatchObject({kind:'auth',dispatch});
   const count=vi.mocked(f.runner.experiment).mock.calls.length;expect((await f.call('repair-input/local-activate',{...f.activationRequest,selectionRevision:3})).status).toBe(409);expect((await f.call('experiment',f.request(local.activationId))).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(count);
 });
 it('Stop at a local compute await prevents output publication and discards the private token',async()=>{
   const f=await localFixture(),active=await(await f.activate()).json();let entered!:()=>void,release!:()=>void,revoked!:()=>void;const stopped=new Promise<void>(resolve=>{revoked=resolve;}),revoke=WorkingInputRegistry.prototype.revoke;vi.spyOn(WorkingInputRegistry.prototype,'revoke').mockImplementation(function(this:WorkingInputRegistry){revoke.call(this);revoked();});const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
   vi.mocked(f.runner.experiment).mockImplementationOnce(async()=>{entered();await gate;return{kind:'candidate',pixels:candidate,report:{summary:'Late local result',measurements:{}}};});
   const pending=f.call('experiment',f.request(active.activationId));await started;const stop=f.call('cancel',{taskId:'task'});await stopped;release();expect((await stop).status).toBe(200);expect((await pending).status).toBe(409);expect((await f.call('experiment',f.request(active.activationId))).status).toBe(409);
 });
});
