import { describe, expect, it } from 'vitest';
import { GeneralImageCohortBroker, type CohortJournal, type CohortJournalEvent } from './cohortBroker';
import { digestGeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_METHOD_SCHEMA, type GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

const policy = { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const definition: GeneralImageMethodDefinition = { schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Tint', purpose: 'Tint photo', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
async function fixture() {
  const events: CohortJournalEvent[] = [];
  const journal: CohortJournal = { status: 'ready', events: () => events, record: async event => { events.push(event); }, close: async () => {} };
  const broker = new GeneralImageCohortBroker(journal); const signal = new AbortController().signal;
  const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([1,2,3,255]))! };
  const source2 = { ...source, ...encodeGeneralImagePixels(1, 1, new Uint8Array([8,9,10,255]))! };
  const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([4,5,6,255]))!;
  const invocation = { parameters: [], referenceBindings: [] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'sol', route: 'repair' as const } };
  const item = { itemId: 'item-1', sourcePixelDigest: await digestGeneralImagePixels(source), width: 1, height: 1, invocation, invocationDigest };
  const item2 = { ...item, itemId:'item-2', sourcePixelDigest:await digestGeneralImagePixels(source2), invocation:{parameters:[],referenceBindings:[]} };
  const manifest = { cohortId: 'cohort-1', items: [item,item2], method, goal: 'Tint photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: policy, budgets: { modelMicros: 10, imageMicros: 0, totalMicros: 10 } };
  const admission = { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest) };
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null };
  const receipt = (await broker.admit(admission,status,signal))!;
  const child = (await broker.admitItem({ version: GENERAL_IMAGE_PROTOCOL, ...receipt, itemId: item.itemId, taskId: 'task-1', source },signal))!.child;
  return { broker, signal, source, source2, candidate, manifest, admission, status, receipt, child, events, invocation, invocationDigest };
}
describe('cohort broker', () => {
  it('refuses an old cohort grant for a different planner recipient with identical routes and prices', async () => {
    const f = await fixture();
    const events: CohortJournalEvent[] = [];
    const broker = new GeneralImageCohortBroker({ status: 'ready', events: () => events, record: async event => { events.push(event); }, close: async () => {} });
    const switched = { ...f.status, provider: 'gemini', modelRouting: { ...policy, plannerProvider: 'gemini' as const, plannerAdapterRevision: 'gemini-generate-content-v1' as const } };
    expect(await broker.admit(f.admission, switched, f.signal)).toBeNull();
    expect(await broker.admit(f.admission, { ...f.status, provider: 'gemini' }, f.signal)).toBeNull();
    expect(events).toEqual([]);
    expect(await broker.admit(f.admission, f.status, f.signal)).not.toBeNull();
  });
  it('admits only the frozen source and exact saved method', async () => {
    const f = await fixture();
    const method = { definition, contentDigest: f.manifest.method.contentDigest, invocation: f.invocation, invocationDigest: f.invocationDigest };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: f.child.taskId, intentEpoch: 0, program: 'def edit(images, context): pass', assets: [f.source], method };
    expect(await f.broker.allowExperiment(f.child,request)).toBe(true);
    expect(await f.broker.allowExperiment(f.child,{ ...request, method: undefined })).toBe(false);
    expect(await f.broker.allowExperiment(f.child,{ ...request, assets: [{ ...f.source, rgbaBase64: '/////w==' }] })).toBe(false);
    expect(await f.broker.allowExperiment(f.child,{ ...request, method: { ...method, invocationDigest: 'f'.repeat(64) } })).toBe(false);
  });
  it('binds canary acceptance and critic previews to actual worker pixels', async () => {
    const f = await fixture();
    const digest = await digestGeneralImagePixels(f.candidate);
    const continueRequest = { version: GENERAL_IMAGE_PROTOCOL, ...f.receipt, canaryItemId: 'item-1', canaryTaskId: 'task-1', candidatePixelDigest: digest };
    expect(await f.broker.continue(continueRequest,f.signal)).toBe(false);
    expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
    const previews = [await createGeneralImagePreview(f.source,'source','source'), await createGeneralImagePreview(f.candidate,'candidate','candidate')];
    const request: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId:'task-1', intentEpoch:0, role:'critic', routingPolicyId:policy.policyId, routing:{route:'critic',reason:'critic'}, maxModelCostMicros:10, planAllowed:false, goal:f.manifest.goal, assets:[{id:'source',name:'Photo',role:'source',width:1,height:1}], journal:[], previews: previews.map(p=>({...p,dataUrl:previews[0]!.dataUrl})), feedback:'', previousProgram:null, shareEvidence:true, remainingExperiments:0, remainingInspections:4, observations:[], userDirections:[], imageServicesAllowed:false, maxImageCostMicros:0, requirements:f.manifest.visualRequirements, step:1, cohortBinding:{cohortId:'cohort-1',itemId:'item-1',candidatePixelDigest:digest} };
    expect(await f.broker.criticRequest(f.child,request)).toBeNull();
    expect(f.events.map(event=>event.kind)).toEqual(['admission']);
    const expert: GeneralImageModelRequest = {...request,routing:{route:'expert-critic',reason:'cohort-canary'}};
    expect(await f.broker.criticRequest(f.child,{...expert,routing:{route:'expert-critic',reason:'uncertain-review'}})).toBeNull();
    const actual = await f.broker.criticRequest(f.child,expert);
    expect(actual?.previews).toEqual(previews);
    const receipt = {taskId:'task-1',intentEpoch:0,policyId:policy.policyId,route:'expert-critic' as const,model:'expert',reservedMicros:20,usage:null};
    f.broker.reviewed(f.child,{proposal:{kind:'inspect',views:[{assetId:'candidate',rect:{x:0,y:0,width:1,height:1}}]},receipt});
    expect(await f.broker.criticRequest(f.child,expert)).toBeNull();
    expect(await f.broker.criticRequest(f.child,{...expert,remainingInspections:0,cohortBinding:{...expert.cohortBinding!,candidatePixelDigest:'f'.repeat(64)}})).toBeNull();
    expect(await f.broker.criticRequest(f.child,{...expert,remainingInspections:0})).not.toBeNull();
    expect(await f.broker.criticRequest(f.child,{...expert,remainingInspections:0})).toBeNull();
    f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'good',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt});
    expect(f.child.source).toBeNull(); expect(f.child.candidate).toBeNull();
    expect(await f.broker.continue({...continueRequest,candidatePixelDigest:'f'.repeat(64)},f.signal)).toBe(false);
    expect(await f.broker.continue(continueRequest,f.signal)).toBe(true);
    const next=(await f.broker.admitItem({version:GENERAL_IMAGE_PROTOCOL,...f.receipt,itemId:'item-2',taskId:'task-2',source:f.source2},f.signal))!.child;
    expect(await f.broker.candidate(next,f.candidate)).toBe(true);
    const fresh: GeneralImageModelRequest = {...request,taskId:'task-2',cohortBinding:{cohortId:'cohort-1',itemId:'item-2',candidatePixelDigest:digest}};
    expect(await f.broker.criticRequest(next,fresh)).not.toBeNull();
    expect(await f.broker.criticRequest(next,{...fresh,routing:{route:'expert-critic',reason:'cohort-canary'}})).toBeNull();
  });
  it('cannot continue a canary using a routine critic receipt', async () => {
    const f = await fixture(); expect(await f.broker.candidate(f.child,f.candidate)).toBe(true);
    const digest=await digestGeneralImagePixels(f.candidate);
    f.broker.reviewed(f.child,{proposal:{kind:'critique',verdict:'accept',summary:'good',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[]},receipt:{taskId:'task-1',intentEpoch:0,policyId:policy.policyId,route:'critic',model:'critic',reservedMicros:10,usage:null}});
    expect(await f.broker.continue({version:GENERAL_IMAGE_PROTOCOL,...f.receipt,canaryItemId:'item-1',canaryTaskId:'task-1',candidatePixelDigest:digest},f.signal)).toBe(false);
  });
  it('limits retained active sources across independent cohorts', async () => {
    const f = await fixture();
    const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId:'worker', runtime:'ready', provider:'openai', model:'routine', providerReady:true, modelRouting:policy, imageService:null };
    const second = { ...f.manifest, cohortId:'cohort-2' };
    const secondReceipt = (await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:second,manifestDigest:await digestGeneralImageCohortManifest(second)},status,f.signal))!;
    expect(await f.broker.admitItem({version:GENERAL_IMAGE_PROTOCOL,...secondReceipt,itemId:'item-1',taskId:'task-2',source:f.source},f.signal)).not.toBeNull();
    const third = { ...f.manifest, cohortId:'cohort-3' };
    const thirdReceipt = (await f.broker.admit({version:GENERAL_IMAGE_PROTOCOL,manifest:third,manifestDigest:await digestGeneralImageCohortManifest(third)},status,f.signal))!;
    expect(await f.broker.admitItem({version:GENERAL_IMAGE_PROTOCOL,...thirdReceipt,itemId:'item-1',taskId:'task-3',source:f.source},f.signal)).toBeNull();
    f.broker.finish(f.child);
    expect(await f.broker.admitItem({version:GENERAL_IMAGE_PROTOCOL,...thirdReceipt,itemId:'item-1',taskId:'task-3',source:f.source},f.signal)).not.toBeNull();
  });
  it('quarantines the broker when a durable journal write fails', async () => {
    const f = await fixture();
    const journal = (f.broker as unknown as {journal:CohortJournal}).journal;
    journal.record = async () => { throw new Error('disk failure'); };
    await expect(f.broker.reserve(f.child,'model',10,f.signal)).rejects.toThrow();
    expect(f.broker.ready).toBe(false);
    expect(await f.broker.reserve(f.child,'model',1,f.signal)).toBeNull();
  });
  it('revokes and releases children even when durable stop fails', async () => {
    const f = await fixture();
    const journal = (f.broker as unknown as {journal:CohortJournal}).journal;
    journal.record = async () => { throw new Error('disk failure'); };
    let revoked: readonly string[] = [];
    await expect(f.broker.stop({version:GENERAL_IMAGE_PROTOCOL,...f.receipt}, ids => { revoked=ids; })).rejects.toThrow();
    expect(revoked).toEqual(['task-1']); expect(f.child.source).toBeNull();
    expect(f.broker.child('task-1')).toBeNull(); expect(f.broker.ready).toBe(false);
  });
  it('serializes aggregate reservations and retains stop tombstones', async () => {
    const f = await fixture();
    const [first, second] = await Promise.all([f.broker.reserve(f.child,'model',10,f.signal),f.broker.reserve(f.child,'model',10,f.signal)]);
    expect([first,second].filter(Boolean)).toHaveLength(1);
    expect(f.events.map(e=>e.kind)).toEqual(['admission','reserve','dispatch']);
    await f.broker.settle(first ?? second!,10);
    expect(await f.broker.stop({version:GENERAL_IMAGE_PROTOCOL,...f.receipt})).toEqual(['task-1']);
    expect(f.broker.hasTask('task-1')).toBe(true); expect(f.broker.child('task-1')).toBeNull();
  });
});
