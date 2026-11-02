import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { type GeneralImageRepairActivation, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt, type GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { copyVerifiedContinuationReview, getVerifiedContinuationReview } from './workingInputReview';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry } from './workingInputRegistry';

const policy=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol');
const service={provider:'openai',model:'test-image',executionRevision:'openai-image-png-v2',maxCostMicrosPerCall:1000};
const signal=new AbortController().signal;
const px=(values:number[]):GeneralImagePixels=>encodeGeneralImagePixels(3,1,new Uint8Array(values))!;
async function fixture(task='task',maskless=false) {
  const source:GeneralImageAsset={...px([10,20,30,255,40,50,60,255,80,90,100,1]),id:'source',name:'Source',role:'source'};
  const mask:GeneralImageAsset|null=maskless?null:{...px([255,255,255,255,255,255,255,255,255,255,255,0]),id:'mask',name:'Mask',role:'mask'};
  const footprint=px([255,255,255,255,255,255,255,0,255,255,255,0]);
  const candidate=px([110,20,30,255,40,50,60,255,80,90,100,1]);
  let live=true,epoch=0;
  const registry=new WorkingInputRegistry({taskId:task,source,mask,imageService:service,policy,expiresAt:Date.now()+600000,isCurrent:current=>live&&current===epoch});
  const planner:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000000,planAllowed:false,goal:'Change the two colored parts',assets:[source,...(mask?[mask]:[])].map(({rgbaBase64:_pixels,...info})=>info),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingInspections:4,observations:[],userDirections:[],remainingExperiments:8,imageServicesAllowed:true,imageService:service,maxImageCostMicros:10000,requirements:[{id:'r1',text:'Change the first part',status:'open'},{id:'r2',text:'Preserve the second part',status:'open'}],step:1};
  await registry.useContext(planner);
  const output=(await registry.registerOutput({kind:'python',pixels:candidate,input:source,effectiveMask:footprint},signal))!;
  const scope=(proof:GeneralImageWorkingOutputProof=output)=>({taskId:task,intentEpoch:epoch,width:3,height:1,sourceSha256:proof.sourceSha256,protectionMaskSha256:proof.protectionMaskSha256,serviceContextDigest:proof.serviceContextDigest!,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text,proof:requirementProof})=>({id,text,...(requirementProof?{proof:requirementProof}:{})}))});
  async function prepare(proof=output,pixels=candidate) { const request:GeneralImageModelRequest={...planner,intentEpoch:epoch,role:'critic',routing:{route:'critic',reason:'critic'},requirements:planner.requirements.map(({id,text})=>({id,text})),previews:[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(pixels,'candidate','candidate')],workingReview:{outputId:proof.outputId,scopeDigest:proof.scopeDigest,candidate:pixels}};return {request,pending:await registry.prepareReview(request,signal)}; }
  const result=(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',patch:Partial<Extract<GeneralImageProposal,{kind:'critique'}>>={}):GeneralImageModelTurnResult=>({proposal:{kind:'critique',verdict,...(verdict==='uncertain'?{uncertainReason:'ambiguous-result' as const}:{}),summary:'The first part needs another adjustment',issues:['Preserve the visible edge'],metRequirementIds:['r2'],unmetRequirementIds:['r1'],...patch},receipt:{taskId:task,intentEpoch:epoch,policyId:policy.policyId,route:'critic',model:policy.critic.model,reservedMicros:policy.critic.maxCostMicrosPerCall,usage:{inputTokens:100,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:30}}});
  async function review(verdict:'accept'|'revise'|'reject'|'uncertain'='revise',proof=output,pixels=candidate) { const prepared=await prepare(proof,pixels);expect(prepared.pending).not.toBeNull();return {prepared,...registry.settleReviewOutcome(prepared.pending!.token,result(verdict),signal)}; }
  const activationRequest=(review:GeneralImageRepairReviewReceipt,revision=1):GeneralImageRepairActivationRequest=>({version:GENERAL_IMAGE_PROTOCOL,purpose:'reviewed-repair',...scope(),outputId:review.outputId,reviseReviewId:review.reviseReviewId,reviewSequence:review.reviewSequence,selectionRevision:revision,scopeDigest:review.scopeDigest,effectiveMaskSha256:review.effectiveMaskSha256});
  const imageRequest=(activation:GeneralImageRepairActivation,pixels=candidate,retained:GeneralImageRepairServiceInput['footprint']={kind:'retained-mask',pixels:footprint}):GeneralImageServiceRequest=>({version:GENERAL_IMAGE_PROTOCOL,taskId:task,intentEpoch:epoch,prompt:'Repair the first part',source,mask,maxCostMicros:1000,imageService:service,repairInput:{purpose:'reviewed-repair',activationId:activation.activationId,selectionRevision:activation.selectionRevision,scopeDigest:activation.scopeDigest,pixels,footprint:retained}});
  const currentRequest=(accepted:GeneralImageWorkingAcceptedReview,proof=output,revision=1)=>({version:GENERAL_IMAGE_PROTOCOL,...scope(proof),outputId:accepted.outputId,acceptedReviewId:accepted.acceptedReviewId,selectionRevision:revision,scopeDigest:accepted.scopeDigest});
  return {registry,source,mask,footprint,candidate,planner,output,scope,prepare,result,review,activationRequest,imageRequest,currentRequest,stop:()=>{live=false;},advance:()=>{epoch+=1;}};
}


