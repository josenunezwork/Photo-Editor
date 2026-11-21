import { createGeneralImageMethodReferenceWitnessFromCollection, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { digestGeneralImagePreparedReferenceSupportKey, summarizeGeneralImageMethodRegionPreparation } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseGeneralImageCollectionResultIdentity, verifyGeneralImageCollectionResultIdentity } from '@/lib/automation/generalImage/collection/collectionReceiptProtocol';
import { digestGeneralImageMethodRegionPreparationSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION, type GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { CollectionReferenceRegistry } from './collectionReferenceRegistry';
import { digestGeneralImageCollectionReferenceSet } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, type GeneralImageCollectionReferencePolicy } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { supportsGeneralImageCollectionSampleTrialBudget } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { digestGeneralImageCollectionSelectionPolicy, parseGeneralImageCollectionSelectionResult, verifyGeneralImageCollectionSelectionResult } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { summarizeGeneralImageCollectionRepairVariant } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionReviewReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionParentRequest, GeneralImageCollectionExecutionBinding } from '@/lib/automation/generalImage/collection/collectionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { CollectionJournal, CollectionJournalEvent } from './collectionJournal';
import { GeneralImageChildCapacity } from './childCapacity';
import { GeneralImageCollectionBroker } from './collectionBroker';

async function fixture(count=3,numericRepair=false,sample=false,reference=false,selectedDefinition?:GeneralImageMethodDefinition) {
  const events:CollectionJournalEvent[]=[],reserveCapacity=vi.fn(async()=>{});
  const journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity,record:async event=>{events.push(event);},close:async()=>{}};
  const capacity=new GeneralImageChildCapacity(),broker=new GeneralImageCollectionBroker(journal,capacity),signal=new AbortController().signal;
  const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([1,2,3,255]))!},candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([9,2,3,255]))!;
  const definition:GeneralImageMethodDefinition=selectedDefinition??{schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:numericRepair?[{name:'amount',type:'number',min:0,max:1,default:0.5}]:[],referenceSlots:reference?[{name:'logo',required:true}]:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
  const invocation={parameters:numericRepair?[{name:'amount',value:0.5}]:[],referenceBindings:reference?[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation),pixelDigest=await digestGeneralImagePixels(source);
  const sources=Array.from({length:count},(_value,index)=>sample?{...source,...encodeGeneralImagePixels(1,1,Uint8Array.from([index+1,2,3,255]))!}:source);
  const sourceDigests=await Promise.all(sources.map(item=>digestGeneralImagePixels(item)));
  const members=Array.from({length:count},(_value,index)=>({memberId:`member-${index}`,index,kind:'image' as const,source:{originalSha256:(index+1).toString(16).padStart(64,'0'),sourcePixelDigest:sample?sourceDigests[index]!:pixelDigest,width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocation:structuredClone(invocation),invocationDigest,...(index&&!sample?{duplicateOfMemberId:'member-0'}:{})}));
  const policy={policyId:'a'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  let manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-1',members,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:100000,imageMicros:0,totalMicros:100000},canaryPolicy:{kind:'first-eligible'},...(numericRepair?{numericRepair:{version:'general-image-collection-numeric-repair-v1' as const,numericParameters:['amount']}}:{})};
  const sheetBytes=sample?encodeRgba8Png({width:1152,height:320,data:new Uint8Array(1152*320*4)}):null;
  if(sample){const sheet={version:'general-image-cohort-contact-sheet-v1' as const,width:1152,height:320,pngSha256:await sha256Bytes(sheetBytes!),cells:members.map((member,index)=>({index,sourcePixelDigest:member.source.sourcePixelDigest,sourceWidth:1,sourceHeight:1,x:index*384,y:0,width:384,height:320}))};manifest={...manifest,canaryPolicy:{kind:'sample-trial',version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,recipeVersion:GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,memberIds:members.map(member=>member.memberId),sheet,sheetDigest:await digestGeneralImageCollectionSampleSheet(sheet),routingPolicyId:policy.policyId,model:policy.routine.model,modelCeilingMicros:10}};}
  const referenceRgba=new Uint8Array([123,37,229,0,231,98,42,255]),referencePng=reference?encodeRgba8Png({width:2,height:1,data:referenceRgba}):null;
  if(reference){const hash=await sha256Bytes(referencePng!);const sharedReference:GeneralImageCollectionReferencePolicy={version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,source:{originalSha256:hash,sourcePixelDigest:await sha256Bytes(referenceRgba),width:2,height:1,encodedBytes:referencePng!.length,decodeRevision:'general-image-raster-decode-v1'},canonicalPngDigest:hash,canonicalPngBytes:referencePng!.length,bindings:[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]};manifest={...manifest,sharedReference};}
  const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
  const status:GeneralImageWorkerStatus={version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null,...(sample?{collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:true}}:{}),...(reference?{collectionReference:{version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,ready:true}}:{}),...(definition.schema==='general-image-method-v3'?{methodRegionPreparation:{version:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,ready:true,executionRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION,models:[definition.regionPreparation.model]}}:{}),...(definition.schema==='general-image-method-v4'?{methodPreparedReference:{version:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION,ready:true,models:[definition.regionPreparation.model]}}:{})};
  const receipt=(await broker.admit(admission,status,signal))!;
  const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
  const item=(index:number,grant=parent)=>({...grant,memberId:members[index]!.memberId,attemptId:`attempt-${index}`,taskId:`task-${index}`,source:sources[index]!,sourceIdentity:members[index]!.source,deadlineAt:Date.now()+599000});
  return{events,journal,reserveCapacity,capacity,broker,signal,source,candidate,manifest,status,admission,receipt,parent,item,policy,sheetBytes,referencePng,referenceRgba};
}
async function acceptedCanary(f:Awaited<ReturnType<typeof fixture>>,index=0) {
  const source=f.item(index).source;
  const admitted=(await f.broker.admitItem(f.item(index),f.signal))!,child=admitted.child;
  const binding:GeneralImageCollectionExecutionBinding={...child.binding};
  const assets=f.broker.childAssets(child)!;
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  expect(await f.broker.allowExperiment(child,execution)).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:admitted.receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate'),...(assets[1]?[await createGeneralImagePreview(assets[1],assets[1].id,'reference')]:[])],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(f.candidate)}};
  expect(await f.broker.criticRequest(child,request)).not.toBeNull();
  const reservation=(await f.broker.reserve(child,'model',20,f.signal))!;
  const turn:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:'accept',summary:'Visible tint',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}};
  await f.broker.settle(reservation,20);await f.broker.reviewed(child,turn);
  const candidatePixelDigest=await digestGeneralImagePixels(f.candidate),reviewReceiptId=await digestGeneralImageCollectionReviewReceipt(turn,{sourcePixelDigest:child.member.source.sourcePixelDigest,candidatePixelDigest,visualRequirementsDigest:child.session.criteriaDigest,...(binding.referenceSetDigest?{referenceSetDigest:binding.referenceSetDigest}:{})});
  const result={collectionId:binding.collectionId,memberId:binding.memberId,attemptId:binding.attemptId,executionEpoch:binding.executionEpoch,manifestDigest:binding.manifestDigest,sourceOriginalSha256:child.member.source.originalSha256,sourcePixelDigest:child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:child.member.invocationDigest,...(binding.referenceSetDigest?{referenceSetDigest:binding.referenceSetDigest}:{}),candidatePixelDigest,candidatePngDigest:await sha256Bytes(encodeRgba8Png({width:1,height:1,data:decodeGeneralImagePixels(f.candidate)!})),visualRequirementsDigest:child.session.criteriaDigest,reviewReceiptId};
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:binding,taskId:child.taskId,outcome:'ready',result,reason:null},f.signal);expect(settled?.conclusive).toBe(true);
  return{child,binding,result,settled,continueInput:{...f.parent,canaryMemberId:binding.memberId,canaryAttemptId:binding.attemptId,candidatePixelDigest,reviewReceiptId}};
}
describe('durable collection broker',()=>{
  it.each(['input','output'] as const)('retains known %s-token overage in durable parent accounting and stops child authority',async limit=>{
    const f=await fixture(),admitted=(await f.broker.admitItem(f.item(0),f.signal))!,child=admitted.child;
    const reservation=(await f.broker.reserve(child,'model',20,f.signal))!;
    const identity={taskId:child.taskId,intentEpoch:0,routing:{route:'expert-critic' as const,reason:'collection-canary' as const}};
    const receipt={taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic' as const,model:'expert',reservedMicros:20,usage:{inputTokens:limit==='input'?64001:10,outputTokens:limit==='output'?8193:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};
    const error=new GeneralImageModelTurnError('provider-refused',receipt);
    await f.broker.settle(reservation,observedGeneralImageModelCost(error.receipt,identity,f.policy,20));
    const terminal=f.events.find(event=>event.kind==='terminal');expect(terminal?.kind==='terminal'&&terminal.retainedModelMicros).toBe(75);expect(f.broker.current(child)).toBe(false);
    const result=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,outcome:'unresolved',result:null,reason:null},f.signal);expect(result?.retained.modelMicros).toBe(75);expect(result?.conclusive).toBe(false);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
  });

  it('requires an actual expert canary and explicit continuation under one parent allowance',async()=>{
    const f=await fixture();expect(f.reserveCapacity).toHaveBeenCalledWith('collection-1',3);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
    const canary=await acceptedCanary(f);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
    expect(await f.broker.continue({...canary.continueInput,reviewReceiptId:'f'.repeat(64)},f.signal)).toBeNull();
    const continued=(await f.broker.continue(canary.continueInput,f.signal))!;expect(continued.retained.modelMicros).toBe(20);
    await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    expect(f.capacity.size).toBe(0);expect((await f.broker.admitItem(f.item(1),f.signal))?.receipt.isCanary).toBe(false);
  });
  it('keeps compact terminal proof retryable after pixels retire and rejects reused attempt IDs before journaling',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);
    await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId,outcome:'ready',result:canary.result,reason:null},f.signal)).toEqual(canary.settled);
    const count=f.events.length;expect(await f.broker.admitItem({...f.item(1),attemptId:canary.binding.attemptId},f.signal)).toBeNull();expect(f.events).toHaveLength(count);expect(f.broker.ready).toBe(true);
    expect(await f.broker.admitItem(f.item(1),f.signal)).not.toBeNull();
  });
  it('admits the 129th and 500th member while retaining bounded active pixels and permanent attempted identities',async()=>{
    const f=await fixture(500),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    for(let index=1;index<500;index++){
      const admitted=(await f.broker.admitItem(f.item(index),f.signal))!;expect(admitted).not.toBeNull();expect(f.capacity.size).toBe(1);
      f.broker.finish(admitted.child);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:admitted.child.binding,taskId:admitted.child.taskId},f.signal);expect(f.capacity.size).toBe(0);
      expect(f.broker.child(admitted.child.taskId)).toBeNull();expect(f.broker.hasTask(admitted.child.taskId)).toBe(true);
    }
    expect(await f.broker.admitItem(f.item(128),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(499),f.signal)).toBeNull();
    expect(f.events.filter(event=>event.kind==='admission')).toHaveLength(1);expect(f.events.filter(event=>event.kind==='attempt')).toHaveLength(500);
  });
  it('restarts read-only and resumes only unattempted members with retained charges and a revision floor',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    const second=(await f.broker.admitItem(f.item(1),f.signal))!;await f.broker.reserve(second.child,'model',10,f.signal);
    const oldRevision=f.receipt.ledgerRevision;await f.broker.stop(f.parent);f.broker.finish(second.child);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:second.child.binding,taskId:second.child.taskId},f.signal);
    const broker=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());expect(await broker.admitItem(f.item(2),f.signal)).toBeNull();
    const resume={...f.admission,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:oldRevision,memberIds:['member-2']};
    expect(await broker.resume({...resume,memberIds:['member-1']},f.status,f.signal)).toBeNull();expect(await broker.resume({...resume,expectedLedgerRevision:99999},f.status,f.signal)).toBeNull();
    const replies=await Promise.all([broker.resume(resume,f.status,f.signal),broker.resume(resume,f.status,f.signal)]);expect(replies.filter(Boolean)).toHaveLength(1);
    const receipt=replies.find(Boolean)!;expect(receipt.executionEpoch).toBe(2);expect(receipt.authorizedMemberIds).toEqual(['member-2']);expect(receipt.retained.modelMicros).toBeGreaterThan(20);expect(receipt.ledgerRevision).toBeGreaterThan(oldRevision);
  });
  it('shares the four-child capacity across brokers without expanding a parent budget',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    const external=Array.from({length:3},(_,index)=>f.capacity.acquire(`external-task-${index}`)!);
    expect((await f.broker.admitItem(f.item(1),f.signal))?.child).toBeDefined();
    expect(f.capacity.size).toBe(4);
    expect(await f.broker.admitItem(f.item(2),f.signal)).toBeNull();
    external.pop()!();
    expect(await f.broker.admitItem(f.item(2),f.signal)).not.toBeNull();
    external.forEach(release=>release());
  });
});

