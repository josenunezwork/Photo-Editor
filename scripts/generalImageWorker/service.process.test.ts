import { WorkerComputePool, WORKER_COMPUTE_STATUS } from './computePool';
import { GeneralImageMethodRegionPreparations } from './methodRegionPreparation';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseGeneralImageMethodRegionPreparationResult, parseGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION } from '@/lib/automation/generalImage/collection/collectionExecuteTypes';
import { digestGeneralImageCollectionReferenceSet } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import type { GeneralImageCollectionSampleModelResult } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { digestGeneralImageCollectionSelectionPolicy } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import type { GeneralImageCollectionManifest, GeneralImageCollectionParentRequest, GeneralImageCollectionExecutionBinding } from '@/lib/automation/generalImage/collection/collectionTypes';
import { parseGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { CollectionJournal, CollectionJournalEvent } from './collectionJournal';
import { digestGeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { ImageServiceFailure } from './imageServiceFailure';
import { createImageProviderFallback } from './imageProviderFallback';
import { createGeneralImageMixedBackend } from './mixedBackend';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { SamCleanupUncertainError } from './samCleanup';
import { GeneralImageServiceScheduler } from './serviceScheduler';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageComputeRunner, type GeneralImageWorkerService, type GeneralImageWorkerServiceOptions, type Sam31WorkerRunner } from './service';
import type { GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { SAM_SELECTION_VERSION } from '@/lib/segmentation/samSelectionProtocol';
import type { Sam31Response } from '@/lib/segmentation/sam31Protocol';
const origin = 'http://127.0.0.1:38481'; const token = 'a'.repeat(64);
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 } as const;
function turnResult(request: GeneralImageModelRequest, proposal: GeneralImageProposal, reservedMicros = 1000): GeneralImageModelTurnResult {
 return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 10 } } };
}

