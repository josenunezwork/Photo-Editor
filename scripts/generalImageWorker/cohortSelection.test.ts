import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImageCohortSelectionPolicy, digestGeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import type { GeneralImageCohortSelectionBackend, GeneralImageCohortSelectionDecision, GeneralImageCohortSelectionRequest, GeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageCohortBroker, type CohortJournalEvent } from './cohortBroker';
import { boundCohortSelectionModelResult, observedCohortSelectionCost } from './cohortSelection';

async function fixture(ceiling=10) {
  const events:CohortJournalEvent[]=[];
  const journal={status:'ready' as const,events:()=>events,record:async(event:CohortJournalEvent)=>{events.push(event);},close:async()=>{}};
  const broker=new GeneralImageCohortBroker(journal),signal=new AbortController().signal;
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint chairs',appliesWhen:'Chair photo',excludes:'',guidance:'private guidance',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'private program'}};
  const method={methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair' as const}};
  const invocation={parameters:[],referenceBindings:[]},invocationDigest=await digestGeneralImageMethodInvocation(invocation);
  const sources=[1,2].map(value=>({id:'source',name:'Private filename',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([value,10,20,255]))!}));
  const items=await Promise.all(sources.map(async(source,index)=>({itemId:`item-${index}`,sourcePixelDigest:await digestGeneralImagePixels(source),width:1,height:1,invocation:structuredClone(invocation),invocationDigest})));
  const png=encodeRgba8Png({width:1152,height:320,data:new Uint8Array(1152*320*4)}),sheetPngBase64=Buffer.from(png).toString('base64');
  const sheet:GeneralImageCohortSelectionSheet={version:'general-image-cohort-contact-sheet-v1',width:1152,height:320,pngSha256:await sha256Bytes(png),cells:items.map((item,index)=>({index,sourcePixelDigest:item.sourcePixelDigest,sourceWidth:1,sourceHeight:1,x:index*384,y:0,width:384,height:320}))};
  const policy={policyId:'a'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:ceiling},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  const canarySelectionPolicy={kind:'representative' as const,version:'general-image-cohort-selection-v1' as const,sheet,sheetDigest:await digestGeneralImageCohortSelectionSheet(sheet),routingPolicyId:policy.policyId,model:'routine',modelCeilingMicros:ceiling};
  const manifest={cohortId:'cohort-1',items,method,goal:'Tint the chair',visualRequirements:[{id:'req-1',text:'Tint chair'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:100,imageMicros:0,totalMicros:100},canarySelectionPolicy};
  const status:GeneralImageWorkerStatus={version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null,cohortSelection:{version:'general-image-cohort-selection-v1',ready:true}};
  const admission={version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCohortManifest(manifest)};
  const receipt=(await broker.admit(admission,status,signal))!;
  const request:GeneralImageCohortSelectionRequest={version:GENERAL_IMAGE_PROTOCOL,...receipt,selectionPolicyDigest:await digestGeneralImageCohortSelectionPolicy(canarySelectionPolicy),sheetDigest:canarySelectionPolicy.sheetDigest,sheetPngBase64};
  const item=(index:number)=>({version:GENERAL_IMAGE_PROTOCOL,...receipt,itemId:items[index]!.itemId,taskId:`task-${index}`,source:sources[index]!});
  const backend=(decision:GeneralImageCohortSelectionDecision|null={kind:'chosen',chosenIndex:1,reason:'Useful angle'})=>({selectRepresentative:vi.fn<GeneralImageCohortSelectionBackend['selectRepresentative']>(async input=>({decision,receipt:{taskId:input.selectionId,intentEpoch:0,policyId:policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}}))});
  return{events,journal,broker,signal,manifest,status,admission,request,item,backend,sources,policy};
}
describe('issued representative selection',()=>{
  it('reserves one parent call before dispatch and chooses the only admissible expert canary',async()=>{
    const f=await fixture();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
    const handle=f.broker.beginSelection(f.request)!;expect(handle).not.toBeNull();expect(f.broker.beginSelection(f.request)).toBeNull();
    const backend=f.backend();
    backend.selectRepresentative.mockImplementation(async input=>{expect(f.events.map(event=>event.kind)).toEqual(['admission','reserve','selection-start','dispatch']);expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();return{decision:{kind:'chosen',chosenIndex:1,reason:'Useful angle'},receipt:{taskId:input.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};});
    const selected=await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true);expect(selected.status).toBe('selected');
    expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
    const admitted=(await f.broker.admitItem(f.item(1),f.signal))!;expect(admitted.child.item.itemId).toBe('item-1');
    const candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([4,10,20,255]))!;expect(await f.broker.candidate(admitted.child,candidate)).toBe(true);
    const previews=[await createGeneralImagePreview(f.sources[1]!,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')];
    const critic:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task-1',intentEpoch:0,role:'critic',routingPolicyId:f.policy.policyId,routing:{route:'critic',reason:'critic'},maxModelCostMicros:100,planAllowed:false,goal:f.manifest.goal,assets:[{id:'source',name:'Private filename',role:'source',width:1,height:1}],journal:[],previews,feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:0,remainingInspections:0,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:f.manifest.visualRequirements,step:1,cohortBinding:{cohortId:'cohort-1',itemId:'item-1',candidatePixelDigest:await digestGeneralImagePixels(candidate)}};
    expect(await f.broker.criticRequest(admitted.child,critic)).toBeNull();expect(await f.broker.criticRequest(admitted.child,{...critic,routing:{route:'expert-critic',reason:'cohort-canary'}})).not.toBeNull();
    expect(backend.selectRepresentative).toHaveBeenCalledTimes(1);
    const outbound=JSON.stringify(backend.selectRepresentative.mock.calls[0]?.[0]);for(const secret of ['private program','private guidance','Private filename',f.manifest.items[0]!.sourcePixelDigest]) expect(outbound).not.toContain(secret);
    expect(f.events.filter(event=>event.kind==='settle')).toEqual([expect.objectContaining({actualMicros:10})]);
  });
  it('keeps child admission closed until the selected outcome is durably acknowledged',async()=>{
    const f=await fixture(),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
    let entered!:()=>void,release!:()=>void;const writing=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
    const record=f.journal.record;f.journal.record=async event=>{if(event.kind==='selection-outcome' && event.status==='selected'){entered();await gate;}await record(event);};
    const selecting=f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true);await writing;
    expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();release();expect((await selecting).status).toBe('selected');
    expect(await f.broker.admitItem(f.item(1),f.signal)).not.toBeNull();
  });
  it('blocks a changed routing policy before any provider dispatch',async()=>{
    const f=await fixture(),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
    expect(await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>false)).toMatchObject({status:'blocked',reason:'policy-changed',dispatch:'not-dispatched',reservation:{reservedMicros:0,retainedMicros:0}});
    expect(backend.selectRepresentative).not.toHaveBeenCalled();expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();
  });
  it('retains known overage from a returned receipt or a typed provider failure',async()=>{
    for(const mode of ['returned','error'] as const) {
      const f=await fixture(50),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
      backend.selectRepresentative.mockImplementation(async input=>{
        const receipt={taskId:input.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:'routine',reservedMicros:50,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};
        if(mode==='error') throw new GeneralImageModelTurnError('invalid-json',receipt);
        return{decision:{kind:'chosen',chosenIndex:1,reason:'Angle'},receipt};
      });
      expect(await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true)).toMatchObject({status:'blocked',reason:'accounting-uncertain',reservation:{reservedMicros:50,retainedMicros:75}});
      expect(handle.parent.modelUsed).toBe(75);expect(f.events.filter(event=>event.kind==='settle')).toEqual([expect.objectContaining({actualMicros:75})]);
      expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
    }
  });
  it.each(['input','output'] as const)('retains full %s-token overage for returned and typed error selection receipts while blocking all children',async limit=>{
    for(const mode of ['returned','error'] as const){
      const f=await fixture(50),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
      backend.selectRepresentative.mockImplementation(async input=>{const receipt={taskId:input.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine' as const,model:'routine',reservedMicros:50,usage:{inputTokens:limit==='input'?64001:10,outputTokens:limit==='output'?8193:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};const raw={decision:{kind:'chosen' as const,chosenIndex:1,reason:'Angle'},receipt};expect(boundCohortSelectionModelResult(raw,f.manifest,input.selectionId)).toBeNull();expect(observedCohortSelectionCost(receipt,f.manifest,input.selectionId)).toBe(75);expect(observedCohortSelectionCost({...receipt,taskId:'foreign'},f.manifest,input.selectionId)).toBeNull();if(mode==='error')throw new GeneralImageModelTurnError('provider-refused',receipt);return raw;});
      expect(await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true)).toMatchObject({status:'blocked',reason:'accounting-uncertain',reservation:{reservedMicros:50,retainedMicros:75}});expect(handle.parent.modelUsed).toBe(75);expect(f.events.filter(event=>event.kind==='settle')).toEqual([expect.objectContaining({actualMicros:75})]);expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();expect(f.broker.beginSelection(f.request)).toBeNull();
    }
  });
  it('permits a labelled first-photo fallback only after valid settled accounting',async()=>{
    for(const decision of [null,{kind:'unsupported' as const,chosenIndex:null,reason:'Cannot judge'},{kind:'uncertain' as const,chosenIndex:null,reason:'Ambiguous preview'}]) {
      const f=await fixture(),backend=f.backend(decision),handle=f.broker.beginSelection(f.request)!;
      const selected=await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true);
      expect(selected).toMatchObject({status:'selected',receipt:{chosenIndex:0,chosenItemId:'item-0',selectionKind:'first-photo-fallback',retainedMicros:10}});
      expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(0),f.signal)).not.toBeNull();
    }
  });
  it('blocks children for unknown accounting or transport failures and never retries or refunds',async()=>{
    for(const mode of ['accounting','transport'] as const) {
      const f=await fixture(),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
      if(mode==='transport') backend.selectRepresentative.mockRejectedValue(new Error('private provider text'));
      else backend.selectRepresentative.mockImplementation(async input=>({decision:{kind:'chosen',chosenIndex:1,reason:'Angle'},receipt:{taskId:input.selectionId,intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:null}}));
      expect(await f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true)).toMatchObject({status:'blocked',dispatch:'unknown',reservation:{retainedMicros:10}});
      expect(await f.broker.admitItem(f.item(0),f.signal)).toBeNull();expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();expect(f.broker.beginSelection(f.request)).toBeNull();
      expect(f.events.filter(event=>event.kind==='settle')).toEqual([expect.objectContaining({actualMicros:10})]);
    }
  });
  it('aborts in-flight selection synchronously on parent Stop and keeps its full hold',async()=>{
    const f=await fixture(),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;let entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;});
    backend.selectRepresentative.mockImplementation(async(_input,signal)=>new Promise((_resolve,reject)=>{entered();signal.addEventListener('abort',()=>reject(new Error('stopped')),{once:true});}));
    const selecting=f.broker.selectRepresentative(handle,f.request,backend,f.signal,async()=>true);await started;
    const stopped=f.broker.stop(f.request);expect(handle.signal.aborted).toBe(true);await stopped;
    expect(await selecting).toMatchObject({status:'blocked',reason:'stopped',reservation:{retainedMicros:10}});expect(await f.broker.admitItem(f.item(1),f.signal)).toBeNull();
  });
  it('rejects sheet substitution before provider dispatch and rejects JSON handles',async()=>{
    const f=await fixture(),backend=f.backend(),handle=f.broker.beginSelection(f.request)!;
    await expect(f.broker.selectRepresentative(JSON.parse(JSON.stringify(handle)),f.request,backend,f.signal,async()=>true)).rejects.toThrow();
    expect(await f.broker.selectRepresentative(handle,{...f.request,sheetPngBase64:f.request.sheetPngBase64.replace(/A/,'B')},backend,f.signal,async()=>true)).toMatchObject({status:'blocked',dispatch:'not-dispatched',reservation:{retainedMicros:0}});
    expect(backend.selectRepresentative).not.toHaveBeenCalled();
  });
  it('rejects foreign provider receipt identities even when decision syntax is valid',async()=>{
    const f=await fixture();const raw={decision:{kind:'chosen',chosenIndex:1,reason:'Angle'},receipt:{taskId:'other',intentEpoch:0,policyId:f.policy.policyId,route:'routine',model:'routine',reservedMicros:10,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};
    expect(boundCohortSelectionModelResult(raw,f.manifest,'selection-id')).toBeNull();
  });
});