async function negativeRepairFixture(sample=false){
 const f=await fixture(3,true,sample);
 if(sample){const policy=f.manifest.canaryPolicy;if(policy.kind!=='sample-trial')throw Error('sample');const request={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')},handle=f.broker.beginTrial(request)!;await f.broker.selectTrial(handle,request,{selectRepresentative:async model=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:{taskId:model.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:4}}})},f.signal,async()=>true);}
 const canary=await acceptedCanary(f,sample?2:0);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
 const admitted=(await f.broker.admitItem(f.item(sample?0:1),f.signal))!,child=admitted.child;
 expect(child.isCanary).toBe(false);expect(canary.child.isCanary).toBe(true);expect(canary.child.repair).toBeNull();
 expect(admitted.receipt.budgets.modelMicros).toBe(170);
 expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);
 expect(await f.broker.candidate(child,f.candidate)).toBe(true);expect(await f.broker.reserve(child,'model',10,f.signal)).not.toBeNull();
 const turn:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:'revise',summary:'Tint is too strong',issues:['Reduce tint'],metRequirementIds:[],unmetRequirementIds:['req-1']},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'critic',model:'critic',reservedMicros:10,usage:null}};
 await f.broker.reviewed(child,turn);expect(child.terminal).toBe(false);expect(child.repair?.phase).toBe('original-negative');expect(f.events.some(event=>event.kind==='original-negative')).toBe(true);
 const propose={version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,originalCandidateDigest:child.repair!.negative.candidatePixelDigest,originalReviewReceiptId:child.repair!.negative.reviewReceiptId};
 return{...f,child,admitted,propose};
}
function repairReceipt(f:Awaited<ReturnType<typeof negativeRepairFixture>>){return{taskId:f.child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:10}};}
describe('one collection numeric repair within the original attempt',()=>{
 it.each([false,true])('durably repairs and settles a noncanary under immutable canary selection (sample=%s)',async sample=>{
  const f=await negativeRepairFixture(sample),deadline=f.child.deadlineAt;
  expect(await f.broker.startRepair({...f.propose,originalReviewReceiptId:'f'.repeat(64)},f.signal)).toBeNull();
  const started=(await f.broker.startRepair(f.propose,f.signal))!;expect(started.model).not.toHaveProperty('program');expect(started.model.method).not.toHaveProperty('guidance');expect(await f.broker.startRepair(f.propose,f.signal)).toBeNull();
  await f.broker.reserve(f.child,'model',10,f.signal);
  const decision=await f.broker.repairDecision(f.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:0.3}],reason:null},receipt:repairReceipt(f)},f.signal);expect(decision?.status).toBe('variant-issued');if(decision?.status!=='variant-issued')throw Error('variant');
  const execute={version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,variantId:decision.variant.variantId};
  const consumed=(await f.broker.consumeRepair(execute,f.signal))!;expect(consumed.request.method?.invocation.parameters).toEqual([{name:'amount',value:0.3}]);expect(consumed.request.taskId).toBe(f.child.taskId);expect(f.child.deadlineAt).toBe(deadline);expect(await f.broker.consumeRepair(execute,f.signal)).toBeNull();
  expect(await f.broker.candidate(f.child,f.candidate)).toBe(false);
  const repaired=encodeGeneralImagePixels(1,1,Uint8Array.from([5,2,3,255]))!;expect(await f.broker.candidate(f.child,repaired)).toBe(true);await f.broker.reserve(f.child,'model',10,f.signal);
  await f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'Tint meets requirement',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{...repairReceipt(f),route:'critic',model:'critic'}});
  expect(f.child.accepted).toBe(true);expect(f.child.terminal).toBe(true);
  const identity={collectionId:f.child.binding.collectionId,memberId:f.child.member.memberId,attemptId:f.child.binding.attemptId,executionEpoch:f.child.binding.executionEpoch,manifestDigest:f.child.session.digest,sourceOriginalSha256:f.child.member.source.originalSha256,sourcePixelDigest:f.child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:f.child.member.invocationDigest,candidatePixelDigest:f.child.candidateDigest!,candidatePngDigest:f.child.candidatePngDigest!,visualRequirementsDigest:f.child.session.criteriaDigest,reviewReceiptId:f.child.reviewReceiptId!,repair:summarizeGeneralImageCollectionRepairVariant(decision.variant)};
  expect(identity.repair.variantInvocationDigest).not.toBe(identity.invocationDigest);expect(identity).not.toHaveProperty('resolvedInvocationDigest');
  expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:{...identity,repair:{...identity.repair,variantInvocationDigest:'f'.repeat(64)}},reason:null},f.signal)).toBeNull();
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:identity,reason:null},f.signal);expect(settled?.conclusive).toBe(true);expect(settled?.result?.repair?.variantId).toBe(decision.variant.variantId);expect(settled?.repair).toBeUndefined();expect(f.events.filter(event=>event.kind==='attempt'&&event.taskId===f.child.taskId)).toHaveLength(1);expect(f.events.filter(event=>event.kind==='repair-execution')).toHaveLength(1);
 });
 it('keeps unknown proposal holds and revokes variants on Stop without replay authority',async()=>{
  const f=await negativeRepairFixture();await f.broker.startRepair(f.propose,f.signal);await f.broker.reserve(f.child,'model',10,f.signal);
  await f.broker.declineRepair(f.child,'unavailable',null,false);
  const settled=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'unresolved',result:null,reason:null},f.signal);expect(settled?.conclusive).toBe(false);expect(settled?.retained.modelMicros).toBe(190);
  const other=await negativeRepairFixture();await other.broker.startRepair(other.propose,other.signal);await other.broker.reserve(other.child,'model',10,other.signal);const result=await other.broker.repairDecision(other.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:0.3}],reason:null},receipt:repairReceipt(other)},other.signal);if(result?.status!=='variant-issued')throw Error('variant');await other.broker.stop(other.parent);expect(await other.broker.consumeRepair({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:other.child.binding,taskId:other.child.taskId,variantId:result.variant.variantId},other.signal)).toBeNull();expect(new GeneralImageCollectionBroker(other.journal,new GeneralImageChildCapacity()).child(other.child.taskId)).toBeNull();
 });
 it('a settled invalid proposal closes against original negative without a second sandbox execution',async()=>{
  const f=await negativeRepairFixture();await f.broker.startRepair(f.propose,f.signal);await f.broker.reserve(f.child,'model',10,f.signal);const result=await f.broker.repairDecision(f.child,{proposal:{kind:'adjust',changes:[{name:'amount',value:2}],reason:null},receipt:repairReceipt(f)},f.signal);expect(result?.status).toBe('declined');expect(f.child.conclusive).toBe(true);expect(f.events.some(event=>event.kind==='repair-execution')).toBe(false);
 });
});


