import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import { SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
import { GeneralImageMethodRegionPreparations, METHOD_REGION_PREPARATION_EXECUTION_REVISION, type MethodRegionPreparationHost } from './methodRegionPreparation';

const sha = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
async function fixture(matches:'exactly-one'|'all-complete'='exactly-one', target:'inside'|'outside'='inside', masks:readonly number[][]=[[255,0,0,0]]) {
  const source={id:'source',name:'Photo',role:'source' as const,...encodeGeneralImagePixels(4,1,new Uint8Array([10,20,30,255,40,50,60,255,70,80,90,1,4,5,6,0]))!};
  const protectionMask={id:'mask',name:'Allowed area',role:'mask' as const,...encodeGeneralImagePixels(4,1,new Uint8Array([0,0,0,255,0,0,0,255,0,0,0,0,0,0,0,0]))!};
  const model={modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION};
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v3',name:'Tint chair',purpose:'Tint chair',appliesWhen:'Chair photo',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'chair'}],matches,target}};
  const invocation={parameters:[],referenceBindings:[]};
  const request:GeneralImageMethodRegionPreparationRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task-1',intentEpoch:0,source,protectionMask,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)};
  const registry=new GeneralImageTaskRegionRegistry('task-1',[source,protectionMask]); registry.useIntentEpoch(0);
  const preparation=new GeneralImageMethodRegionPreparations('task-1'); preparation.useIntentEpoch(0);
  const controller=new AbortController(); let current=true; let sequence=0;
  const region=vi.fn<(operation:GeneralImageRegionOperation)=>Promise<GeneralImageRegionResult|null>>(async operation=>{
    if(operation.kind==='derive') return {regions:[registry.derive(operation)],outcome:{kind:'derived',matchedCount:1,returnedCount:1,hasMore:false}};
    const resources=registry.admitNative(masks.map(alpha=>{const bytes=Uint8Array.from(alpha);return{id:`segment_${++sequence}`,taskId:'task-1',intentEpoch:0,sourceAssetId:'source',sourceSha256:sha(decodeGeneralImagePixels(source)!),maskSha256:sha(bytes),width:4,height:1,provenance:'model' as const,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,version:1,bounds:{x:0,y:0,width:4,height:1},coverage:1,score:0.9,scoreKind:'detector-confidence' as const,parentIds:[],overlayPreviewId:null,alpha8Base64:Buffer.from(bytes).toString('base64')};}));
    return {regions:resources,outcome:{kind:'instances',matchedCount:resources.length,returnedCount:resources.length,hasMore:false}};
  });
  const host:MethodRegionPreparationHost={registry,signal:controller.signal,current:()=>current,capability:async()=>({version:'general-image-method-region-preparation-v1',ready:true,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION,models:[model]}),region};
  return {request,preparation,registry,host,controller,region,setCurrent:(value:boolean)=>{current=value;}};
}
function execution(f:Awaited<ReturnType<typeof fixture>>, result:NonNullable<Awaited<ReturnType<GeneralImageMethodRegionPreparations['prepare']>>>):GeneralImageMethodExecution {
  return {definition:f.request.method.definition,contentDigest:f.request.method.contentDigest,invocation:result.invocation,invocationDigest:result.receipt.resolvedInvocationDigest,preparation:result.receipt};
}

describe('worker-issued method region preparation',()=>{
  it('issues one exact resolved invocation and rejects receipt replay or a new issuer',async()=>{
    const f=await fixture(); const result=(await f.preparation.prepare(f.request,f.host))!;
    expect(result.receipt.completedOperations).toBe(1);
    expect(result.receipt.effectiveMaskSha256).toBe(sha(decodeGeneralImagePixels(result.effectiveMask)!));
    const method=execution(f,result);
    expect(f.preparation.authorize({...method,preparation:{...method.preparation!,effectiveMaskSha256:'a'.repeat(64)}},0,f.registry)).toBe(false);
    const other=new GeneralImageMethodRegionPreparations('task-1');other.useIntentEpoch(0);
    expect(other.authorize(JSON.parse(JSON.stringify(method)),0,f.registry)).toBe(false);
    expect(f.preparation.authorize(method,0,f.registry)).toBe(true);
    expect(f.preparation.authorize(method,0,f.registry)).toBe(false);
    expect(await f.preparation.prepare(f.request,f.host)).toBeNull();
    expect(f.region).toHaveBeenCalledTimes(1);
  });
  it('unions a complete census and inverts only within the original allowed area',async()=>{
    const f=await fixture('all-complete','outside',[[255,0,0,0],[0,0,255,0]]);
    const result=(await f.preparation.prepare(f.request,f.host))!;
    expect(result.receipt.completedOperations).toBe(3);
    expect(Array.from(decodeGeneralImagePixels(result.effectiveMask)!).filter((_v,index)=>index%4===3)).toEqual([0,255,0,0]);
    expect(f.region.mock.calls.map(([operation])=>operation.kind==='derive'?operation.operation:operation.kind)).toEqual(['segment','union','invert']);
    expect(f.request.invocation.targetRegionId).toBeUndefined();
    expect(result.invocation.targetRegionId).toBe(result.region.id);
  });
  it('refuses ambiguous, empty, truncated and inconsistent discoveries without a fallback',async()=>{
    const ambiguous=await fixture('exactly-one','inside',[[255,0,0,0],[0,255,0,0]]);
    expect(await ambiguous.preparation.prepare(ambiguous.request,ambiguous.host)).toBeNull();
    expect(ambiguous.region).toHaveBeenCalledTimes(1);
    for(const outcome of [{matchedCount:0,returnedCount:0,hasMore:false},{matchedCount:5,returnedCount:1,hasMore:true},{matchedCount:2,returnedCount:1,hasMore:false}]) {
      const f=await fixture(); const original=f.host.region;
      f.host.region=async operation=>{const result=await original(operation);return result?{...result,regions:outcome.returnedCount===0?[]:result.regions,outcome:{kind:'instances',...outcome}}:null;};
      expect(await f.preparation.prepare(f.request,f.host)).toBeNull(); expect(f.region).toHaveBeenCalledTimes(1);
    }
  });
  it('reserves duplicate preparation before the first await and does not redispatch',async()=>{
    const f=await fixture(); let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}); const capability=f.host.capability;
    f.host.capability=async()=>{await gate;return await capability();};
    const first=f.preparation.prepare(f.request,f.host);
    expect(await f.preparation.prepare(f.request,f.host)).toBeNull(); release();
    expect(await first).not.toBeNull();expect(f.region).toHaveBeenCalledTimes(1);
  });
  it('does not issue after Stop or a changed intent at native awaits',async()=>{
    for(const mode of ['stop','intent','current'] as const) {
      const f=await fixture();const original=f.host.region;
      f.host.region=async operation=>{const result=await original(operation);if(mode==='stop'){f.preparation.revoke();f.controller.abort();}else if(mode==='intent'){f.registry.useIntentEpoch(1);f.preparation.useIntentEpoch(1);}else f.setCurrent(false);return result;};
      expect(await f.preparation.prepare(f.request,f.host)).toBeNull();
    }
  });
  it('refuses stale model revision and substituted source before segmentation',async()=>{
    const f=await fixture(); f.host.capability=async()=>({version:'general-image-method-region-preparation-v1',ready:true,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION,models:[{...f.request.method.definition.regionPreparation!.model,executionRevision:'different'}]});
    expect(await f.preparation.prepare(f.request,f.host)).toBeNull();expect(f.region).not.toHaveBeenCalled();
    const other=await fixture();
    expect(await other.preparation.prepare({...other.request,source:{...other.request.source,rgbaBase64:Buffer.alloc(16).toString('base64')}},other.host)).toBeNull();
    expect(other.region).not.toHaveBeenCalled();
  });
});
