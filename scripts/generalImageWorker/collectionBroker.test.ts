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

async function fixture(count=3,numericRepair=false) {
  const events:CollectionJournalEvent[]=[],reserveCapacity=vi.fn(async()=>{});
  const journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity,record:async event=>{events.push(event);},close:async()=>{}};
  const capacity=new GeneralImageChildCapacity(),broker=new GeneralImageCollectionBroker(journal,capacity),signal=new AbortController().signal;
  const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([1,2,3,255]))!},candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([9,2,3,255]))!;
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint photo',appliesWhen:'Photo',excludes:'',guidance:'',parameters:numericRepair?[{name:'amount',type:'number',min:0,max:1,default:0.5}]:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}};
  const invocation={parameters:numericRepair?[{name:'amount',value:0.5}]:[],referenceBindings:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation),pixelDigest=await digestGeneralImagePixels(source);
  const members=Array.from({length:count},(_value,index)=>({memberId:`member-${index}`,index,kind:'image' as const,source:{originalSha256:(index+1).toString(16).padStart(64,'0'),sourcePixelDigest:pixelDigest,width:1,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const},invocation,invocationDigest,...(index?{duplicateOfMemberId:'member-0'}:{})}));
  const policy={policyId:'a'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-1',members,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},goal:'Tint photo',visualRequirements:[{id:'req-1',text:'Visible tint'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:100000,imageMicros:0,totalMicros:100000},canaryPolicy:{kind:'first-eligible'},...(numericRepair?{numericRepair:{version:'general-image-collection-numeric-repair-v1' as const,numericParameters:['amount']}}:{})};
  const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)};
  const status:GeneralImageWorkerStatus={version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null};
  const receipt=(await broker.admit(admission,status,signal))!;
  const parent:GeneralImageCollectionParentRequest={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
  const item=(index:number,grant=parent)=>({...grant,memberId:members[index]!.memberId,attemptId:`attempt-${index}`,taskId:`task-${index}`,source,sourceIdentity:members[index]!.source,deadlineAt:Date.now()+599000});
  return{events,journal,reserveCapacity,capacity,broker,signal,source,candidate,manifest,status,admission,receipt,parent,item,policy};
}
async function acceptedCanary(f:Awaited<ReturnType<typeof fixture>>) {
  const admitted=(await f.broker.admitItem(f.item(0),f.signal))!,child=admitted.child;
  const binding:GeneralImageCollectionExecutionBinding={collectionId:child.binding.collectionId,manifestDigest:child.binding.manifestDigest,admissionId:child.binding.admissionId,executionEpoch:child.binding.executionEpoch,memberId:child.binding.memberId,attemptId:child.binding.attemptId};
  const execution={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,program:'def edit(images, context): pass',assets:[f.source],collectionBinding:binding,method:{definition:f.manifest.method.definition,contentDigest:f.manifest.method.contentDigest,invocation:child.member.invocation,invocationDigest:child.member.invocationDigest}};
  expect(await f.broker.allowExperiment(child,execution)).toBe(true);expect(await f.broker.candidate(child,f.candidate)).toBe(true);
  const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:child.taskId,intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'expert-critic',reason:'collection-canary'},maxModelCostMicros:admitted.receipt.budgets.modelMicros,planAllowed:false,goal:f.manifest.goal,assets:[{id:'source',name:'Source',role:'source',width:1,height:1}],journal:[],previews:[await createGeneralImagePreview(f.source,'source','source'),await createGeneralImagePreview(f.candidate,'candidate','candidate')],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(f.candidate)}};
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

async function negativeRepairFixture(){
 const f=await fixture(3,true),canary=await acceptedCanary(f);await f.broker.continue(canary.continueInput,f.signal);await f.broker.retire({version:GENERAL_IMAGE_PROTOCOL,collectionBinding:canary.binding,taskId:canary.child.taskId},f.signal);
 const admitted=(await f.broker.admitItem(f.item(1),f.signal))!,child=admitted.child;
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
 it('durably records rejection and privately consumes one variant under unchanged identity and deadline',async()=>{
  const f=await negativeRepairFixture(),deadline=f.child.deadlineAt;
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