const payload: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: 'Restore color', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 250000, executionRevision: 'fixture-v1' }, maxImageCostMicros: 250000, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1 };
let service: GeneralImageWorkerService | null = null;
const freePort = () => new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); const port = address.port; server.close(() => resolve(port)); }); });
function interactiveSam(requestId: string, sourceSha256: string, width: number, height: number, masks: readonly string[]): Sam31Response {
 return { version: SAM31_VERSION, requestId, sourceSha256, width, height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: masks.map(alpha8Base64 => ({ alpha8Base64, score: 0.9, scoreKind: 'predicted-iou' as const })), detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
}
function enableTextPeopleCheck(sam: { status: ReturnType<typeof vi.fn<Sam31WorkerRunner['status']>>; segment: ReturnType<typeof vi.fn<Sam31WorkerRunner['segment']>> }): void {
 sam.status.mockResolvedValue({ version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] });
 const base = sam.segment.getMockImplementation();
 sam.segment.mockImplementation(async (request, signal) => request.mode === 'text' && request.text === 'person'
  ? { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text', masks: [], detectedCount: 0, hasMore: false, elapsedMs: { encode: 1, decode: 1 } }
  : (base ? base(request, signal) : interactiveSam(request.requestId, request.source.sha256, request.source.width, request.source.height, ['/w=='])));
}
async function fixture(collectionJournal?:CollectionJournal,sam31?:Sam31WorkerRunner,withoutSam=false,shutdownDrainTimeoutMs?:number,capacity:Pick<GeneralImageWorkerServiceOptions, 'maxActiveTasks' | 'computePool'>={}, wrapBackend = (backend: GeneralImageWorkerBackend) => backend) {
 const port = await freePort();
 const backend: GeneralImageWorkerBackend = { status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 250000, executionRevision: 'fixture-v1' } })), propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => turnResult(request, request.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'checked', issues: [] } : { kind: 'question', question: 'Which color?', options: [] })), imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async request => ({ pixels: { width: request.source.width, height: request.source.height, rgbaBase64: request.source.rgbaBase64 }, summary: 'edited', measurements: {}, chargedMicros: 250000, costStatus: 'upper-bound' })) };
 const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn<GeneralImageComputeRunner['experiment']>(async request => ({ kind: 'candidate', pixels: { width: request.assets[0]!.width, height: request.assets[0]!.height, rgbaBase64: request.assets[0]!.rgbaBase64 }, report: { summary: 'computed', measurements: {} } })), cancel: vi.fn(async () => undefined) };
 // An interactive-only SAM 3.1 runner: selection and geometric regions, but no text-backed method preparation.
 const sam = { status: vi.fn<Sam31WorkerRunner['status']>(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive' as const] })), segment: vi.fn<Sam31WorkerRunner['segment']>(async request => interactiveSam(request.requestId, request.source.sha256, 1, 1, ['/w=='])), close: vi.fn(async () => undefined) };
 service = createGeneralImageWorkerService({ ...capacity, backend: wrapBackend(backend), runner, ...(withoutSam ? {} : { sam31: sam31 ?? sam }), port, origin, token, collectionJournal, ...(shutdownDrainTimeoutMs === undefined ? {} : { shutdownDrainTimeoutMs }) }); await service.listen();
 const call = (path: string, body: unknown = null, headers: Record<string,string> = {}) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body === null ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: body === null ? null : JSON.stringify(body) });
 return { call, backend, runner, sam, port };
}
async function sampleServiceFixture(record?:(event:CollectionJournalEvent)=>Promise<void>){
 const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{await record?.(event);events.push(event);},close:async()=>{}};
 const f=await fixture(journal),status=await f.backend.status(new AbortController().signal);
 vi.mocked(f.backend.status).mockResolvedValue({...status,collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:true}});
 f.backend.selectRepresentative=vi.fn<NonNullable<GeneralImageWorkerBackend['selectRepresentative']>>(async request=>({decision:{kind:'chosen',chosenIndex:1,reason:'Useful sampled angle'},receipt:{taskId:request.selectionId,intentEpoch:0,policyId:policy.policyId,route:'routine',model:policy.routine.model,reservedMicros:policy.routine.maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}}));
 const sources=[{id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='},{id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AgID/w=='}],invocation={parameters:[],referenceBindings:[]};
 const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
 const members=await Promise.all(sources.map(async(source,index)=>({memberId:`sample-member-${index}`,index,kind:'image' as const,source:{originalSha256:String(index+1).repeat(64),sourcePixelDigest:await digestGeneralImagePixels(source),width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocation:structuredClone(invocation),invocationDigest:await digestGeneralImageMethodInvocation(invocation)})));
 const png=encodeRgba8Png({width:1152,height:320,data:new Uint8Array(1152*320*4)}),sheet={version:'general-image-cohort-contact-sheet-v1' as const,width:1152,height:320,pngSha256:await sha256Bytes(png),cells:members.map((member,index)=>({index,sourcePixelDigest:member.source.sourcePixelDigest,sourceWidth:1,sourceHeight:1,x:index*384,y:0,width:384,height:320}))};
 const samplePolicy={kind:'sample-trial' as const,version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,recipeVersion:GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,memberIds:members.map(member=>member.memberId),sheet,sheetDigest:await digestGeneralImageCollectionSampleSheet(sheet),routingPolicyId:policy.policyId,model:policy.routine.model,modelCeilingMicros:policy.routine.maxCostMicrosPerCall};
 const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-sample',members,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000000,imageMicros:0,totalMicros:1000000},canaryPolicy:samplePolicy};
 const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
 const response=await f.call('collection/admit',admission);expect(response.status).toBe(200);const receipt=parseGeneralImageCollectionReceipt(await response.json());if(!receipt)throw Error('Sample parent receipt unavailable.');
 const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const selection={...parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(samplePolicy),sheetDigest:samplePolicy.sheetDigest,sheetPngBase64:Buffer.from(png).toString('base64')};
 const item=(index:number)=>({...parent,memberId:members[index]!.memberId,attemptId:`sample-attempt-${index}`,taskId:`sample-task-${index}`,source:sources[index]!,sourceIdentity:members[index]!.source,deadlineAt:Date.now()+599000});
 return{...f,events,journal,manifest,admission,receipt,parent,selection,item};
}
async function referenceServiceFixture(record?:(event:CollectionJournalEvent)=>Promise<void>){
 const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{await record?.(event);events.push(event);},close:async()=>{}};
 const f=await fixture(journal),source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='},data=Uint8Array.from([80,90,100,128]),referencePixels=encodeGeneralImagePixels(1,1,data)!;
 const referencePng=encodeRgba8Png({width:1,height:1,data}),pngDigest=await sha256Bytes(referencePng),bindings=[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}];
 const referencePolicy={version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,source:{originalSha256:pngDigest,sourcePixelDigest:await digestGeneralImagePixels(referencePixels),width:1,height:1,encodedBytes:referencePng.length,decodeRevision:'general-image-raster-decode-v1' as const},canonicalPngDigest:pngDigest,canonicalPngBytes:referencePng.length,bindings};
 const referenceSetDigest=await digestGeneralImageCollectionReferenceSet(referencePolicy),invocation={parameters:[],referenceBindings:structuredClone(bindings)};
 const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Apply logo',purpose:'Use the fixed reference',appliesWhen:'Source is available',excludes:'',guidance:'',parameters:[],referenceSlots:[{name:'logo',required:true}],artifact:{kind:'python',program:'def edit(images, context): pass'}};
 const sourceIdentity={originalSha256:'1'.repeat(64),sourcePixelDigest:await digestGeneralImagePixels(source),width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const};
 const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-reference',members:[{memberId:'reference-member',index:0,kind:'image',source:sourceIdentity,invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)}],method:{methodId:'reference-method',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}},goal:'Apply the logo',visualRequirements:[{id:'req-1',text:'Use the fixed reference'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000000,imageMicros:0,totalMicros:1000000},canaryPolicy:{kind:'first-eligible'},sharedReference:referencePolicy};
 const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
 const admitted=await f.call('collection/admit',admission);expect(admitted.status).toBe(200);const receipt=parseGeneralImageCollectionReceipt(await admitted.json());if(!receipt)throw Error('Reference parent receipt unavailable.');
 const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const registration={...parent,referencePolicy,referenceSetDigest,referencePngBase64:Buffer.from(referencePng).toString('base64')};
 const item={...parent,memberId:'reference-member',attemptId:'reference-attempt',taskId:'reference-task',source,sourceIdentity,deadlineAt:Date.now()+599000};
 return{...f,events,journal,source,referencePixels,referencePolicy,referenceSetDigest,invocation,manifest,admission,receipt,parent,registration,item};
}
async function compactServiceFixture(v3=false){
 const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{events.push(event);},close:async()=>{}};
 const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(v3?2:1,1,Uint8Array.from(v3?[1,2,3,255,4,5,6,1]:[1,2,3,255]))!};
 const sam31:Sam31WorkerRunner={status:vi.fn<Sam31WorkerRunner['status']>(async()=>({version:SAM31_VERSION,state:'ready',modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',capabilities:['text','interactive']})),segment:vi.fn<Sam31WorkerRunner['segment']>(async request=>request.mode==='text'&&request.text==='person'?{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:2,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'text',masks:[],detectedCount:0,hasMore:false,elapsedMs:{encode:1,decode:1}}:{version:SAM31_VERSION,requestId:request.requestId,sourceSha256:request.source.sha256,width:2,height:1,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,backend:'mps',mode:'text',masks:[{alpha8Base64:'/wA=',score:0.9,scoreKind:'detector-confidence'}],detectedCount:1,hasMore:false,elapsedMs:{encode:1,decode:1}}),close:vi.fn(async()=>{})};
 const f=await fixture(journal,v3?sam31:undefined),invocation={parameters:[],referenceBindings:[]};
 const base={name:'Tint',purpose:'Tint source',appliesWhen:'Source is available',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python' as const,program:'def edit(images, context): pass'}};
 const definition:GeneralImageMethodDefinition=v3?{...base,schema:'general-image-method-v3',referenceSlots:[],regionPreparation:{kind:'sam-text',model:{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION},queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}}:{...base,schema:'general-image-method-v1'};
 const sourceIdentity={originalSha256:'1'.repeat(64),sourcePixelDigest:await digestGeneralImagePixels(source),width:source.width,height:source.height,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocationDigest=await digestGeneralImageMethodInvocation(invocation);
 const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-compact',members:[{memberId:'compact-member',index:0,kind:'image',source:sourceIdentity,invocation,invocationDigest}],method:{methodId:'compact-method',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}},goal:'Tint source',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000000,imageMicros:0,totalMicros:1000000},canaryPolicy:{kind:'first-eligible'}};
 const admitted=await f.call('collection/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)});expect(admitted.status).toBe(200);const parentReceipt=parseGeneralImageCollectionReceipt(await admitted.json());if(!parentReceipt)throw Error('Compact parent unavailable.');
 const parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:parentReceipt.collectionId,manifestDigest:parentReceipt.manifestDigest,ledgerId:parentReceipt.ledgerId,admissionId:parentReceipt.admissionId,executionEpoch:parentReceipt.executionEpoch},item={...parent,memberId:'compact-member',attemptId:'compact-attempt',taskId:'compact-task',source,sourceIdentity,deadlineAt:Date.now()+599000};expect((await f.call('collection/item',item)).status).toBe(200);
 const binding={collectionId:parent.collectionId,manifestDigest:parent.manifestDigest,admissionId:parent.admissionId,executionEpoch:parent.executionEpoch,memberId:item.memberId,attemptId:item.attemptId};
 const compact={version:GENERAL_IMAGE_PROTOCOL,taskId:item.taskId,collectionBinding:binding};
 const legacy={version:GENERAL_IMAGE_PROTOCOL,taskId:item.taskId,intentEpoch:0,program:base.artifact.program,assets:[source],collectionBinding:binding,method:{definition,contentDigest:manifest.method.contentDigest,invocation,invocationDigest}};
 const preparation={version:GENERAL_IMAGE_PROTOCOL,taskId:item.taskId,intentEpoch:0,source,protectionMask:null,method:manifest.method,invocation,invocationDigest,collectionBinding:binding};
 return{...f,events,journal,source,sam31,manifest,parent,parentReceipt,item,binding,compact,legacy,preparation};
}
async function preparedReferenceServiceFixture(collection=false,withMask=false){
 const f=await compactServiceFixture(true),status=await(await f.call('status')).json(),capability=parseGeneralImageMethodPreparedReferenceCapability(status.methodPreparedReference);if(!capability?.ready)throw Error('Prepared reference capability unavailable.');
 if(f.manifest.method.definition.schema!=='general-image-method-v3')throw Error('Source preparation fixture unavailable.');
 const data=Uint8Array.from([80,90,100,128]),pixels=encodeGeneralImagePixels(1,1,data)!,png=encodeRgba8Png({width:1,height:1,data}),pngDigest=await sha256Bytes(png),reference={id:collection?GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID:'ordinary-reference',name:'Reference',role:'reference' as const,...pixels};
 const invocation={parameters:[],referenceBindings:[{name:'logo',assetId:reference.id}]},invocationDigest=await digestGeneralImageMethodInvocation(invocation);
 const definition:GeneralImageMethodDefinition={...f.manifest.method.definition,schema:'general-image-method-v4',artifact:{kind:'python',program:'def edit(images, context): pass'},referenceSlots:[{name:'logo',required:true}]};
 const method={...f.manifest.method,methodId:'prepared-reference-method',definition,contentDigest:await digestGeneralImageMethodDefinition(definition)};
 const protectionMask=withMask?{id:'mask',name:'Mask',role:'mask' as const,...encodeGeneralImagePixels(2,1,Uint8Array.from([9,8,7,255,6,5,4,0]))!}:null;
 let taskId='ordinary-prepared-reference',binding:GeneralImageCollectionExecutionBinding|undefined,referencePreparation:Readonly<{kind:'task-reference';reference:typeof reference}>|Readonly<{kind:'collection-reference';referenceSetDigest:string}>={kind:'task-reference',reference};
 if(collection){
  const referencePolicy={version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,source:{originalSha256:pngDigest,sourcePixelDigest:await digestGeneralImagePixels(pixels),width:1,height:1,encodedBytes:png.length,decodeRevision:'general-image-raster-decode-v1' as const},canonicalPngDigest:pngDigest,canonicalPngBytes:png.length,bindings:[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]};
  const referenceSetDigest=await digestGeneralImageCollectionReferenceSet(referencePolicy),member=f.manifest.members[0];if(member?.kind!=='image')throw Error('Source member unavailable.');
  const manifest:GeneralImageCollectionManifest={...f.manifest,collectionId:'collection-prepared-reference',method,members:[{...member,memberId:'prepared-reference-member',invocation,invocationDigest}],sharedReference:referencePolicy};
  const admitted=await f.call('collection/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)});expect(admitted.status).toBe(200);const receipt=parseGeneralImageCollectionReceipt(await admitted.json());if(!receipt)throw Error('V4 parent unavailable.');
  const parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};expect((await f.call('collection/register-reference',{...parent,referencePolicy,referenceSetDigest,referencePngBase64:Buffer.from(png).toString('base64')})).status).toBe(200);taskId='collection-prepared-reference-task';
  expect((await f.call('collection/item',{...parent,memberId:'prepared-reference-member',attemptId:'prepared-reference-attempt',taskId,source:f.source,sourceIdentity:member.source,deadlineAt:Date.now()+599000})).status).toBe(200);
  binding={collectionId:parent.collectionId,manifestDigest:parent.manifestDigest,admissionId:parent.admissionId,executionEpoch:parent.executionEpoch,memberId:'prepared-reference-member',attemptId:'prepared-reference-attempt',referenceSetDigest};
  referencePreparation={kind:'collection-reference',referenceSetDigest};
 }else{
  const assets=[f.source,reference,...(protectionMask?[protectionMask]:[])].map(({id,name,role,width,height})=>({id,name,role,width,height}));expect((await f.call('turn',{...payload,taskId,goal:'Tint using reference',assets,imageServicesAllowed:false,maxImageCostMicros:0})).status).toBe(200);
 }
 const preparation={version:GENERAL_IMAGE_PROTOCOL,taskId,intentEpoch:0,source:f.source,protectionMask,method,invocation,invocationDigest,referencePreparation,...(binding?{collectionBinding:binding}:{})};
 return{...f,capability,taskId,reference,method,invocation,protectionMask,preparation,binding};
}
afterEach(async () => { await service?.close(); service = null; vi.unstubAllGlobals(); });
describe('paired worker HTTP boundary', () => {
 it('discovers without credentials but refuses another origin on both handshake legs and operational routes', async () => {
  const f = await fixture();
  const anonymous = { Authorization: '' };
  const refused = await f.call('discover', null, { ...anonymous, Origin: 'https://untrusted.example' });
  expect(refused.status).toBe(403);
  expect(refused.headers.get('Access-Control-Allow-Origin')).toBe('https://untrusted.example');
  expect(await refused.json()).toEqual({ code: 'origin-refused' });
  const discovery = await f.call('discover', null, anonymous);
  expect(discovery.status).toBe(200);
  const { challenge } = await discovery.json() as { challenge: string };
  expect(challenge).toMatch(/^[a-f0-9]{64}$/);
  expect((await f.call('connect', { challenge }, { ...anonymous, Origin: 'https://untrusted.example' })).status).toBe(403);
  const connected = await f.call('connect', { challenge }, anonymous);
  expect(connected.status).toBe(200);
  const credential = await connected.json() as { version: string; token: string };
  expect(credential.token).not.toBe(token);
  expect((await f.call('connect', { challenge }, anonymous)).status).toBe(403);
  expect((await f.call('status', null, { Authorization: `Bearer ${credential.token}`, Origin: 'https://untrusted.example' })).status).toBe(403);
  expect((await f.call('status', null, { Authorization: `Bearer ${credential.token}` })).status).toBe(200);
  expect((await f.call('status')).status).toBe(200);
 });
 it('never exposes provider credentials through discovery or connection', async () => {
  const f = await fixture();
  const backendSecret = 'worker-only-provider-key';
  vi.mocked(f.backend.status).mockImplementation(async () => { throw Error(backendSecret); });
  const discovery = await f.call('discover', null, { Authorization: '' });
  const value = await discovery.json() as { version: string; challenge: string };
  expect(Object.keys(value).sort()).toEqual(['challenge', 'version']);
  const connected = await f.call('connect', { challenge: value.challenge }, { Authorization: '' });
  const body = await connected.text();
  expect(body).not.toContain(backendSecret);
  expect(Object.keys(JSON.parse(body)).sort()).toEqual(['token', 'version']);
  expect(f.backend.status).not.toHaveBeenCalled();
  expect(f.backend.propose).not.toHaveBeenCalled();
  expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });

 it('advertises collection sample selection only for an actual ready fixed provider',async()=>{
  const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{events.push(event);},close:async()=>{}};
  const f=await fixture(journal),status=await f.backend.status(new AbortController().signal);
  vi.mocked(f.backend.status).mockResolvedValue({...status,collectionSelection:{version:'general-image-collection-sample-trial-v1',ready:true}});
  expect(await(await f.call('status')).json()).toMatchObject({collectionSelection:{ready:false}});
  f.backend.selectRepresentative=vi.fn(async()=>{throw Error('Unexpected sample dispatch.');});
  expect(await(await f.call('status')).json()).toMatchObject({collectionSelection:{version:'general-image-collection-sample-trial-v1',ready:true}});
  vi.mocked(f.backend.status).mockResolvedValue({...status,model:'foreign',collectionSelection:{version:'general-image-collection-sample-trial-v1',ready:true}});
  const refused=await f.call('status');expect(refused.status).toBe(409);expect(await refused.json()).toEqual({code:'routing-policy-changed'});expect(f.backend.selectRepresentative).not.toHaveBeenCalled();expect(events).toHaveLength(0);
 });
 it('does not advertise provider sample support without the durable collection broker',async()=>{
  const f=await fixture(),status=await f.backend.status(new AbortController().signal);vi.mocked(f.backend.status).mockResolvedValue({...status,collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:true}});f.backend.selectRepresentative=vi.fn(async()=>{throw Error('Unexpected sample dispatch.');});expect(await(await f.call('status')).json()).toMatchObject({collectionSelection:{ready:false}});
 });
 it('refuses a sample parent before journal admission when the advertised provider port is missing',async()=>{
  const f=await sampleServiceFixture();delete f.backend.selectRepresentative;const manifest={...f.manifest,collectionId:'unsupported-sample-parent'};const count=f.events.length;expect((await f.call('collection/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)})).status).toBe(409);expect(f.events).toHaveLength(count);
 });
 it.each(['uncertain','unsupported','invalid'] as const)('settles a collection %s decision without a model choice',async kind=>{
  const f=await sampleServiceFixture();vi.mocked(f.backend.selectRepresentative!).mockImplementation(async request=>({decision:kind==='invalid'?null:{kind,chosenIndex:null,reason:'Sample evidence is limited'},receipt:{taskId:request.selectionId,intentEpoch:0,policyId:policy.policyId,route:'routine',model:policy.routine.model,reservedMicros:21000,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}}));const response=await f.call('collection/select-trial',f.selection);expect(response.status).toBe(200);const receipt=await response.json();if(kind==='uncertain'){expect(receipt).toMatchObject({canaryMemberId:null,authorizedMemberIds:[],selection:{state:'blocked',reason:'decision-uncertain'}});expect((await f.call('collection/item',f.item(0))).status).toBe(409);}else expect(receipt).toMatchObject({canaryMemberId:'sample-member-0',selection:{state:'selected',settlement:{selectionKind:'first-eligible-fallback',fallbackReason:kind==='invalid'?'schema-invalid':'unsupported'}}});expect(receipt.retained.modelMicros).toBe(21000);expect((await f.call('collection/select-trial',f.selection)).status).toBe(409);expect(f.backend.selectRepresentative).toHaveBeenCalledTimes(1);
 });
 it('selects one immutable collection trial through the shared model slot before any child admission',async()=>{
  const f=await sampleServiceFixture();expect(f.receipt).toMatchObject({canaryMemberId:null,authorizedMemberIds:[],continued:false,selection:{state:'pending'}});
  expect((await f.call('collection/item',f.item(0))).status).toBe(409);expect(f.events.some(event=>event.kind==='attempt')).toBe(false);
  const acquire=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireModel');
  try{const response=await f.call('collection/select-trial',f.selection);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({canaryMemberId:'sample-member-1',selection:{state:'selected'},retained:{modelMicros:21000}});expect(acquire).toHaveBeenCalledTimes(1);}finally{acquire.mockRestore();}
  expect(vi.mocked(f.backend.selectRepresentative!).mock.calls[0]![0]).toMatchObject({sampleContext:{kind:'collection-sample'}});
  expect((await f.call('collection/select-trial',f.selection)).status).toBe(409);expect(f.backend.selectRepresentative).toHaveBeenCalledTimes(1);
  expect((await f.call('collection/item',f.item(0))).status).toBe(409);expect((await f.call('collection/item',f.item(1))).status).toBe(200);expect(f.runner.experiment).not.toHaveBeenCalled();
 });
 it.each(['input','output'] as const)('blocks collection selection and retains known %s-token cost overage',async limit=>{
  const f=await sampleServiceFixture();vi.mocked(f.backend.selectRepresentative!).mockImplementation(async request=>{throw new GeneralImageModelTurnError('provider-refused',{taskId:request.selectionId,intentEpoch:0,policyId:policy.policyId,route:'routine',model:policy.routine.model,reservedMicros:21000,usage:{inputTokens:limit==='input'?64001:10,outputTokens:limit==='output'?8193:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75000}});});
  const response=await f.call('collection/select-trial',f.selection);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({canaryMemberId:null,authorizedMemberIds:[],selection:{state:'blocked',reason:'accounting-uncertain'},retained:{modelMicros:75000}});expect(f.events.filter(event=>event.kind==='selection-settlement')).toEqual([expect.objectContaining({retainedMicros:75000,conclusive:false})]);expect((await f.call('collection/item',f.item(0))).status).toBe(409);expect((await f.call('collection/select-trial',f.selection)).status).toBe(409);
 });
 it('drains a queued parent selection on Stop even before the broker dispatch operation exists',async()=>{
  const f=await sampleServiceFixture();let entered!:()=>void,aborted!:()=>void,release!:()=>void;const queued=new Promise<void>(resolve=>{entered=resolve;}),cancelled=new Promise<void>(resolve=>{aborted=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const acquire=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireModel').mockImplementation(async signal=>await new Promise<never>((_resolve,reject)=>{entered();const stop=()=>{aborted();void gate.then(()=>reject(new DOMException('Cancelled.','AbortError')));};if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});}));
  try{const selecting=f.call('collection/select-trial',f.selection).catch(()=>null);await queued;let stopped=false;const stopping=f.call('collection/stop',f.parent).then(response=>{stopped=true;return response;});await cancelled;await Promise.resolve();expect(stopped).toBe(false);release();expect((await stopping).status).toBe(200);await selecting;expect(f.backend.selectRepresentative).not.toHaveBeenCalled();expect(f.events.some(event=>event.kind==='selection-dispatch')).toBe(false);expect((await f.call('collection/item',f.item(0))).status).toBe(409);}finally{release();acquire.mockRestore();}
 });
 it('admits authenticated parent Stop through the existing cancel controls when eight normal operations are pending',async()=>{
  const f=await sampleServiceFixture();let dispatched!:()=>void,allQueued!:()=>void,release!:()=>void;const provider=new Promise<void>(resolve=>{dispatched=resolve;}),queued=new Promise<void>(resolve=>{allQueued=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  vi.mocked(f.backend.selectRepresentative!).mockImplementation(async(_request,signal)=>await new Promise<GeneralImageCollectionSampleModelResult>((_resolve,reject)=>{dispatched();signal.addEventListener('abort',()=>reject(new Error('Cancelled.')),{once:true});}));
  vi.mocked(f.backend.propose).mockImplementation(async request=>{await gate;return turnResult(request,{kind:'question',question:'Choose a color',options:[]});});
  const acquire=GeneralImageServiceScheduler.prototype.acquireModel;let count=0;const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireModel').mockImplementation(function(this:GeneralImageServiceScheduler,signal){if(++count===8)allQueued();return acquire.call(this,signal);});
  const selecting=f.call('collection/select-trial',f.selection).catch(()=>null);await provider;const others=Array.from({length:7},(_value,index)=>f.call('turn',{...payload,taskId:`busy-sample-${index}`}));
  try{await queued;const stopped=await f.call('collection/stop',f.parent);expect(stopped.status).toBe(200);expect(await stopped.json()).toMatchObject({stopped:true,canaryMemberId:null});expect(count).toBe(8);}finally{release();spy.mockRestore();await selecting;await Promise.allSettled(others);}
 });
 it('close aborts a parent-only selection and waits for its final journal write before settling',async()=>{
  let writing!:()=>void,release!:()=>void;const enteredWrite=new Promise<void>(resolve=>{writing=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const f=await sampleServiceFixture(async event=>{if(event.kind==='selection-settlement'){writing();await gate;}});let dispatched!:()=>void;const enteredProvider=new Promise<void>(resolve=>{dispatched=resolve;});
  vi.mocked(f.backend.selectRepresentative!).mockImplementation(async(_request,signal)=>await new Promise<GeneralImageCollectionSampleModelResult>((_resolve,reject)=>{dispatched();signal.addEventListener('abort',()=>reject(new Error('Cancelled.')),{once:true});}));
  const selecting=f.call('collection/select-trial',f.selection).catch(()=>null);await enteredProvider;const current=service!;service=null;let closed=false;const closing=current.close().then(()=>{closed=true;});
  try{await enteredWrite;await Promise.resolve();expect(closed).toBe(false);expect(f.events.some(event=>event.kind==='attempt')).toBe(false);}finally{release();await selecting;await closing;}
  expect(closed).toBe(true);expect(f.events.filter(event=>event.kind==='selection-settlement')).toEqual([expect.objectContaining({retainedMicros:21000,conclusive:false})]);
 });
 it('registers the fixed reference locally once and binds execution and critique to its exact neutral asset',async()=>{
  const f=await referenceServiceFixture();expect(await(await f.call('status')).json()).toMatchObject({collectionReference:{version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:true}});expect((await f.call('collection/item',f.item)).status).toBe(409);
  const statuses=vi.mocked(f.backend.status).mock.calls.length,acquire=vi.spyOn(WorkerComputePool.prototype,'run');
  try{const registered=await f.call('collection/register-reference',f.registration);expect(registered.status).toBe(200);expect(await registered.json()).toMatchObject({referenceSetDigest:f.referenceSetDigest,executionEpoch:f.parent.executionEpoch});expect(acquire).toHaveBeenCalledExactlyOnceWith('raster', expect.any(AbortSignal), expect.any(Function));}finally{acquire.mockRestore();}
  expect(vi.mocked(f.backend.status).mock.calls).toHaveLength(statuses);expect(f.backend.propose).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();expect(f.runner.experiment).not.toHaveBeenCalled();expect((await f.call('collection/register-reference',f.registration)).status).toBe(409);
  const admitted=await f.call('collection/item',f.item);expect(admitted.status).toBe(200);const item=await admitted.json();expect(item.referenceSetDigest).toBe(f.referenceSetDigest);
  const reference={id:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,name:'Reference',role:'reference' as const,...f.referencePixels},binding={collectionId:f.parent.collectionId,manifestDigest:f.parent.manifestDigest,admissionId:f.parent.admissionId,executionEpoch:f.parent.executionEpoch,memberId:f.item.memberId,attemptId:f.item.attemptId,referenceSetDigest:f.referenceSetDigest};
  const method={definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:f.invocation,invocationDigest:await digestGeneralImageMethodInvocation(f.invocation)};
  const experiment={version:GENERAL_IMAGE_PROTOCOL,taskId:f.item.taskId,intentEpoch:0,program:f.manifest.method.definition.artifact.kind==='python'?f.manifest.method.definition.artifact.program:'',assets:[f.source,reference],collectionBinding:binding,method};
  expect((await f.call('experiment',{...experiment,assets:[f.source,{...reference,rgbaBase64:'AAAA/w=='}]})).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();
  const candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([8,2,3,255]))!;vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:candidate,report:{summary:'Reference applied',measurements:{}}});expect((await f.call('experiment',experiment)).status).toBe(200);
  const assets=[f.source,reference].map(asset=>({id:asset.id,name:asset.name,role:asset.role,width:asset.width,height:asset.height})),previews=[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')],referencePreview=await createGeneralImagePreview(reference,reference.id,'reference');
  const critic:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:f.item.taskId,intentEpoch:0,role:'critic',routingPolicyId:policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:item.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets,journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(candidate)}};
  expect((await f.call('turn',critic)).status).toBe(400);expect(f.backend.propose).not.toHaveBeenCalled();
  vi.mocked(f.backend.propose).mockImplementation(async request=>turnResult(request,{kind:'critique',verdict:'accept',summary:'Reference is visible',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}));expect((await f.call('turn',{...critic,previews:[...previews,referencePreview]})).status).toBe(200);expect(vi.mocked(f.backend.propose).mock.calls[0]![0].previews.find(preview=>preview.role==='reference')).toEqual(referencePreview);
 });
 it('revokes registration across Resume and requires the same bytes in the new epoch',async()=>{
  const f=await referenceServiceFixture();const registered=await f.call('collection/register-reference',f.registration);expect(registered.status).toBe(200);const original=await registered.json();expect((await f.call('collection/stop',f.parent)).status).toBe(200);
  const resumed=await f.call('collection/resume',{version:GENERAL_IMAGE_PROTOCOL,manifest:f.manifest,manifestDigest:f.parent.manifestDigest,ledgerId:f.parent.ledgerId,expectedExecutionEpoch:f.parent.executionEpoch,expectedLedgerRevision:f.receipt.ledgerRevision,memberIds:[f.item.memberId]});expect(resumed.status).toBe(200);const receipt=parseGeneralImageCollectionReceipt(await resumed.json());if(!receipt)throw Error('Resumed parent unavailable.');expect(receipt.executionEpoch).toBe(f.parent.executionEpoch+1);expect(receipt.retained).toEqual(f.receipt.retained);
  const parent={...f.parent,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};expect((await f.call('collection/item',{...f.item,...parent})).status).toBe(409);expect((await f.call('collection/register-reference',f.registration)).status).toBe(409);expect((await f.call('collection/register-reference',original)).status).toBe(400);
  const fresh=await f.call('collection/register-reference',{...f.registration,...parent});expect(fresh.status).toBe(200);expect((await fresh.json()).registrationId).not.toBe(original.registrationId);expect((await f.call('collection/item',{...f.item,...parent})).status).toBe(200);expect(f.backend.propose).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('does not trust a provider-advertised reference capability without the closed collection broker',async()=>{
  const f=await fixture(),status=await f.backend.status(new AbortController().signal);vi.mocked(f.backend.status).mockResolvedValue({...status,collectionReference:{version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:true}});expect(await(await f.call('status')).json()).toMatchObject({collectionReference:{ready:false}});
 });
 it('aborts and drains reference registration queued for the local CPU slot before parent Stop returns',async()=>{
  const f=await referenceServiceFixture();let entered!:()=>void,aborted!:()=>void,release!:()=>void;const queued=new Promise<void>(resolve=>{entered=resolve;}),cancelled=new Promise<void>(resolve=>{aborted=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const acquire=vi.spyOn(WorkerComputePool.prototype,'run').mockImplementation(async (_kind,signal)=>await new Promise<never>((_resolve,reject)=>{entered();const stop=()=>{aborted();void gate.then(()=>reject(new DOMException('Cancelled.','AbortError')));};if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});}));
  try{const registering=f.call('collection/register-reference',f.registration).catch(()=>null);await queued;let stopped=false;const stopping=f.call('collection/stop',f.parent).then(response=>{stopped=true;return response;});await cancelled;await Promise.resolve();expect(stopped).toBe(false);release();expect((await stopping).status).toBe(200);expect((await registering)?.status).toBe(409);expect((await f.call('collection/register-reference',f.registration)).status).toBe(409);expect((await f.call('collection/item',f.item)).status).toBe(409);expect(f.backend.propose).not.toHaveBeenCalled();}finally{release();acquire.mockRestore();}
 });
 it('close drains queued registration without a child grant or model/image reservation',async()=>{
  const f=await referenceServiceFixture();let entered!:()=>void,aborted!:()=>void,release!:()=>void;const queued=new Promise<void>(resolve=>{entered=resolve;}),cancelled=new Promise<void>(resolve=>{aborted=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const acquire=vi.spyOn(WorkerComputePool.prototype,'run').mockImplementation(async (_kind,signal)=>await new Promise<never>((_resolve,reject)=>{entered();signal.addEventListener('abort',()=>{aborted();void gate.then(()=>reject(new DOMException('Cancelled.','AbortError')));},{once:true});}));
  const registering=f.call('collection/register-reference',f.registration).catch(()=>null);await queued;const current=service!;service=null;let closed=false;const closing=current.close().then(()=>{closed=true;});
  try{await cancelled;await Promise.resolve();expect(closed).toBe(false);}finally{release();acquire.mockRestore();await registering;await closing;}expect(closed).toBe(true);expect(f.events.some(event=>event.kind==='attempt'||event.kind==='charge')).toBe(false);expect(f.backend.propose).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();
 });
 it('advertises compact V1/V3 only with the real collection broker and ready compute runtime',async()=>{
  const f=await compactServiceFixture();expect(await(await f.call('status')).json()).toMatchObject({collectionExecution:{version:GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION,ready:true,supportedSchemas:['general-image-method-v1','general-image-method-v3']}});vi.mocked(f.runner.available).mockResolvedValue(false);expect(await(await f.call('status')).json()).toMatchObject({collectionExecution:{ready:false}});
 });
 it('cannot turn an ordinary grant or caller-supplied compact program into execution authority',async()=>{
  const f=await fixture();expect((await f.call('turn',payload)).status).toBe(200);const compact={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',collectionBinding:{collectionId:'foreign',manifestDigest:'a'.repeat(64),admissionId:'foreign',executionEpoch:1,memberId:'member',attemptId:'attempt'}};expect((await f.call('collection/execute-item',compact)).status).toBe(409);expect((await f.call('collection/execute-item',{...compact,program:'forged'})).status).toBe(400);expect(f.runner.experiment).not.toHaveBeenCalled();expect(await(await f.call('status')).json()).toMatchObject({collectionExecution:{ready:false}});
 });
 it.each(['compact','legacy'] as const)('consumes one original execution when %s wins a mixed-route race',async first=>{
  const f=await compactServiceFixture();let entered!:()=>void,release!:()=>void,queued!:()=>void;const running=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),waiting=new Promise<void>(resolve=>{queued=resolve;});
  vi.mocked(f.runner.experiment).mockImplementation(async()=>{entered();await gate;return{kind:'candidate',pixels:encodeGeneralImagePixels(1,1,Uint8Array.from([8,2,3,255]))!,report:{summary:'Tint',measurements:{}}};});
  const initial=f.call(first==='compact'?'collection/execute-item':'experiment',first==='compact'?f.compact:f.legacy);await running;
  const acquire=GeneralImageServiceScheduler.prototype.acquireTask,spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireTask').mockImplementation(function(this:GeneralImageServiceScheduler,taskId,signal){queued();return acquire.call(this,taskId,signal);});
  const duplicate=f.call(first==='compact'?'experiment':'collection/execute-item',first==='compact'?f.legacy:f.compact);
  try{await waiting;release();expect((await initial).status).toBe(200);expect((await duplicate).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(f.events.filter(event=>event.kind==='attempt')).toHaveLength(1);expect(f.backend.propose).not.toHaveBeenCalled();expect(f.backend.imageEdit).not.toHaveBeenCalled();}finally{release();spy.mockRestore();await Promise.allSettled([initial,duplicate]);}
 });
 it('derives fixed-reference V1 inputs without resending source, program, or invocation',async()=>{
  const f=await referenceServiceFixture();expect((await f.call('collection/register-reference',f.registration)).status).toBe(200);expect((await f.call('collection/item',f.item)).status).toBe(200);vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:encodeGeneralImagePixels(1,1,Uint8Array.from([8,2,3,255]))!,report:{summary:'Reference used',measurements:{}}});
  const statuses=vi.mocked(f.backend.status).mock.calls.length;const compact={version:GENERAL_IMAGE_PROTOCOL,taskId:f.item.taskId,collectionBinding:{collectionId:f.parent.collectionId,manifestDigest:f.parent.manifestDigest,admissionId:f.parent.admissionId,executionEpoch:f.parent.executionEpoch,memberId:f.item.memberId,attemptId:f.item.attemptId,referenceSetDigest:f.referenceSetDigest}};expect((await f.call('collection/execute-item',{...compact,assets:[f.source]})).status).toBe(400);expect((await f.call('collection/execute-item',compact)).status).toBe(200);
  const input=vi.mocked(f.runner.experiment).mock.calls[0]![0];expect(input.assets.map(asset=>asset.id)).toEqual(['source','collection-reference']);expect(input.assets[1]?.rgbaBase64).toBe(f.referencePixels.rgbaBase64);expect(vi.mocked(f.backend.status).mock.calls).toHaveLength(statuses);expect(input.method?.invocation).toEqual(f.invocation);expect(input.program).toBe(f.manifest.method.definition.artifact.kind==='python'?f.manifest.method.definition.artifact.program:'');expect(f.backend.propose).not.toHaveBeenCalled();
 });
 it('uses the same issued V3 preparation, effective-mask injection and outside/alpha enforcement',async()=>{
  const f=await compactServiceFixture(true);expect((await f.call('collection/execute-item',f.compact)).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();const preparedResponse=await f.call('method/region-prepare',f.preparation);expect(preparedResponse.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await preparedResponse.json());if(!prepared)throw Error('Prepared region unavailable.');
  vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:encodeGeneralImagePixels(2,1,Uint8Array.from([20,30,40,0,50,60,70,255]))!,report:{summary:'Tint region',measurements:{}}});const response=await f.call('collection/execute-item',f.compact);expect(response.status).toBe(200);const result=await response.json();expect(Array.from(decodeGeneralImagePixels(result.pixels)!)).toEqual([20,30,40,255,4,5,6,1]);
  const input=vi.mocked(f.runner.experiment).mock.calls[0]![0];expect(input.assets.find(asset=>asset.role==='mask')?.rgbaBase64).toBe(prepared.effectiveMask.rgbaBase64);expect(input.method?.preparation).toEqual(prepared.receipt);expect(input.method?.invocation).toEqual(prepared.invocation);expect(input.targetRegionId).toBe(prepared.receipt.targetRegionId);expect((await f.call('collection/execute-item',f.compact)).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(f.backend.propose).not.toHaveBeenCalled();
 });
 it('retains the original full hold and refuses legacy fallback after compact dispatch uncertainty',async()=>{
  const f=await compactServiceFixture();vi.mocked(f.runner.experiment).mockRejectedValue(new Error('Unknown container completion.'));expect((await f.call('collection/execute-item',f.compact)).status).toBe(502);expect((await f.call('experiment',f.legacy)).status).toBe(409);expect((await f.call('collection/execute-item',f.compact)).status).toBe(409);expect(f.runner.experiment).toHaveBeenCalledTimes(1);const settled=await f.call('collection/result',{version:GENERAL_IMAGE_PROTOCOL,taskId:f.item.taskId,collectionBinding:f.binding,outcome:'unresolved',result:null,reason:null});expect(settled.status).toBe(200);expect(await settled.json()).toMatchObject({conclusive:false,retained:{modelMicros:420000}});
 });
 it('cancels compact execution queued for the shared sandbox without resetting or dispatching another route',async()=>{
  const f=await compactServiceFixture();let entered!:()=>void,aborted!:()=>void,release!:()=>void;const queued=new Promise<void>(resolve=>{entered=resolve;}),cancelled=new Promise<void>(resolve=>{aborted=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const acquire=vi.spyOn(WorkerComputePool.prototype,'run').mockImplementation(async (_kind,signal)=>await new Promise<never>((_resolve,reject)=>{entered();signal.addEventListener('abort',()=>{aborted();void gate.then(()=>reject(new DOMException('Cancelled.','AbortError')));},{once:true});}));
  const executing=f.call('collection/execute-item',f.compact).catch(()=>null);await queued;let stopped=false;const stopping=f.call('cancel',{taskId:f.item.taskId}).then(response=>{stopped=true;return response;});
  try{await cancelled;await Promise.resolve();expect(stopped).toBe(false);release();expect((await stopping).status).toBe(200);expect((await executing)?.status).toBe(409);expect((await f.call('experiment',f.legacy)).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();}finally{release();acquire.mockRestore();await Promise.allSettled([executing,stopping]);}
 });
 it('advertises V4 preparation separately while keeping compact execution limited to V1/V3',async()=>{
  const f=await preparedReferenceServiceFixture();expect(f.capability).toMatchObject({version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready:true,models:[{executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION}]});expect(await(await f.call('status')).json()).toMatchObject({collectionExecution:{supportedSchemas:['general-image-method-v1','general-image-method-v3']}});
 });
 it('refuses a client-forged V4 capability before any model call when pinned SAM is unavailable',async()=>{
  const f=await fixture(),capability={version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready:true,models:[{modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION}]};expect(await(await f.call('status')).json()).toMatchObject({methodPreparedReference:{ready:false,models:[]}});expect((await f.call('turn',{...payload,taskId:'forged-v4',methodPreparedReference:capability,assets:[...payload.assets,{id:'reference',name:'Reference',role:'reference',width:1,height:1}]})).status).toBe(409);expect(f.backend.propose).not.toHaveBeenCalled();expect(f.runner.experiment).not.toHaveBeenCalled();
 });
 it('checks the ordinary task-admitted reference before SAM and binds its exact pixels through one masked execution',async()=>{
  const f=await preparedReferenceServiceFixture(),modelCalls=vi.mocked(f.backend.propose).mock.calls.length;
  const wrong={...f.preparation,referencePreparation:{kind:'task-reference',reference:{...f.reference,name:'Unadmitted'}}};expect((await f.call('method/region-prepare',wrong)).status).toBe(409);expect(f.sam31.segment).not.toHaveBeenCalled();
  const response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await response.json(),f.capability);if(!prepared||prepared.receipt.schema!=='general-image-method-region-preparation-v3')throw Error('V4 preparation unavailable.');expect(prepared.receipt.referenceWitness.slotName).toBe('logo');expect(prepared.receipt.supportOrigin).toBe('computed');
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,intentEpoch:0,program:f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'',assets:[f.source,f.reference],targetRegionId:prepared.receipt.targetRegionId,method:{definition:f.method.definition,contentDigest:f.method.contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt}};
  expect((await f.call('experiment',{...execution,assets:[f.source,{...f.reference,rgbaBase64:'AAAA/w=='}]})).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();
  vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:encodeGeneralImagePixels(2,1,Uint8Array.from([20,30,40,0,50,60,70,255]))!,report:{summary:'Tint with reference',measurements:{}}});const edited=await f.call('experiment',execution);expect(edited.status).toBe(200);expect(Array.from(decodeGeneralImagePixels((await edited.json()).pixels)!)).toEqual([20,30,40,255,4,5,6,1]);const input=vi.mocked(f.runner.experiment).mock.calls[0]![0];expect(input.assets.map(asset=>asset.role)).toEqual(['source','reference','mask']);expect(input.assets[1]?.rgbaBase64).toBe(f.reference.rgbaBase64);expect(input.assets[2]?.rgbaBase64).toBe(prepared.effectiveMask.rgbaBase64);expect((await f.call('experiment',execution)).status).toBe(409);expect(vi.mocked(f.sam31.segment).mock.calls.map(([req])=>req.mode==='text'?req.text:req.mode)).toEqual(['chair','person']);expect(f.runner.experiment).toHaveBeenCalledTimes(1);expect(vi.mocked(f.backend.propose).mock.calls).toHaveLength(modelCalls);
 });
 it('requires the original ordinary protection mask and injects only its issued intersection into Python',async()=>{
  const f=await preparedReferenceServiceFixture(false,true);if(!f.protectionMask)throw Error('Original protection unavailable.');const segment=vi.mocked(f.sam31.segment).getMockImplementation()!;vi.mocked(f.sam31.segment).mockImplementation(async(request,signal)=>{const answer=await segment(request,signal);return request.mode==='text'&&request.text==='person'?answer:{...answer,masks:[{alpha8Base64:'//8=',score:0.9,scoreKind:'detector-confidence' as const}]};});
  const response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await response.json(),f.capability);if(!prepared)throw Error('Protected V4 preparation unavailable.');
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,intentEpoch:0,program:f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'',assets:[f.source,f.reference,f.protectionMask],targetRegionId:prepared.receipt.targetRegionId,method:{definition:f.method.definition,contentDigest:f.method.contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt}};
  expect((await f.call('experiment',{...execution,assets:[f.source,f.reference]})).status).toBe(409);expect((await f.call('experiment',{...execution,assets:[f.source,f.reference,{...f.protectionMask,rgbaBase64:encodeGeneralImagePixels(2,1,Uint8Array.from([1,0,0,255,0,0,0,0]))!.rgbaBase64}]})).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();
  vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:encodeGeneralImagePixels(2,1,Uint8Array.from([20,30,40,0,50,60,70,255]))!,report:{summary:'Protected tint',measurements:{}}});const edited=await f.call('experiment',execution);expect(edited.status).toBe(200);expect(Array.from(decodeGeneralImagePixels((await edited.json()).pixels)!)).toEqual([20,30,40,255,4,5,6,1]);const mask=vi.mocked(f.runner.experiment).mock.calls[0]![0].assets.find(asset=>asset.role==='mask');expect(mask?.rgbaBase64).toBe(prepared.effectiveMask.rgbaBase64);expect(mask?.rgbaBase64).not.toBe(f.protectionMask.rgbaBase64);
 });
 it('derives a collection V4 reference from current registration without uploading it for preparation',async()=>{
  const f=await preparedReferenceServiceFixture(true);expect(f.preparation.referencePreparation).toEqual({kind:'collection-reference',referenceSetDigest:f.binding?.referenceSetDigest});expect(JSON.stringify(f.preparation)).not.toContain(f.reference.rgbaBase64);
  const response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await response.json(),f.capability);if(!prepared||prepared.receipt.schema!=='general-image-method-region-preparation-v3')throw Error('Collection V4 preparation unavailable.');expect((await f.call('collection/execute-item',{version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,collectionBinding:f.binding})).status).toBe(409);
  vi.mocked(f.runner.experiment).mockResolvedValue({kind:'candidate',pixels:encodeGeneralImagePixels(2,1,Uint8Array.from([20,30,40,0,50,60,70,255]))!,report:{summary:'Reference in support',measurements:{}}});const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,intentEpoch:0,program:f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'',assets:[f.source,f.reference],targetRegionId:prepared.receipt.targetRegionId,collectionBinding:f.binding,method:{definition:f.method.definition,contentDigest:f.method.contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt}};const edited=await f.call('experiment',execution);expect(edited.status).toBe(200);expect(Array.from(decodeGeneralImagePixels((await edited.json()).pixels)!)).toEqual([20,30,40,255,4,5,6,1]);expect(f.backend.propose).not.toHaveBeenCalled();expect(vi.mocked(f.sam31.segment).mock.calls.map(([req])=>req.mode==='text'?req.text:req.mode)).toEqual(['chair','person']);
 });
 it('rechecks Stop after asynchronous V4 reference authorization before incrementing or dispatching Python',async()=>{
  const f=await preparedReferenceServiceFixture(),response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await response.json(),f.capability);if(!prepared)throw Error('V4 preparation unavailable.');let entered!:()=>void,release!:()=>void;const authorized=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const original=GeneralImageMethodRegionPreparations.prototype.authorizePreparedReference,spy=vi.spyOn(GeneralImageMethodRegionPreparations.prototype,'authorizePreparedReference').mockImplementation(async function(this:GeneralImageMethodRegionPreparations,method,epoch,registry,assets,current){const result=await original.call(this,method,epoch,registry,assets,current);entered();await gate;return result;});
  let revoked!:()=>void;const cancellation=new Promise<void>(resolve=>{revoked=resolve;}),revoke=GeneralImageMethodRegionPreparations.prototype.revoke,revokeSpy=vi.spyOn(GeneralImageMethodRegionPreparations.prototype,'revoke').mockImplementation(function(this:GeneralImageMethodRegionPreparations){revoke.call(this);revoked();});
  const executing=f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,intentEpoch:0,program:f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'',assets:[f.source,f.reference],targetRegionId:prepared.receipt.targetRegionId,method:{definition:f.method.definition,contentDigest:f.method.contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt}});await authorized;let stopped=false;const stopping=f.call('cancel',{taskId:f.taskId}).then(response=>{stopped=true;return response;});
  try{await cancellation;expect(stopped).toBe(false);release();expect((await executing).status).toBe(409);expect((await stopping).status).toBe(200);expect(f.runner.experiment).not.toHaveBeenCalled();}finally{release();spy.mockRestore();revokeSpy.mockRestore();await Promise.allSettled([executing,stopping]);}
 });
 it('revokes an issued ordinary V4 preparation on Stop before Python dispatch',async()=>{
  const f=await preparedReferenceServiceFixture(),response=await f.call('method/region-prepare',f.preparation);expect(response.status).toBe(200);const prepared=parseGeneralImageMethodRegionPreparationResult(await response.json(),f.capability);if(!prepared)throw Error('V4 preparation unavailable.');expect((await f.call('cancel',{taskId:f.taskId})).status).toBe(200);expect((await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:f.taskId,intentEpoch:0,program:f.method.definition.artifact.kind==='python'?f.method.definition.artifact.program:'',assets:[f.source,f.reference],targetRegionId:prepared.receipt.targetRegionId,method:{definition:f.method.definition,contentDigest:f.method.contentDigest,invocation:prepared.invocation,invocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:prepared.receipt}})).status).toBe(409);expect(f.runner.experiment).not.toHaveBeenCalled();
 });
 it('drains terminal retirement journal writes before close resolves or rejects',async()=>{
  const events:CollectionJournalEvent[]=[];let entered!:()=>void,release!:()=>void;
  const writing=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{if(event.kind==='terminal'){entered();await gate;}events.push(event);},close:async()=>{}};
  const f=await fixture(journal);
  const source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='},invocation={parameters:[],referenceBindings:[]};
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
  const sourceIdentity={originalSha256:'1'.repeat(64),sourcePixelDigest:await digestGeneralImagePixels(source),width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const};
  const manifest={schema:'general-image-collection-v1' as const,collectionId:'collection-close',members:[{memberId:'member-1',index:0,kind:'image' as const,source:sourceIdentity,invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)}],method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair' as const}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true as const,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000000,imageMicros:0,totalMicros:1000000},canaryPolicy:{kind:'first-eligible' as const}};
  const admission=await f.call('collection/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)});expect(admission.status).toBe(200);
  const receipt=await admission.json();const parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
  expect((await f.call('collection/item',{...parent,memberId:'member-1',attemptId:'attempt-close',taskId:'task-close',source,sourceIdentity,deadlineAt:Date.now()+599000})).status).toBe(200);
  const cancelled=f.call('cancel',{taskId:'task-close'}).catch(()=>null);await writing;
  let closed=false;const current=service!;service=null;const closing=current.close().then(()=>{closed=true;});
  await Promise.resolve();expect(closed).toBe(false);release();await cancelled;await closing;
  expect(closed).toBe(true);expect(events.some(event=>event.kind==='terminal')).toBe(true);expect(events.some(event=>event.kind==='retire')).toBe(true);
 });
 it('runs four image edits independently of local compute and cancels a fifth queued edit', async () => {
  const {call,backend,runner,sam}=await fixture();
  const activeIds=['image-a','image-b','image-c','image-d'];
  for (const taskId of [...activeIds,'image-e','local']) {
   expect((await call('turn',{...payload,taskId})).status).toBe(200);
   if (taskId !== 'local') expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId,turnId:0})).status).toBe(200);
  }
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const image=(taskId:string)=>({version:GENERAL_IMAGE_PROTOCOL,taskId,intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService});
  const releases:Array<()=>void>=[];
  vi.mocked(backend.imageEdit).mockImplementation(async (request,signal)=>new Promise((resolve,reject)=>{
   releases.push(()=>resolve({pixels:{width:request.source.width,height:request.source.height,rgbaBase64:request.source.rgbaBase64},summary:'done',measurements:{},chargedMicros:250000,costStatus:'upper-bound'}));
   signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true});
  }));
  const active=activeIds.map(taskId=>call('image-edit',image(taskId)).catch(()=>null));
  try {
   await vi.waitFor(()=>expect(backend.imageEdit).toHaveBeenCalledTimes(4));
   let queued!:()=>void; const entered=new Promise<void>(resolve=>{queued=resolve;}); const acquire=GeneralImageServiceScheduler.prototype.acquireImage;
   const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireImage').mockImplementation(function(this:GeneralImageServiceScheduler,signal){queued(); return acquire.call(this,signal);});
   const fifth=call('image-edit',image('image-e')).catch(()=>null);
   try { await entered; } finally { spy.mockRestore(); }
   expect(backend.imageEdit).toHaveBeenCalledTimes(4);
   const local={version:GENERAL_IMAGE_PROTOCOL,taskId:'local',intentEpoch:0,program:'def edit(images, context): pass',assets:[source]};
   expect((await call('experiment',local)).status).toBe(200); expect(runner.experiment).toHaveBeenCalledTimes(1);
   const selection={version:SAM_SELECTION_VERSION,requestId:'sam_1',source:{width:1,height:1,rgbaBase64:'AAAAAA==',sha256:'a'.repeat(64)},prompts:{foreground:[[0.5,0.5]],background:[],box:null}};
   expect((await call('sam/segment',selection)).status).toBe(200); expect(sam.segment).toHaveBeenCalledTimes(1);
   expect((await call('cancel',{taskId:'image-e'})).status).toBe(200);
   const cancelled=await fifth; expect(cancelled?.status).toBe(409); expect(await cancelled?.json()).toEqual({code:'task-cancelled'});
   expect(backend.imageEdit).toHaveBeenCalledTimes(4);
  } finally { releases.forEach(release=>release()); }
  expect((await Promise.all(active)).map(response=>response?.status)).toEqual([200,200,200,200]);
 });
 it('serializes same-task image edits while a different task uses the second image slot', async () => {
  const {call,backend}=await fixture();
  for(const taskId of ['one','two']) {
   expect((await call('turn',{...payload,taskId,maxImageCostMicros:500000})).status).toBe(200);
   expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId,turnId:0})).status).toBe(200);
  }
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const image=(taskId:string)=>({version:GENERAL_IMAGE_PROTOCOL,taskId,intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService});
  const running:Array<{taskId:string;release:()=>void}>=[]; let firstStarted!:()=>void, secondStarted!:()=>void, thirdStarted!:()=>void;
  const firstSignal=new Promise<void>(resolve=>{firstStarted=resolve;}); const secondSignal=new Promise<void>(resolve=>{secondStarted=resolve;}); const thirdSignal=new Promise<void>(resolve=>{thirdStarted=resolve;});
  vi.mocked(backend.imageEdit).mockImplementation(async (request,signal)=>new Promise((resolve,reject)=>{running.push({taskId:request.taskId,release:()=>resolve({pixels:{width:request.source.width,height:request.source.height,rgbaBase64:request.source.rgbaBase64},summary:'done',measurements:{},chargedMicros:250000,costStatus:'upper-bound'})}); if(running.length===1) firstStarted(); if(running.length===2) secondStarted(); if(running.length===3) thirdStarted(); signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true});}));
  const first=call('image-edit',image('one')); await firstSignal;
  let queued!:()=>void; const entered=new Promise<void>(resolve=>{queued=resolve;}); const acquire=GeneralImageServiceScheduler.prototype.acquireTask;
  const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireTask').mockImplementation(function(this:GeneralImageServiceScheduler,id,signal){if(id==='one') queued(); return acquire.call(this,id,signal);});
  const same=call('image-edit',image('one')); await entered; spy.mockRestore();
  const other=call('image-edit',image('two')); await secondSignal;
  expect(running.map(item=>item.taskId)).toEqual(['one','two']);
  running[0]!.release(); expect((await first).status).toBe(200); await thirdSignal;
  expect(running.map(item=>item.taskId)).toEqual(['one','two','one']);
  running[1]!.release(); running[2]!.release(); expect((await other).status).toBe(200); expect((await same).status).toBe(200);
 });
 it('stops active and queued image work without cancelling unrelated local computation', async () => {
  const {call,backend,runner}=await fixture();
  for(const taskId of ['image','local']) expect((await call('turn',{...payload,taskId,maxImageCostMicros:500000})).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'image',turnId:0})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const image={version:GENERAL_IMAGE_PROTOCOL,taskId:'image',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService};
  let startedImage!:()=>void,startedLocal!:()=>void,releaseLocal!:()=>void; const imageEntered=new Promise<void>(resolve=>{startedImage=resolve;}); const localEntered=new Promise<void>(resolve=>{startedLocal=resolve;}); const localWait=new Promise<void>(resolve=>{releaseLocal=resolve;});
  let imageAborted=false, localAborted=false;
  vi.mocked(backend.imageEdit).mockImplementationOnce(async (_request,signal)=>new Promise((_resolve,reject)=>{startedImage(); signal.addEventListener('abort',()=>{imageAborted=true; reject(new Error('cancelled'));},{once:true});}));
  vi.mocked(runner.experiment).mockImplementationOnce(async (request,signal)=>{startedLocal(); signal.addEventListener('abort',()=>{localAborted=true;},{once:true}); await localWait; return {kind:'candidate',pixels:{width:request.assets[0]!.width,height:request.assets[0]!.height,rgbaBase64:request.assets[0]!.rgbaBase64},report:{summary:'done',measurements:{}}};});
  const first=call('image-edit',image).catch(()=>null); await imageEntered;
  const local=call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'local',intentEpoch:0,program:'def edit(images, context): pass',assets:[source]}); await localEntered;
  let queued!:()=>void; const waiting=new Promise<void>(resolve=>{queued=resolve;}); const acquire=GeneralImageServiceScheduler.prototype.acquireTask;
  const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireTask').mockImplementation(function(this:GeneralImageServiceScheduler,id,signal){if(id==='image') queued(); return acquire.call(this,id,signal);});
  const second=call('image-edit',image).catch(()=>null); await waiting; spy.mockRestore();
  expect((await call('cancel',{taskId:'image'})).status).toBe(200); await Promise.all([first,second]);
  expect(imageAborted).toBe(true); expect(localAborted).toBe(false); expect(runner.cancel).not.toHaveBeenCalled(); expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  releaseLocal(); expect((await local).status).toBe(200);
 });
 it('drains four active image edits and a fifth queued edit when the worker shuts down', async () => {
  // A graceful shutdown waits for paid calls to settle up to its deadline, then aborts them; a short deadline keeps this fast.
  const {call,backend}=await fixture(undefined,undefined,false,50);
  const activeIds=['a','b','c','d'];
  for(const taskId of [...activeIds,'e']) {
   expect((await call('turn',{...payload,taskId})).status).toBe(200);
   expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId,turnId:0})).status).toBe(200);
  }
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const image=(taskId:string)=>({version:GENERAL_IMAGE_PROTOCOL,taskId,intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService});
  let aborted=0;
  vi.mocked(backend.imageEdit).mockImplementation(async (_request,signal)=>new Promise((_resolve,reject)=>{
   signal.addEventListener('abort',()=>{aborted++; reject(new Error('cancelled'));},{once:true});
  }));
  const active=activeIds.map(taskId=>call('image-edit',image(taskId)).catch(()=>null));
  await vi.waitFor(()=>expect(backend.imageEdit).toHaveBeenCalledTimes(4));
  let queued!:()=>void; const entered=new Promise<void>(resolve=>{queued=resolve;}); const acquire=GeneralImageServiceScheduler.prototype.acquireImage;
  const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireImage').mockImplementation(function(this:GeneralImageServiceScheduler,signal){queued(); return acquire.call(this,signal);});
  const fifth=call('image-edit',image('e')).catch(()=>null);
  try { await entered; } finally { spy.mockRestore(); }
  expect(backend.imageEdit).toHaveBeenCalledTimes(4);
  await service!.close(); service=null; await Promise.all([...active,fifth]);
  expect(aborted).toBe(4); expect(backend.imageEdit).toHaveBeenCalledTimes(4);
 });
 it('binds ordinary method qualification to the disclosed expert critic route', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  const critic={...payload,role:'critic',routing:{route:'expert-critic',reason:'method-qualification'},planAllowed:false,imageServicesAllowed:false,requirements:[{id:'req-1',text:'Restore color'}]};
  const response=await call('turn',critic); expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({receipt:{route:'expert-critic',model:policy['expert-critic'].model}});
  expect(vi.mocked(backend.propose).mock.calls.at(-1)?.[0].routing).toEqual(critic.routing);
 });
 it('sanitizes billing failures and keeps the planner usable', async () => {
  const {call,backend}=await fixture(); expect((await call('turn',payload)).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  vi.mocked(backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('billing','sent'));
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Edit',source,mask:null,maxCostMicros:250000,imageService:payload.imageService};
  const failure=await call('image-edit',edit); expect(failure.status).toBe(422); expect(await failure.json()).toEqual({code:'image-service-failed',kind:'billing',dispatch:'sent'});
  expect((await call('image-edit',edit)).status).toBe(409);
  expect((await call('turn',payload)).status).toBe(200); expect(vi.mocked(backend.propose).mock.calls.at(-1)?.[0].imageServicesAllowed).toBe(false);
 });
 it('closes further admission when native process cleanup is uncertain', async () => {
  const { call, sam, backend } = await fixture();
  sam.segment.mockRejectedValueOnce(new SamCleanupUncertainError());
  const request = { version: SAM_SELECTION_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/segment', request)).status).toBe(502);
  expect((await call('turn', payload)).status).toBe(503);
  expect((await call('status')).status).toBe(503);
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it.each(['general-image-v1', 'general-image-v2', 'general-image-v3', 'general-image-v4', 'general-image-v5', 'general-image-v6', 'general-image-v7', 'general-image-v8', 'general-image-v9', 'general-image-v10', 'general-image-v11'])('refuses obsolete %s requests before granting a task', async (version) => {
  const { call, backend } = await fixture();
  const response = await call('turn', { ...payload, version });
  expect(response.status).toBe(426);
  expect(await response.json()).toEqual({ code: 'worker-update-required' });
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it('requires exact authentication and Origin and sends direct inert proposals', async () => {
  const {call} = await fixture();
  expect((await call('status', null, { Origin: 'https://untrusted.example' })).status).toBe(403);
  expect((await call('status', null, { Authorization: 'Bearer wrong' })).status).toBe(403);
  expect((await call('status')).status).toBe(200);
  expect(await (await call('turn', payload)).json()).toMatchObject({proposal: {kind:'question'}, receipt: { route:'routine' }});
  expect((await call('turn', {...payload,role:'critic',routing:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{ id: 'req-1', text: 'Restore color' }],imageServicesAllowed:false})).status).toBe(200);
 });
 it('keeps SAM metadata and prompted masks behind the same paired boundary', async () => {
  const { call, sam } = await fixture();
  expect((await call('sam/status')).status).toBe(200);
  const request = { version: SAM_SELECTION_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/segment', request)).status).toBe(200);
  expect(sam.segment).toHaveBeenCalledTimes(1);
  expect((await call('sam/segment', { ...request, extra: true })).status).toBe(400);
  expect((await call('sam/status', null, { Authorization: 'Bearer wrong' })).status).toBe(403);
 });
 it('answers selection with the real SAM 3.1 identity and drops native-only fields', async () => {
  const { call, sam } = await fixture();
  expect(await (await call('sam/status')).json()).toEqual({ version: SAM_SELECTION_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' });
  const request = { version: SAM_SELECTION_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [], background: [], box: [[0.1, 0.1], [0.9, 0.9]] } };
  const response = await call('sam/segment', request);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ version: SAM_SELECTION_VERSION, requestId: 'sam_1', sourceSha256: 'a'.repeat(64), width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: 0.9, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 1, decode: 1 } });
  expect(vi.mocked(sam.segment).mock.calls[0]![0]).toEqual({ version: SAM31_VERSION, requestId: 'sam_1', source: request.source, mode: 'interactive', prompts: request.prompts });
  vi.mocked(sam.segment).mockResolvedValueOnce({ ...interactiveSam('sam_2', 'a'.repeat(64), 1, 1, ['/w==']), mode: 'text', masks: [{ alpha8Base64: '/w==', score: 0.9, scoreKind: 'detector-confidence' }] });
  expect((await call('sam/segment', { ...request, requestId: 'sam_2' })).status).toBe(502);
 });
 it('runs the saved-method SAM route only for the paired origin, without a provider or edit runner', async () => {
  const { call, sam, backend, runner } = await fixture();
  const request = { version: METHOD_SAM_VERSION, requestId: 'method_1', mode: 'interactive',
    source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) },
    prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/subject', request, { Origin: 'https://other.example' })).status).toBe(403);
  expect((await call('sam/subject', request, { Authorization: 'Bearer wrong' })).status).toBe(403);
  expect(sam.segment).not.toHaveBeenCalled();
  expect((await call('sam/subject', { ...request, extra: 'remote' })).status).toBe(400);
  const result = await call('sam/subject', request);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ...interactiveSam('method_1', 'a'.repeat(64), 1, 1, ['/w==']), version: METHOD_SAM_VERSION });
  expect(sam.segment).toHaveBeenCalledOnce();
  expect(backend.status).not.toHaveBeenCalled();
  expect(backend.propose).not.toHaveBeenCalled();
  expect(backend.imageEdit).not.toHaveBeenCalled();
  expect(runner.experiment).not.toHaveBeenCalled();
 });
 it('reports an unavailable SAM 3.1 selection status and refuses segmentation without a configured runner', async () => {
  const { call } = await fixture(undefined, undefined, true);
  expect(await (await call('sam/status')).json()).toEqual({ version: SAM_SELECTION_VERSION, state: 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: null });
  const request = { version: SAM_SELECTION_VERSION, requestId: 'sam_1', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
  expect((await call('sam/segment', request)).status).toBe(400);
  expect(await (await call('status')).json()).toMatchObject({ regionCapabilities: [] });
 });
 it('offers geometric regions through SAM 3.1 and refuses a region that names the removed SAM 2.1 model', async () => {
  const { call, sam } = await fixture();
  expect(await (await call('status')).json()).toMatchObject({ regionCapabilities: [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }] });
  expect((await call('turn', payload)).status).toBe(200);
  const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
  const removed = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam2.1-hiera-small', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } };
  const response = await call('region', removed);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: 'region-unavailable' });
  expect(sam.segment).not.toHaveBeenCalled();
 });
  it('stores task-bound effective SAM regions without changing the original task asset manifest', async () => {
   const { call, sam } = await fixture();
   enableTextPeopleCheck(sam);
   expect((await call('turn', payload)).status).toBe(200);
   const bytes = Buffer.from([10, 20, 30, 255]);
   const sha256 = createHash('sha256').update(bytes).digest('hex');
   sam.segment.mockResolvedValueOnce(interactiveSam('region_1', sha256, 1, 1, ['/w==']));
   const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: bytes.toString('base64') };
   const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } };
   const response = await call('region', request);
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({ regions: [{ taskId: 'task', intentEpoch: 1, sourceSha256: sha256, modelId: SAM31_MODEL_ID, scoreKind: 'predicted-iou', alpha8Base64: '/w==' }] });
   expect((await call('region', { ...request, assets: [{ ...source, rgbaBase64: Buffer.from([1, 2, 3, 255]).toString('base64') }] })).status).toBe(409);
  });
  it('cleans SAM 3.1 specks before a region is digested, bounded and measured, and before selection answers', async () => {
   const { call, sam } = await fixture();
   enableTextPeopleCheck(sam);
   const size = 40;
   expect((await call('turn', { ...payload, assets: [{ ...payload.assets[0]!, width: size, height: size }] })).status).toBe(200);
   const clean = new Uint8Array(size * size); for (let y = 10; y < 30; y += 1) for (let x = 10; x < 30; x += 1) clean[y * size + x] = 255;
   const specked = new Uint8Array(clean); specked[0] = 255;
   const bytes = Buffer.alloc(size * size * 4, 255);
   const sha256 = createHash('sha256').update(bytes).digest('hex');
   sam.segment.mockResolvedValueOnce(interactiveSam('region_1', sha256, size, size, [Buffer.from(specked).toString('base64')]));
   const source = { id: 'source', name: 'Photo', role: 'source', width: size, height: size, rgbaBase64: bytes.toString('base64') };
   const response = await call('region', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } });
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({ regions: [{ alpha8Base64: Buffer.from(clean).toString('base64'), maskSha256: createHash('sha256').update(clean).digest('hex'), bounds: { x: 10, y: 10, width: 20, height: 20 }, coverage: 400 / 1600, score: 0.9 }] });
   sam.segment.mockResolvedValueOnce(interactiveSam('sam_1', 'a'.repeat(64), size, size, [Buffer.from(specked).toString('base64')]));
   const selection = await call('sam/segment', { version: SAM_SELECTION_VERSION, requestId: 'sam_1', source: { width: size, height: size, rgbaBase64: bytes.toString('base64'), sha256: 'a'.repeat(64) }, prompts: { foreground: [], background: [], box: [[0.1, 0.1], [0.9, 0.9]] } });
   expect(selection.status).toBe(200);
   expect(await selection.json()).toMatchObject({ masks: [{ alpha8Base64: Buffer.from(clean).toString('base64'), score: 0.9 }] });
  });
 it('round-trips native and derived regions through the HTTP service and actual worker client', async () => {
  const { sam, port } = await fixture();
  enableTextPeopleCheck(sam);
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
   const url = new URL(String(input));
   if (url.origin !== 'http://127.0.0.1:48732') throw new Error('unexpected worker origin');
   url.port = String(port);
   const headers = new Headers(init?.headers);
   headers.set('Origin', origin);
   return nativeFetch(url, { ...init, headers });
  });
  const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${token}`);
  const signal = new AbortController().signal;
  await client.propose(payload, signal);
  const bytes = Buffer.from([10, 20, 30, 255]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  sam.segment.mockResolvedValueOnce(interactiveSam('region_1', sha256, 1, 1, ['/w==']));
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: bytes.toString('base64') };
  const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source] };
  const result = await client.region!({ ...request, operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } }, signal);
  expect(result).toMatchObject({ outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false }, regions: [{ taskId: 'task', sourceSha256: sha256, provenance: 'model', modelId: SAM31_MODEL_ID, alpha8Base64: '/w==' }] });
  expect(result.regions[0]?.maskSha256).toBe(createHash('sha256').update(Buffer.from([255])).digest('hex'));
  const derived = await client.region!({ ...request, operation: { kind: 'derive', operation: 'dilate', regionIds: [result.regions[0]!.id], radiusPx: 1 } }, signal);
  expect(derived).toMatchObject({ outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false }, regions: [{ provenance: 'derived', modelId: 'derived', parentIds: [result.regions[0]!.id], alpha8Base64: '/w==' }] });
  await expect(client.region!({ ...request, operation: { kind: 'derive', operation: 'invert', regionIds: [result.regions[0]!.id] } }, signal)).rejects.toMatchObject({ name: 'GeneralImageRegionRefusedError', reason: 'empty-region', message: 'The local image worker refused the request (409 region-unavailable).' });
  await expect(client.region!({ ...request, operation: { kind: 'derive', operation: 'invert', regionIds: ['region_missing'] } }, signal)).rejects.toMatchObject({ name: 'GeneralImageRegionRefusedError', reason: 'unknown-region' });
 });
 it('refuses a wholly protected target region before local or billed dispatch', async () => {
  const { call, sam, backend, runner } = await fixture();
  enableTextPeopleCheck(sam);
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
  const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, width: 1, height: 1, rgbaBase64: Buffer.from([0, 0, 0, 0]).toString('base64') };
  const task = { ...payload, assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }, { id: mask.id, name: mask.name, role: mask.role, width: 1, height: 1 }] };
  expect((await call('turn', task)).status).toBe(200);
  const sha256 = createHash('sha256').update(Buffer.from([10, 20, 30, 255])).digest('hex');
  sam.segment.mockResolvedValueOnce(interactiveSam('region_1', sha256, 1, 1, ['/w==']));
  const region = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, assets: [source, mask], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } } };
  expect((await call('region', region)).status).toBe(200);
  const edit = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, prompt: 'Change it.', source, mask, targetRegionId: 'region_1_1', imageService:{provider:'fixture',model:'fixture',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'}, maxCostMicros: 250000 };
  expect((await call('image-edit', edit)).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
  const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, program: 'def edit(images, context): return {}', targetRegionId: 'region_1_1', assets: [source, mask] };
  expect((await call('experiment', experiment)).status).toBe(409);
  expect(runner.experiment).not.toHaveBeenCalled();
 });
 it('hands an experiment the masks of the regions it names, each under its own handle, and clamps nothing to them', async () => {
  const { call, sam, runner } = await fixture();
  enableTextPeopleCheck(sam);
  const bytes = Buffer.from([10, 20, 30, 255, 40, 50, 60, 255]);
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 2, height: 1, rgbaBase64: bytes.toString('base64') };
  expect((await call('turn', { ...payload, assets: [{ id: source.id, name: source.name, role: source.role, width: 2, height: 1 }] })).status).toBe(200);
  sam.segment.mockResolvedValueOnce(interactiveSam('region_1', createHash('sha256').update(bytes).digest('hex'), 2, 1, [Buffer.from([255, 0]).toString('base64')]));
  expect((await call('region', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, assets: [source], operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.25, 0.5]], background: [], box: null } } })).status).toBe(200);
  // The program repaints both pixels; with region masks alone neither is reset to the source.
  vi.mocked(runner.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: { width: 2, height: 1, rgbaBase64: Buffer.from([1, 2, 3, 255, 4, 5, 6, 255]).toString('base64') }, report: { summary: 'repainted', measurements: {} } });
  const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', maskRegionIds: ['region_1_1'], assets: [source] };
  const response = await call('experiment', experiment);
  expect(response.status).toBe(200);
  expect(((await response.json()) as { pixels: { rgbaBase64: string } }).pixels.rgbaBase64).toBe(Buffer.from([1, 2, 3, 255, 4, 5, 6, 255]).toString('base64'));
  const sent = vi.mocked(runner.experiment).mock.calls[0]![0].assets;
  // The real runner parses its request again; a request it would refuse never reaches the sandbox.
  expect(parseGeneralImageExperimentRequest(vi.mocked(runner.experiment).mock.calls[0]![0])).not.toBeNull();
  expect(vi.mocked(runner.experiment).mock.calls[0]![0]).not.toHaveProperty('maskRegionIds');
  expect(sent.map(asset => [asset.id, asset.role])).toEqual([['source', 'source'], ['region_1_1', 'reference']]);
  expect(Buffer.from(sent[1]!.rgbaBase64, 'base64')).toEqual(Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]));
  expect((await call('experiment', { ...experiment, maskRegionIds: ['region_9_9'] })).status).toBe(409);
  expect((await call('experiment', { ...experiment, targetRegionId: 'region_1_1' })).status).toBeGreaterThanOrEqual(400);
  expect((await call('experiment', { ...experiment, maskRegionIds: ['region_1_1', 'region_1_1'] })).status).toBeGreaterThanOrEqual(400);
  expect(runner.experiment).toHaveBeenCalledTimes(1);
 });
 it('retains task revocation and independently enforces model-call limits', async () => {
  const {call,backend} = await fixture();
  for(let i=0;i<24;i+=1) expect((await call('turn',payload)).status).toBe(200);
  expect((await call('turn',payload)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(24);
  expect((await call('cancel',{taskId:'future'})).status).toBe(200);
  expect((await call('turn',{...payload,taskId:'future'})).status).toBe(409);
 });
 it('enforces an explicit per-task model-call cap bound to the grant', async () => {
  const {call,backend} = await fixture();
  const capped = {...payload,maxModelCalls:32};
  for(let i=0;i<32;i+=1) expect((await call('turn',capped)).status).toBe(200);
  expect((await call('turn',capped)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(32);
  // The grant binds its cap: a later request may not drop or change it.
  const other = {...payload,taskId:'other',maxModelCalls:32};
  expect((await call('turn',other)).status).toBe(200);
  expect((await call('turn',{...other,maxModelCalls:undefined})).status).toBe(409);
  expect((await call('turn',{...other,maxModelCalls:48})).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(33);
 });
 it('cancels only the requested task while independent model turns run', async () => {
  const {call,backend} = await fixture();
  let finishSecond!: () => void;
  backend.propose = vi.fn<GeneralImageWorkerBackend['propose']>(async (request, signal) => {
   await new Promise<void>(resolve => { if (request.taskId === 'second') finishSecond = resolve; else signal.addEventListener('abort', () => resolve(), { once: true }); });
   return turnResult(request, {kind:'question',question:'Result',options:[]});
  });
  const first = call('turn',payload);
  const second = call('turn',{...payload,taskId:'second'});
  await vi.waitFor(() => expect(backend.propose).toHaveBeenCalledTimes(2));
  expect((await call('cancel',{taskId:'task'})).status).toBe(200);
  expect((await first).status).toBe(409);
  finishSecond();
  expect((await second).status).toBe(200);
  expect((await call('turn',payload)).status).toBe(409);
 });
 it('runs four independent model turns while a fifth waits without a provider dispatch', async () => {
  const {call,backend} = await fixture();
  const finish = new Map<string, () => void>();
  backend.propose = vi.fn<GeneralImageWorkerBackend['propose']>(async (request, signal) => {
   await new Promise<void>(resolve => { finish.set(request.taskId, resolve); signal.addEventListener('abort', () => resolve(), { once: true }); });
   return turnResult(request, {kind:'question',question:'Result',options:[]});
  });
  const calls = Array.from({length:4}, (_, index) => call('turn',{...payload,taskId:`parallel-${index}`}));
  await vi.waitFor(() => expect(backend.propose).toHaveBeenCalledTimes(4));
  calls.push(call('turn',{...payload,taskId:'parallel-4'}));
  await vi.waitFor(() => expect(vi.mocked(backend.status).mock.calls.length).toBeGreaterThanOrEqual(9));
  expect(finish.has('parallel-4')).toBe(false);
  finish.get('parallel-0')!();
  await vi.waitFor(() => expect(backend.propose).toHaveBeenCalledTimes(5));
  for (const done of finish.values()) done();
  expect((await Promise.all(calls)).map(response => response.status)).toEqual([200,200,200,200,200]);
 });
 it('keeps the same task FIFO behind a local experiment while other model work proceeds', async () => {
  const {call,backend,runner} = await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  let finish!: () => void;
  runner.experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (request, signal) => {
   await new Promise<void>(resolve => { finish = resolve; signal.addEventListener('abort', () => resolve(), { once: true }); });
   return {kind:'candidate',pixels:{width:request.assets[0]!.width,height:request.assets[0]!.height,rgbaBase64:request.assets[0]!.rgbaBase64},report:{summary:'computed',measurements:{}}};
  });
  const experiment = { version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return {}',assets:[{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='}] };
  const first = call('experiment',experiment);
  await vi.waitFor(() => expect(runner.experiment).toHaveBeenCalledTimes(1));
  const blocked = call('turn',payload);
  const other = call('turn',{...payload,taskId:'other'});
  expect((await other).status).toBe(200);
  expect(vi.mocked(backend.propose).mock.calls.map(([request]) => request.taskId)).toEqual(['task','other']);
  finish();
  expect((await first).status).toBe(200);
  expect((await blocked).status).toBe(200);
  expect(vi.mocked(backend.propose).mock.calls.map(([request]) => request.taskId)).toEqual(['task','other','task']);
 });
 it('queues local compute at the configured limit and cancellation releases the next task', async () => {
  const pool = new WorkerComputePool({ slots: 1 });
  const {call,runner} = await fixture(undefined, undefined, true, undefined, { computePool: pool });
  try {
   expect((await call('turn',payload)).status).toBe(200);
   expect((await call('turn',{...payload,taskId:'second'})).status).toBe(200);
   const finish = new Map<string, () => void>();
   runner.experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (request, signal) => {
    await new Promise<void>(resolve => { finish.set(request.taskId, resolve); signal.addEventListener('abort', () => resolve(), {once:true}); });
    return {kind:'candidate',pixels:{width:request.assets[0]!.width,height:request.assets[0]!.height,rgbaBase64:request.assets[0]!.rgbaBase64},report:{summary:'computed',measurements:{}}};
   });
   const experiment = { version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return {}',assets:[{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='}] };
   const first=call('experiment',experiment);
   await vi.waitFor(() => expect(runner.experiment).toHaveBeenCalledTimes(1));
   const second=call('experiment',{...experiment,taskId:'second'});
   await vi.waitFor(() => expect(pool.status()).toMatchObject({ inUse: 1, queued: 1 }));
   const unrelated=call('turn',{...payload,taskId:'third'});
   expect((await unrelated).status).toBe(200);
   expect(runner.experiment).toHaveBeenCalledTimes(1);
   expect((await call('cancel',{taskId:'task'})).status).toBe(200);
   expect((await first).status).toBe(409);
   await vi.waitFor(() => expect(runner.experiment).toHaveBeenCalledTimes(2));
   finish.get('second')!();
   expect((await second).status).toBe(200);
  } finally {
   await service!.close();
   service = null;
   pool.close();
  }
 });
 it('limits repair dispatches without resetting them on a new intent', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  for (let i=1;i<=8;i+=1) expect((await call('turn',{...payload,intentEpoch:i,routing:{route:'repair',reason:'candidate-revision'}})).status).toBe(200);
  const denied=await call('turn',{...payload,intentEpoch:9,routing:{route:'repair',reason:'no-progress'}});
  expect(denied.status).toBe(409);expect(await denied.json()).toEqual({code:'model-repair-limit-reached'});
  expect(backend.propose).toHaveBeenCalledTimes(9);
 });
 it('reconciles a bound receipt but retains the ceiling for a mismatched receipt', async () => {
  const {call,backend}=await fixture();
  const limited={...payload,maxModelCostMicros:22000};
  expect((await call('turn',limited)).status).toBe(200);
  expect((await call('turn',limited)).status).toBe(200);
  const denied=await call('turn',limited);expect(denied.status).toBe(409);
  expect(await denied.json()).toEqual({code:'model-budget-exhausted'});
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async request => ({...turnResult(request,{kind:'question',question:'Result',options:[]}),receipt:{...turnResult(request,{kind:'question',question:'Result',options:[]}).receipt,taskId:'other'}}));
  const other={...payload,taskId:'bad-receipt',maxModelCostMicros:21000};
  expect((await call('turn',other)).status).toBe(502);
  expect((await call('turn',other)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('refuses an unknown-usage receipt that tries to reduce the reservation', async () => {
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async request=>{
   const result=turnResult(request,{kind:'question',question:'Result',options:[]},1);
   return {...result,receipt:{...result.receipt,usage:null}};
  });
  const limited={...payload,maxModelCostMicros:21000};
  expect((await call('turn',limited)).status).toBe(502);
  const denied=await call('turn',limited);
  expect(denied.status).toBe(409);expect(await denied.json()).toEqual({code:'model-budget-exhausted'});
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('accepts an unknown-usage receipt only at the entire tier ceiling', async () => {
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async request=>{
   const result=turnResult(request,{kind:'question',question:'Result',options:[]},21000);
   return {...result,receipt:{...result.receipt,usage:null}};
  });
  const limited={...payload,maxModelCostMicros:21000};
  const result=await call('turn',limited);expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({receipt:{reservedMicros:21000,usage:null}});
  expect((await call('turn',limited)).status).toBe(409);
 });
 it('pins the entire resolved routing policy and rejects later changes', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  const original=await backend.status(new AbortController().signal);
  vi.mocked(backend.status).mockResolvedValue({...original,modelRouting:{...policy,maxRepairCallsPerTask:7}});
  const response=await call('turn',payload);
  expect(response.status).toBe(409);expect(await response.json()).toEqual({code:'routing-policy-changed'});
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('pins the disclosed policy before the first task, including fields beyond the policy ID', async () => {
  const {call,backend}=await fixture();
  expect((await call('status')).status).toBe(200);
  const original=await backend.status(new AbortController().signal);
  vi.mocked(backend.status).mockResolvedValue({...original,modelRouting:{...policy,maxRepairCallsPerTask:7}});
  const response=await call('turn',payload);
  expect(response.status).toBe(409);expect(await response.json()).toEqual({code:'routing-policy-changed'});
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it('cancels a queued task without spending or affecting independent turns', async () => {
  const {call,backend}=await fixture();
  const finish=new Map<string,()=>void>();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async (request,signal)=>{
   await new Promise<void>(resolve=>{finish.set(request.taskId,resolve);signal.addEventListener('abort',()=>resolve(),{once:true});});
   return turnResult(request,{kind:'question',question:'Result',options:[]});
  });
  const running=Array.from({length:4},(_,index)=>call('turn',{...payload,taskId:`running-${index}`}));
  await vi.waitFor(()=>expect(backend.propose).toHaveBeenCalledTimes(4));
  const queued=call('turn',{...payload,taskId:'queued'});
  expect((await call('cancel',{taskId:'queued'})).status).toBe(200);
  expect((await queued).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(4);
  for(const done of finish.values())done();
  expect((await Promise.all(running)).every(response=>response.status===200)).toBe(true);
 });
 it('does not hold the local compute slot while status waits on the model catalog', async () => {
  const {call,backend,runner}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  const statusValue=await backend.status(new AbortController().signal);
  let entered!:()=>void; let release!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  vi.mocked(backend.status).mockImplementationOnce(async()=>{entered();await blocked;return statusValue;});
  const pendingStatus=call('status');
  try {
   await started;
   const input={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return {}',assets:[{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='}]};
   const result=await Promise.race([call('experiment',input),new Promise<null>(resolve=>setTimeout(()=>resolve(null),1000))]);
   expect(result).not.toBeNull();
   expect(result?.status).toBe(200);
   expect(runner.experiment).toHaveBeenCalledTimes(1);
  } finally { release(); await pendingStatus; }
 });
 it('does not start local status work after shutdown while the catalog is pending', async () => {
  const {call,backend,runner}=await fixture();
  const statusValue=await backend.status(new AbortController().signal);
  let entered!:()=>void; let release!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  vi.mocked(backend.status).mockImplementationOnce(async()=>{entered();await blocked;return statusValue;});
  const pendingStatus=call('status').catch(()=>null);
  await started;
  const closing=service!.close();
  release();
  await closing; service=null;
  await pendingStatus;
  expect(runner.available).not.toHaveBeenCalled();
 });
 it('keeps cancel available while a status probe waits for its native snapshot', async () => {
  const {call,runner,sam}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  runner.experiment=vi.fn<GeneralImageComputeRunner['experiment']>(async (request,signal)=>{
   await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
   return {kind:'observation',report:{summary:'Stopped.',measurements:{}}};
  });
  const input={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return {}',assets:[{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='}]};
  const compute=call('experiment',input);
  await vi.waitFor(()=>expect(runner.experiment).toHaveBeenCalledTimes(1));
  let snapshotStarted!:()=>void,releaseSnapshot!:()=>void;
  const snapshotPending=new Promise<void>(resolve=>{snapshotStarted=resolve;}),snapshotGate=new Promise<void>(resolve=>{releaseSnapshot=resolve;});
  const nativeStatus=await sam.status(new AbortController().signal);
  vi.mocked(sam.status).mockImplementationOnce(async()=>{snapshotStarted();await snapshotGate;return nativeStatus;});
  const status=call('status');await snapshotPending;const secondStatus=call('sam/status');
  expect((await secondStatus).status).toBe(429);
  expect((await call('cancel',{taskId:'task'})).status).toBe(200);
  expect((await compute).status).toBe(409);
  releaseSnapshot();
  expect((await Promise.all([status, secondStatus])).map(response=>response.status).sort()).toEqual([200,429]);
 });
 it('rejects a repair route for a critic and does not dispatch it', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',{...payload,role:'critic',planAllowed:false,requirements:[{id:'req-1',text:'Restore color'}],routing:{route:'repair',reason:'candidate-revision'}})).status).toBe(400);
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it('retains the complete reservation on an unknown provider failure', async () => {
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async()=>{throw new Error('transport unavailable');});
  const limited={...payload,maxModelCostMicros:21000};
  expect((await call('turn',limited)).status).toBe(502);
  const denied=await call('turn',limited);
  expect(denied.status).toBe(409);expect(await denied.json()).toEqual({code:'model-budget-exhausted'});
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('reconciles a bound refusal receipt and retains it for the caller', async () => {
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async request=>{throw new GeneralImageModelTurnError('invalid-json',turnResult(request,{kind:'question',question:'Result',options:[]}).receipt);});
  const limited={...payload,maxModelCostMicros:22000};
  const first=await call('turn',limited);
  expect(first.status).toBe(422);expect(await first.json()).toMatchObject({code:'model-turn-refused',reason:'invalid-json',receipt:{taskId:'task',reservedMicros:1000}});
  expect((await call('turn',limited)).status).toBe(422);
  expect((await call('turn',limited)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(2);
 });
 it('does not dispatch a queued turn after its absolute request deadline', async () => {
  const {call,backend}=await fixture();
  const finish=new Map<string,()=>void>();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async (request,signal)=>{
   await new Promise<void>(resolve=>{finish.set(request.taskId,resolve);signal.addEventListener('abort',()=>resolve(),{once:true});});
   return turnResult(request,{kind:'question',question:'Result',options:[]});
  });
  const running=Array.from({length:4},(_,index)=>call('turn',{...payload,taskId:`deadline-${index}`}));
  await vi.waitFor(()=>expect(backend.propose).toHaveBeenCalledTimes(4));
  const queued=call('turn',{...payload,taskId:'deadline-queued'});
  await vi.waitFor(()=>expect(vi.mocked(backend.status).mock.calls.length).toBeGreaterThanOrEqual(9));
  const date=vi.spyOn(Date,'now').mockReturnValue(Date.now()+90_001);
  try {
   finish.get('deadline-0')!();
   expect((await queued).status).toBe(409);
   expect(backend.propose).toHaveBeenCalledTimes(4);
  } finally { date.mockRestore(); }
  for(const done of finish.values())done();
  await Promise.all(running);
 });
 it('rechecks the routing policy when a queued slot becomes available', async () => {
  const {call,backend}=await fixture();
  const finish=new Map<string,()=>void>();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async (request,signal)=>{
   await new Promise<void>(resolve=>{finish.set(request.taskId,resolve);signal.addEventListener('abort',()=>resolve(),{once:true});});
   return turnResult(request,{kind:'question',question:'Result',options:[]});
  });
  const running=Array.from({length:4},(_,index)=>call('turn',{...payload,taskId:`active-${index}`}));
  await vi.waitFor(()=>expect(backend.propose).toHaveBeenCalledTimes(4));
  const queued=call('turn',{...payload,taskId:'waiting'});
  await vi.waitFor(()=>expect(backend.status).toHaveBeenCalledTimes(9));
  const original=await backend.status(new AbortController().signal);
  vi.mocked(backend.status).mockResolvedValue({...original,modelRouting:{...policy,maxRepairCallsPerTask:7}});
  finish.get('active-0')!();
  expect((await queued).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(4);
  for(const done of finish.values())done();
  expect((await Promise.all(running)).every(response=>response.status===200)).toBe(true);
 });
 it('bounds 32 pending operations while leaving cancellation controls available', async () => {
  const {call,backend}=await fixture();
  let activeStarted!:()=>void;
  const activeEntered=new Promise<void>(resolve=>{activeStarted=resolve;});
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async (request,signal)=>{
   if(request.taskId==='pending-active') {
    activeStarted();
    await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
   }
   return turnResult(request,{kind:'question',question:'Result',options:[]});
  });
  const active=call('turn',{...payload,taskId:'pending-active'}).catch(()=>null);
  await activeEntered;
  const waiters=new Map<string,()=>void>();
  const acquire=GeneralImageServiceScheduler.prototype.acquireTask;
  const spy=vi.spyOn(GeneralImageServiceScheduler.prototype,'acquireTask').mockImplementation(function(this:GeneralImageServiceScheduler,id,signal){
   if(!id.startsWith('pending-padding-')) return acquire.call(this,id,signal);
   return new Promise((resolve,reject)=>{
    const aborted=()=>{waiters.delete(id);signal.removeEventListener('abort',aborted);reject(new DOMException('The operation was aborted.','AbortError'));};
    const release=()=>{
     waiters.delete(id);
     signal.removeEventListener('abort',aborted);
     void acquire.call(this,id,signal).then(resolve,reject);
    };
    waiters.set(id,release);
    signal.addEventListener('abort',aborted,{once:true});
    if(signal.aborted) aborted();
   });
  });
  const padding=Array.from({length:31},(_,index)=>({id:`pending-padding-${index}`,response:call('turn',{...payload,taskId:`pending-padding-${index}`}).catch(()=>null)}));
  try {
   await vi.waitFor(()=>expect(waiters.size).toBe(31));
   expect(backend.propose).toHaveBeenCalledTimes(1);
   const denied=await call('turn',{...payload,taskId:'pending-over-cap'});
   expect(denied.status).toBe(429); expect(await denied.json()).toEqual({code:'busy'});
   expect(backend.propose).toHaveBeenCalledTimes(1);
   expect((await call('cancel',{taskId:'pending-active'})).status).toBe(200);
   expect((await active)?.status).toBe(409);
   expect((await call('turn',{...payload,taskId:'pending-replacement'})).status).toBe(200);
   expect(backend.propose).toHaveBeenCalledTimes(2);
   for(const item of padding) {
    waiters.get(item.id)!();
    expect((await item.response)?.status).toBe(200);
   }
   expect(waiters.size).toBe(0);
   expect(backend.propose).toHaveBeenCalledTimes(33);
  } finally { spy.mockRestore(); }
 });
 it('exposes unavailable model providers explicitly without dispatch', async () => {
  const {call,backend}=await fixture();
  const current=await backend.status(new AbortController().signal);
  vi.mocked(backend.status).mockResolvedValue({...current,providerReady:false});
  const response=await call('turn',payload);
  expect(response.status).toBe(503);expect(await response.json()).toEqual({code:'model-provider-unavailable'});
  expect(backend.propose).not.toHaveBeenCalled();
 });
 it('does not allow a new task to start directly on the repair route', async () => {
  const {call,backend}=await fixture();
  const response=await call('turn',{...payload,routing:{route:'repair',reason:'execution-failure'}});
  expect(response.status).toBe(409);expect(backend.propose).not.toHaveBeenCalled();
 });
 it('quarantines the worker if exact local-compute cleanup fails', async () => {
  const {call,runner,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  runner.experiment=vi.fn<GeneralImageComputeRunner['experiment']>(async (_request,signal)=>{
   await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
   return {kind:'observation',report:{summary:'Stopped.',measurements:{}}};
  });
  runner.cancel=vi.fn(async()=>{throw new Error('cleanup uncertain');});
  const input={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): return {}',assets:[{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='}]};
  const compute=call('experiment',input);
  await vi.waitFor(()=>expect(runner.experiment).toHaveBeenCalledTimes(1));
  expect((await call('cancel',{taskId:'task'})).status).toBe(502);
  expect((await compute).status).toBe(409);
  expect((await call('turn',{...payload,taskId:'other'})).status).toBe(503);
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('drains active and queued turns during service shutdown', async () => {
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async (request,signal) => {
   await new Promise<void>(resolve => signal.addEventListener('abort',() => resolve(),{once:true}));
   return turnResult(request,{kind:'question',question:'Result',options:[]});
  });
  const turns=Array.from({length:4},(_,index)=>call('turn',{...payload,taskId:`closing-${index}`}));
  await vi.waitFor(() => expect(backend.propose).toHaveBeenCalledTimes(4));
  turns.push(call('turn',{...payload,taskId:'closing-4'}));
  await vi.waitFor(() => expect(vi.mocked(backend.status).mock.calls.length).toBeGreaterThanOrEqual(9));
  await service!.close();service=null;
  expect((await Promise.all(turns)).map(response=>response.status)).toEqual([409,409,409,409,409]);
  expect(backend.propose).toHaveBeenCalledTimes(4);
 });
 it('binds Gemini recipient at task admission and rejects missing or changed descriptors before dispatch', async () => {
  const {call,backend}=await fixture();
  const original=await backend.status(new AbortController().signal);
  const selected={provider:'gemini',model:'gemini-image',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'};
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:selected});
  const {imageService: _ignored,...legacy}=payload;
  expect((await call('turn',legacy)).status).toBe(409);
  expect((await call('turn',{...payload,imageService:{...selected,model:'wrong'}})).status).toBe(409);
  expect((await call('turn',{...payload,imageService:selected})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000};
  expect((await call('image-edit',edit)).status).toBe(409);
  expect((await call('image-edit',{...edit,imageService:{...selected,provider:'openai'}})).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:{...selected,model:'changed'}});
  expect((await call('turn',{...payload,imageService:selected})).status).toBe(409);
  expect((await call('image-edit',{...edit,imageService:selected})).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
 });
 it('continues planning during a temporary image-provider outage without switching providers', async () => {
  const {call,backend}=await fixture();
  const original=await backend.status(new AbortController().signal);
  const selected={provider:'gemini',model:'gemini-image',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'};
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:selected});
  expect((await call('turn',{...payload,imageService:selected})).status).toBe(200);
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:null});
  expect((await call('turn',{...payload,imageService:selected})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  expect((await call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:selected})).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
 });
 it('requires a fresh named recipient and sufficient allowance after an image provider declines', async () => {
  const gemini = { provider: 'gemini', model: 'gemini-image', maxCostMicrosPerCall: 250000, executionRevision: 'gemini-v1' };
  const openai = { provider: 'openai', model: 'openai-image', maxCostMicrosPerCall: 250000, executionRevision: 'openai-v1' };
  const geminiEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>().mockRejectedValue(new ImageServiceFailure('billing', 'sent'));
  const openaiEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async ({ source: { width, height, rgbaBase64 } }) => ({
   pixels: { width, height, rgbaBase64 }, summary: 'Edited', measurements: {}, chargedMicros: 250000, costStatus: 'upper-bound',
  }));
  const fallback = createImageProviderFallback(['gemini', 'openai'], provider => provider === 'gemini'
   ? { status: async () => gemini, imageEdit: geminiEdit }
   : { status: async () => openai, imageEdit: openaiEdit });
  const { call, backend } = await fixture(undefined, undefined, false, undefined, {}, planner =>
   createGeneralImageMixedBackend({ planner, imageService: fallback.service, providerRefusal: fallback.refusal }));
  const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
  const edit = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Change', source, mask: null, maxCostMicros: 250000 };
  const approveWholePhoto = (taskId: string) => call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId, turnId: 0 });

  expect((await call('turn', { ...payload, imageService: gemini })).status).toBe(200);
  expect((await approveWholePhoto('task')).status).toBe(200);
  const failure = await call('image-edit', { ...edit, imageService: gemini });
  expect(failure.status).toBe(422);
  expect(await failure.json()).toMatchObject({ kind: 'billing', dispatch: 'sent', imageProviderRefusal: { provider: 'gemini', reason: 'billing' } });
  expect(geminiEdit).toHaveBeenCalledTimes(1);
  expect(openaiEdit).not.toHaveBeenCalled();
  expect(await (await call('status')).json()).toMatchObject({ imageService: openai, imageProviderRefusal: { provider: 'gemini', reason: 'billing' } });

  expect((await call('image-edit', { ...edit, imageService: gemini })).status).toBe(409);
  expect((await call('image-edit', { ...edit, imageService: openai })).status).toBe(409);
  expect((await call('turn', { ...payload, imageService: openai })).status).toBe(409);
  expect((await call('turn', { ...payload, taskId: 'unnamed', imageService: undefined })).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(1);
  expect(openaiEdit).not.toHaveBeenCalled();

  expect((await call('turn', { ...payload, taskId: 'new-task', imageService: openai })).status).toBe(200);
  expect((await approveWholePhoto('new-task')).status).toBe(200);
  expect((await call('image-edit', { ...edit, taskId: 'new-task' })).status).toBe(409);
  expect((await call('image-edit', { ...edit, taskId: 'new-task', imageService: openai, maxCostMicros: 249999 })).status).toBe(409);
  expect(openaiEdit).not.toHaveBeenCalled();
  expect((await call('image-edit', { ...edit, taskId: 'new-task', imageService: openai })).status).toBe(200);
  expect(openaiEdit).toHaveBeenCalledTimes(1);
 });
 it('preserves legacy requests only for an OpenAI image service', async () => {
  const {call,backend}=await fixture();
  const original=await backend.status(new AbortController().signal);
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:{provider:'openai',model:'image',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'}});
  const {imageService: _ignored,...legacy}=payload;
  expect((await call('turn',legacy)).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  expect((await call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000})).status).toBe(200);
 });
 it('allows a matching Gemini image descriptor', async () => {
  const {call,backend}=await fixture();
  const original=await backend.status(new AbortController().signal);
  const selected={provider:'gemini',model:'gemini-image',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'};
  vi.mocked(backend.status).mockResolvedValue({...original,imageService:selected});
  expect((await call('turn',{...payload,imageService:selected})).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:selected};
  expect((await call('image-edit',edit)).status).toBe(200);
  expect(backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('verifies generative method and service context before charging and issues its own receipt', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  const descriptor=payload.imageService!;
  const definition: GeneralImageMethodDefinition={schema:'general-image-method-v2',name:'Fabric',purpose:'Change fabric',appliesWhen:'Surface is suitable',excludes:'',guidance:'',parameters:[{name:'fabric',type:'text',maxLength:20,default:'linen'}],referenceSlots:[],artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Use '},{kind:'parameter',name:'fabric'}]}};
  const invocation: GeneralImageMethodInvocation={parameters:[{name:'fabric',value:'linen'}],referenceBindings:[]};
  const method={definition,invocation,contentDigest:await digestGeneralImageMethodDefinition(definition),invocationDigest:await digestGeneralImageMethodInvocation(invocation),serviceContextDigest:await digestGeneralImageImageServiceContext(descriptor)};
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Use linen',source,mask:null,maxCostMicros:250000,imageService:descriptor,method};
  expect((await call('image-edit',{...edit,prompt:'Use silk'})).status).toBe(409);
  expect((await call('image-edit',{...edit,method:{...method,serviceContextDigest:'0'.repeat(64)}})).status).toBe(409);
  expect(backend.imageEdit).not.toHaveBeenCalled();
  const response=await call('image-edit',edit);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({method:{contentDigest:method.contentDigest,invocationDigest:method.invocationDigest,serviceContextDigest:method.serviceContextDigest}});
  expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  expect(vi.mocked(backend.imageEdit).mock.calls[0]![0]).not.toHaveProperty('method');
 });
 it('rejects an adapter-supplied method receipt instead of trusting provider provenance', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  vi.mocked(backend.imageEdit).mockImplementationOnce(async request=>({pixels:{width:request.source.width,height:request.source.height,rgbaBase64:request.source.rgbaBase64},summary:'Edited',measurements:{},chargedMicros:250000,costStatus:'upper-bound',method:{contentDigest:'a'.repeat(64),invocationDigest:'b'.repeat(64),serviceContextDigest:'c'.repeat(64)}}));
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const response=await call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService});
  expect(response.status).toBe(502);
 });
 it('discards a late image-service response after task cancellation', async () => {
  const {call,backend}=await fixture();
  expect((await call('turn',payload)).status).toBe(200);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  let entered!:()=>void; let release!:()=>void; let aborted!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const cancelled=new Promise<void>(resolve=>{aborted=resolve;});
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  vi.mocked(backend.imageEdit).mockImplementationOnce(async (request,signal)=>{signal.addEventListener('abort',aborted,{once:true});entered();await blocked;return {pixels:{width:1,height:1,rgbaBase64:request.source.rgbaBase64},summary:'Late',measurements:{},chargedMicros:250000,costStatus:'upper-bound'};});
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const result=call('image-edit',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Change',source,mask:null,maxCostMicros:250000,imageService:payload.imageService});
  await started;
  const stopped=call('cancel',{taskId:'task'}); await cancelled; release();
  expect((await stopped).status).toBe(200);
  const late = await result;
  expect(late.status).toBe(422);
  const lateBody = await late.json() as Record<string, unknown>;
  expect(lateBody).toMatchObject({ code: 'image-service-failed', dispatch: 'sent', receipt: { chargedMicros: 250000, costStatus: 'upper-bound' } });
  expect(lateBody).not.toHaveProperty('pixels');
 });
 it('reserves a complete external image allowance before a billed request', async () => {
  const {call,backend} = await fixture(); await call('turn',payload);
  expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
  const source={id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='};
  const edit={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'edit',source,mask:null,imageService:{provider:'fixture',model:'fixture',maxCostMicrosPerCall:250000,executionRevision:'fixture-v1'},maxCostMicros:249999};
  expect((await call('image-edit',edit)).status).toBe(409);expect(backend.imageEdit).not.toHaveBeenCalled();
  await call('image-edit',{...edit,maxCostMicros:250000});
  expect((await call('image-edit',{...edit,maxCostMicros:250000})).status).toBe(409);expect(backend.imageEdit).toHaveBeenCalledTimes(1);
 });
 it('returns only a typed model refusal record for a rejected model turn', async () => {
  const {call,backend} = await fixture();
  backend.propose = vi.fn(async () => { throw new GeneralImageModelTurnError('invalid-json'); });
  const response = await call('turn', payload);
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ code: 'model-turn-refused', reason: 'invalid-json', receipt: null });
 });
 it('carries a closed refusal cause beside the reason and keeps the operator detail off the wire', async () => {
  const {call,backend} = await fixture();
  backend.propose = vi.fn(async () => { throw new GeneralImageModelTurnError('provider-refused', null, 'the model request failed with HTTP 401', 'provider-auth'); });
  const response = await call('turn', payload);
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ code: 'model-turn-refused', reason: 'provider-refused', receipt: null, cause: 'provider-auth' });
 });
 it('returns an observation as a closed successful experiment outcome', async () => {
  const {call,runner} = await fixture();
  runner.experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async () => ({ kind: 'observation', report: { summary: 'The defect is local.', measurements: { 'area pixels': 1 } } }));
  expect((await call('turn', payload)).status).toBe(200);
  const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] };
  const response = await call('experiment', experiment);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ kind: 'observation', report: { summary: 'The defect is local.', measurements: { 'area pixels': 1 } } });
 });
 it.each(['input','output'] as const)('halts an ordinary grant after identity-bound %s-token cost overage',async limit=>{
  const {call,backend}=await fixture();
  backend.propose=vi.fn<GeneralImageWorkerBackend['propose']>(async request=>{throw new GeneralImageModelTurnError('provider-refused',{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:limit==='input'?64001:10,outputTokens:limit==='output'?8193:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:50000}});});
  expect((await call('turn',payload)).status).toBe(502);expect((await call('turn',payload)).status).toBe(409);expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('does not turn an ordinary task grant or serialized variant into collection repair authority',async()=>{
  const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{events.push(event);},close:async()=>{}};
  const {call,backend,runner}=await fixture(journal);
  backend.proposeCollectionRepair=vi.fn(async()=>{throw Error('unexpected repair dispatch');});
  expect((await call('turn',payload)).status).toBe(200);
  const collectionBinding={collectionId:'collection',manifestDigest:'a'.repeat(64),admissionId:'admission',executionEpoch:1,memberId:'member',attemptId:'attempt'};
  expect((await call('collection/repair/propose',{version:GENERAL_IMAGE_PROTOCOL,collectionBinding,taskId:'task',originalCandidateDigest:'b'.repeat(64),originalReviewReceiptId:'c'.repeat(64)})).status).toBe(409);
  expect((await call('collection/repair/execute',{version:GENERAL_IMAGE_PROTOCOL,collectionBinding,taskId:'task',variantId:'repair_serialized'})).status).toBe(409);
  expect(backend.proposeCollectionRepair).not.toHaveBeenCalled();expect(runner.experiment).not.toHaveBeenCalled();expect(events).toHaveLength(0);
 });
 it('admits code-only repair under the original paired task without visual sharing', async () => {
  const {call,backend} = await fixture();
  const initial = { ...payload, shareEvidence: false };
  expect((await call('turn', initial)).status).toBe(200);
  const repair = { ...initial, previousProgram: 'def edit(images, context): return {}' };
  expect((await call('turn', repair)).status).toBe(200);
  expect(vi.mocked(backend.propose).mock.calls[1]![0]).toEqual({ ...repair, browserMeasurement: null });
 });
 it('rejects a tampered method digest before compute and allows its verified artifact', async () => {
  const { call, runner } = await fixture();
  expect((await call('turn', payload)).status).toBe(200);
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Method', purpose: 'Alter pixels', appliesWhen: 'Suitable image', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): return {}' } };
  const invocation: GeneralImageMethodInvocation = { parameters: [], referenceBindings: [] };
  const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: definition.artifact.kind === 'python' ? definition.artifact.program : '', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }], method };
  expect((await call('experiment', { ...experiment, method: { ...method, contentDigest: '0'.repeat(64) } })).status).toBe(409);
  expect(runner.experiment).not.toHaveBeenCalled();
  expect((await call('experiment', experiment)).status).toBe(200);
  expect(runner.experiment).toHaveBeenCalledTimes(1);
 });
 it('accepts only the referenced subset of an admitted task asset collection', async () => {
  const { call, runner } = await fixture();
  const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
  const mask = { id: 'mask', name: 'Mask', role: 'mask', width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
  const used = { id: 'used', name: 'Used', role: 'reference', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
  const unused = { id: 'unused', name: 'Unused', role: 'reference', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
  const manifest = [source, used, unused, mask].map(({ rgbaBase64: _pixels, ...asset }) => asset);
  expect((await call('turn', { ...payload, assets: manifest })).status).toBe(200);
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Sample', purpose: 'Use a reference', appliesWhen: 'A reference exists', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'sample', required: true }], artifact: { kind: 'python', program: 'def edit(images, context): return {}' } };
  const invocation: GeneralImageMethodInvocation = { parameters: [], referenceBindings: [{ name: 'sample', assetId: 'used' }] };
  const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const program = definition.artifact.kind === 'python' ? definition.artifact.program : '';
  expect((await call('experiment', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program, assets: [source, used, mask], method })).status).toBe(200);
  expect(vi.mocked(runner.experiment).mock.calls[0]![0].assets.map(asset => asset.id)).toEqual(['source', 'used', 'mask']);
 });
 it('rejects an unplanned candidate and retains its reserved allowance', async () => {
  const { call, backend } = await fixture();
  backend.propose = vi.fn(async request => turnResult(request, { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Edit.' }));
  const required = { ...payload, planRequired: true, maxModelCostMicros: 21000 };
  expect((await call('turn', required)).status).toBe(502);
  const retry = await call('turn', required);
  expect(retry.status).toBe(409);
  expect(await retry.json()).toEqual({ code: 'model-budget-exhausted' });
  expect(backend.propose).toHaveBeenCalledTimes(1);
 });
 it('admits a novel method-development turn as the first grant while preserving repair accounting', async () => {
  const { call, backend } = await fixture();
  const first = { ...payload, routing: { route: 'repair', reason: 'method-development' } };
  expect((await call('turn', first)).status).toBe(200);
  for (let index = 0; index < 7; index += 1) expect((await call('turn', first)).status).toBe(200);
  expect((await call('turn', first)).status).toBe(409);
  expect(backend.propose).toHaveBeenCalledTimes(8);
 });
 it('admits more than 128 tasks over a worker lifetime once earlier ones are retired, and never readmits a retired id', async () => {
  const {call} = await fixture();
  for (let index = 0; index < 140; index++) {
   expect((await call('turn', { ...payload, taskId: `lifetime-${index}` })).status).toBe(200);
   expect((await call('cancel', { taskId: `lifetime-${index}` })).status).toBe(200);
  }
  expect((await call('turn', { ...payload, taskId: 'lifetime-139' })).status).toBe(409);
 }, 60000);
 it('keeps the initial asset identity while admitting a later candidate preview to critic and planner turns', async () => {
  const {call} = await fixture();
  expect((await call('turn', payload)).status).toBe(200);
  const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return {}', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] };
  expect((await call('experiment', experiment)).status).toBe(200);
  const preview = { assetId: 'candidate', role: 'candidate', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1, height: 1 };
  expect((await call('turn', { ...payload, role: 'critic', routing: {route:'critic', reason:'critic'}, planAllowed: false, requirements: [{ id: 'req-1', text: 'Restore color' }], imageServicesAllowed: false, previews: [preview] })).status).toBe(200);
  expect((await call('turn', { ...payload, previews: [preview], previousProgram: 'def edit(images, context): return {}' })).status).toBe(200);
 });
});

it('settles actual image spend, releases unused reservation, and refuses remaining allowance below a full ceiling', async () => {
 const {call,backend}=await fixture();
 expect((await call('turn',{...payload,maxImageCostMicros:300000})).status).toBe(200);
 expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
 const image={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Warm',source:{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='},mask:null,maxCostMicros:250000,imageService:payload.imageService};
 vi.mocked(backend.imageEdit).mockImplementation(async request=>({pixels:{width:request.source.width,height:request.source.height,rgbaBase64:request.source.rgbaBase64},summary:'Edited',measurements:{},reservedMicros:250000,chargedMicros:50000,costStatus:'actual',usage:{textInputTokens:10,imageInputTokens:10,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:100}}));
 for(let i=0;i<2;i++){const response=await call('image-edit',image);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({chargedMicros:50000,costStatus:'actual',usage:{textInputTokens:10}});}
 expect((await call('image-edit',image)).status).toBe(409);
 expect(backend.imageEdit).toHaveBeenCalledTimes(2);
});

it('retains a full ceiling without usage and blocks another dispatch when the remainder is too small', async () => {
 const {call,backend}=await fixture();
 expect((await call('turn',{...payload,maxImageCostMicros:300000})).status).toBe(200);
 expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
 const image={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Warm',source:{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='},mask:null,maxCostMicros:250000,imageService:payload.imageService};
 expect((await call('image-edit',image)).status).toBe(200);
 expect((await call('image-edit',image)).status).toBe(409);
 expect(backend.imageEdit).toHaveBeenCalledOnce();
});

it('returns the true over-cap charge and fences further paid images despite a large run allowance', async () => {
 const {call,backend}=await fixture();
 expect((await call('turn',{...payload,maxImageCostMicros:1000000})).status).toBe(200);
 expect((await call('edit-scope/whole-photo',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',turnId:0})).status).toBe(200);
 const image={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Warm',source:{id:'source',name:'Photo',role:'source',width:1,height:1,rgbaBase64:'AAAAAA=='},mask:null,maxCostMicros:250000,imageService:payload.imageService};
 vi.mocked(backend.imageEdit).mockImplementation(async request=>({pixels:{width:request.source.width,height:request.source.height,rgbaBase64:request.source.rgbaBase64},summary:'Edited',measurements:{},reservedMicros:250000,chargedMicros:308925,costStatus:'actual',usage:{textInputTokens:500,imageInputTokens:1000,cachedTextInputTokens:100,cachedImageInputTokens:200,imageOutputTokens:10000}}));
 const response=await call('image-edit',image);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({chargedMicros:308925,costStatus:'actual'});
 expect((await call('image-edit',image)).status).toBe(409);
 expect(backend.imageEdit).toHaveBeenCalledOnce();
});

describe('shared worker task isolation', () => {
  it('admits twenty tasks, keeps model waits out of compute, and retires only the named grant', async () => {
    const pool = new WorkerComputePool({ slots: 2 });
    const f = await fixture(undefined, undefined, true, undefined, { maxActiveTasks: 20, computePool: pool });
    let releaseModel!: () => void;
    let modelEntered!: () => void;
    const modelWait = new Promise<void>(resolve => { releaseModel = resolve; });
    const entered = new Promise<void>(resolve => { modelEntered = resolve; });
    vi.mocked(f.backend.propose).mockImplementation(async request => {
      if (request.taskId === 'shared-19') { modelEntered(); await modelWait; }
      return turnResult(request, { kind: 'question', question: 'Which color?', options: [] });
    });
    const turn = (index: number) => f.call('turn', { ...payload, taskId: `shared-${index}`, imageServicesAllowed: false, imageService: undefined, maxImageCostMicros: 0 });
    const compute = (index: number, value = index + 1) => f.call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: `shared-${index}`, intentEpoch: 0, program: 'def edit(images, context): pass',
      assets: [{ ...payload.assets[0]!, ...encodeGeneralImagePixels(1, 1, Uint8Array.of(value, 2, 3, 255))! }],
    });
    let calls: Promise<Response>[] = [];
    try {
      calls = Array.from({ length: 20 }, (_, index) => turn(index));
      await entered;
      await Promise.all(calls.slice(0, 19).map(async response => expect((await response).status).toBe(200)));
      const status = await f.call(`status?features=${WORKER_COMPUTE_STATUS}`);
      expect(await status.json()).toMatchObject({ computePool: { slots: 2, inUse: 0, queued: 0, activeTasks: 20, maxActiveTasks: 20 } });
      expect((await turn(20)).status).toBe(409);
      const experiments = await Promise.all(calls.slice(0, 19).map(async (_, index) => {
        const response = await compute(index);
        expect(response.status).toBe(200);
        return (await response.json()).pixels as { rgbaBase64: string };
      }));
      expect(experiments.map(result => Buffer.from(result.rgbaBase64, 'base64')[0])).toEqual(Array.from({ length: 19 }, (_, index) => index + 1));
      expect((await compute(0, 2)).status).toBe(409);
      expect((await f.call('cancel', { taskId: 'shared-0' })).status).toBe(200);
      expect((await compute(0)).status).toBe(409);
      expect((await compute(1)).status).toBe(200);
      expect((await turn(20)).status).toBe(200);
    } finally {
      releaseModel();
      await Promise.allSettled(calls);
      await service!.close();
      service = null;
      pool.close();
    }
  });
});
