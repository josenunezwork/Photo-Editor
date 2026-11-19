import { Buffer } from 'node:buffer';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, type GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';

const origin='http://127.0.0.1:38481',token='a'.repeat(64);
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const descriptor={provider:'fixture',model:'fixture',maxCostMicrosPerCall:100,executionRevision:'fixture-v1'};
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
async function fixture(sizes=[2,2,2],image=false){
 const width=7,data=Uint8Array.from(Array.from({length:width},(_,index)=>[index+1,20,30,index===0?1:255]).flat());
 const source={id:'source',name:'Photo',role:'source' as const,...encodeGeneralImagePixels(width,1,data)!};
 const mask={id:'mask',name:'Mask',role:'mask' as const,...encodeGeneralImagePixels(width,1,Uint8Array.from(Array.from({length:width},(_,index)=>[0,0,0,index===0||index===6?255:0]).flat()))!};
 const output=encodeGeneralImagePixels(width,1,Uint8Array.from(Array.from({length:width},()=>[200,100,50,0]).flat()))!;
 let offset=0;
 const sam31:Sam31WorkerRunner={status:vi.fn<Sam31WorkerRunner['status']>(async()=>({version:SAM31_VERSION,state:'ready',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',capabilities:['text','interactive']})),segment:vi.fn<Sam31WorkerRunner['segment']>(async request=>{if(request.mode==='text'&&request.text==='person')return{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:request.mode,masks:[],detectedCount:0,hasMore:false,elapsedMs:{encode:1,decode:1}};const size=sizes[Number(request.mode==='text'?request.text.replace('group',''):0)]??1;const masks=Array.from({length:size},()=>{const alpha=new Uint8Array(width);alpha[offset++%width]=255;return{alpha8Base64:Buffer.from(alpha).toString('base64'),score:0.9,scoreKind:'detector-confidence' as const};});return{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:request.mode,masks,detectedCount:size,hasMore:false,elapsedMs:{encode:1,decode:1}};}),close:async()=>{}};
 const backend:GeneralImageWorkerBackend={status:async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:descriptor}),propose:async request=>({proposal:{kind:'question',question:'Which tint?',options:[]},receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:10,usage:null}}),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:output,summary:'Edited support',measurements:{},chargedMicros:100,costStatus:'upper-bound'}))};
 const runner:GeneralImageComputeRunner={available:async()=>true,experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate',pixels:output,report:{summary:'Edited support',measurements:{}}})),cancel:async()=>{}};
 const port=await new Promise<number>((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));server.close(()=>resolve(address.port));});});
 service=createGeneralImageWorkerService({port,origin,token,backend,runner,sam31});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 const context:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000,planAllowed:true,goal:'Edit outside all subjects',assets:[source,mask].map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:true,imageService:descriptor,maxImageCostMicros:1000,requirements:[{id:'req-1',text:'Edit outside all subjects',status:'open'}],step:1};
 expect((await call('turn',context)).status).toBe(200);
 const definition:GeneralImageMethodDefinition={schema:'general-image-method-v5',name:'Protect subjects',purpose:'Protect all subjects',appliesWhen:'Three subject groups',excludes:'',guidance:'',parameters:[{name:'amount',type:'number',min:0,max:2,default:1}],referenceSlots:[],artifact:image?{kind:'image-service',target:'region-required',promptParts:[{kind:'literal',text:'Tint background'}]}:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-support-set',model:{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION},groups:sizes.map((_,index)=>({name:`subjects${index}`,queryParts:[{kind:'literal',text:`group${index}`}],matches:'all-complete'})),target:'outside'}};
 const invocation={parameters:[{name:'amount',value:1}],referenceBindings:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation),contentDigest=await digestGeneralImageMethodDefinition(definition);
 const preparation={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,source,protectionMask:mask,method:{methodId:'method',version:1,contentDigest,parentDigest:null,definition,provenance:{model:'sol',route:'repair' as const}},invocation,invocationDigest};
 const execute=async(prepared:GeneralImageMethodRegionPreparationResult)=>{const method={definition,contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt,...(image?{serviceContextDigest:await digestGeneralImageImageServiceContext(descriptor)}:{})};return image?call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint background',source,mask,imageService:descriptor,maxCostMicros:100,targetRegionId:prepared.receipt.targetRegionId,method}):call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask],targetRegionId:prepared.receipt.targetRegionId,method});};
 return{call,source,mask,backend,runner,sam31,preparation,execute};
}

const segmentCalls=(sam31:Sam31WorkerRunner)=>vi.mocked(sam31.segment).mock.calls.map(([req])=>req.mode==='text'?req.text:req.mode);
describe('ordinary V5 support-set service accounting',()=>{
 it.each([false,true])('executes one issued 2+2+2 outside support with original permission and alpha (image=%s)',async image=>{
  const f=await fixture([2,2,2],image),status=await(await f.call('status')).json();expect(status.methodSupportSet.ready).toBe(true);
  const response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=await response.json() as GeneralImageMethodRegionPreparationResult;
  expect(prepared.receipt).toMatchObject({schema:'general-image-method-region-preparation-v4',logicalOperations:8,logicalRegions:11,registeredRegions:11,chargedRegionOperations:8,supportOrigin:'computed'});
  const edited=await f.execute(prepared);expect(edited.status).toBe(200);const outcome=await edited.json(),bytes=decodeGeneralImagePixels(outcome.pixels)!;
  expect(Array.from(bytes.subarray(0,24))).toEqual(Array.from(decodeGeneralImagePixels(f.source)!.subarray(0,24)));expect(Array.from(bytes.subarray(24))).toEqual([200,100,50,255]);
  expect((await f.execute(prepared)).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','group1','group2','person']);
 });
 it('issues a fresh memo receipt after all eight operations with no new native masks or region charges',async()=>{
  const f=await fixture(),first=await(await f.call('method/region-prepare',f.preparation)).json() as GeneralImageMethodRegionPreparationResult;expect((await f.execute(first)).status).toBe(200);
  const invocation={...f.preparation.invocation,parameters:[{name:'amount',value:2}]},tuned={...f.preparation,invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)};
  const secondResponse=await f.call('method/region-prepare',tuned);expect(secondResponse.status).toBe(200);const second=await secondResponse.json() as GeneralImageMethodRegionPreparationResult;
  expect(second.receipt).toMatchObject({logicalOperations:8,completedOperations:0,chargedRegionOperations:0,registeredRegions:0,supportOrigin:'same-task-reuse',originPreparationId:first.receipt.preparationId});expect(second.receipt.preparationId).not.toBe(first.receipt.preparationId);
  expect((await f.execute(second)).status).toBe(200);expect(segmentCalls(f.sam31)).toEqual(['group0','group1','group2','person']);
  expect((await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[f.source,f.mask],operation:{kind:'segment',sourceAssetId:'source',modelId:SAM31_MODEL_ID,prompt:{kind:'text',text:'later',exemplarBox:null}}})).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','group1','group2','person']);
 });
 it('allows the legal four-plus-one-plus-one census without lowering the four-instance cap',async()=>{
  const f=await fixture([4,1,1]),response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);expect((await response.json()).receipt).toMatchObject({logicalOperations:6,logicalRegions:9,chargedRegionOperations:6});expect(segmentCalls(f.sam31)).toEqual(['group0','group1','group2','person']);
 });
 it('refuses insufficient remaining service operations before inference or new registry admission',async()=>{
  const f=await fixture(),operation={kind:'segment',sourceAssetId:'source',modelId:SAM31_MODEL_ID,prompt:{kind:'text',text:'group0',exemplarBox:null}};
  expect((await f.call('region',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[f.source,f.mask],operation})).status).toBe(200);
  // Exact call list: one group0 segment and its single cached final-step person check; the refused prepare runs zero inference of any kind.
  expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','person']);expect(f.runner.experiment).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('preserves a dispatched over-census charge while refusing its masks before native admission',async()=>{
  const f=await fixture([4,4,1]),admit=vi.spyOn(GeneralImageTaskRegionRegistry.prototype,'admitNative');
  expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','group1']);expect(admit).toHaveBeenCalledTimes(1);
  const parent=admit.mock.calls[0]![0][0]!.id;
  const derive={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[f.source,f.mask],operation:{kind:'derive',operation:'invert',regionIds:[parent]}};
  for(let index=0;index<5;index++)expect((await f.call('region',derive)).status).toBe(200);
  expect((await f.call('region',derive)).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','group1','person']);
 });
 it('reserves registry capacity before native work even when service operations remain',async()=>{
  const f=await fixture([4]),segment={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[f.source,f.mask],operation:{kind:'segment',sourceAssetId:'source',modelId:SAM31_MODEL_ID,prompt:{kind:'text',text:'group0',exemplarBox:null}}};
  expect((await f.call('region',segment)).status).toBe(200);expect((await f.call('region',segment)).status).toBe(200);
  // Exact call list: two group0 segments + one cached person check; the refused prepare triggers zero extra inference (including person).
  expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);expect(segmentCalls(f.sam31)).toEqual(['group0','person','group0']);expect(f.runner.experiment).not.toHaveBeenCalled();
 });
 it('Stop rejects a late native group before it can register masks or authorize execution',async()=>{
  const f=await fixture(),original=vi.mocked(f.sam31.segment).getMockImplementation()!,admit=vi.spyOn(GeneralImageTaskRegionRegistry.prototype,'admitNative');
  let entered!:()=>void,release!:()=>void,retired!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),cancelled=new Promise<void>(resolve=>{retired=resolve;});
  vi.mocked(f.sam31.segment).mockImplementation(async(request,signal)=>{entered();signal.addEventListener('abort',retired,{once:true});await gate;return original(request,signal);});
  const pending=f.call('method/region-prepare',f.preparation);await started;const stop=f.call('cancel',{taskId:'task'});await cancelled;release();
  expect((await pending).status).toBe(409);expect((await stop).status).toBe(200);expect(admit).not.toHaveBeenCalled();expect(f.runner.experiment).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('refuses a required third group before dispatch once earlier groups exhaust the cumulative allowance',async()=>{
  const f=await fixture([4,2,1]),admit=vi.spyOn(GeneralImageTaskRegionRegistry.prototype,'admitNative');
  expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);expect(f.sam31.segment).toHaveBeenCalledTimes(2);expect(admit).toHaveBeenCalledTimes(2);expect(f.runner.experiment).not.toHaveBeenCalled();
  const parent=admit.mock.calls[0]![0][0]!.id,derive={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,assets:[f.source,f.mask],operation:{kind:'derive',operation:'invert',regionIds:[parent]}};
  for(let index=0;index<4;index++)expect((await f.call('region',derive)).status).toBe(200);expect((await f.call('region',derive)).status).toBe(409);
 });
});