describe('private consumed-parent continuation review', () => {
  async function child(kind: 'accepted-current' | 'reviewed-repair') {
    const f = await fixture();
    const actual = await f.review(kind === 'accepted-current' ? 'accept' : 'revise');
    const consumed = kind === 'accepted-current'
      ? await f.registry.consume({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Change', source: f.source, mask: f.mask, maxCostMicros: 1000, imageService: service, workingInput: { activationId: (await f.registry.activate(f.currentRequest(actual.workingAcceptedReview!), signal))!.activationId, selectionRevision: 1, scopeDigest: f.output.scopeDigest, pixels: f.candidate } }, signal)
      : await f.registry.consumeRepair(f.imageRequest((await f.registry.activateRepair(f.activationRequest(actual.workingRepairReview!), signal))!), signal);
    expect(consumed).not.toBeNull();
    const pixels = px([120,20,30,255,40,50,60,255,80,90,100,1]);
    const output = (await f.registry.registerOutput({ kind: 'image-service', pixels, input: consumed!.pixels, inputToken: consumed!.token, effectiveMask: f.footprint }, signal))!;
    expect(output).not.toBeNull();
    const base = await f.prepare(output, pixels);
    const request = { ...base.request, continuationReview: { version: 'general-image-continuation-review-v1' as const, parentOutputId: f.output.outputId, parent: f.candidate } };
    return { f, output, request, base };
  }
  for (const kind of ['accepted-current', 'reviewed-repair'] as const) it(`binds actual ${kind} parent, exact canonical views and private digest`, async () => {
    const { f, request, base } = await child(kind);
    const prepared = (await f.registry.prepareReview(request, signal))!;
    expect(prepared).not.toBeNull();
    expect(prepared.request.continuationReview).toBeUndefined();
    expect(prepared.request.assets).toEqual(base.request.assets);
    expect(prepared.request.previews.at(-1)).toEqual(await createGeneralImagePreview(f.candidate, 'working-parent', 'reference'));
    expect(getVerifiedContinuationReview(prepared.request)).toMatchObject({ kind, assetId: 'working-parent', width: 3, height: 1 });
    expect(getVerifiedContinuationReview(request)).toBeNull();
    const baseline = f.registry.settleReviewOutcome(base.pending!.token, f.result('accept'), signal).workingAcceptedReview!;
    const accepted = f.registry.settleReviewOutcome(prepared.token, f.result('accept'), signal).workingAcceptedReview!;
    expect(accepted.reviewInputDigest).not.toBe(baseline.reviewInputDigest);
    const projected = { ...prepared.request }; copyVerifiedContinuationReview(prepared.request, projected);
    expect(getVerifiedContinuationReview(projected)).toEqual(getVerifiedContinuationReview(prepared.request));
    const replaced = { ...prepared.request, previews: [...prepared.request.previews] }; copyVerifiedContinuationReview(prepared.request, replaced);
    expect(getVerifiedContinuationReview(replaced)).toBeNull();
  });
  it('derives read-only parent crops from exact requested child crops', async () => {
    const { f, request } = await child('accepted-current');
    const crop = await createGeneralImagePreviewCrop(request.workingReview!.candidate, 'candidate', 'candidate', { x: 0, y: 0, width: 1, height: 1 });
    const prepared = (await f.registry.prepareReview({ ...request, previews: [...request.previews, crop] }, signal))!;
    expect(prepared.request.previews.at(-1)).toEqual(await createGeneralImagePreviewCrop(f.candidate, 'working-parent', 'reference', { x: 0, y: 0, width: 1, height: 1 }));
    expect(await f.registry.prepareReview({ ...request, previews: [...request.previews, { ...crop, dataUrl: request.previews[0]!.dataUrl }] }, signal)).toBeNull();
  });
  it('refuses wrong parent identity, pixels, dimensions, caller previews and unconsumed Python ancestry', async () => {
    const { f, request } = await child('reviewed-repair');
    for (const binding of [{ ...request.continuationReview, parentOutputId: 'forged' }, { ...request.continuationReview, parent: f.source }, { ...request.continuationReview, parent: { ...f.candidate, width: 1, height: 3 } }]) expect(await f.registry.prepareReview({ ...request, continuationReview: binding }, signal)).toBeNull();
    expect(await f.registry.prepareReview({ ...request, previews: [...request.previews, await createGeneralImagePreview(f.candidate, 'working-parent', 'reference')] }, signal)).toBeNull();
    const plain = (await f.prepare()).request;
    expect(await f.registry.prepareReview({ ...plain, continuationReview: request.continuationReview }, signal)).toBeNull();
  });
  it('keeps legacy canonical digest unchanged and refuses Stop-raced lineage resolution', async () => {
    const { f, request, base } = await child('accepted-current');
    const again = (await f.registry.prepareReview(base.request, signal))!;
    const first = f.registry.settleReviewOutcome(base.pending!.token, f.result('accept'), signal).workingAcceptedReview!;
    const second = f.registry.settleReviewOutcome(again.token, f.result('accept'), signal).workingAcceptedReview!;
    expect(first.reviewInputDigest).toBe(second.reviewInputDigest);
    expect(getVerifiedContinuationReview(again.request)).toBeNull();
    const pending = f.registry.prepareReview(request, signal); f.stop(); expect(await pending).toBeNull();
  });
  it('refuses changed critic scope, injected or deleted fields, and accessor projections', async () => {
    const { f, request } = await child('accepted-current');
    const prepared = (await f.registry.prepareReview(request, signal))!.request;
    for (const patch of [{ goal: 'Different goal' }, { requirements: [] }, { userDirections: ['Different direction'] }, { shareEvidence: false }, { feedback: 'Injected feedback' }, { journal: [] }, { remainingInspections: 0 }, { extraCriticInput: true }, { assets: [...prepared.assets] }, { previews: [...prepared.previews] }]) {
      const changed = { ...prepared, ...patch };
      copyVerifiedContinuationReview(prepared, changed);
      expect(getVerifiedContinuationReview(changed)).toBeNull();
    }
    const deleted = { ...prepared };
    Reflect.deleteProperty(deleted, 'goal');
    copyVerifiedContinuationReview(prepared, deleted);
    expect(getVerifiedContinuationReview(deleted)).toBeNull();
    const accessor = { ...prepared };
    Object.defineProperty(accessor, 'goal', { get: () => prepared.goal, enumerable: true });
    copyVerifiedContinuationReview(prepared, accessor);
    expect(getVerifiedContinuationReview(accessor)).toBeNull();
    const hidden = { ...prepared };
    Object.defineProperty(hidden, 'goal', { value: prepared.goal, enumerable: false });
    copyVerifiedContinuationReview(prepared, hidden);
    expect(getVerifiedContinuationReview(hidden)).toBeNull();
    for (const injected of [{ ...prepared, extra: undefined }, { ...prepared, [Symbol('extra')]: undefined }, Object.assign(Object.create({ inherited: true }), prepared) as GeneralImageModelRequest]) {
      copyVerifiedContinuationReview(prepared, injected);
      expect(getVerifiedContinuationReview(injected)).toBeNull();
    }
  });
  it('freezes the canonical evidence graph and preserves only sanctioned service projections', async () => {
    const { f, request } = await child('reviewed-repair');
    const crop = await createGeneralImagePreviewCrop(request.workingReview!.candidate, 'candidate', 'candidate', { x: 0, y: 0, width: 1, height: 1 });
    const prepared = (await f.registry.prepareReview({ ...request, repairReviewVersion: 'general-image-repair-input-v1', previews: [...request.previews, crop] }, signal))!.request;
    expect(Object.isFrozen(prepared)).toBe(true);
    expect(Reflect.set(prepared, 'previews', [])).toBe(false);
    expect(Reflect.set(prepared.assets[0]!, 'width', 1)).toBe(false);
    expect(Reflect.set(prepared.requirements[0]!, 'text', 'Changed')).toBe(false);
    expect(Reflect.set(prepared.userDirections, '0', 'Changed')).toBe(false);
    for (const preview of prepared.previews.filter(view => view.crop)) expect(Reflect.set(preview.crop!, 'x', 1)).toBe(false);
    const { repairReviewVersion: _removed, ...projected } = prepared;
    copyVerifiedContinuationReview(prepared, projected);
    expect(getVerifiedContinuationReview(projected)).toEqual(getVerifiedContinuationReview(prepared));
    expect(Object.isFrozen(projected)).toBe(true);
    const tightened = { ...projected, imageServicesAllowed: false };
    copyVerifiedContinuationReview(projected, tightened);
    expect(getVerifiedContinuationReview(tightened)).toEqual(getVerifiedContinuationReview(prepared));
    expect(Reflect.set(tightened, 'shareEvidence', false)).toBe(false);
    const widened = { ...tightened, imageServicesAllowed: true };
    copyVerifiedContinuationReview(tightened, widened);
    expect(getVerifiedContinuationReview(widened)).toBeNull();
    const reintroduced = { ...projected, repairReviewVersion: 'general-image-repair-input-v1' as const };
    copyVerifiedContinuationReview(projected, reintroduced);
    expect(getVerifiedContinuationReview(reintroduced)).toBeNull();
  });

});
