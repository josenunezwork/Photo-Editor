import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as version } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { getVerifiedContinuationReview } from './workingInputReview';
import { createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodMetadata } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkingActivationRequest, GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
import { ImageServiceFailure } from './imageServiceFailure';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageComputeRunner } from './service';

const origin='http://127.0.0.1:38481',token='a'.repeat(64);
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const descriptor={provider:'fixture',model:'fixture',maxCostMicrosPerCall:100,executionRevision:'fixture-v1'};
const pixels=(values:number[])=>encodeGeneralImagePixels(values.length/4,1,Uint8Array.from(values))!;
const source={id:'source',name:'Source',role:'source' as const,...pixels([10,20,30,255,40,50,60,1,70,80,90,0])};
const mask={id:'mask',name:'Mask',role:'mask' as const,...pixels([0,0,0,255,0,0,0,255,0,0,0,0])};
const current=pixels([100,20,30,255,40,50,60,1,70,80,90,0]);
const candidate=pixels([100,20,30,255,140,50,60,1,70,80,90,0]);
const context:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000,planAllowed:true,goal:'Tint both subjects',assets:[source,mask].map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:true,imageService:descriptor,maxImageCostMicros:1000,requirements:[{id:'req-1',text:'Tint both subjects',status:'open'}],step:1};
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
function result(request:GeneralImageModelRequest,proposal:GeneralImageProposal):GeneralImageModelTurnResult{return{proposal,receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};}
async function fixture(modelBudget=1000,catalog?:readonly GeneralImageMethodMetadata[]){
 const port=await new Promise<number>((resolve,reject)=>{const server=createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const address=server.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));server.close(()=>resolve(address.port));});});
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:descriptor})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>result(request,request.role==='critic'?{kind:'critique',verdict:'accept',summary:'Checked independently',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]}:{kind:'question',question:'Which tint?',options:[]})),imageEdit:vi.fn<GeneralImageWorkerBackend['imageEdit']>(async()=>({pixels:candidate,summary:'Second edit',measurements:{},chargedMicros:100,costStatus:'upper-bound' as const}))};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate' as const,pixels:current,report:{summary:'First edit',measurements:{}}})),cancel:vi.fn(async()=>{})};
 service=createGeneralImageWorkerService({backend,runner,origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 const admittedContext={...context,maxModelCostMicros:modelBudget,...(catalog?{methods:catalog}:{})};
 expect((await call('turn',admittedContext)).status).toBe(200);
 const computed=await call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source,mask]});expect(computed.status).toBe(200);
 const output=(await computed.json()).workingOutput as GeneralImageWorkingOutputProof;expect(output).toMatchObject({kind:'python',taskId:'task',intentEpoch:0});
 const {methods:_catalog,...criticContext}=admittedContext;
 const review:GeneralImageModelRequest={...criticContext,role:'critic',routing:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{id:'req-1',text:'Tint both subjects'}],previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(current,'candidate','candidate')],workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate:current}};
 const accept=async()=>{const response=await call('turn',review);expect(response.status).toBe(200);const accepted=(await response.json()).workingAcceptedReview as GeneralImageWorkingAcceptedReview;expect(accepted).toMatchObject({outputId:output.outputId,scopeDigest:output.scopeDigest});return accepted;};
 const activation=(accepted:GeneralImageWorkingAcceptedReview,selectionRevision=1):GeneralImageWorkingActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,outputId:output.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision,scopeDigest:output.scopeDigest,sourceSha256:output.sourceSha256,protectionMaskSha256:output.protectionMaskSha256,serviceContextDigest:output.serviceContextDigest!,width:source.width,height:source.height,goal:context.goal,userDirections:context.userDirections,requirements:context.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})}))});
 const image=(activationId:string,selectionRevision=1):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,prompt:'Tint the second subject',source,mask,maskOrigin:'person',imageService:descriptor,maxCostMicros:100,workingInput:{activationId,selectionRevision,scopeDigest:output.scopeDigest,pixels:current}});
 return{backend,runner,call,output,review,accept,activation,image};
}