async function sampleFixture(){
  const f=await fixture(3,true,true),policy=f.manifest.canaryPolicy;
  if(policy.kind!=='sample-trial')throw new Error('Sample fixture policy unavailable.');
  const selectionRequest={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')};
  const modelReceipt=(selectionId:string,cost=4)=>({taskId:selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:f.policy.routine.model,reservedMicros:10,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:cost}});
  return{...f,selectionRequest,modelReceipt};
}
describe('one durable parent collection sample trial',()=>{
  it('admits a pending parent with no child grant and issues the actual chosen canary after original-parent charges',async()=>{
    const f=await sampleFixture();expect(f.receipt.canaryMemberId).toBeNull();expect(f.receipt.authorizedMemberIds).toEqual([]);expect(f.receipt.selection).toEqual({state:'pending'});expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
    const handle=f.broker.beginTrial(f.selectionRequest)!;expect(handle).not.toBeNull();expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();
    const receipt=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{
      expect(f.events.map(event=>event.kind)).toEqual(['admission','epoch','selection-start','selection-dispatch']);expect(f.broker.snapshotReceipt(f.parent)?.retained.modelMicros).toBe(10);expect(f.capacity.size).toBe(0);
      expect(request).toHaveProperty('sampleContext',{kind:'collection-sample'});expect(request).not.toHaveProperty('collectionId');expect(request.sheet.cells.every(cell=>Object.keys(cell).every(key=>['index','x','y','width','height'].includes(key)))).toBe(true);
      return{decision:{kind:'chosen',chosenIndex:2,reason:'Most varied visible sample cell'},receipt:f.modelReceipt(request.selectionId)};
    }},f.signal,async()=>true);
    expect(receipt.canaryMemberId).toBe('member-2');expect(receipt.selection?.state).toBe('selected');expect(receipt.retained.modelMicros).toBe(10);expect(f.events.map(event=>event.kind).slice(-2)).toEqual(['selection-settlement','selection-choice']);
    expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();const chosen=await f.broker.admitItem(f.item(2),f.signal);expect(chosen?.child.isCanary).toBe(true);expect(chosen?.receipt.budgets.modelMicros).toBe(40);expect(await f.broker.continue({...f.parent,canaryMemberId:'member-0',canaryAttemptId:'attempt-0',candidatePixelDigest:'f'.repeat(64),reviewReceiptId:'e'.repeat(64)},f.signal)).toBeNull();
  });
  it.each(['unsupported','invalid'] as const)('allows only a conclusively accounted %s fallback to the frozen first member',async kind=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;
    const result=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>({decision:kind==='invalid'?null:{kind:'unsupported',chosenIndex:null,reason:'Sample cannot distinguish the views'},receipt:f.modelReceipt(request.selectionId)})},f.signal,async()=>true);
    expect(result.canaryMemberId).toBe('member-0');expect(result.selection?.state==='selected'&&result.selection.settlement.fallbackReason).toBe(kind==='invalid'?'schema-invalid':'unsupported');expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();
  });
  it.each(['uncertain','transport','overage','wrong-identity'] as const)('blocks %s without retry, fallback or child authority and retains full known costs',async kind=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;
    const result=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{
      if(kind==='transport')throw new Error('Transport interrupted');
      if(kind==='overage')throw new GeneralImageModelTurnError('model-budget-exhausted',{...f.modelReceipt(request.selectionId,75),usage:{...f.modelReceipt(request.selectionId,75).usage,inputTokens:64001}});
      return{decision:kind==='uncertain'?{kind:'uncertain',chosenIndex:null,reason:'Sample is ambiguous'}:{kind:'chosen',chosenIndex:1,reason:'Visible variation'},receipt:f.modelReceipt(kind==='wrong-identity'?'wrong-selection':request.selectionId)};
    }},f.signal,async()=>true);
    expect(parseGeneralImageCollectionSelectionResult(result)).toEqual(result);expect(await verifyGeneralImageCollectionSelectionResult(f.selectionRequest,f.manifest,result)).toBe(true);
    expect(result.selection?.state==='blocked'&&result.selection.reservation.dispatch).toBe(kind==='uncertain'?'dispatched':'unknown');
    if(kind==='uncertain'){expect(result.selection?.state==='blocked'&&result.selection.reason).toBe('decision-uncertain');expect(f.events.find(event=>event.kind==='selection-settlement')).toMatchObject({conclusive:false,reason:'decision-uncertain',decisionDigest:expect.any(String),modelReceipt:expect.objectContaining({taskId:handle.selectionId})});}
    expect(result.selection?.state).toBe('blocked');expect(result.canaryMemberId).toBeNull();expect(result.authorizedMemberIds).toEqual([]);expect(result.retained.modelMicros).toBe(kind==='overage'?75:10);expect(f.broker.beginTrial(f.selectionRequest)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();expect(f.events.some(event=>event.kind==='selection-choice')).toBe(false);
  });
  it('drains an aborted selection outside the journal gate and preserves a stopped parent hold',async()=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;let entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;});let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
    const selecting=f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>{entered();await held;return{decision:{kind:'chosen',chosenIndex:1,reason:'Visible variation'},receipt:f.modelReceipt(request.selectionId)};}},f.signal,async()=>true);
    await started;const stopping=f.broker.stop(f.parent);expect(handle.signal.aborted).toBe(true);expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();release();await selecting;const stopped=await stopping;expect(stopped?.stopped).toBe(true);expect(stopped?.retained.modelMicros).toBe(10);expect(stopped?.selection?.state).toBe('blocked');
  });
  it.each(['pending','dispatched'] as const)('requires a new collection after %s interruption',async phase=>{
    const f=await sampleFixture();if(phase==='dispatched'){const handle=f.broker.beginTrial(f.selectionRequest)!;await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async()=>{throw new Error('Interrupted');}},f.signal,async()=>true);}await f.broker.stop(f.parent);
    const resumed=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());expect(await resumed.resume({...f.admission,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:f.receipt.ledgerRevision,memberIds:['member-0']},f.status,f.signal)).toBeNull();
  });
  it('keeps the chosen member and its original settlement identity immutable across renewed epochs',async()=>{
    const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;const selected=await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async request=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:f.modelReceipt(request.selectionId)})},f.signal,async()=>true);await f.broker.stop(f.parent);
    const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());const resumed=await replay.resume({...f.admission,ledgerId:selected.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:selected.ledgerRevision,memberIds:['member-2']},f.status,f.signal);
    expect(resumed?.canaryMemberId).toBe('member-2');expect(resumed?.selection).toEqual(selected.selection);expect(resumed?.executionEpoch).toBe(2);expect(resumed?.retained.modelMicros).toBe(10);expect(f.events.filter(event=>event.kind==='selection-start')).toHaveLength(1);
  });
});

