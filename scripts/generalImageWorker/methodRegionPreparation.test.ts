import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodExecution } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageRegionOperation, GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';
import { SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/sam31Protocol';
import {
  GeneralImageTaskRegionRegistry,
  GeneralImageRegionAdmissionError,
  executeGeneralImageRegionChain,
  generalImageRegionRefusalReason,
} from './taskRegionRegistry';
import { GeneralImageMethodRegionPreparations, METHOD_REGION_PREPARATION_EXECUTION_REVISION, type MethodRegionPreparationHost } from './methodRegionPreparation';
import {
  GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA,
  GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION,
} from '@/lib/automation/generalImage/methodSupportSetPreparationTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import {
  prepareGeneralImageMethodRegion,
  verifyGeneralImageMethodPreparation,
} from '@/automationRuntime/generalImage/generalImageMethodPreparation';

const sha = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
async function fixture(matches:'exactly-one'|'all-complete'='exactly-one', target:'inside'|'outside'='inside', masks:readonly number[][]=[[255,0,0,0]]) {
  const source={id:'source',name:'Photo',role:'source' as const,...encodeGeneralImagePixels(4,1,new Uint8Array([10,20,30,255,40,50,60,255,70,80,90,1,4,5,6,0]))!};
  const protectionMask={id:'mask',name:'Allowed area',role:'mask' as const,...encodeGeneralImagePixels(4,1,new Uint8Array([0,0,0,255,0,0,0,255,0,0,0,0,0,0,0,0]))!};
  const model={modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION};
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v3',name:'Tint chair',purpose:'Tint chair',appliesWhen:'Chair photo',excludes:'',guidance:'',parameters:[{name:'amount',type:'number',min:0,max:10,default:1},{name:'subject',type:'text',maxLength:40,default:'chair'}],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'parameter',name:'subject'}],matches,target}};
  const invocation={parameters:[{name:'amount',value:1},{name:'subject',value:'chair'}],referenceBindings:[]};
  const request:GeneralImageMethodRegionPreparationRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task-1',intentEpoch:0,source,protectionMask,method:{methodId:'method-1',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'sol',route:'repair'}},invocation,invocationDigest:await digestGeneralImageMethodInvocation(invocation)};
  const registry=new GeneralImageTaskRegionRegistry('task-1',[source,protectionMask]); registry.useIntentEpoch(0);
  const preparation=new GeneralImageMethodRegionPreparations('task-1'); preparation.useIntentEpoch(0);
  const controller=new AbortController(); let current=true; let sequence=0;
  const region=vi.fn<(operation:GeneralImageRegionOperation)=>Promise<GeneralImageRegionResult|null>>(async operation=>{
    if(operation.kind==='derive') return {regions:[registry.derive(operation)],outcome:{kind:'derived',matchedCount:1,returnedCount:1,hasMore:false}};
    const resources=registry.admitNative(masks.map(alpha=>{const bytes=Uint8Array.from(alpha);return{id:`segment_${++sequence}`,taskId:'task-1',intentEpoch:0,sourceAssetId:'source',sourceSha256:sha(decodeGeneralImagePixels(source)!),maskSha256:sha(bytes),width:4,height:1,provenance:'model' as const,modelId:SAM31_MODEL_ID,checkpointSha256:SAM31_CHECKPOINT_SHA256,version:1,bounds:{x:0,y:0,width:4,height:1},coverage:1,score:0.9,scoreKind:'detector-confidence' as const,parentIds:[],overlayPreviewId:null,alpha8Base64:Buffer.from(bytes).toString('base64')};}));
    return {regions:resources,outcome:{kind:'instances',matchedCount:resources.length,returnedCount:resources.length,hasMore:false}};
  });
  const host:MethodRegionPreparationHost={registry,signal:controller.signal,current:()=>current,capability:async()=>({version:'general-image-method-region-preparation-v2',ready:true,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION,models:[model]}),region,finalizeRegion:async regionId=>{const ref=registry.reference(regionId),raw=registry.getRawMask(regionId);return ref&&raw?{...ref,alpha8Base64:Buffer.from(raw).toString('base64')}:null;}};
  return {request,preparation,registry,host,controller,region,setCurrent:(value:boolean)=>{current=value;}};
}
function execution(f:Awaited<ReturnType<typeof fixture>>, result:NonNullable<Awaited<ReturnType<GeneralImageMethodRegionPreparations['prepare']>>>):GeneralImageMethodExecution {
  return {definition:f.request.method.definition,contentDigest:f.request.method.contentDigest,invocation:result.invocation,invocationDigest:result.receipt.resolvedInvocationDigest,preparation:result.receipt};
}

