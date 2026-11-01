import { supportsGeneralImageCollectionSampleTrialBudget } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { digestGeneralImageCollectionSelectionPolicy, parseGeneralImageCollectionSelectionResult, verifyGeneralImageCollectionSelectionResult } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { summarizeGeneralImageCollectionRepairVariant } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionReviewReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest, GeneralImageCollectionParentRequest, GeneralImageCollectionExecutionBinding } from '@/lib/automation/generalImage/collection/collectionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { CollectionJournal, CollectionJournalEvent } from './collectionJournal';
import { GeneralImageChildCapacity } from './childCapacity';
import { GeneralImageCollectionBroker } from './collectionBroker';

async function fixture(count=3,numericRepair=false,sample=false) {
  const events:CollectionJournalEvent[]=[],reserveCapacity=vi.fn(async()=>{});
  const journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity,record:async event=>{events.push(event);},close:async()=>{}};
  const capacity=new GeneralImageChildCapacity(),broker=new GeneralImageCollectionBroker(journal,capacity),signal=new AbortController().signal;
  const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([1,2,3,255]))!},candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([9,2,3,255]))!;
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:numericRepair?[{name:'amount',type:'number',min:0,max:1,default:0.5}]:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
  const invocation={parameters:numericRepair?[{name:'amount',value:0.5}]:[],referenceBindings:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation),pixelDigest=await digestGeneralImagePixels(source);
  const sources=Array.from({length:count},(_value,index)=>sample?{...source,...encodeGeneralImagePixels(1,1,Uint8Array.from([index+1,2,3,255]))!}:source);
  const sourceDigests=await Promise.all(sources.map(item=>digestGeneralImagePixels(item)));
  const members=Array.from({length:count},(_value,index)=>({memberId:`member-${index}`,index,kind:'image' as const,source:{originalSha256:(index+1).toString(16).padStart(64,'0'),sourcePixelDigest:sample?sourceDigests[index]!:pixelDigest,width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocation,invocationDigest,...(index&&!sample?{duplicateOfMemberId:'member-0'}:{})}));
  const policy={policyId:'a'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  let manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-1',members,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:100000,imageMicros:0,totalMicros:100000},canaryPolicy:{kind:'first-eligible'},...(numericRepair?{numericRepair:{version:'general-image-collection-numeric-repair-v1' as const,numericParameters:['amount']}}:{})};
  const sheetBytes=sample?encodeRgba8Png({width:1152,height:320,data:new Uint8Array(1152*320*4)}):null;
  if(sample){const sheet={version:'general-image-cohort-contact-sheet-v1' as const,width:1152,height:320,pngSha256:await sha256Bytes(sheetBytes!),cells:members.map((member,index)=>({index,sourcePixelDigest:member.source.sourcePixelDigest,sourceWidth:1,sourceHeight:1,x:index*384,y:0,width:384,height:320}))};manifest={...manifest,canaryPolicy:{kind:'sample-trial',version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,recipeVersion:GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE,memberIds:members.map(member=>member.memberId),sheet,sheetDigest:await digestGeneralImageCohortSelectionSheet(sheet),routingPolicyId:policy.policyId,model:policy.routine.model,modelCeilingMicros:10}};}
  const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
  const status:GeneralImageWorkerStatus={version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null,...(sample?{collectionSelection:{version:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,ready:true}}:{})};
  const receipt=(await broker.admit(admission,status,signal))!;
  const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
  const item=(index:number,grant=parent)=>({...grant,memberId:members[index]!.memberId,attemptId:`attempt-${index}`,taskId:`task-${index}`,source:sources[index]!,sourceIdentity:members[index]!.source,deadlineAt:Date.now()+599000});
  return{events,journal,reserveCapacity,capacity,broker,signal,source,candidate,manifest,status,admission,receipt,parent,item,policy,sheetBytes};
}
async function acceptedCanary(f:Awaited<ReturnType<typeof fixture>>,index=0) {
  const source=f.item(index).source;
  const admitted=(await f.broker.admitItem(f.item(index),f.signal))!,child=admitted.child;
  const binding:GeneralImageCollectionExecutionBinding={collectionId:child.binding.collectionId,manifestDigest:child.binding.manifestDigest,admissionId:child.binding.admissionId,executionEpoch:child.binding.executionEpoch,memberId:child.binding.memberId,attemptId:child.binding.attemptId};
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[source],collectionBinding:binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  expect(await f.broker.allowExperiment(child,execution)).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:admitted.receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:[{id:'source',name:'Source',role:'source',width:1,height:1}],journal:[],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(f.candidate)}};
  expect(await f.broker.criticRequest(child,request)).not.toBeNull();
  const reservation=(await f.broker.reserve(child,'model',20,f.signal))!;
  const turn:GeneralImageModelTurnResult={proposal:{kind:'critique',verdict:'accept',summary:'Visible tint',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:child.taskId,intentEpoch:0,policyId:f.policy.policyId,route:'expert-critic',model:'expert',reservedMicros:20,usage:null}};
  await f.broker.settle(reservation,20);await f.broker.reviewed(child,turn);
  const candidatePixelDigest=await digestGeneralImagePixels(f.candidate),reviewReceiptId=await digestGeneralImageCollectionReviewReceipt(turn,{sourcePixelDigest:child.member.source.sourcePixelDigest,candidatePixelDigest,visualRequirementsDigest:child.session.criteriaDigest});
  const result={collectionId:binding.collectionId,memberId:binding.memberId,attemptId:binding.attemptId,executionEpoch:binding.executionEpoch,manifestDigest:binding.manifestDigest,sourceOriginalSha256:child.member.source.originalSha256,sourcePixelDigest:child.member.source.sourcePixelDigest,methodContentDigest:f.manifest.method.contentDigest,invocationDigest:child.member.invocationDigest,candidatePixelDigest,candidatePngDigest:await sha256Bytes(encodeRgba8Png({width:1,height:1,data:decodeGeneralImagePixels(f.candidate)!})),visualRequirementsDigest:child.session.criteriaDigest,reviewReceiptId};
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
  it('shares the two-child capacity across brokers without expanding a parent budget',async()=>{
    const f=await fixture(),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
    const external=f.capacity.acquire('cohort-task')!;expect((await f.broker.admitItem(f.item(1),f.signal))?.child).toBeDefined();expect(await f.broker.admitItem(f.item(2),f.signal)).toBeNull();external();expect(await f.broker.admitItem(f.item(2),f.signal)).not.toBeNull();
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
 const definition:GeneralImageMethodDefinition={...f.manifest.method.definition,schema:'general-image-method-v2',artifact:{kind:'image-service',target:'task-allowed-area',promptParts:[{kind:'literal',text:'Apply a tint'}]}};
 const imageService={provider:'gemini',model:'image-model',executionRevision:'gemini-png-v1',maxCostMicrosPerCall:30};
 const imageBase={...plain,method:{...f.manifest.method,definition,contentDigest:await digestGeneralImageMethodDefinition(definition)},shareImageService:true,imageService,serviceContextDigest:await digestGeneralImageImageServiceContext(imageService)};
 for(const [index,budgets] of [{modelMicros:49,imageMicros:30,totalMicros:80},{modelMicros:50,imageMicros:29,totalMicros:80},{modelMicros:50,imageMicros:30,totalMicros:79},{modelMicros:50,imageMicros:30,totalMicros:80}].entries()){
  const manifest={...imageBase,collectionId:`sample-image-budget-${index}`,budgets};const admitted=await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)},{...f.status,imageService},f.signal);
  expect(admitted!==null).toBe(index===3);
 }
 expect(f.events.some(event=>event.kind==='selection-dispatch')).toBe(false);
});