it('never offers numeric repair to a rejected nonfirst sample canary',async()=>{
 const f=await sampleFixture(),handle=f.broker.beginTrial(f.selectionRequest)!;await f.broker.selectTrial(handle,f.selectionRequest,{selectRepresentative:async model=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible variation'},receipt:f.modelReceipt(model.selectionId)})},f.signal,async()=>true);
 const admitted=(await f.broker.admitItem(f.item(2),f.signal))!,child=admitted.child;expect(child.isCanary).toBe(true);expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.item(2).source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
 await f.broker.reviewed(child,{proposal:{kind:'critique',verdict:'revise',summary:'Tint needs revision',issues:['Tint is too strong'],metRequirementIds:[],unmetRequirementIds:['req-1']},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}});expect(child.repair).toBeNull();expect(child.terminal).toBe(true);expect(await f.broker.startRepair({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:child.binding,taskId:child.taskId,originalCandidateDigest:child.candidateDigest!,originalReviewReceiptId:child.reviewReceiptId!},f.signal)).toBeNull();expect(f.events.some(event=>event.kind==='repair-start')).toBe(false);
});

it('requires selection plus the complete canary hold before any sample parent is admitted',async()=>{
 const f=await sampleFixture(),before=f.events.length;
 const tooSmall={...f.manifest,collectionId:'sample-budget-too-small',budgets:{modelMicros:40,imageMicros:0,totalMicros:40}};
 expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:tooSmall,manifestDigest:await digestGeneralImageCollectionManifest(tooSmall)},f.status,f.signal)).toBeNull();expect(f.events).toHaveLength(before);
 const exact={...tooSmall,collectionId:'sample-budget-exact',budgets:{modelMicros:50,imageMicros:0,totalMicros:50}};
 expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:exact,manifestDigest:await digestGeneralImageCollectionManifest(exact)},f.status,f.signal)).not.toBeNull();
 expect(supportsGeneralImageCollectionSampleTrialBudget(exact,{modelMicros:1,imageMicros:0,totalMicros:1})).toBe(false);
 const {numericRepair:_numericRepair,...plain}=f.manifest;
 const {regionPreparation:_preparation,...unpreparedDefinition}=f.manifest.method.definition;
 const definition:GeneralImageMethodDefinition={...unpreparedDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Apply a tint'}]}};
 const imageService={provider:'gemini',model:'image-model',executionRevision:'gemini-png-v1',maxCostMicrosPerCall:30};
 const imageBase={...plain,method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService)};
 for(const [index,budgets] of [{modelMicros:49,imageMicros:30,totalMicros:80},{modelMicros:50,imageMicros:29,totalMicros:80},{modelMicros:50,imageMicros:30,totalMicros:79},{modelMicros:50,imageMicros:30,totalMicros:80}].entries()){
  const manifest={...imageBase,collectionId:`sample-image-budget-${index}`,budgets};const admitted=await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal);
  expect(admitted!==null).toBe(index===3);
 }
 expect(f.events.some(event=>event.kind==='selection-dispatch')).toBe(false);
});


