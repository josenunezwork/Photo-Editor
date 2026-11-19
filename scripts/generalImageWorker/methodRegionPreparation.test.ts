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
