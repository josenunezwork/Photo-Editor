import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION } from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import { SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import { GeneralImageMethodRegionPreparations, type MethodRegionPreparationHost } from './methodRegionPreparation';
import { prepareGeneralImageMethodRegion, verifyGeneralImageMethodPreparation } from '@/automationRuntime/generalImage/generalImageMethodPreparation';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function fixture(counts: readonly number[] = [2,2,2], outside = true) {
  const rgba = Uint8Array.from([10,20,30,255,40,50,60,255,70,80,90,255,1,2,3,0]);
  const source = { id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(4,1,rgba)! };
  const protectionMask = { id:'mask',name:'Permission',role:'mask' as const,...encodeGeneralImagePixels(4,1,Uint8Array.from([0,0,0,255,0,0,0,255,0,0,0,255,0,0,0,0]))! };
  const model = { modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:'sam-text-region-preparation-v1' };
  const definition: GeneralImageMethodDefinition = { schema:'general-image-method-v5',name:'Complete support',purpose:'Preserve named parts',appliesWhen:'Named source parts',excludes:'',guidance:'',parameters:[{name:'amount',type:'number',min:0,max:10,default:1},{name:'subject',type:'text',maxLength:30,default:'chairs'}],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-support-set',model,groups:counts.map((_count,index)=>({name:`group${index}`,queryParts:index===0?[{kind:'parameter' as const,name:'subject'}]:[{kind:'literal' as const,text:`part${index}`}],matches:'all-complete' as const})),target:outside?'outside':'inside'} };
  const invocation = { parameters:[{name:'amount',value:1},{name:'subject',value:'chairs'}],referenceBindings:[] };
  const request: GeneralImageMethodRegionPreparationRequest = { version:'general-image-v13',taskId:'task',intentEpoch:0,source,protectionMask,method:{methodId:'method',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'test',route:'repair'}},invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation) };
  const capability = { version:GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA,executionRevision:GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION,ready:true,models:[model] };
  const registry = new GeneralImageTaskRegionRegistry('task',[source,protectionMask]); registry.useIntentEpoch(0);
  const preparations = new GeneralImageMethodRegionPreparations('task'); preparations.useIntentEpoch(0);
  const controller = new AbortController(); let current=true, consumed=0, held=0, segmentIndex=0;
  const dispatched = vi.fn<(operation:GeneralImageRegionOperation)=>void>();
  const admitted = vi.spyOn(registry,'admitNative');
  const reserve = vi.fn<NonNullable<MethodRegionPreparationHost['reserveSupportSetOperations']>>(count=>{
    if (consumed+held+count>8 || controller.signal.aborted || !current) return null;
    held+=count; let remaining=count, released=false;
    return {
      async dispatch(operation,maximum,capacity) {
        if (released || remaining<1 || controller.signal.aborted || !current) return null;
        remaining--; held--; consumed++; dispatched(operation);
        if (operation.kind==='derive') return { regions:[registry.derive(operation,capacity)],outcome:{kind:'derived',matchedCount:1,returnedCount:1,hasMore:false} };
        const count=counts[segmentIndex++%counts.length]!;
        const resources:GeneralImageRegionResource[]=Array.from({length:count},(_unused,index)=>{
          const alpha=Uint8Array.from(index%2===0?[255,0,0,0]:[0,255,0,0]);
          return {id:`native_${consumed}_${index}`,taskId:'task',intentEpoch:0,sourceAssetId:'source',sourceSha256:hash(rgba),maskSha256:hash(alpha),width:4,height:1,version:1,bounds:{x:0,y:0,width:1,height:1},coverage:0.25,parentIds:[],overlayPreviewId:null,provenance:'model',modelId:model.modelId,checkpointSha256:model.checkpointSha256,score:0.9,scoreKind:'detector-confidence',alpha8Base64:Buffer.from(alpha).toString('base64')};
        });
        if (count>(maximum??4)) return null;
        if (count===0) return {regions:[],outcome:{kind:'instances',matchedCount:0,returnedCount:0,hasMore:false}};
        return {regions:registry.admitNative(resources,capacity,maximum),outcome:{kind:'instances',matchedCount:count,returnedCount:count,hasMore:false}};
      },
      release() { if (!released) { held-=remaining; remaining=0; released=true; } },
    };
  });
  const host:MethodRegionPreparationHost={registry,signal:controller.signal,current:()=>current,capability:async()=>({version:'general-image-method-region-preparation-v2',executionRevision:'sam-text-region-preparation-v2',ready:true,models:[model]}),supportSetCapability:async()=>capability,reserveSupportSetOperations:reserve,region:async()=>{throw new Error('V5 must use its held operation lane.');},finalizeRegion:async regionId=>{const ref=registry.reference(regionId),raw=registry.getRawMask(regionId);return ref&&raw?{...ref,alpha8Base64:Buffer.from(raw).toString('base64')}:null;}};
  const variation=async(amount:number,subject='chairs')=>{const invocation={parameters:[{name:'amount',value:amount},{name:'subject',value:subject}],referenceBindings:[]};return{...request,invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)};};
  return { request,capability,registry,preparations,host,controller,reserve,dispatched,admitted,variation,consumed:()=>consumed,held:()=>held,setCurrent:(value:boolean)=>{current=value;} };
}
function method(f:Awaited<ReturnType<typeof fixture>>, result:NonNullable<Awaited<ReturnType<GeneralImageMethodRegionPreparations['prepare']>>>):GeneralImageMethodExecution {
  return {definition:f.request.method.definition,contentDigest:f.request.method.contentDigest,invocation:result.invocation,invocationDigest:result.receipt.resolvedInvocationDigest,preparation:result.receipt};
}