async function referenceFixture(sample=false){
 const f=await fixture(3,false,sample,true),referencePolicy=f.manifest.sharedReference!;
 const referenceSetDigest=await digestGeneralImageCollectionReferenceSet(referencePolicy),registration={...f.parent,referencePolicy,referenceSetDigest,referencePngBase64:Buffer.from(f.referencePng!).toString('base64')};
 const register=async()=>{const handle=f.broker.beginReferenceRegistration(registration)!;expect(handle).not.toBeNull();return await f.broker.registerReference(handle,registration,f.signal);};
 return{...f,referencePolicy,referenceSetDigest,registration,register};
}
describe('one fixed registered collection reference',()=>{
 it('registers once on its original parent without child/task grants, journal bytes or spending',async()=>{
  const f=await referenceFixture(),count=f.events.length;expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
  const handle=f.broker.beginReferenceRegistration(f.registration)!;expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();const registration=await f.broker.registerReference(handle,f.registration,f.signal);expect(registration?.referenceSetDigest).toBe(f.referenceSetDigest);expect(f.events).toHaveLength(count);expect(f.capacity.size).toBe(0);expect(f.broker.snapshotReceipt(f.parent)?.retained.totalMicros).toBe(0);expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();
  const admitted=(await f.broker.admitItem(f.item(0),f.signal))!;expect(admitted.receipt.referenceSetDigest).toBe(f.referenceSetDigest);expect(admitted.child.binding.referenceSetDigest).toBe(f.referenceSetDigest);const assets=f.broker.childAssets(admitted.child)!;expect(assets.map(asset=>asset.id)).toEqual(['source','collection-reference']);expect(decodeGeneralImagePixels(assets[1]!)).toEqual(f.referenceRgba);
  expect(f.events[0]).toMatchObject({kind:'admission',referenceSetDigest:f.referenceSetDigest});expect(JSON.stringify(f.events)).not.toContain(f.registration.referencePngBase64);expect(JSON.stringify(f.events)).not.toContain('rgbaBase64');
 });
 it('refuses extra, omitted, substituted or reordered references and changed fixed program/bindings',async()=>{
  const f=await referenceFixture();await f.register();const{child}=(await f.broker.admitItem(f.item(0),f.signal))!,assets=f.broker.childAssets(child)!;
  const request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  for(const changed of [{...request,assets:[assets[0]!]},{...request,assets:[...assets,{...assets[1]!,id:'extra-reference'}]},{...request,assets:[assets[1]!,assets[0]!]},{...request,assets:[assets[0]!,{...assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]},{...request,program:'def edit(images, context): return {}'},{...request,collectionBinding:{...child.binding,referenceSetDigest:'f'.repeat(64)}},{...request,method:{...request.method,invocation:{...request.method.invocation,referenceBindings:[]}}}])expect(await f.broker.allowExperiment(child,changed)).toBe(false);
  expect(await f.broker.allowExperiment(child,request)).toBe(true);
 });
 it('requires reference evidence and reconstructs full and cropped critic previews from registered bytes',async()=>{
  const f=await referenceFixture();await f.register();const{child,receipt}=(await f.broker.admitItem(f.item(0),f.signal))!,assets=f.broker.childAssets(child)!;
  expect(await f.broker.allowExperiment(child,{version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets,collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}})).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const previews=[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],referencePreview=await createGeneralImagePreview(assets[1]!,'collection-reference','reference');
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...child.binding,candidatePixelDigest:child.candidateDigest!}};
  expect(await f.broker.criticRequest(child,request)).toBeNull();expect(await f.broker.criticRequest(child,{...request,assets:request.assets.slice(0,1),previews:[...previews,referencePreview]})).toBeNull();
  const bogus=await createGeneralImagePreview(encodeGeneralImagePixels(2,1,new Uint8Array(8))!,'collection-reference','reference');const checked=await f.broker.criticRequest(child,{...request,previews:[...previews,bogus,{...bogus,crop:{x:1,y:0,width:1,height:1,sourceWidth:2,sourceHeight:1}}]});expect(checked).not.toBeNull();expect(checked!.previews.find(preview=>preview.role==='reference'&&!preview.crop)?.dataUrl).toBe(referencePreview.dataUrl);expect(checked!.previews.find(preview=>preview.role==='reference'&&preview.crop)?.crop).toEqual({x:1,y:0,width:1,height:1,sourceWidth:2,sourceHeight:1});expect(checked!.previews.find(preview=>preview.role==='reference'&&preview.crop)?.dataUrl).toBe((await createGeneralImagePreviewCrop(assets[1]!,'collection-reference','reference',{x:1,y:0,width:1,height:1})).dataUrl);expect(checked!.previews.find(preview=>preview.role==='reference'&&!preview.crop)?.dataUrl).not.toBe(bogus.dataUrl);
 });
 it('settles a reference-attributed canary result and rejects a substituted reference-set identity',async()=>{
  const f=await referenceFixture();await f.register();const accepted=await acceptedCanary(f);expect(accepted.settled?.result?.referenceSetDigest).toBe(f.referenceSetDigest);expect(accepted.binding.referenceSetDigest).toBe(f.referenceSetDigest);
  expect(await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:accepted.binding,taskId:accepted.child.taskId,outcome:'ready',result:{...accepted.result,referenceSetDigest:'f'.repeat(64)},reason:null},f.signal)).toBeNull();
 });
 it('releases registration on Stop and requires exact registration in a new epoch without resetting holds or choosing another trial',async()=>{
  const f=await referenceFixture(true),policy=f.manifest.canaryPolicy;if(policy.kind!=='sample-trial')throw Error('sample');
  const selection={...f.parent,selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(policy),sheetDigest:policy.sheetDigest,sheetPngBase64:Buffer.from(f.sheetBytes!).toString('base64')},handle=f.broker.beginTrial(selection)!;await f.broker.selectTrial(handle,selection,{selectRepresentative:async request=>({decision:{kind:'chosen',chosenIndex:2,reason:'Visible sample variation'},receipt:{taskId:request.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}})},f.signal,async()=>true);
  await f.register();const selected=f.broker.snapshotReceipt(f.parent)!;await f.broker.stop(f.parent);const resumed=(await f.broker.resume({...f.admission,ledgerId:selected.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:selected.ledgerRevision,memberIds:['member-2']},f.status,f.signal))!;expect(resumed.canaryMemberId).toBe('member-2');expect(resumed.selection).toEqual(selected.selection);expect(resumed.retained).toEqual(selected.retained);
  const parent={...f.parent,admissionId:resumed.admissionId,executionEpoch:resumed.executionEpoch};expect(await f.broker.admitItem(f.item(2,parent),f.signal)).toBeNull();expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();const registration={...f.registration,...parent};const fresh=f.broker.beginReferenceRegistration(registration)!;expect(await f.broker.registerReference(fresh,registration,f.signal)).not.toBeNull();expect((await f.broker.admitItem(f.item(2,parent),f.signal))?.child.isCanary).toBe(true);expect(f.events.filter(event=>event.kind==='selection-start')).toHaveLength(1);
 });
 it('revokes queued and late registrations on Stop and does not restore registration on restart',async()=>{
  const f=await referenceFixture(),handle=f.broker.beginReferenceRegistration(f.registration)!;await f.broker.stop(f.parent);expect(handle.signal.aborted).toBe(true);expect(await f.broker.registerReference(handle,f.registration,f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
  const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity()),stopped=f.broker.snapshotReceipt(f.parent)!;const renewed=(await replay.resume({...f.admission,ledgerId:stopped.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:stopped.ledgerRevision,memberIds:['member-0']},f.status,f.signal))!;const parent={...f.parent,admissionId:renewed.admissionId,executionEpoch:renewed.executionEpoch};expect(await replay.admitItem(f.item(0,parent),f.signal)).toBeNull();
 });
});

