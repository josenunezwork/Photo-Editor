import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImagePreviewCrop, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { getVerifiedContinuationReview } from './workingInputReview';
import { WorkingInputRegistry } from './workingInputRegistry';
import { modelMetadata } from './modelContractTestView';
const px=(values:number[])=>encodeGeneralImagePixels(3,1,new Uint8Array(values))!;
const source:GeneralImageAsset={id:'source',name:'Original',role:'source',...px([10,20,30,255,40,50,60,255,70,80,90,255])};
const mask:GeneralImageAsset={id:'mask',name:'Permission',role:'mask',...px([0,0,0,255,0,0,0,255,0,0,0,0])};
const parent=px([10,20,30,255,80,50,60,255,70,80,90,255]);const child=px([100,20,30,255,80,50,60,255,70,80,90,255]);
const imageService={provider:'image-test',model:'image-model',maxCostMicrosPerCall:10,executionRevision:'fixed'};

describe('controller continuation through actual worker review boundaries',()=>{
 it('activates actual accepted CURRENT, registers its child and reconstructs requested matched parent/child crops without changing ORIGINAL QA',async()=>{
  const registry=new WorkingInputRegistry({taskId:'task',source,mask,imageService,policy:GENERAL_IMAGE_TEST_POLICY,expiresAt:Date.now()+600000,isCurrent:epoch=>epoch===0});
  let planned=false,computed=false,inspected=false;let parentOutput:GeneralImageWorkingOutputProof;let childOutput:GeneralImageWorkingOutputProof;let childReviews=0;let boundaryError:unknown;
  const worker:GeneralImageWorkerPort={
   status:vi.fn<GeneralImageWorkerPort['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'planner',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService,workingInput:{version:'general-image-working-input-v1',ready:true},continuationReview:{version:GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,ready:true},qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,ready:true},generativeReview:{version:'general-image-generative-review-v1',executionRevision:'direct-expert-generative-review-v1',ready:true}})),
   propose:vi.fn<GeneralImageWorkerPort['propose']>(async(request,signal)=>{try{
    if(request.role==='planner'){
     expect(await registry.useContext(request)).not.toBeNull();
     if(!planned){planned=true;return generalImageTestTurn(request,{kind:'plan',requirements:['Retain first change','Make second change'],summary:'Two changes'});}
     if(!computed){computed=true;return generalImageTestTurn(request,{kind:'experiment',program:'first_change',explanation:'First change',requirementIds:['req-1']});}
     return generalImageTestTurn(request,{kind:'image-edit',sourceAssetId:'CURRENT',maskAssetId:'mask',prompt:'Retain the first change and make the second',explanation:'Follow-up',requirementIds:['req-2']});
    }
    const pending=await registry.prepareReview(request,signal);expect(pending).not.toBeNull();
    const canonical=pending!.request;const contract=prepareGeneralImageModelContract(canonical);
    const current=request.workingReview!.outputId===childOutput?.outputId;
    if(current){
     childReviews+=1;
     expect(request.continuationReview).toMatchObject({parentOutputId:parentOutput.outputId,parent});
     expect(request.previews.some(preview=>preview.assetId==='working-parent')).toBe(false);
     expect(canonical.continuationReview).toBeUndefined();expect(getVerifiedContinuationReview(canonical)).toMatchObject({kind:'accepted-current',assetId:'working-parent'});expect(getVerifiedContinuationReview(request)).toBeNull();
     expect(modelMetadata(contract).continuationReview).toMatchObject({assetId:'working-parent'});
     expect(canonical.qualityEvidence).toEqual(request.qualityEvidence);expect(canonical.qualityEvidence?.views.every(view=>view.role==='source'||view.role==='candidate')).toBe(true);expect(canonical.qualityEvidence?.views.some(view=>view.assetId==='working-parent')).toBe(false);
     if(!inspected){
      inspected=true;const proposal=validateGeneralImageModelProposal({proposal:{kind:'inspect',views:[{assetId:'working-parent',rect:{x:1,y:0,width:1,height:1}}]}},canonical);const turn=generalImageTestTurn(request,proposal);registry.settleReviewOutcome(pending!.token,turn,signal);return turn;
     }
     const rect={x:1,y:0,width:1,height:1};
     expect(request.previews.find(preview=>preview.crop)).toEqual(await createGeneralImagePreviewCrop(child,'candidate-2','candidate',rect));
     expect(canonical.previews.find(preview=>preview.assetId==='working-parent'&&preview.crop)).toEqual(await createGeneralImagePreviewCrop(parent,'working-parent','reference',rect));
     expect(modelMetadata(contract).inspectionAssetIds).toContain('working-parent');
    }
    const met=current?['req-1','req-2']:['req-1'];const unmet=current?[]:['req-2'];
    const turn=generalImageTestTurn(request,{kind:'critique',verdict:'accept',summary:current?'Both changes accepted':'First change accepted',issues:[],metRequirementIds:met,unmetRequirementIds:unmet,qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,viewSetDigest:request.qualityEvidence!.viewSetDigest,findings:[]}});
    const settlement=registry.settleReviewOutcome(pending!.token,turn,signal);expect(settlement.workingAcceptedReview).not.toBeNull();return {...turn,workingAcceptedReview:settlement.workingAcceptedReview!};
   }catch(error){boundaryError=error;throw error;}}),
   experiment:vi.fn<GeneralImageWorkerPort['experiment']>(async(_request,signal)=>{parentOutput=(await registry.registerOutput({kind:'python',pixels:parent,input:source,effectiveMask:mask},signal))!;expect(parentOutput).not.toBeNull();return {kind:'candidate',pixels:parent,workingOutput:parentOutput,report:{summary:'First change',measurements:{}}};}),
   activateWorkingInput:vi.fn(async(request,signal)=>{const activation=await registry.activate(request,signal);expect(activation).not.toBeNull();return activation!;}),
   imageEdit:vi.fn<GeneralImageWorkerPort['imageEdit']>(async(request,signal)=>{const consumed=await registry.consume(request,signal);expect(consumed).not.toBeNull();expect(consumed!.pixels).toEqual(parent);childOutput=(await registry.registerOutput({kind:'image-service',pixels:child,input:consumed!.pixels,inputToken:consumed!.token,effectiveMask:mask},signal))!;expect(childOutput).not.toBeNull();expect(registry.outputLineage(childOutput)).toMatchObject({parentOutputId:parentOutput.outputId,acceptedReviewId:expect.any(String)});return {pixels:child,workingOutput:childOutput,summary:'Second change',measurements:{},chargedMicros:10,costStatus:'reported'};}),
   cancel:vi.fn(async()=>undefined),
  };
  const controller=createGeneralImageTaskController(worker,{capture:vi.fn(),publish:vi.fn()},{createTaskId:()=> 'task'});
  try{
   await controller.start({goal:'Two changes',assets:[source,mask],binding:{documentId:'doc',revision:1,generation:1},sourceKey:null,sharePreviews:true,maxImageCostMicros:20,maxModelCostMicros:5_000_000});expect(controller.getSnapshot().incumbentCandidateId).toBe('candidate-1');
   await controller.proceed();if(boundaryError)throw boundaryError;expect(worker.activateWorkingInput).toHaveBeenCalledOnce();expect(worker.imageEdit).toHaveBeenCalledOnce();expect(childReviews).toBe(2);expect(controller.getSnapshot()).toMatchObject({phase:'ready',incumbentCandidateId:'candidate-2',selectedCandidateId:'candidate-2',inspections:1,imageCostMicros:10});expect(controller.getSnapshot().candidates.at(-1)?.qualityReviewContext?.reviewUnitId).toBe('candidate-2');
  }finally{controller.dispose();registry.revoke();}
 });
});