describe('bounded V5 source support sets',()=>{
  it('computes 2+2+2 outside in eight operations and eleven regions with original permission intersection',async()=>{
    const f=await fixture(); const result=(await f.preparations.prepare(f.request,f.host))!;
    expect(result).not.toBeNull(); expect(result.receipt).toMatchObject({proofRevision:'sam-support-set-v1',completedOperations:8,chargedRegionOperations:8,logicalOperations:8,logicalRegions:11,registeredRegions:11});
    expect(f.reserve).toHaveBeenCalledExactlyOnceWith(8); expect(f.consumed()).toBe(8); expect(f.held()).toBe(0);
    expect(f.registry.capacity()).toMatchObject({regions:11,reservedRegions:0});
    expect(Buffer.from(result.effectiveMask.rgbaBase64,'base64')).toEqual(Buffer.from([0,0,0,0,0,0,0,0,0,0,0,255,0,0,0,0]));
    expect(f.preparations.authorize(method(f,result),0,f.registry)).toBe(true); expect(f.preparations.authorize(method(f,result),0,f.registry)).toBe(false);
  });
  it('accepts legal 4+1+1 without replacing the four-instance per-query ceiling',async()=>{
    const f=await fixture([4,1,1]); const result=(await f.preparations.prepare(f.request,f.host))!;
    expect(result.receipt).toMatchObject({completedOperations:6,logicalRegions:9,registeredRegions:9});
    expect(f.admitted.mock.calls.map(([resources])=>resources.length)).toEqual([4,1,1]); expect(f.held()).toBe(0);
  });
  it('issues a fresh one-use memo receipt after all eight native operations are spent without reserving or allocating again',async()=>{
    const f=await fixture(); const first=(await f.preparations.prepare(f.request,f.host))!;
    const next=await f.variation(2); const second=(await f.preparations.prepare(next,f.host))!;
    expect(second).not.toBeNull(); expect(second.receipt).toMatchObject({supportOrigin:'same-task-reuse',originPreparationId:first.receipt.preparationId,completedOperations:0,chargedRegionOperations:0,registeredRegions:0,logicalOperations:8,logicalRegions:11});
    expect(second.receipt.preparationId).not.toBe(first.receipt.preparationId); expect(second.region.id).toBe(first.region.id);
    expect(f.reserve).toHaveBeenCalledTimes(1); expect(f.dispatched).toHaveBeenCalledTimes(8); expect(f.registry.capacity().regions).toBe(11); expect(f.consumed()).toBe(8);
    expect(f.preparations.authorize(method(f,second),0,f.registry)).toBe(true); expect(f.preparations.authorize(method(f,second),0,f.registry)).toBe(false);
    expect(await f.preparations.prepare(next,f.host)).toBeNull();
  });
  it('rejects dispatched cumulative overflow before native registration and releases only unused capacity',async()=>{
    const f=await fixture([2,3,4]);
    expect(await f.preparations.prepare(f.request,f.host)).toBeNull();
    expect(f.consumed()).toBe(5); expect(f.admitted.mock.calls.map(([resources])=>resources.length)).toEqual([2,3]);
    expect(f.registry.capacity()).toMatchObject({regions:7,reservedRegions:0}); expect(f.held()).toBe(0);
  });
  it('refuses a hopeless remaining group before dispatch after 2+4 consumes the six-instance allowance',async()=>{
    const f=await fixture([2,4,4]); expect(await f.preparations.prepare(f.request,f.host)).toBeNull();
    expect(f.consumed()).toBe(4); expect(f.admitted.mock.calls.map(([resources])=>resources.length)).toEqual([2,4]); expect(f.held()).toBe(0);
  });
  it('preflights prior task records before inference and refuses changed support queries when no fresh operations remain',async()=>{
    const f=await fixture(); const hold=f.registry.reserveCapacity(2)!;
    expect(await f.preparations.prepare(f.request,f.host)).toBeNull(); expect(f.dispatched).not.toHaveBeenCalled(); expect(f.reserve).not.toHaveBeenCalled(); f.registry.releaseCapacity(hold);
    const other=await fixture(); await other.preparations.prepare(other.request,other.host);
    expect(await other.preparations.prepare(await other.variation(2,'different objects'),other.host)).toBeNull(); expect(other.consumed()).toBe(8);
  });
  it('rejects zero, ambiguous and truncated required groups without issuing a partial support set',async()=>{
    const empty=await fixture([0,1,1]); expect(await empty.preparations.prepare(empty.request,empty.host)).toBeNull(); expect(empty.consumed()).toBe(1); expect(empty.registry.capacity().regions).toBe(0);
    const ambiguous=await fixture(); const definition=ambiguous.request.method.definition;
    if(definition.schema!=='general-image-method-v5')throw new Error('Expected V5.');
    const exact={...definition,regionPreparation:{...definition.regionPreparation,groups:definition.regionPreparation.groups.map(group=>({...group,matches:'exactly-one' as const}))}};
    const request={...ambiguous.request,method:{...ambiguous.request.method,definition:exact,contentDigest:await digestGeneralImageMethodDefinition(exact)}};
    expect(await ambiguous.preparations.prepare(request,ambiguous.host)).toBeNull(); expect(ambiguous.consumed()).toBe(1); expect(ambiguous.admitted).not.toHaveBeenCalled();
    const truncated=await fixture(); const original=truncated.host.reserveSupportSetOperations!;
    truncated.host.reserveSupportSetOperations=count=>{const held=original(count);return held?{...held,dispatch:async(operation,maximum,capacity)=>{const result=await held.dispatch(operation,maximum,capacity);return result?{...result,outcome:{...result.outcome,hasMore:true}}:null;}}:null;};
    expect(await truncated.preparations.prepare(truncated.request,truncated.host)).toBeNull(); expect(truncated.consumed()).toBe(1); expect(truncated.held()).toBe(0); expect(truncated.registry.capacity().reservedRegions).toBe(0);
  });
  it('keeps failed-dispatch spend after Stop and retains the shared eight-attempt ceiling on memo hits',async()=>{
    const stopped=await fixture(); const original=stopped.host.reserveSupportSetOperations!;
    stopped.host.reserveSupportSetOperations=count=>{const held=original(count);return held?{...held,dispatch:async(operation,maximum,capacity)=>{const result=await held.dispatch(operation,maximum,capacity);stopped.controller.abort();return result;}}:null;};
    expect(await stopped.preparations.prepare(stopped.request,stopped.host)).toBeNull();expect(stopped.consumed()).toBe(1);expect(stopped.held()).toBe(0);expect(stopped.registry.capacity().reservedRegions).toBe(0);
    const bounded=await fixture();expect(await bounded.preparations.prepare(bounded.request,bounded.host)).not.toBeNull();
    for(let amount=2;amount<=8;amount++)expect(await bounded.preparations.prepare(await bounded.variation(amount),bounded.host)).not.toBeNull();
    expect(await bounded.preparations.prepare(await bounded.variation(9),bounded.host)).toBeNull();expect(bounded.consumed()).toBe(8);expect(bounded.reserve).toHaveBeenCalledTimes(1);
  });
  it('invalidates reusable support after a raw region changes or Stop without creating more authority',async()=>{
    const f=await fixture(); const first=(await f.preparations.prepare(f.request,f.host))!;
    if(first.receipt.proofRevision!=='sam-support-set-v1') throw new Error('Expected V5.');
    const native=f.registry.reference(first.receipt.groups[0]!.nativeRegions[0]!.id)!;
    vi.spyOn(f.registry,'reference').mockImplementation(id=>id===native.id?{...native,version:native.version+1}:first.region.id===id?first.region:null);
    expect(await f.preparations.prepare(await f.variation(2),f.host)).toBeNull(); expect(f.consumed()).toBe(8);
    f.preparations.revoke(); f.controller.abort(); expect(await f.preparations.prepare(await f.variation(3),f.host)).toBeNull();
  });
  it('does not issue cached authority when the current registry source pixels no longer match the origin',async()=>{
    const f=await fixture(); await f.preparations.prepare(f.request,f.host);
    vi.spyOn(f.registry,'sourceAsset').mockReturnValue({...f.request.source,rgbaBase64:Buffer.alloc(16).toString('base64')});
    expect(await f.preparations.prepare(await f.variation(2),f.host)).toBeNull();expect(f.consumed()).toBe(8);expect(f.reserve).toHaveBeenCalledTimes(1);
  });
  it('browser independently accepts origin census/final support and admits only privately observed reuse',async()=>{
    const f=await fixture(); const worker={prepareMethodRegion:vi.fn(async(request:GeneralImageMethodRegionPreparationRequest)=>{const result=await f.preparations.prepare(request,f.host);if(!result)throw new Error('Refused.');return result;})};
    const current=()=>!f.controller.signal.aborted;
    const first=(await prepareGeneralImageMethodRegion(worker,f.request,f.capability,f.controller.signal,current))!;
    expect(first).not.toBeNull(); const next=await f.variation(2);
    const second=(await prepareGeneralImageMethodRegion(worker,next,f.capability,f.controller.signal,current))!;
    expect(second.summary).toMatchObject({proofRevision:'sam-support-set-v1',completedOperations:0,chargedRegionOperations:0});
    expect(await verifyGeneralImageMethodPreparation(next,second.result,f.capability,current)).toBeNull();
    expect(f.consumed()).toBe(8); expect(worker.prepareMethodRegion.mock.calls[0]).toHaveLength(4);
  });
});
