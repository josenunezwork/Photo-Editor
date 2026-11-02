import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GeneralImageWorkingInputs } from './generalImageWorkingInput';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_COPY as COPY } from './generalImageContinuationReviewCopy';
import { GeneralImageContinuationReviews } from './generalImageContinuationReview';
import { createGeneralImageTaskController } from './generalImageTaskController';
const px=(values:number[])=>encodeGeneralImagePixels(3,1,new Uint8Array(values))!;
const source:GeneralImageAsset={id:'source',name:'Original',role:'source',...px([1,2,3,255,4,5,6,255,7,8,9,255])};
const mask:GeneralImageAsset={id:'mask',name:'Permission',role:'mask',...px([0,0,0,0,0,0,0,255,0,0,0,255])};
const first=px([1,2,3,255,40,50,60,255,7,8,9,255]);const second=px([1,2,3,255,40,50,60,255,70,80,90,255]);
const service={provider:'image-test',model:'image-model',maxCostMicrosPerCall:10,executionRevision:'fixed'};
async function fixture(kind:'CURRENT'|'REPAIR',options:Readonly<{legacy?:boolean;inspect?:boolean;extraRejected?:number}>={}){
 let planner:GeneralImageModelRequest;let sequence=0;let planned=false;let experiments=0;let inspected=false;
 const outputs=new Map<string,GeneralImageWorkingOutputProof>();const critics:GeneralImageModelRequest[]=[];
 async function output(pixels:GeneralImagePixels,kind:'python'|'image-service'){
  const sourceSha256=await sha256Bytes(decodeGeneralImagePixels(source)!);const protectionMaskSha256=await sha256Bytes(decodeGeneralImagePixels(mask)!);const serviceContextDigest=await digestGeneralImageImageServiceContext(service);
  const proof:GeneralImageWorkingOutputProof={version:'general-image-working-input-v1',taskId:planner.taskId,intentEpoch:planner.intentEpoch,outputId:`output-${++sequence}`,kind,sourceSha256,protectionMaskSha256,scopeDigest:await digestGeneralImageWorkingScope({taskId:planner.taskId,intentEpoch:planner.intentEpoch,width:3,height:1,sourceSha256,protectionMaskSha256,serviceContextDigest,goal:planner.goal,userDirections:planner.userDirections,requirements:planner.requirements.map(({id,text,proof})=>({id,text,...(proof?{proof}:{})}))}),serviceContextDigest,width:3,height:1,candidatePixelDigest:await sha256Bytes(decodeGeneralImagePixels(pixels)!),candidatePngDigest:'b'.repeat(64),effectiveMaskSha256:protectionMaskSha256};outputs.set(proof.outputId,proof);return proof;
 }
 const worker:GeneralImageWorkerPort={
  status:vi.fn<GeneralImageWorkerPort['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'planner',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService:service,...(options.legacy?{}:{continuationReview:{version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,ready:true}}),workingInput:{version:'general-image-working-input-v1',ready:true},repairInput:{version:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,ready:true},generativeReview:{version:'general-image-generative-review-v1',executionRevision:'direct-expert-generative-review-v1',ready:true}})),
  propose:vi.fn<GeneralImageWorkerPort['propose']>(async request=>{
   if(request.role==='planner'){
    planner=request;if(request.intentEpoch>0||request.feedback.includes('No image request was sent.'))return generalImageTestTurn(request,{kind:'finish',outcome:'partial',summary:'Direction changed',unmet:['Open requirement']});
    if(!planned){planned=true;return generalImageTestTurn(request,{kind:'plan',requirements:['Keep first change','Make second change'],summary:'Two changes'});}
    if(experiments<1+(options.extraRejected??0))return generalImageTestTurn(request,{kind:'experiment',program:`edit-${experiments}`,explanation:'Try local edit',requirementIds:['req-1']});
    return generalImageTestTurn(request,{kind:'image-edit',sourceAssetId:kind,maskAssetId:'mask',prompt:'Continue editing',explanation:'Continue from actual result',requirementIds:['req-2']});
   }
   critics.push(request);const proof=outputs.get(request.workingReview!.outputId)!;
   if(proof.kind==='python'){
    const parent=proof.outputId==='output-1';const verdict=parent?(kind==='CURRENT'?'accept':'revise'):'reject';const met=parent?['req-1']:[];const unmet=parent?['req-2']:['req-1','req-2'];const turn=generalImageTestTurn(request,{kind:'critique',verdict,summary:'Actual review',issues:verdict==='accept'?[]:['Fix appearance'],metRequirementIds:met,unmetRequirementIds:unmet});
    if(!parent)return turn;
    if(kind==='CURRENT')return {...turn,workingAcceptedReview:{version:'general-image-working-input-v1',taskId:request.taskId,intentEpoch:request.intentEpoch,outputId:proof.outputId,acceptedReviewId:'accepted',scopeDigest:proof.scopeDigest,candidatePixelDigest:proof.candidatePixelDigest,reviewInputDigest:'c'.repeat(64),routingPolicyId:request.routingPolicyId,model:turn.receipt.model,metRequirementIds:met,unmetRequirementIds:unmet}};
    return {...turn,workingRepairReview:{version:GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,purpose:'reviewed-repair',verdict:'revise',taskId:request.taskId,intentEpoch:request.intentEpoch,outputId:proof.outputId,reviseReviewId:'revise',reviewSequence:1,scopeDigest:proof.scopeDigest,candidatePixelDigest:proof.candidatePixelDigest,candidatePngDigest:proof.candidatePngDigest,effectiveMaskSha256:proof.effectiveMaskSha256,reviewInputDigest:'c'.repeat(64),routingPolicyId:request.routingPolicyId,route:'critic',model:turn.receipt.model,summary:'Actual review',issues:['Fix appearance'],metRequirementIds:met,unmetRequirementIds:unmet}};
   }
   expect(controller.getSnapshot().selectedCandidateId).not.toBe('candidate-1');
   if(options.inspect&&!inspected){inspected=true;return generalImageTestTurn(request,{kind:'inspect',views:[{assetId:'working-parent',rect:{x:1,y:0,width:1,height:1}}]});}
   return generalImageTestTurn(request,{kind:'critique',verdict:'accept',summary:'Both changes accepted',issues:[],metRequirementIds:['req-1','req-2'],unmetRequirementIds:[]});
  }),
  experiment:vi.fn<GeneralImageWorkerPort['experiment']>(async()=>{const pixels=experiments++===0?first:px([1,2,3,255,40+experiments,50,60,255,7,8,9,255]);return {kind:'candidate',pixels,workingOutput:await output(pixels,'python'),report:{summary:'Local edit',measurements:{}}};}),
  activateWorkingInput:vi.fn(async request=>({...request,activationId:'current',candidatePixelDigest:outputs.get(request.outputId)!.candidatePixelDigest,width:3,height:1,expiresAt:Date.now()+60000})),
  activateRepairInput:vi.fn(async request=>({...request,activationId:'repair',candidatePixelDigest:outputs.get(request.outputId)!.candidatePixelDigest,candidatePngDigest:outputs.get(request.outputId)!.candidatePngDigest,expiresAt:Date.now()+60000})),
  imageEdit:vi.fn<GeneralImageWorkerPort['imageEdit']>(async()=>({pixels:second,workingOutput:await output(second,'image-service'),summary:'Follow-up',measurements:{},chargedMicros:10,costStatus:'reported'})),cancel:vi.fn(async()=>undefined),
 };
 const canvas={capture:vi.fn(),publish:vi.fn<GeneralImageCanvasPort['publish']>(async value=>({status:'published',historyEntryId:'history',layerId:'layer',form:'overlay',binding:value.binding,sourceKey:null}))};
 const controller=createGeneralImageTaskController(worker,canvas,{createTaskId:()=> 'task'});
 const start=()=>controller.start({goal:'Two changes',assets:[source,mask],binding:{documentId:'doc',revision:1,generation:1},sourceKey:null,sharePreviews:true,maxImageCostMicros:20,maxModelCostMicros:5_000_000});
 const run=async()=>{await start();if(kind==='CURRENT')await controller.proceed();};return {worker,canvas,controller,start,run,critics};
}
describe('actual input parent retained for child review',()=>{
 it.each(['CURRENT','REPAIR'] as const)('captures exact %s input and keeps it after the child becomes selected',async kind=>{
  const f=await fixture(kind);await f.run();const child=f.critics.at(-1)!;expect(child.continuationReview).toEqual({version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,parentOutputId:'output-1',parent:first});expect(Object.keys(child.continuationReview!)).toEqual(['version','parentOutputId','parent']);expect(f.controller.getSnapshot().selectedCandidateId).toBe('candidate-2');expect(child.previews.some(preview=>preview.assetId==='working-parent')).toBe(false);f.controller.dispose();
 });
 it('maps an exact parent inspection extent to a child crop without sending caller parent previews',async()=>{
  const f=await fixture('REPAIR',{inspect:true});await f.run();const child=f.critics.at(-1)!;expect(f.controller.getSnapshot().inspections).toBe(1);expect(child.continuationReview?.parent).toEqual(first);expect(child.previews.find(preview=>preview.crop)?.assetId).toBe('candidate-2');expect(child.previews.find(preview=>preview.crop)?.crop).toMatchObject({x:1,y:0,width:1,height:1});expect(child.previews.some(preview=>preview.assetId==='working-parent')).toBe(false);f.controller.dispose();
 });
 it('pins a nonincumbent repair parent inside the six candidates instead of hiding an evicted seventh image',async()=>{
  const f=await fixture('REPAIR',{extraRejected:5});await f.run();const snapshot=f.controller.getSnapshot();expect(snapshot.candidates).toHaveLength(6);expect(snapshot.candidates.some(candidate=>candidate.id==='candidate-1')).toBe(true);expect(snapshot.candidates.some(candidate=>candidate.id==='candidate-2')).toBe(false);expect(f.critics.at(-1)?.continuationReview?.parentOutputId).toBe('output-1');f.controller.dispose();
 });
 it('refuses capacity before the paid call and leaves the parent available',async()=>{
  const f=await fixture('REPAIR');const spy=vi.spyOn(GeneralImageContinuationReviews.prototype,'canCapture').mockReturnValue(false);try{await f.run();expect(f.worker.imageEdit).not.toHaveBeenCalled();expect(f.controller.getSnapshot().imageCostMicros).toBe(0);}finally{spy.mockRestore();f.controller.dispose();}
 });
 it('leaves legacy-capability requests unchanged',async()=>{
  const f=await fixture('CURRENT',{legacy:true});await f.run();expect(f.worker.imageEdit).toHaveBeenCalledOnce();expect(f.critics.every(request=>request.continuationReview===undefined)).toBe(true);f.controller.dispose();
 });
 it.each(['missing','malformed','mismatched','python'] as const)('keeps a %s child proof unreviewed without automatic original-only fallback or refund',async failure=>{
  const f=await fixture('CURRENT');const actual=vi.mocked(f.worker.imageEdit).getMockImplementation()!;
  vi.mocked(f.worker.imageEdit).mockImplementation(async(...args)=>{const value=await actual(...args);const proof=value.workingOutput!;return {...value,workingOutput:failure==='missing'?undefined:failure==='malformed'?{...proof,scopeDigest:'malformed'}:failure==='mismatched'?{...proof,candidatePixelDigest:'f'.repeat(64)}:{...proof,kind:'python' as const}};});
  await f.run();expect(f.worker.imageEdit).toHaveBeenCalledOnce();expect(f.critics).toHaveLength(1);
  expect(f.controller.getSnapshot()).toMatchObject({phase:'partial',incumbentCandidateId:'candidate-1',selectedCandidateId:'candidate-2',imageCostMicros:10});
  expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({review:'unreviewed',hardChecks:'passed',pixels:second,reviewSummary:COPY.reviewUnavailable});
  expect(await f.controller.keep('human')).toMatchObject({status:'published'});expect(f.canvas.publish).toHaveBeenCalledOnce();f.controller.dispose();
 });
 it.each(['retain','retain-error','bind'] as const)('stops automatic review when exact child %s fails after paid work',async failure=>{
  const f=await fixture('REPAIR');
  const original=GeneralImageWorkingInputs.prototype.retain;
  const spy=failure==='bind'?vi.spyOn(GeneralImageContinuationReviews.prototype,'bindChild').mockReturnValue(false):vi.spyOn(GeneralImageWorkingInputs.prototype,'retain').mockImplementation(function(this:GeneralImageWorkingInputs,...args){return args[0].id==='candidate-2'?failure==='retain-error'?Promise.reject(new Error('retention unavailable')):Promise.resolve(false):original.apply(this,args);});
  try{await f.run();expect(f.worker.imageEdit).toHaveBeenCalledOnce();expect(f.critics).toHaveLength(1);expect(f.controller.getSnapshot()).toMatchObject({phase:'partial',imageCostMicros:10});expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('unreviewed');}finally{spy.mockRestore();f.controller.dispose();}
 });
 it('keeps a no-preview human review path free of parent-review transmissions',async()=>{
  const worker:GeneralImageWorkerPort={status:vi.fn(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready' as const,provider:'openai',model:'planner',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService:service,continuationReview:{version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,ready:true}})),propose:vi.fn(async request=>generalImageTestTurn(request,{kind:'image-edit',sourceAssetId:'source',maskAssetId:'mask',prompt:'Change',explanation:'One-off'})),experiment:vi.fn(),imageEdit:vi.fn(async()=>({pixels:second,summary:'Result',measurements:{},chargedMicros:10,costStatus:'reported' as const})),cancel:vi.fn(async()=>{})};const controller=createGeneralImageTaskController(worker,{capture:vi.fn(),publish:vi.fn()});await controller.start({goal:'Change',assets:[source,mask],binding:{documentId:'doc',revision:1,generation:1},sourceKey:null,sharePreviews:false,maxImageCostMicros:20,maxModelCostMicros:5_000_000});expect(worker.imageEdit).toHaveBeenCalledOnce();expect(vi.mocked(worker.propose).mock.calls.every(([request])=>request.role==='planner'&&request.continuationReview===undefined)).toBe(true);controller.dispose();
 });
 it('does not execute a parent inspection returned after Stop',async()=>{
  const f=await fixture('REPAIR',{inspect:true});const actual=vi.mocked(f.worker.propose).getMockImplementation()!;let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let childReview=false;vi.mocked(f.worker.propose).mockImplementation(async(...args)=>{const value=await actual(...args);if(args[0].continuationReview){childReview=true;await gate;}return value;});const work=f.run();await vi.waitFor(()=>expect(childReview).toBe(true));const stopped=f.controller.stop();release();await Promise.all([work,stopped]);expect(f.controller.getSnapshot().inspections).toBe(0);expect(f.controller.getSnapshot().phase).toBe('stopped');f.controller.dispose();
 });
 it('does not bind a late child after steering changes the task intent',async()=>{
  const f=await fixture('CURRENT');await f.start();let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});const actual=vi.mocked(f.worker.imageEdit).getMockImplementation()!;vi.mocked(f.worker.imageEdit).mockImplementation(async(...args)=>{await gate;return actual(...args);});const work=f.controller.proceed();await vi.waitFor(()=>expect(f.worker.imageEdit).toHaveBeenCalledOnce());expect(f.controller.steer('Change the direction')).toBe('queued');release();await work;expect(f.critics).toHaveLength(1);expect(f.controller.getSnapshot().candidates).toHaveLength(1);f.controller.dispose();
 });
 it('does not dispatch child work after Stop during parent activation',async()=>{
  const f=await fixture('CURRENT');await f.start();let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});const actual=vi.mocked(f.worker.activateWorkingInput!).getMockImplementation()!;vi.mocked(f.worker.activateWorkingInput!).mockImplementation(async(...args)=>{await gate;return actual(...args);});const work=f.controller.proceed();await vi.waitFor(()=>expect(f.worker.activateWorkingInput).toHaveBeenCalledOnce());const stopped=f.controller.stop();release();await Promise.all([work,stopped]);expect(f.worker.imageEdit).not.toHaveBeenCalled();expect(f.controller.getSnapshot().phase).toBe('stopped');f.controller.dispose();
 });
});
