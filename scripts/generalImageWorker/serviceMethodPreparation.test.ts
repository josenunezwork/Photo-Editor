import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, type GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageComputeRunner, type Sam31WorkerRunner } from './service';

const origin='http://127.0.0.1:38481', token='a'.repeat(64);
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:21000},repair:{model:'repair',maxCostMicrosPerCall:210000},critic:{model:'critic',maxCostMicrosPerCall:21000},'expert-critic':{model:'expert',maxCostMicrosPerCall:210000},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const descriptor={provider:'fixture',model:'fixture',executionRevision:'fixture-v1',maxCostMicrosPerCall:250000};
let service:GeneralImageWorkerService|null=null;
const port=()=>new Promise<number>((resolve,reject)=>{const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const address=listener.address();if(!address||typeof address==='string'){reject(new Error('port'));return;}listener.close(()=>resolve(address.port));});});
afterEach(async()=>{await service?.close();service=null;});
async function fixture(discovery:{detectedCount:number;hasMore:boolean}={detectedCount:1,hasMore:false}) {
  const listenPort=await port();
  const source={id:'source',name:'Photo',role:'source' as const,...encodeGeneralImagePixels(2,1,Uint8Array.from([1,2,3,255,4,5,6,1]))!};
  const sam31:Sam31WorkerRunner={status:vi.fn<Sam31WorkerRunner['status']>(async()=>({version:SAM31_VERSION,state:'ready',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',capabilities:['interactive','text']})),segment:vi.fn<Sam31WorkerRunner['segment']>(async request=>request.mode==='text'&&request.text==='person'?{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:2,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:request.mode,masks:[],detectedCount:0,hasMore:false,elapsedMs:{encode:1,decode:1}}:{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:2,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:request.mode,masks:[{alpha8Base64:'/wA=',score:0.9,scoreKind:'detector-confidence'}],...discovery,elapsedMs:{encode:1,decode:1}}),close:async()=>{}};
  const backend:GeneralImageWorkerBackend={status:async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'fixture',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:descriptor}),propose:async request=>({proposal:{kind:'question',question:'Which tint?',options:[]},receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:21000,usage:null}}),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:encodeGeneralImagePixels(2,1,Uint8Array.from([20,30,40,0,50,60,70,255]))!,summary:'edited',measurements:{},chargedMicros:250000,costStatus:'upper-bound'}))};
  service=createGeneralImageWorkerService({port:listenPort,origin,token,backend,sam31,runner:{available:async()=>true,experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'refused',diagnostic:{stage:'runtime',code:'runtime-unavailable',exceptionClass:null,programLine:null}})),cancel:async()=>{}}});
  await service.listen();
  const call=(path:string,body?:unknown)=>fetch(`http://127.0.0.1:${listenPort}/v1/${path}`,{method:body===undefined?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const turn:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:500000,planAllowed:true,goal:'Tint chair',assets:[{id:'source',name:'Photo',role:'source',width:2,height:1}],journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:true,imageService:descriptor,maxImageCostMicros:500000,requirements:[{id:'req-1',text:'Tint chair',status:'open'}],step:1};
  expect((await call('turn',turn)).status).toBe(200);
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v3',name:'Tint chair',purpose:'Tint chair',appliesWhen:'Chair photo',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'image-service',target:'region-required',promptParts:[{kind:'literal',text:'Tint chair'}]},regionPreparation:{kind:'sam-text',model:{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION},queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}};
  const invocation={parameters:[],referenceBindings:[]};
  const method={methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair' as const}};
  const preparation={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,source,protectionMask:null,method,invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)};
  const image=async(result:GeneralImageMethodRegionPreparationResult)=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint chair',source,mask:null,maxCostMicros:250000,imageService:descriptor,targetRegionId:result.invocation.targetRegionId,method:{definition,contentDigest:method.contentDigest,invocation:result.invocation,invocationDigest:result.receipt.resolvedInvocationDigest,serviceContextDigest:await digestGeneralImageImageServiceContext(descriptor),preparation:result.receipt}});
  return{call,source,backend,sam31,preparation,image};
}
describe('closed method preparation HTTP authority',()=>{
  it('uses one local preparation and permits one exact paid dispatch with protected bytes and alpha restored',async()=>{
    const f=await fixture();const response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);
    const prepared=await response.json() as GeneralImageMethodRegionPreparationResult;
    expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);
    const input=await f.image(prepared);
    const forged={...input,method:{...input.method,preparation:{...input.method.preparation,preparationId:'forged'}}};
    expect((await f.call('image-edit',forged)).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
    const edited=await f.call('image-edit',input);expect(edited.status).toBe(200);
    const result=await edited.json();expect(Array.from(decodeGeneralImagePixels(result.pixels)!)).toEqual([20,30,40,255,4,5,6,1]);
    expect((await f.call('image-edit',input)).status).toBe(409);expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(f.backend.imageEdit).mock.calls[0]?.[0].mask?.rgbaBase64).toBe(prepared.effectiveMask.rgbaBase64);
  });
  it('refuses truncated localization before any paid provider work and never infers a fallback',async()=>{
    const f=await fixture({detectedCount:5,hasMore:true});
    expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);
    expect(f.sam31.segment).toHaveBeenCalledTimes(1);expect(f.backend.imageEdit).not.toHaveBeenCalled();
    expect((await f.call('method/region-prepare',f.preparation)).status).toBe(409);
    expect(f.sam31.segment).toHaveBeenCalledTimes(1);
  });
  it('invalidates issued preparation after a new intent',async()=>{
    const f=await fixture();const prepared=await(await f.call('method/region-prepare',f.preparation)).json() as GeneralImageMethodRegionPreparationResult;
    const input=await f.image(prepared);
    expect((await f.call('method/region-prepare',{...f.preparation,intentEpoch:1})).status).toBe(200);
    expect((await f.call('image-edit',input)).status).toBe(409);expect(f.backend.imageEdit).not.toHaveBeenCalled();
  });
  it('advertises preparation only for the ready pinned native model',async()=>{
    const f=await fixture();
    const ready=await(await f.call('status')).json();expect(ready.methodRegionPreparation.ready).toBe(true);
    vi.mocked(f.sam31.status).mockResolvedValue({...await f.sam31.status(new AbortController().signal),state:'unavailable',backend:null});
    const unavailable=await(await f.call('status')).json();expect(unavailable.methodRegionPreparation).toMatchObject({ready:false,models:[]});
  });
});