async function continuationFixture() {
  const f = await fixture(), accepted = await f.accept();
  const activated = await f.call('working-input/activate', f.activation(accepted)); expect(activated.status).toBe(200);
  const activation = await activated.json();
  const edited = await f.call('image-edit', f.image(activation.activationId)); expect(edited.status).toBe(200);
  const child = (await edited.json()).workingOutput as GeneralImageWorkingOutputProof;
  const review: GeneralImageModelRequest = { ...f.review, workingReview: { outputId: child.outputId, scopeDigest: child.scopeDigest, candidate }, continuationReview: { version, parentOutputId: f.output.outputId, parent: current }, previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'child', 'candidate'), await createGeneralImagePreviewCrop(candidate, 'child', 'candidate', { x: 1, y: 0, width: 1, height: 1 })] };
  return { ...f, child, childReview: review };
}
const featureList = `${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${version}`;

describe('parent-aware continuation review service boundary', () => {
  it('advertises only explicitly requested capabilities and preserves the legacy two-feature response', async () => {
    const f = await fixture(), status = await f.backend.status(new AbortController().signal);
    vi.mocked(f.backend.status).mockResolvedValue({ ...status, continuationReview: { version, ready: true } });
    const both = await (await f.call(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA}`)).json();
    const all = await (await f.call(`status?features=${featureList}`)).json();
    expect(all.continuationReview).toEqual({ version, ready: true });
    const { continuationReview: _cap, ...rest } = all; expect(rest).toEqual(both);
    for (const query of ['', `?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA}`, '?features=unknown', `?features=${featureList}&features=${version}`, `?features=${version},${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA}`]) expect(await (await f.call(`status${query}`)).json()).not.toHaveProperty('continuationReview');
    Reflect.set(f.backend, 'propose', undefined);
    expect((await (await f.call(`status?features=${featureList}`)).json()).continuationReview).toEqual({ version, ready: false });
  });

  it('verifies actual consumed lineage before the paid critic and preserves the private record across projection', async () => {
    const f = await continuationFixture(), count = vi.mocked(f.backend.propose).mock.calls.length;
    const response = await f.call('turn', { ...f.childReview, repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA }); expect(response.status).toBe(200);
    const provider = vi.mocked(f.backend.propose).mock.calls.at(-1)![0], verified = getVerifiedContinuationReview(provider);
    expect(f.backend.propose).toHaveBeenCalledTimes(count + 1);
    expect(provider).not.toHaveProperty('continuationReview'); expect(provider).not.toHaveProperty('workingReview'); expect(provider).not.toHaveProperty('repairReviewVersion');
    expect(verified).toMatchObject({ kind: 'accepted-current', assetId: 'working-parent', width: 3, height: 1 });
    expect(verified?.contextDigest).toMatch(/^[a-f0-9]{64}$/);
    const parentViews = provider.previews.filter(preview => preview.assetId === 'working-parent');
    expect(parentViews).toEqual([await createGeneralImagePreview(current, 'working-parent', 'reference'), await createGeneralImagePreviewCrop(current, 'working-parent', 'reference', { x: 1, y: 0, width: 1, height: 1 })]);
  });

  it('preserves the actual reviewed-REPAIR parent kind without treating it as an accepted incumbent', async () => {
    const f = await fixture();
    vi.mocked(f.backend.propose).mockImplementationOnce(async request => result(request, { kind: 'critique', verdict: 'revise', summary: 'The second requested tint remains.', issues: ['Tint the second subject.'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }));
    const review = await f.call('turn', { ...f.review, repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA }); expect(review.status).toBe(200);
    const proof = (await review.json()).workingRepairReview; expect(proof).toMatchObject({ outputId: f.output.outputId, verdict: 'revise' });
    const activation = await f.call('repair-input/activate', { version: GENERAL_IMAGE_PROTOCOL, purpose: 'reviewed-repair', taskId: 'task', intentEpoch: 0, outputId: f.output.outputId, reviseReviewId: proof.reviseReviewId, reviewSequence: proof.reviewSequence, selectionRevision: 1, scopeDigest: f.output.scopeDigest, effectiveMaskSha256: proof.effectiveMaskSha256, sourceSha256: f.output.sourceSha256, protectionMaskSha256: f.output.protectionMaskSha256, serviceContextDigest: f.output.serviceContextDigest, width: source.width, height: source.height, goal: context.goal, userDirections: context.userDirections, requirements: context.requirements.map(({ id, text }) => ({ id, text })) }); expect(activation.status).toBe(200);
    const active = await activation.json();
    const edited = await f.call('image-edit', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Tint the second subject', source, mask, maskOrigin: 'person', imageService: descriptor, maxCostMicros: 100, repairInput: { purpose: 'reviewed-repair', activationId: active.activationId, selectionRevision: 1, scopeDigest: f.output.scopeDigest, pixels: current, footprint: { kind: 'task-permission' } } }); expect(edited.status).toBe(200);
    const child = (await edited.json()).workingOutput as GeneralImageWorkingOutputProof;
    const childReview = { ...f.review, workingReview: { outputId: child.outputId, scopeDigest: child.scopeDigest, candidate }, continuationReview: { version, parentOutputId: f.output.outputId, parent: current }, previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'child', 'candidate')] };
    expect((await f.call('turn', childReview)).status).toBe(200);
    const provider = vi.mocked(f.backend.propose).mock.calls.at(-1)![0]; expect(getVerifiedContinuationReview(provider)?.kind).toBe('reviewed-repair'); expect(provider).not.toHaveProperty('continuationReview');
  });

  it('combines localized ORIGINAL-to-child evidence with a verified parent without promoting the reference view', async () => {
    const f = await continuationFixture();
    const capture = (previews: GeneralImageModelRequest['previews']) => createGeneralImageQualityReviewContext({ taskId: 'task', intentEpoch: 0, reviewUnitId: 'child', sourceSha256: originalDigest, candidateSha256: childDigest, sourceWidth: source.width, sourceHeight: source.height }, previews, previews.map((preview, previewIndex) => ({ viewId: `quality-${previewIndex}`, previewIndex, kind: preview.crop ? 'native-detail' : 'individual-full' })));
    const originalDigest = await digestGeneralImagePixels(source), childDigest = await digestGeneralImagePixels(candidate);
    const quality = await capture(f.childReview.previews); expect(quality).not.toBeNull();
    const request = { ...f.childReview, qualityEvidence: quality! };
    vi.mocked(f.backend.propose).mockImplementationOnce(async provider => result(provider, { kind: 'critique', verdict: 'accept', summary: 'Both requested tints are visible.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: provider.qualityEvidence!.viewSetDigest, findings: [] } }));
    const response = await f.call('turn', request); expect(response.status).toBe(200);
    expect((await response.json()).proposal.qualityEvidence.viewSetDigest).toBe(quality!.viewSetDigest);
    const provider = vi.mocked(f.backend.propose).mock.calls.at(-1)![0];
    expect(getVerifiedContinuationReview(provider)?.kind).toBe('accepted-current'); expect(provider.qualityEvidence).toEqual(quality);
    expect(provider.previews.filter(preview => preview.assetId === 'working-parent').every(preview => preview.role === 'reference')).toBe(true);
    expect(provider.qualityEvidence!.sourceSha256).toBe(originalDigest); expect(provider.qualityEvidence!.sourceSha256).not.toBe(await digestGeneralImagePixels(current));
    expect(provider.qualityEvidence!.views.every(view => view.assetId !== 'working-parent' && view.previewIndex < f.childReview.previews.length)).toBe(true);
    const substituted = [await createGeneralImagePreview(current, 'source', 'source'), ...f.childReview.previews.slice(1)];
    const forgedQuality = await capture(substituted); expect(forgedQuality).not.toBeNull();
    const calls = vi.mocked(f.backend.propose).mock.calls.length;
    expect((await f.call('turn', { ...f.childReview, previews: substituted, qualityEvidence: forgedQuality! })).status).toBe(409);
    expect(f.backend.propose).toHaveBeenCalledTimes(calls);
  });

  it('keeps the verified parent on the final image-blocked request clone', async () => {
    const f = await continuationFixture();
    vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('billing', 'sent'));
    const failed = await f.call('image-edit', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Another original edit', source, mask, maskOrigin: 'person', imageService: descriptor, maxCostMicros: 100 }); expect(failed.status).toBe(422);
    const response = await f.call('turn', f.childReview); expect(response.status).toBe(200);
    const provider = vi.mocked(f.backend.propose).mock.calls.at(-1)![0];
    expect(provider.imageServicesAllowed).toBe(false); expect(getVerifiedContinuationReview(provider)?.kind).toBe('accepted-current');
  });

  it('requires an implemented critic handler before paid parent-aware review', async () => {
    const f = await continuationFixture();
    const propose = vi.mocked(f.backend.propose), count = propose.mock.calls.length;
    Reflect.set(f.backend, 'propose', undefined);
    expect((await f.call('turn', f.childReview)).status).toBe(426);
    expect(propose).toHaveBeenCalledTimes(count);
  });

  it('rejects forged parent identities, pixels and caller-supplied reserved previews before critic dispatch', async () => {
    const f = await continuationFixture(), count = vi.mocked(f.backend.propose).mock.calls.length;
    const binding = f.childReview.continuationReview!;
    for (const continuationReview of [{ ...binding, parentOutputId: 'forged-parent' }, { ...binding, parent: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } }]) expect((await f.call('turn', { ...f.childReview, continuationReview })).status).toBe(409);
    expect((await f.call('turn', { ...f.childReview, previews: [...f.childReview.previews, await createGeneralImagePreview(current, 'working-parent', 'reference')] })).status).toBe(400);
    expect((await f.call('turn', { ...f.childReview, workingReview: undefined })).status).toBe(400);
    expect(f.backend.propose).toHaveBeenCalledTimes(count);
  });

  it('refuses an ORIGINAL child without consumed-parent lineage and keeps absent negotiation legacy', async () => {
    const f = await fixture();
    const original = await f.call('image-edit', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Original edit', source, mask, maskOrigin: 'person', imageService: descriptor, maxCostMicros: 100 }); expect(original.status).toBe(200);
    const child = (await original.json()).workingOutput as GeneralImageWorkingOutputProof;
    const review: GeneralImageModelRequest = { ...f.review, workingReview: { outputId: child.outputId, scopeDigest: child.scopeDigest, candidate }, previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'child', 'candidate')] };
    const count = vi.mocked(f.backend.propose).mock.calls.length;
    expect((await f.call('turn', { ...review, continuationReview: { version, parentOutputId: f.output.outputId, parent: current } })).status).toBe(409); expect(f.backend.propose).toHaveBeenCalledTimes(count);
    expect((await f.call('turn', review)).status).toBe(200);
    const provider = vi.mocked(f.backend.propose).mock.calls.at(-1)![0]; expect(getVerifiedContinuationReview(provider)).toBeNull(); expect(provider.previews).toEqual(review.previews);
  });

  it('Stop during canonical review preparation prevents paid critic dispatch', async () => {
    const f = await continuationFixture(), count = vi.mocked(f.backend.propose).mock.calls.length;
    const prepare = WorkingInputRegistry.prototype.prepareReview;
    let entered!: () => void, release!: () => void, revoked!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; }), stopped = new Promise<void>(resolve => { revoked = resolve; });
    const revoke = WorkingInputRegistry.prototype.revoke;
    vi.spyOn(WorkingInputRegistry.prototype, 'prepareReview').mockImplementation(async function(this: WorkingInputRegistry, ...args) { const value = await prepare.apply(this, args); entered(); await gate; return value; });
    vi.spyOn(WorkingInputRegistry.prototype, 'revoke').mockImplementation(function(this: WorkingInputRegistry) { revoke.call(this); revoked(); });
    const pending = f.call('turn', f.childReview); await started;
    const stopping = f.call('cancel', { taskId: 'task' }); await stopped; release();
    expect((await stopping).status).toBe(200); expect((await pending).status).toBe(409); expect(f.backend.propose).toHaveBeenCalledTimes(count);
  });
});