it('refuses reference registration substitution and requires the dedicated current worker capability',async()=>{
 const f=await referenceFixture();expect(f.broker.beginReferenceRegistration({...f.registration,referenceSetDigest:'f'.repeat(64)})).toBeNull();expect(f.broker.beginReferenceRegistration({...f.registration,executionEpoch:2})).toBeNull();
 const manifest={...f.manifest,collectionId:'reference-capability-missing'},before=f.events.length;expect(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,collectionReference:undefined},f.signal)).toBeNull();expect(f.events).toHaveLength(before);
 const request={...f.registration,referencePngBase64:Buffer.from(encodeRgba8Png({width:2,height:1,data:new Uint8Array(8)})).toString('base64')},handle=f.broker.beginReferenceRegistration(request)!;expect(await f.broker.registerReference(handle,request,f.signal)).toBeNull();expect(f.broker.beginReferenceRegistration(f.registration)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
});
it.each(['stop','close'] as const)('drains an in-flight reference registration after %s without late pixel authority',async action=>{
 const f=await referenceFixture(),handle=f.broker.beginReferenceRegistration(f.registration)!;let entered!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const original=CollectionReferenceRegistry.prototype.register,spy=vi.spyOn(CollectionReferenceRegistry.prototype,'register').mockImplementation(async function(this:CollectionReferenceRegistry,request,signal){entered();await gate;return await original.call(this,request,signal);});
 try{const registering=f.broker.registerReference(handle,f.registration,f.signal);await started;let done=false;const stopping=(action==='stop'?f.broker.stop(f.parent):f.broker.close()).then(value=>{done=true;return value;});expect(handle.signal.aborted).toBe(true);await Promise.resolve();expect(done).toBe(false);release();expect(await registering).toBeNull();await stopping;expect(f.events.some(event=>event.kind==='attempt')).toBe(false);expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();}finally{release();spy.mockRestore();}
});


async function compactPreparedFixture(){
 const model={modelId:'sam3.1',checkpointSha256:'c'.repeat(64),executionRevision:'sam-text-region-preparation-v1'};
 const definition:GeneralImageMethodDefinition={schema:'general-image-method-v3',name:'Tint region',purpose:'Tint the subject',appliesWhen:'One subject',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}};
 const f=await fixture(3,false,false,false,definition),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,member=child.member;
 const request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};expect(f.broker.deriveExperiment(request)).toBeNull();
 const base={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,source:f.source,protectionMask:null,method:f.manifest.method,invocation:member.invocation,invocationDigest:member.invocationDigest,collectionBinding:child.binding};expect(f.broker.beginPreparation(child,base)).toBe(true);expect(f.broker.deriveExperiment(request)).toBeNull();
 const invocation={...member.invocation,targetRegionId:'compact-region'},sourceDigest=await digestGeneralImagePixels(f.source),resolvedInvocationDigest=await digestGeneralImageMethodInvocation(invocation),mask={id:'mask',name:'Task region',role:'mask' as const,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,255]))!};
 const region={id:'compact-region',taskId:child.taskId,intentEpoch:0,sourceAssetId:'source',sourceSha256:sourceDigest,maskSha256:'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',width:1,height:1,version:1,bounds:{x:0,y:0,width:1,height:1},coverage:1,parentIds:[],overlayPreviewId:null,provenance:'model' as const,modelId:model.modelId,checkpointSha256:model.checkpointSha256,score:0.9,scoreKind:'detector-confidence' as const,alpha8Base64:'/w=='};
 const registryId='compact-registry',preparation:GeneralImageMethodRegionPreparationResult={receipt:{schema:GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA,preparationId:'compact-prepared',taskId:child.taskId,intentEpoch:0,methodContentDigest:f.manifest.method.contentDigest,originalInvocationDigest:member.invocationDigest,resolvedInvocationDigest,sourceDigest,sourceSha256:sourceDigest,protectionDigest:null,effectiveMaskSha256:await digestGeneralImagePixels(mask),model,targetRegionId:region.id,completedOperations:1,proofRevision:GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION,logicalOperations:1,supportOrigin:'computed',originPreparationId:'compact-prepared',supportKey:await digestGeneralImageMethodRegionPreparationSupportKey(base,registryId),registryId},invocation,region,effectiveMask:mask};
 expect(f.broker.prepared(child,preparation)).toBe(true);return{...f,child,request,preparation};
}
describe('compact original collection Python derivation',()=>{
 it('derives the exact original DTO without consuming or changing ledger budgets',async()=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,before=f.broker.snapshotReceipt(f.parent),events=f.events.length,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};
  const derived=f.broker.deriveExperiment(request)!;expect(await f.broker.allowExperiment(child,{...derived,taskId:'wrong-task'})).toBe(false);expect(derived).toEqual({version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source],collectionBinding:child.binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}});expect(derived.assets[0]).not.toBe(child.source);expect(derived.method?.definition).not.toBe(child.session.manifest.method.definition);
  expect(f.broker.deriveExperiment(request)).toEqual(derived);expect(child.state).toBe('admitted');expect(child.executing).toBe(false);expect(f.events).toHaveLength(events);expect(f.broker.snapshotReceipt(f.parent)).toEqual(before);expect(f.broker.compactExecutionSchemas).toEqual(['general-image-method-v1','general-image-method-v3']);
 });
 it.each(['legacy-first','compact-first'] as const)('consumes the same original gate exactly once when routes race (%s)',async order=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,compact={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding},derived=f.broker.deriveExperiment(compact)!;const legacy={...derived,assets:[f.source]},inputs=order==='legacy-first'?[legacy,derived]:[derived,legacy];
  const retained=f.broker.snapshotReceipt(f.parent)?.retained;expect(await Promise.all(inputs.map(request=>f.broker.allowExperiment(child,request)))).toEqual([true,false]);expect(f.broker.deriveExperiment(compact)).toBeNull();expect(f.broker.snapshotReceipt(f.parent)?.retained).toEqual(retained);
 });
 it('rejects wrong task/binding, caller execution options, terminal, stopped and repair attempts',async()=>{
  const f=await fixture(),{child}=(await f.broker.admitItem(f.item(0),f.signal))!,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding};
  expect(f.broker.deriveExperiment({...request,taskId:'wrong-task'})).toBeNull();expect(f.broker.deriveExperiment({...request,collectionBinding:{...child.binding,executionEpoch:2}})).toBeNull();expect(f.broker.deriveExperiment({...request,collectionBinding:{...child.binding,referenceSetDigest:'f'.repeat(64)}})).toBeNull();
  const withPixels={...request,assets:[f.source]};expect(f.broker.deriveExperiment(withPixels)).toBeNull();const withMask={...request,targetRegionId:'caller-mask'};expect(f.broker.deriveExperiment(withMask)).toBeNull();
  f.broker.finish(child);expect(f.broker.deriveExperiment(request)).toBeNull();const other=await fixture(),admitted=(await other.broker.admitItem(other.item(0),other.signal))!;await other.broker.stop(other.parent);expect(other.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:admitted.child.taskId,collectionBinding:admitted.child.binding})).toBeNull();
  const repair=await negativeRepairFixture();expect(repair.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:repair.child.taskId,collectionBinding:repair.child.binding})).toBeNull();
 });
 it('derives the exact fixed registered reference and rejects substituted or revoked assets through the shared gate',async()=>{
  const f=await referenceFixture();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();await f.register();const{child}=(await f.broker.admitItem(f.item(0),f.signal))!,request={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding},derived=f.broker.deriveExperiment(request)!;expect(derived.assets).toEqual(f.broker.childAssets(child));expect(derived.collectionBinding?.referenceSetDigest).toBe(f.referenceSetDigest);
  expect(await f.broker.allowExperiment(child,{...derived,assets:[derived.assets[0]!]})).toBe(false);expect(await f.broker.allowExperiment(child,{...derived,assets:[derived.assets[0]!,{...derived.assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]})).toBe(false);await f.broker.stop(f.parent);expect(f.broker.deriveExperiment(request)).toBeNull();expect(await f.broker.allowExperiment(child,derived)).toBe(false);
 });
 it('retains the exact private resolved V3 receipt and target for the common mask-authorizing dispatcher',async()=>{
  const f=await compactPreparedFixture(),derived=f.broker.deriveExperiment(f.request)!;expect(derived.targetRegionId).toBe(f.preparation.receipt.targetRegionId);expect(derived.method?.preparation).toEqual(f.preparation.receipt);expect(derived.method?.invocation).toEqual(f.preparation.invocation);expect(derived.method?.invocationDigest).toBe(f.preparation.receipt.resolvedInvocationDigest);expect(derived.assets).toEqual([f.source]);expect(derived.assets.some(asset=>asset.role==='mask')).toBe(false);expect(f.child.preparation?.effectiveMask).toEqual(f.preparation.effectiveMask);
  expect(await f.broker.allowExperiment(f.child,{...derived,method:{...derived.method!,preparation:{...derived.method!.preparation!,preparationId:'caller-preparation'}}})).toBe(false);expect(await Promise.all([f.broker.allowExperiment(f.child,derived),f.broker.allowExperiment(f.child,derived)])).toEqual([true,false]);expect(await f.broker.candidate(f.child,encodeGeneralImagePixels(1,1,new Uint8Array([9,2,3,0]))!)).toBe(false);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
 });
});