async function variation(request: GeneralImageMethodRegionPreparationRequest, amount: number, subject = 'chair'): Promise<GeneralImageMethodRegionPreparationRequest> {
  const invocation = { parameters: [{ name: 'amount', value: amount }, { name: 'subject', value: subject }], referenceBindings: [] };
  return { ...request, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
}

async function referenceFixture() {
  const f = await fixture();
  const reference = { id: 'logo', name: 'Logo', role: 'reference' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([100, 50, 25, 255]))! };
  const sourceDefinition = f.request.method.definition;
  if (sourceDefinition.schema !== 'general-image-method-v3') throw new Error('Expected the source-only SAM fixture.');
  const definition: GeneralImageMethodDefinition = { ...sourceDefinition, schema: 'general-image-method-v4', artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: sourceDefinition.regionPreparation, referenceSlots: [{ name: 'logo', required: true }] };
  const invocation = { ...f.request.invocation, referenceBindings: [{ name: 'logo', assetId: reference.id }] };
  const request: GeneralImageMethodRegionPreparationRequest = {
    ...f.request, method: { ...f.request.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) },
    invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), referencePreparation: { kind: 'task-reference', reference },
  };
  const assets = [request.source, reference, ...(request.protectionMask ? [request.protectionMask] : [])];
  const host: MethodRegionPreparationHost = { ...f.host, assets, preparedReferenceCapability: async () => ({ version: 'general-image-method-prepared-reference-v1', executionRevision: 'sam-source-reference-preparation-v1', ready: true, models: [definition.regionPreparation!.model] }) };
  return { ...f, request, host, assets, reference };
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
    const f=await fixture(); f.host.capability=async()=>({version:'general-image-method-region-preparation-v2',ready:true,executionRevision:METHOD_REGION_PREPARATION_EXECUTION_REVISION,models:[{...f.request.method.definition.regionPreparation!.model,executionRevision:'different'}]});
    expect(await f.preparation.prepare(f.request,f.host)).toBeNull();expect(f.region).not.toHaveBeenCalled();
    const other=await fixture();
    expect(await other.preparation.prepare({...other.request,source:{...other.request.source,rgbaBase64:Buffer.alloc(16).toString('base64')}},other.host)).toBeNull();
    expect(other.region).not.toHaveBeenCalled();
  });
  it('reuses support for changed appearance with fresh single-use proof and unchanged logical spend', async () => {
    const f = await fixture('all-complete', 'outside', [[255,0,0,0],[0,0,255,0]]);
    const reserve = vi.fn(() => true); f.host.reserveReusedOperations = reserve;
    const first = (await f.preparation.prepare(f.request, f.host))!;
    const request = await variation(f.request, 2);
    const second = (await f.preparation.prepare(request, f.host))!;
    expect(f.region).toHaveBeenCalledTimes(3);
    expect(reserve).toHaveBeenCalledExactlyOnceWith(3);
    expect(second.receipt).toMatchObject({ completedOperations: 0, logicalOperations: 3, supportOrigin: 'same-task-reuse', originPreparationId: first.receipt.preparationId, supportKey: first.receipt.supportKey, registryId: first.receipt.registryId });
    expect(first.receipt).toMatchObject({ completedOperations: 3, logicalOperations: 3, supportOrigin: 'computed', originPreparationId: first.receipt.preparationId });
    expect(second.receipt.preparationId).not.toBe(first.receipt.preparationId);
    expect(second.receipt.originalInvocationDigest).not.toBe(first.receipt.originalInvocationDigest);
    expect(second.region).toEqual(first.region);
    expect(second.effectiveMask).toEqual(first.effectiveMask);
    const method = { ...execution(f, second), invocationDigest: second.receipt.resolvedInvocationDigest };
    expect(f.preparation.authorize(method, 0, f.registry)).toBe(true);
    expect(f.preparation.authorize(method, 0, f.registry)).toBe(false);
    expect(await f.preparation.prepare(request, f.host)).toBeNull();
    expect(reserve).toHaveBeenCalledTimes(1);
  });
  it('requires the checked callback and refuses exhausted logical quota without redispatch', async () => {
    const missing = await fixture();
    await missing.preparation.prepare(missing.request, missing.host);
    await missing.preparation.prepare(await variation(missing.request, 2), missing.host);
    expect(missing.region).toHaveBeenCalledTimes(2);
    const exhausted = await fixture(); const reserve = vi.fn(() => false); exhausted.host.reserveReusedOperations = reserve;
    await exhausted.preparation.prepare(exhausted.request, exhausted.host);
    expect(await exhausted.preparation.prepare(await variation(exhausted.request, 2), exhausted.host)).toBeNull();
    expect(reserve).toHaveBeenCalledExactlyOnceWith(1);
    expect(exhausted.region).toHaveBeenCalledTimes(1);
  });
  it('does not reuse changed rendered queries and bounds metadata to four LRU entries', async () => {
    const f = await fixture(); f.host.reserveReusedOperations = vi.fn(() => true);
    for (let index = 0; index < 5; index += 1) {
      expect(await f.preparation.prepare(await variation(f.request, index, `chair ${index}`), f.host)).not.toBeNull();
    }
    expect(f.region).toHaveBeenCalledTimes(5);
    const retained = (await f.preparation.prepare(await variation(f.request, 7, 'chair 1'), f.host))!;
    expect(retained.receipt.supportOrigin).toBe('same-task-reuse');
    const evicted = (await f.preparation.prepare(await variation(f.request, 8, 'chair 0'), f.host))!;
    expect(evicted.receipt.supportOrigin).toBe('computed');
    expect(f.region).toHaveBeenCalledTimes(6);
  });
  it('rejects concurrent different invocations rather than sharing their preparation', async () => {
    const f = await fixture(); f.host.reserveReusedOperations = vi.fn(() => true);
    const second = await variation(f.request, 2);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const capability = f.host.capability; f.host.capability = async () => { await gate; return capability(); };
    const first = f.preparation.prepare(f.request, f.host);
    expect(await f.preparation.prepare(second, f.host)).toBeNull();
    release(); expect(await first).not.toBeNull();
    expect(await f.preparation.prepare(second, f.host)).not.toBeNull();
    expect(f.region).toHaveBeenCalledTimes(1);
  });
  it('invalidates retained support on readiness uncertainty, revoked intent and registry replacement', async () => {
    const f = await fixture(); f.host.reserveReusedOperations = vi.fn(() => true);
    await f.preparation.prepare(f.request, f.host);
    const capability = f.host.capability;
    f.host.capability = async () => ({ ...await capability(), ready: false });
    expect(await f.preparation.prepare(await variation(f.request, 2), f.host)).toBeNull();
    f.host.capability = capability;
    expect((await f.preparation.prepare(await variation(f.request, 3), f.host))!.receipt.supportOrigin).toBe('computed');
    const other = await fixture(); other.host.reserveReusedOperations = vi.fn(() => true);
    const replacement = (await f.preparation.prepare(await variation(other.request, 4), other.host))!;
    expect(replacement.receipt.supportOrigin).toBe('computed');
    expect(other.region).toHaveBeenCalledTimes(1);
    f.preparation.revoke();
    expect(await f.preparation.prepare(await variation(other.request, 5), other.host)).toBeNull();
  });
  it('checks registry references and effective support again before reserving a hit', async () => {
    const f = await fixture(); const reserve = vi.fn(() => true); f.host.reserveReusedOperations = reserve;
    const first = (await f.preparation.prepare(f.request, f.host))!;
    const reference = f.registry.reference(first.region.id)!;
    vi.spyOn(f.registry, 'reference').mockReturnValue({ ...reference, version: reference.version + 1 });
    expect(await f.preparation.prepare(await variation(f.request, 2), f.host)).toBeNull();
    expect(reserve).not.toHaveBeenCalled(); expect(f.region).toHaveBeenCalledTimes(1);
  });
  it('does not issue reused authority when Stop arrives during its reservation', async () => {
    const f = await fixture(); f.host.reserveReusedOperations = () => true;
    await f.preparation.prepare(f.request, f.host);
    f.host.reserveReusedOperations = () => { f.controller.abort(); return true; };
    expect(await f.preparation.prepare(await variation(f.request, 2), f.host)).toBeNull();
    expect(f.region).toHaveBeenCalledTimes(1);
  });

  it('computes fresh support after a different query is refused without revoking prior issued authority', async () => {
    const f = await fixture(); const reserve = vi.fn(() => true); f.host.reserveReusedOperations = reserve;
    const region = f.host.region;
    f.host.region = async operation => operation.kind === 'segment' && operation.prompt.kind === 'text' && operation.prompt.text === 'table'
      ? { regions: [], outcome: { kind: 'instances', matchedCount: 0, returnedCount: 0, hasMore: false } }
      : region(operation);
    const first = (await f.preparation.prepare(f.request, f.host))!;
    expect(await f.preparation.prepare(await variation(f.request, 2, 'table'), f.host)).toBeNull();
    const next = (await f.preparation.prepare(await variation(f.request, 3), f.host))!;
    expect(next.receipt.supportOrigin).toBe('computed');
    expect(next.receipt.originPreparationId).toBe(next.receipt.preparationId);
    expect(next.receipt.completedOperations).toBe(1);
    expect(next.receipt.supportKey).toBe(first.receipt.supportKey);
    expect(f.region).toHaveBeenCalledTimes(2);
    expect(reserve).not.toHaveBeenCalled();
    expect(f.preparation.authorize(execution(f, first), 0, f.registry)).toBe(true);
    expect(await f.preparation.prepare(f.request, f.host)).toBeNull();
  });

  it('issues V4 reference-bound fresh support without entering the V3 memo', async () => {
    const f = await referenceFixture(); const reserve = vi.fn(() => true); f.host.reserveReusedOperations = reserve;
    const first = (await f.preparation.prepare(f.request, f.host))!;
    expect(first.receipt).toMatchObject({ schema: 'general-image-method-region-preparation-v3', proofRevision: 'sam-source-reference-v1', supportOrigin: 'computed', completedOperations: 1 });
    const invocation = { ...f.request.invocation, parameters: [{ name: 'amount', value: 2 }, { name: 'subject', value: 'chair' }] };
    const next = { ...f.request, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    expect(await f.preparation.prepare(next, f.host)).not.toBeNull();
    expect(f.region).toHaveBeenCalledTimes(2); expect(reserve).not.toHaveBeenCalled();
    const method = execution(f, first);
    expect(f.preparation.authorize(method, 0, f.registry)).toBe(false);
    expect(await f.preparation.authorizePreparedReference(method, 0, f.registry, [{ ...f.reference, rgbaBase64: '/wAA/w==' }], () => true)).toBe(false);
    expect(await f.preparation.authorizePreparedReference(method, 0, f.registry, f.assets, () => true)).toBe(true);
    expect(await f.preparation.authorizePreparedReference(method, 0, f.registry, f.assets, () => true)).toBe(false);
  });
  it('rechecks Stop after reference hashing before consuming V4 issuance', async () => {
    const f = await referenceFixture(); const result = (await f.preparation.prepare(f.request, f.host))!;
    let current = true;
    const authorizing = f.preparation.authorizePreparedReference(execution(f, result), 0, f.registry, f.assets, () => current);
    current = false; f.preparation.revoke();
    expect(await authorizing).toBe(false);
  });
  it('refuses unadmitted V4 reference pixels and stale capability before native work', async () => {
    const f = await referenceFixture();
    const changed = { ...f.request, referencePreparation: { kind: 'task-reference' as const, reference: { ...f.reference, rgbaBase64: '/wAA/w==' } } };
    expect(await f.preparation.prepare(changed, f.host)).toBeNull(); expect(f.region).not.toHaveBeenCalled();
    const other = await referenceFixture();
    const capability = other.host.preparedReferenceCapability!;
    other.host.preparedReferenceCapability = async () => ({ ...await capability(), ready: false });
    expect(await other.preparation.prepare(other.request, other.host)).toBeNull(); expect(other.region).not.toHaveBeenCalled();
  });
  it('requires an independently resolved registered reference for collection V4', async () => {
    const f = await referenceFixture();
    const collection = { ...f.request, referencePreparation: { kind: 'collection-reference' as const, referenceSetDigest: 'a'.repeat(64) } };
    expect(await f.preparation.prepare(collection, f.host)).toBeNull(); expect(f.region).not.toHaveBeenCalled();
  });

});

describe('supportSetPreparation', () => {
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
});

describe('taskRegionRegistry', () => {
  const source = (bytes: readonly number[], id = 'source', width = 2, height = 1) => ({ id, name: id, role: 'source' as const, width, height, rgbaBase64: Buffer.from(bytes).toString('base64') });
  const mask = (alpha: readonly number[]) => ({ id: 'mask', name: 'mask', role: 'mask' as const, width: alpha.length, height: 1, rgbaBase64: Buffer.from(alpha.flatMap(value => [0, 0, 0, value])).toString('base64') });
  const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

  describe('task-local SAM region registry', () => {
    it('pins every raw task asset and keeps raw regions separate from effective edit support', () => {
      const original = source([10, 20, 30, 255, 40, 50, 60, 255]);
      const registry = new GeneralImageTaskRegionRegistry('task', [original, mask([255, 0])]);
      expect(registry.matchesAssets([original, mask([255, 0])])).toBe(true);
      expect(registry.matchesAssets([source([9, 20, 30, 255, 40, 50, 60, 255]), mask([255, 0])])).toBe(false);
      const regionAlpha = Uint8Array.from([255, 255]);
      registry.useIntentEpoch(1);
      const admitted = registry.admitNative([{
        id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from([10, 20, 30, 255, 40, 50, 60, 255])), maskSha256: digest(regionAlpha), width: 2, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 2, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(regionAlpha).toString('base64'),
      }]);
      expect(Buffer.from(admitted[0]!.alpha8Base64, 'base64')).toEqual(Buffer.from([255, 255]));
      expect(registry.reference('region_one')).not.toHaveProperty('alpha8Base64');
      expect(Buffer.from(registry.effectiveMaskAsset('region_one')!.rgbaBase64, 'base64')).toEqual(Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]));
    });

    it('keeps derived inversions raw and intersects only the effective edit area', () => {
      const sourceBytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255];
      const registry = new GeneralImageTaskRegionRegistry('task', [source(sourceBytes, 'source', 3), mask([255, 255, 0])]);
      const first = Uint8Array.from([255, 0, 0]);
      registry.useIntentEpoch(1);
      registry.admitNative([{ id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(sourceBytes)), maskSha256: digest(first), width: 3, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'b'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(first).toString('base64') }]);
      const inverse = registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['region_one'] });
      expect(Buffer.from(inverse.alpha8Base64, 'base64')).toEqual(Buffer.from([0, 255, 255]));
      expect(Buffer.from(registry.effectiveMaskAsset(inverse.id)!.rgbaBase64, 'base64')).toEqual(Buffer.from([0,0,0,0, 0,0,0,255, 0,0,0,0]));
    });

    it('retains a protected raw region but refuses an empty effective edit mask', () => {
      const pixels = [1, 2, 3, 255]; const alpha = Uint8Array.from([255]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(pixels, 'source', 1), mask([0])]);
      registry.useIntentEpoch(1);
      registry.admitNative([{ id: 'protected_subject', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(pixels)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'd'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') }]);
      expect(registry.getRawMask('protected_subject')).toEqual(alpha);
      expect(registry.effectiveMaskAsset('protected_subject')).toBeNull();
    });

    it('refuses empty resources and unknown derived parents', () => {
      const registry = new GeneralImageTaskRegionRegistry('task', [source([1, 2, 3, 255, 4, 5, 6, 255])]);
      registry.useIntentEpoch(1);
      expect(() => registry.admitNative([{ id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from([1, 2, 3, 255, 4, 5, 6, 255])), maskSha256: digest(Uint8Array.from([0, 0])), width: 2, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from([0, 0]).toString('base64') }])).toThrow(GeneralImageRegionAdmissionError);
      expect(() => registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['missing'] })).toThrow(GeneralImageRegionAdmissionError);
    });

    it('atomically rejects a native batch with an empty later sibling', () => {
      const bytes = [1, 2, 3, 255]; const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
      const resource = (id: string, alpha: Uint8Array) => ({ id, taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'e'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') });
      expect(() => registry.admitNative([resource('first', Uint8Array.from([255])), resource('empty', Uint8Array.from([0]))])).toThrow(GeneralImageRegionAdmissionError);
      expect(registry.getRawMask('first')).toBeNull();
      expect(() => registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['first'] })).toThrow(GeneralImageRegionAdmissionError);
      expect(() => registry.admitNative([resource('first', Uint8Array.from([255])), { ...resource('wrong_digest', Uint8Array.from([255])), maskSha256: 'f'.repeat(64) }])).toThrow(GeneralImageRegionAdmissionError);
      expect(registry.reference('first')).toBeNull();
    });

    it('caps repeated refinement reservations on one root before native dispatch', () => {
      const bytes = [1, 2, 3, 255]; const alpha = Uint8Array.from([255]); const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
      registry.admitNative([{ id: 'root', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'f'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') }]);
      expect(registry.reserveRefine('root')).toBe(true);
      expect(registry.reserveRefine('root')).toBe(true);
      expect(registry.reserveRefine('root')).toBe(false);
    });
    it('reserves alpha-record capacity without letting ordinary or foreign admissions spend a hold', () => {
      const bytes = [1,2,3,255,4,5,6,255], alpha = Uint8Array.from([255,0]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
      const resource = (id: string) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'detector-confidence' as const, parentIds:[], overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
      const hold = registry.reserveCapacity(11)!;
      expect(registry.capacity()).toMatchObject({ reservedRegions:11, reservedAlphaBytes:22, remainingRegions:1 });
      registry.admitNative([resource('ordinary')]);
      registry.admitNative([resource('steal')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['ordinary']); expect(registry.reference('ordinary')).toBeNull();
      expect(registry.capacity()).toMatchObject({ regions:1, reservedRegions:11, remainingRegions:0 });
      registry.admitNative([resource('first'),resource('second')],hold,2);
      expect(registry.capacity()).toMatchObject({ regions:3, reservedRegions:9, remainingRegions:0 });
      const other = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); other.useIntentEpoch(1);
      expect(() => other.admitNative([resource('foreign')],hold)).toThrow(GeneralImageRegionAdmissionError);
      registry.releaseCapacity(hold); registry.releaseCapacity(hold);
      expect(registry.capacity()).toMatchObject({ regions:3, reservedRegions:0, remainingRegions:9 });
      expect(() => registry.admitNative([resource('retired')],hold)).toThrow(GeneralImageRegionAdmissionError);
    });
    it('rejects over-allowance and invalid native batches before consuming held records', () => {
      const bytes = [1,2,3,255,4,5,6,255], alpha = Uint8Array.from([255,0]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
      const resource = (id: string) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'detector-confidence' as const, parentIds:[], overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
      const hold = registry.reserveCapacity(11)!;
      expect(() => registry.admitNative([resource('first'),resource('over')],hold,1)).toThrow(GeneralImageRegionAdmissionError);
      expect(registry.reference('first')).toBeNull(); expect(registry.capacity()).toMatchObject({ regions:0,reservedRegions:11 });
      expect(() => registry.admitNative([resource('first'),{...resource('invalid'),maskSha256:'b'.repeat(64)}],hold,2)).toThrow(GeneralImageRegionAdmissionError);
      expect(registry.capacity()).toMatchObject({ regions:0,reservedRegions:11 });
      expect(registry.admitNative([resource('first')],hold,1)[0]?.version).toBe(1);
      registry.derive({kind:'derive',operation:'invert',regionIds:['first']},hold);
      expect(registry.capacity()).toMatchObject({ regions:2,reservedRegions:9 });
      registry.useIntentEpoch(2);
      expect(registry.capacity()).toMatchObject({ regions:0,alphaBytes:0,reservedRegions:0 });
      expect(() => registry.admitNative([{...resource('stale'),intentEpoch:2}],hold)).toThrow(GeneralImageRegionAdmissionError);
    });
    it('evicts the least recently used unnamed region so a thirteenth record fits, keeping the regions the request names', () => {
      const bytes = [1,2,3,255,4,5,6,255], left = Uint8Array.from([255,0]), right = Uint8Array.from([0,255]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
      const resource = (id: string, alpha = left, parentIds: string[] = []) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'predicted-iou' as const, parentIds, overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
      for (let index = 1; index <= 12; index += 1) registry.admitNative([resource(`r${index}`, index === 2 ? right : left)]);
      expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24, remainingRegions:0 });
      expect(registry.reference('r3')).not.toBeNull();
      const union = registry.derive({ kind:'derive', operation:'union', regionIds:['r1','r2'] });
      expect(Buffer.from(union.alpha8Base64, 'base64')).toEqual(Buffer.from([255,255]));
      expect(registry.lastEvictedRegionIds()).toEqual(['r4']);
      expect(registry.reference('r4')).toBeNull(); expect(registry.getRawMask('r4')).toBeNull();
      expect(registry.reference('r1')).not.toBeNull(); expect(registry.reference('r2')).not.toBeNull(); expect(registry.reference('r3')).not.toBeNull();
      expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24 });
      registry.admitNative([resource('fresh')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['r5']);
      expect(() => registry.derive({ kind:'derive', operation:'invert', regionIds:['r4'] })).toThrow('unknown-region');
      expect(() => registry.derive({ kind:'derive', operation:'subtract', regionIds:['r1','r3'] })).toThrow('empty-region');
      expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24 });
    });
    it('never evicts handles held by a live capacity hold or an in-flight refinement, keeps a shared root refinement count, and refuses only when pins leave no room', () => {
      const bytes = [1,2,3,255], alpha = Uint8Array.from([255]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
      const resource = (id: string, parentIds: string[] = []) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:1, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:1, score:0.9, scoreKind:'predicted-iou' as const, parentIds, overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
      registry.admitNative([resource('root')]);
      expect(registry.reserveRefine('root')).toBe(true);
      registry.admitNative([resource('child', ['root'])]);
      const hold = registry.reserveCapacity(10)!;
      for (const batch of [['h1','h2','h3','h4'],['h5','h6','h7','h8'],['h9','h10']]) registry.admitNative(batch.map(id => resource(id)), hold);
      expect(registry.capacity()).toMatchObject({ regions:12, reservedRegions:0 });
      registry.admitNative([resource('x')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['child']);
      expect(registry.reserveRefine('root')).toBe(true); expect(registry.reserveRefine('root')).toBe(false);
      registry.admitNative([resource('y')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['x']);
      expect(() => registry.admitNative([resource('a'),resource('b')])).toThrow('capacity');
      expect(registry.reference('y')).not.toBeNull(); expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:12 });
      registry.releaseRegion('root'); registry.releaseRegion('root');
      registry.admitNative([resource('z')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['root']);
      registry.releaseCapacity(hold);
      registry.admitNative([resource('w')]);
      expect(registry.lastEvictedRegionIds()).toEqual(['h1']);
      expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:12, reservedRegions:0 });
    });

    it('allows a single combined all-instances union mask in a region chain while still stopping on ambiguous multi-instance results', async () => {
      const bytes = [1, 2, 3, 255, 4, 5, 6, 255], alpha = Uint8Array.from([255, 0]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]);
      registry.useIntentEpoch(1);
      const unionRegion = {
        id: 'region_1_1', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
        maskSha256: digest(alpha), width: 2, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
        version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, score: 0.85, scoreKind: 'detector-confidence' as const,
        detectionUnion: { basis: 'all-instances' as const, instances: 5, detectedCount: 5, inferredCount: 0 },
        parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64'),
      };
      registry.admitNative([unionRegion]);
      const proposal = {
        kind: 'chain' as const,
        steps: [{
          id: '$1' as const,
          operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'red text', exemplarBox: null } },
          minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const,
        }],
        edit: { stepId: '$1' as const, prompt: 'LOCAL EDIT: remove the red text.' },
        explanation: 'Remove red text in one chained step.',
      };
      const combined = await executeGeneralImageRegionChain(
        proposal,
        registry,
        async () => ({ regions: [unionRegion], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 5, returnedCount: 1, hasMore: true } }),
        new AbortController().signal,
      );
      expect(combined.targetRegionId).toBe('region_1_1');

      const plainRegion = { ...unionRegion, id: 'region_2_1', detectionUnion: undefined };
      registry.admitNative([plainRegion]);
      const ambiguous = await executeGeneralImageRegionChain(
        proposal,
        registry,
        async () => ({ regions: [plainRegion], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 2, returnedCount: 1, hasMore: true } }),
        new AbortController().signal,
      );
      expect(ambiguous.targetRegionId).toBeNull();
    });

    it('selects the all-instances union in a region chain even when individual sample panes accompany it with higher scores', async () => {
      const bytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255];
      const unionAlpha = Uint8Array.from([255, 255, 255, 0]);
      const singleAlpha = Uint8Array.from([255, 0, 0, 0]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 4)]);
      registry.useIntentEpoch(1);
      const base = {
        taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
        width: 4, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
        version: 1, scoreKind: 'detector-confidence' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
      };
      const unionRegion = {
        ...base, id: 'region_1_1', maskSha256: digest(unionAlpha), bounds: { x: 0, y: 0, width: 3, height: 1 },
        coverage: 0.75, score: 0.82,
        detectionUnion: { basis: 'all-instances' as const, instances: 48, detectedCount: 44, inferredCount: 4 },
        alpha8Base64: Buffer.from(unionAlpha).toString('base64'),
      };
      const samplePane = {
        ...base, id: 'region_1_2', maskSha256: digest(singleAlpha), bounds: { x: 0, y: 0, width: 1, height: 1 },
        coverage: 0.25, score: 0.96,
        alpha8Base64: Buffer.from(singleAlpha).toString('base64'),
      };
      registry.admitNative([unionRegion, samplePane]);
      const proposal = {
        kind: 'chain' as const,
        steps: [{
          id: '$1' as const,
          operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'locker window', exemplarBox: null } },
          minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const,
        }],
        edit: { stepId: '$1' as const, prompt: 'LOCAL EDIT: make all locker glass interiors look real.' },
        explanation: 'Edit all locker panes together.',
      };
      const result = await executeGeneralImageRegionChain(
        proposal,
        registry,
        async () => ({
          regions: [unionRegion, samplePane],
          evictedRegionIds: [],
          outcome: { kind: 'instances', matchedCount: 48, returnedCount: 2, hasMore: true },
        }),
        new AbortController().signal,
      );
      expect(result.targetRegionId).toBe('region_1_1');
      expect(result.feedback).toContain('combined into all-instances union region_1_1');
      expect(result.feedback).not.toContain('additional masks omitted');
    });

    it('refuses planner dilation on an already-grown deterministic overlay-text mask and preserves non-dilate operations', async () => {
      const bytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255];
      const textAlpha = Uint8Array.from([255, 255, 0, 0]);
      const otherAlpha = Uint8Array.from([0, 255, 0, 0]);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 4)]);
      registry.useIntentEpoch(1);
      const base = {
        taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
        width: 4, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
        version: 1, scoreKind: 'detector-confidence' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
      };
      const grownText = {
        ...base, id: 'region_1_1', maskSha256: digest(textAlpha), bounds: { x: 0, y: 0, width: 2, height: 1 },
        coverage: 0.5, score: 0.85, alreadyGrown: true as const,
        detectionUnion: { basis: 'all-instances' as const, instances: 4, detectedCount: 4, inferredCount: 0 },
        alpha8Base64: Buffer.from(textAlpha).toString('base64'),
      };
      const plainOther = {
        ...base, id: 'region_1_2', maskSha256: digest(otherAlpha), bounds: { x: 1, y: 0, width: 1, height: 1 },
        coverage: 0.25, score: 0.9, alpha8Base64: Buffer.from(otherAlpha).toString('base64'),
      };
      registry.admitNative([grownText, plainOther]);
      expect(registry.reference('region_1_1')).toMatchObject({ alreadyGrown: true });

      let caught: unknown;
      try {
        registry.derive({ kind: 'derive', operation: 'dilate', regionIds: ['region_1_1'], radiusPx: 8 });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GeneralImageRegionAdmissionError);
      expect(generalImageRegionRefusalReason(caught)).toBe('already-grown');

      // Subtracting a sub-region still carries alreadyGrown so a subsequent dilate is also refused.
      const subtracted = registry.derive({ kind: 'derive', operation: 'subtract', regionIds: ['region_1_1', 'region_1_2'] });
      expect(subtracted.alreadyGrown).toBe(true);
      expect(() => registry.derive({ kind: 'derive', operation: 'dilate', regionIds: [subtracted.id], radiusPx: 4 })).toThrow('already-grown');

      // Inverting clears alreadyGrown (the inverted background is not a grown text halo).
      const inverted = registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['region_1_1'] });
      expect(inverted.alreadyGrown).toBeUndefined();
      expect(() => registry.derive({ kind: 'derive', operation: 'dilate', regionIds: [inverted.id], radiusPx: 1 })).not.toThrow();

      // A region-chain that attempts to dilate an already-grown text mask stops with an explicit note and retains the single-grown region.
      const chainProposal = {
        kind: 'chain' as const,
        steps: [
          { id: '$1' as const, operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'watermark', exemplarBox: null } }, minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const },
          { id: '$2' as const, operation: { kind: 'derive' as const, operation: 'dilate' as const, regionIds: ['$1'], radiusPx: 8 }, minCoverage: 0.1, maxCoverage: 0.95, minScore: null, scoreKind: null },
        ],
        edit: { stepId: '$2' as const, prompt: 'LOCAL EDIT: remove the red watermark.' },
        explanation: 'Find watermark then dilate.',
      };
      const chainResult = await executeGeneralImageRegionChain(
        chainProposal,
        registry,
        async operation => {
          if (operation.kind === 'segment') {
            return { regions: [grownText], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 4, returnedCount: 1, hasMore: true } };
          }
          return null;
        },
        new AbortController().signal,
      );
      expect(chainResult.targetRegionId).toBeNull();
      expect(chainResult.regions.map(region => region.id)).toEqual(['region_1_1']);
      expect(chainResult.feedback).toMatch(/already-grown/i);
      expect(chainResult.feedback).toContain('region_1_1');
    });

    it('resolves overlayTextFootprint from geometric-box SAM detections and derived targets while capping coverage', () => {
      const width = 20, height = 10;
      const bytes = new Array(width * height * 4).fill(255);
      const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', width, height)]);
      registry.useIntentEpoch(1);
      const makeAlpha = (x0: number, x1: number) => {
        const alpha = new Uint8Array(width * height);
        for (let y = 2; y < 5; y++) for (let x = x0; x < x1; x++) alpha[y * width + x] = 255;
        return alpha;
      };
      const cap1 = makeAlpha(1, 5);
      const cap2 = makeAlpha(7, 11);
      const huge = new Uint8Array(width * height).fill(255);
      const base = {
        taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
        width, height, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
        version: 1, scoreKind: 'predicted-iou' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
      };
      // No regions yet -> null footprint.
      expect(registry.overlayTextFootprint()).toBeNull();
      registry.admitNative([
        { ...base, id: 'region_1_1', maskSha256: digest(cap1), bounds: { x: 1, y: 2, width: 4, height: 3 }, coverage: 0.06, score: 0.88, alpha8Base64: Buffer.from(cap1).toString('base64') },
        { ...base, id: 'region_1_2', maskSha256: digest(cap2), bounds: { x: 7, y: 2, width: 4, height: 3 }, coverage: 0.06, score: 0.86, alpha8Base64: Buffer.from(cap2).toString('base64') },
        { ...base, id: 'region_1_3', maskSha256: digest(huge), bounds: { x: 0, y: 0, width, height }, coverage: 1, score: 0.9, alpha8Base64: Buffer.from(huge).toString('base64') },
      ]);
      // Geometric-box SAM detections without alreadyGrown still provide a bounded footprint.
      const fallback = registry.overlayTextFootprint();
      expect(fallback).not.toBeNull();
      expect(fallback![2 * width + 8]).toBe(255);
      // A derived union/dilate target region on the original is returned when explicitly targeted.
      const combined = registry.derive({ kind: 'derive', operation: 'union', regionIds: ['region_1_1', 'region_1_2'] });
      const targeted = registry.overlayTextFootprint(combined.id)!;
      expect(targeted[2 * width + 2]).toBe(255);
      expect(targeted[2 * width + 8]).toBe(255);
      // Oversized (>= 35%) targets are never returned as an overlay stroke footprint.
      expect(registry.overlayTextFootprint('region_1_3')![0]).toBe(0);
    });
  });
});