it('keeps image-service methods outside compact original Python derivation',async()=>{
 const f=await fixture();const{regionPreparation:_preparation,...unpreparedDefinition}=f.manifest.method.definition;const definition:GeneralImageMethodDefinition={...unpreparedDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Apply a tint'}]}};
 const imageService={provider:'gemini',model:'image-model',executionRevision:'gemini-png-v1',maxCostMicrosPerCall:30},manifest={...f.manifest,collectionId:'image-compact-refused',method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService),budgets:{modelMicros:100000,imageMicros:30,totalMicros:100030}};
 const receipt=(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal))!,parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const{child}=(await f.broker.admitItem({...f.item(0,parent),taskId:'image-task',attemptId:'image-attempt'},f.signal))!;expect(f.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,collectionBinding:child.binding})).toBeNull();expect(child.state).toBe('admitted');
});


async function preparedReferenceFixture(){
 const model={modelId:'sam3.1',checkpointSha256:'c'.repeat(64),executionRevision:'sam-text-region-preparation-v1'},definition:GeneralImageMethodDefinition={schema:'general-image-method-v4',name:'Prepared reference',purpose:'Use the reference inside fresh source support',appliesWhen:'One source subject',excludes:'',guidance:'',parameters:[],referenceSlots:[{name:'logo',required:true}],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'chair'}],matches:'exactly-one',target:'inside'}};
 const f=await fixture(3,false,false,true,definition),policy=f.manifest.sharedReference!,referenceSetDigest=await digestGeneralImageCollectionReferenceSet(policy),registration={...f.parent,referencePolicy:policy,referenceSetDigest,referencePngBase64:Buffer.from(f.referencePng!).toString('base64')},handle=f.broker.beginReferenceRegistration(registration)!;expect(await f.broker.registerReference(handle,registration,f.signal)).not.toBeNull();
 const{child,receipt}=(await f.broker.admitItem(f.item(0),f.signal))!,member=child.member;
 const base={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,source:f.source,protectionMask:null,method:f.manifest.method,invocation:member.invocation,invocationDigest:member.invocationDigest,collectionBinding:child.binding,referencePreparation:{kind:'collection-reference' as const,referenceSetDigest}};
 expect(f.broker.beginPreparation(child,{...base,referencePreparation:undefined})).toBe(false);expect(f.broker.beginPreparation(child,{...base,referencePreparation:{kind:'collection-reference',referenceSetDigest:'f'.repeat(64)}})).toBe(false);expect(f.broker.beginPreparation(child,base)).toBe(true);
 const reference=f.broker.preparationReference(child,base)!;expect(reference.id).toBe('collection-reference');expect(base).not.toHaveProperty('reference');expect(base.referencePreparation).not.toHaveProperty('reference');
 const witness=(await createGeneralImageMethodReferenceWitnessFromCollection('logo',{assetId:policy.assetId,source:policy.source,canonicalPngDigest:policy.canonicalPngDigest,canonicalPngBytes:policy.canonicalPngBytes},reference))!,invocation={...member.invocation,targetRegionId:'v4-region'},sourceDigest=await digestGeneralImagePixels(f.source),mask={id:'mask',name:'Task region',role:'mask' as const,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,255]))!},registryId='v4-registry';
 const region={id:'v4-region',taskId:child.taskId,intentEpoch:0,sourceAssetId:'source',sourceSha256:sourceDigest,maskSha256:'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',width:1,height:1,version:1,bounds:{x:0,y:0,width:1,height:1},coverage:1,parentIds:[],overlayPreviewId:null,provenance:'model' as const,modelId:model.modelId,checkpointSha256:model.checkpointSha256,score:0.9,scoreKind:'detector-confidence' as const,alpha8Base64:'/w=='};
 const preparation:GeneralImageMethodRegionPreparationResult={receipt:{schema:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA,preparationId:'v4-prepared',taskId:child.taskId,intentEpoch:0,methodContentDigest:f.manifest.method.contentDigest,originalInvocationDigest:member.invocationDigest,resolvedInvocationDigest:await digestGeneralImageMethodInvocation(invocation),sourceDigest,sourceSha256:sourceDigest,protectionDigest:null,effectiveMaskSha256:await digestGeneralImagePixels(mask),model,targetRegionId:region.id,completedOperations:1,proofRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION,logicalOperations:1,supportOrigin:'computed',originPreparationId:'v4-prepared',supportKey:await digestGeneralImagePreparedReferenceSupportKey(base,registryId,witness,f.status.methodPreparedReference),registryId,referenceWitness:witness,referenceWitnessDigest:await digestGeneralImageMethodReferenceWitness(witness)},invocation,region,effectiveMask:mask};
 const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source,reference],collectionBinding:child.binding,targetRegionId:region.id,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation,invocationDigest:preparation.receipt.resolvedInvocationDigest,preparation:preparation.receipt}};
 return{...f,child,itemReceipt:receipt,base,preparation,execution,referenceSetDigest,witness};
}
describe('live collection prepared-reference boundary',()=>{
 it('requires exact dedicated V4 capability before parent work while stored metadata remains readable',async()=>{
  const f=await preparedReferenceFixture(),manifest={...f.manifest,collectionId:'v4-unsupported'},admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},events=f.events.length;
  expect(await f.broker.admit(admission,{...f.status,methodPreparedReference:undefined},f.signal)).toBeNull();expect(await f.broker.admit(admission,{...f.status,methodPreparedReference:{...f.status.methodPreparedReference!,ready:false}},f.signal)).toBeNull();expect(f.events).toHaveLength(events);expect(f.broker.compactExecutionSchemas).not.toContain('general-image-method-v4');expect(f.broker.deriveExperiment({version:GENERAL_IMAGE_PROTOCOL,taskId:f.child.taskId,collectionBinding:f.child.binding})).toBeNull();
 });
 it('binds fresh support to the current private reference witness and rejects altered bindings or reuse proof',async()=>{
  const f=await preparedReferenceFixture(),receipt=f.preparation.receipt;if(receipt.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)throw Error('reference proof');
  expect(f.broker.prepared(f.child,{...f.preparation,receipt:{...receipt,referenceWitness:{...receipt.referenceWitness,pixelDigest:'f'.repeat(64)}}})).toBe(false);expect(f.broker.prepared(f.child,{...f.preparation,invocation:{...f.preparation.invocation,referenceBindings:[]}})).toBe(false);expect(f.broker.prepared(f.child,{...f.preparation,receipt:{...receipt,completedOperations:0}})).toBe(false);expect(f.broker.prepared(f.child,f.preparation)).toBe(true);
  expect(await f.broker.allowExperiment(f.child,{...f.execution,targetRegionId:'caller-target'})).toBe(false);expect(await f.broker.allowExperiment(f.child,{...f.execution,assets:[f.source]})).toBe(false);expect(await f.broker.allowExperiment(f.child,{...f.execution,assets:[f.source,{...f.execution.assets[1]!,rgbaBase64:Buffer.from(new Uint8Array(8)).toString('base64')}]})).toBe(false);const approvals=await Promise.all([f.broker.allowExperiment(f.child,f.execution),f.broker.allowExperiment(f.child,f.execution)]);
  // Reference witness verification yields; exclusive approval does not promise which caller finishes first.
  expect(approvals.sort()).toEqual([false,true]);expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(false);expect(await f.broker.candidate(f.child,encodeGeneralImagePixels(1,1,new Uint8Array([9,2,3,0]))!)).toBe(false);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
 });
 it('requires reference evidence and supplies initial support evidence before settling both identities',async()=>{
  const f=await preparedReferenceFixture();expect(f.broker.prepared(f.child,f.preparation)).toBe(true);expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(true);expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
  const reference=f.execution.assets[1]!,previews=[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:f.child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:f.itemReceipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:f.execution.assets.map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...f.child.binding,candidatePixelDigest:f.child.candidateDigest!}};
  expect(await f.broker.criticRequest(f.child,request)).toBeNull();const checked=await f.broker.criticRequest(f.child,{...request,previews:[...previews,await createGeneralImagePreview(reference,'collection-reference','reference')]});expect(checked?.previews.some(preview=>preview.role==='reference')).toBe(true);expect(checked?.previews.some(preview=>preview.role==='region')).toBe(true);expect(checked?.regions?.[0]?.id).toBe(f.preparation.region.id);
  await f.broker.reserve(f.child,'model',20,f.signal);await f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'Reference follows source support',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:f.child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}});
  const identity={collectionId:f.child.binding.collectionId,memberId:f.child.member.memberId,attemptId:f.child.binding.attemptId,executionEpoch:f.child.binding.executionEpoch,manifestDigest:f.child.session.digest,sourceOriginalSha256:f.child.member.source.originalSha256,sourcePixelDigest:f.child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:f.child.member.invocationDigest,referenceSetDigest:f.referenceSetDigest,resolvedInvocationDigest:f.preparation.receipt.resolvedInvocationDigest,preparation:summarizeGeneralImageMethodRegionPreparation(f.preparation.receipt,f.status.methodPreparedReference),candidatePixelDigest:f.child.candidateDigest!,candidatePngDigest:f.child.candidatePngDigest!,visualRequirementsDigest:f.child.session.criteriaDigest,reviewReceiptId:f.child.reviewReceiptId!};
  expect(parseGeneralImageCollectionResultIdentity(identity)).toEqual(identity);expect(await verifyGeneralImageCollectionResultIdentity(identity,f.manifest)).toBe(true);const result=await f.broker.settleItem({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:f.child.binding,taskId:f.child.taskId,outcome:'ready',result:identity,reason:null},f.signal);expect(result?.result?.referenceSetDigest).toBe(f.referenceSetDigest);expect(result?.result?.preparation?.proofRevision).toBe(GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION);
 });
 it('revokes private reference preparation and execution on Stop',async()=>{
  const f=await preparedReferenceFixture();expect(f.broker.prepared(f.child,f.preparation)).toBe(true);await f.broker.stop(f.parent);expect(f.broker.preparationReference(f.child,f.base)).toBeNull();expect(await f.broker.allowExperiment(f.child,f.execution)).toBe(false);expect(f.broker.prepared(f.child,f.preparation)).toBe(false);
 });
});

it.each(['witness-digest','effective-mask'] as const)('independently rejects altered V4 %s before consuming original execution',async kind=>{
 const f=await preparedReferenceFixture(),receipt=f.preparation.receipt;if(receipt.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)throw Error('reference proof');
 const preparation=kind==='witness-digest'?{...f.preparation,receipt:{...receipt,referenceWitnessDigest:'f'.repeat(64)}}:{...f.preparation,effectiveMask:{...f.preparation.effectiveMask,...encodeGeneralImagePixels(1,1,new Uint8Array([0,0,0,0]))!}};
 expect(f.broker.prepared(f.child,preparation)).toBe(true);const execution={...f.execution,method:{...f.execution.method,preparation:preparation.receipt}};expect(await f.broker.allowExperiment(f.child,execution)).toBe(false);expect(f.child.executing).toBe(false);expect(f.child.state).toBe('prepared');
});

async function imageSpendFixture(){
 const f=await fixture();const {regionPreparation:omittedRegionPreparation,...baseDefinition}=f.manifest.method.definition;void omittedRegionPreparation;const definition:GeneralImageMethodDefinition={...baseDefinition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Tint'}]}};
 const imageService={provider:'openai',model:'image-model',executionRevision:'fixture',maxCostMicrosPerCall:30};
 const manifest={...f.manifest,collectionId:'actual-collection',method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService),budgets:{modelMicros:100000,imageMicros:100,totalMicros:100100}};
 const receipt=(await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal))!,parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const admitted=(await f.broker.admitItem({...f.item(0,parent),taskId:'actual-task',attemptId:'actual-attempt'},f.signal))!;
 const reservation=(await f.broker.reserve(admitted.child,'image',30,f.signal))!;
 return {...f,manifest,receipt,parent,admitted,reservation};
}

it.each([12,35])('settles collection image usage to %i and blocks the collection on a per-image overage',async actual=>{
 const f=await imageSpendFixture(),{admitted,reservation}=f;
 await f.broker.settleImage(reservation,{costStatus:'actual',reservedMicros:30,chargedMicros:actual,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.events).toContainEqual(expect.objectContaining({kind:'image-settlement',receipt:expect.objectContaining({chargedMicros:actual})}));
 if(actual>30){expect(admitted.child.session.blocked).toBe(true);expect(f.events).toContainEqual(expect.objectContaining({kind:'terminal',retainedImageMicros:actual}));}
 else expect(admitted.child.session.blocked).toBe(false);
});

it('keeps a per-image over-cap block across stop and broker restart below the total budget',async()=>{
 const f=await imageSpendFixture();
 await f.broker.settleImage(f.reservation,{chargedMicros:35,reservedMicros:30,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 await f.broker.stop(f.parent);
 const replay=new GeneralImageCollectionBroker(f.journal,new GeneralImageChildCapacity());
 expect(await replay.resume({version:GENERAL_IMAGE_PROTOCOL,manifest:f.manifest,manifestDigest:f.receipt.manifestDigest,ledgerId:f.receipt.ledgerId,expectedExecutionEpoch:1,expectedLedgerRevision:f.receipt.ledgerRevision,memberIds:['member-1']},{...f.status,imageService:f.manifest.imageService},f.signal)).toBeNull();
 expect(replay.ready).toBe(true);
});
it('falls back to conservative settlement on a mismatched reservation receipt and still blocks',async()=>{
 const f=await imageSpendFixture();
 await f.broker.settleImage(f.reservation,{chargedMicros:35,reservedMicros:29,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.admitted.child.session.blocked).toBe(true);
 expect(f.events.some(event=>event.kind==='image-settlement')).toBe(false);
 expect(f.events).toContainEqual(expect.objectContaining({kind:'terminal',retainedImageMicros:35}));
});
it.each([12,35])('ignores late refunds and records a late overage of %i after terminal without faulting the journal',async actual=>{
 const f=await imageSpendFixture();
 await f.broker.close();
 const before=f.events.length;
 await f.broker.settleImage(f.reservation,{chargedMicros:actual,reservedMicros:30,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 expect(f.events.slice(before).some(event=>event.kind==='image-settlement')).toBe(false);
 expect(f.events.slice(before).some(event=>event.kind==='image-overage')).toBe(actual>30);
 expect(f.broker.ready).toBe(true);
});
