import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { generalImageQualityCoverage } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelMetadata } from './modelContractTestView';

const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'critic',routingPolicyId:'a'.repeat(64),routing:{route:'critic',reason:'critic'},maxModelCostMicros:1000,planAllowed:false,goal:'Replace the background while keeping the mailbox and correcting the old seam',assets:[{id:'source',name:'Source',role:'source',width:1,height:1}],journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:2,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:[{id:'req-1',text:'Keep the mailbox intact'}],step:1};
const difference='The background changes to the requested setting.';
const comparison={revision:'source-comparison-v2',reviewScope:'individual-item',edgeEvidence:'sufficient',requirements:[{requirementId:'req-1',sourceObservation:'The mailbox has a flag and cap.',candidateObservation:'The mailbox retains its flag and cap.',result:'met'}],preservation:{sourceLandmarks:['Mailbox flag and cap'],candidateDifferences:[difference,'The mailbox flag remains intact.','The cap remains intact.'],result:'regressed'}};
const critique={kind:'critique',verdict:'accept',uncertainReason:null,summary:'Compared the visible result.',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],sourceComparison:comparison};

describe('preservation regression issue projection',()=>{
 it('keeps the typed regression verdict without inventing blockers from neutral or positive observations',()=>{
  const proposal=validateGeneralImageModelProposal({proposal:critique},request);expect(proposal).toMatchObject({kind:'critique',verdict:'revise',issues:['Source comparison reports a preservation regression.'],metRequirementIds:['req-1'],unmetRequirementIds:[]});expect(JSON.stringify(proposal)).not.toContain(difference);expect(JSON.stringify(proposal)).not.toContain('The mailbox flag remains intact.');
 });
 it.each([
  {verdict:'revise',uncertainReason:null,kept:true},
  {verdict:'reject',uncertainReason:null,kept:true},
  {verdict:'accept',uncertainReason:null,kept:false},
  {verdict:'uncertain',uncertainReason:'ambiguous-result',kept:false},
 ])('keeps the critic\'s own summary over a regression only when it said revise or reject (from $verdict)',({kept,...actual})=>{
  const summary='A thin red-orange fringe of the source colour remains along the outer contour.';
  const proposal=validateGeneralImageModelProposal({proposal:{...critique,...actual,summary,issues:['Source-colour fringe on the outer contour.']}},request);
  expect(proposal).toMatchObject({verdict:'revise',summary:kept?summary:'Source comparison identifies a preservation regression.',issues:['Source-colour fringe on the outer contour.'],metRequirementIds:['req-1']});
 });
 it('retains explicit blocking issues separately from unclassified source-comparison differences',()=>{
  expect(validateGeneralImageModelProposal({proposal:{...critique,issues:['The source cap is missing from the result.']}},request)).toMatchObject({verdict:'revise',issues:['The source cap is missing from the result.']});
 });
 it.each(['preserved','not-applicable'])('allows a goal-relative intended change when preservation is %s',result=>{
  expect(validateGeneralImageModelProposal({proposal:{...critique,sourceComparison:{...comparison,preservation:{...comparison.preservation,result}}}},request)).toMatchObject({verdict:'accept',issues:[],metRequirementIds:['req-1']});
 });
 it('keeps unclear preservation uncertain without promoting differences into defects',()=>{
  expect(validateGeneralImageModelProposal({proposal:{...critique,sourceComparison:{...comparison,preservation:{...comparison.preservation,result:'unclear'}}}},request)).toMatchObject({verdict:'uncertain',uncertainReason:'insufficient-evidence',issues:[],metRequirementIds:[]});
 });
 it('preserves actual evidence-uncertainty detail when full individual views exist but edges remain insufficient',async()=>{
  const source=encodeGeneralImagePixels(1,1,Uint8Array.from([10,20,30,255]))!,candidate=encodeGeneralImagePixels(1,1,Uint8Array.from([40,50,60,255]))!;
  const previews=[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')];
  const qualityEvidence=await createGeneralImageQualityReviewContext({taskId:request.taskId,intentEpoch:request.intentEpoch,reviewUnitId:'candidate',sourceSha256:'a'.repeat(64),candidateSha256:'b'.repeat(64),sourceWidth:1,sourceHeight:1},previews,[{viewId:'source-full',previewIndex:0,kind:'individual-full'},{viewId:'candidate-full',previewIndex:1,kind:'individual-full'}]);
  expect(qualityEvidence).not.toBeNull();expect(generalImageQualityCoverage(qualityEvidence!)).toMatchObject({individualFullView:true});
  const summary='The individual views are present, but the contact edge remains too ambiguous to judge preservation.';
  const proposal={...critique,verdict:'uncertain',uncertainReason:'insufficient-evidence',summary,metRequirementIds:[],unmetRequirementIds:['req-1'],sourceComparison:{...comparison,edgeEvidence:'insufficient',requirements:[{...comparison.requirements[0],result:'unmet'}],preservation:{...comparison.preservation,result:'unclear'},localizedEvidence:{version:qualityEvidence!.version,viewSetDigest:qualityEvidence!.viewSetDigest,findings:[]}}};
  expect(validateGeneralImageModelProposal({proposal},{...request,previews,qualityEvidence:qualityEvidence!})).toMatchObject({verdict:'uncertain',uncertainReason:'insufficient-evidence',summary,metRequirementIds:[],unmetRequirementIds:['req-1']});
 });
 it.each([
  {verdict:'accept',uncertainReason:null},
  {verdict:'revise',uncertainReason:null},
  {verdict:'uncertain',uncertainReason:'ambiguous-result'},
 ])('uses a cause-neutral summary only when insufficient evidence forces the outcome from $verdict/$uncertainReason',actual=>{
  const proposal={...critique,...actual,summary:'A provider-authored outcome summary.',sourceComparison:{...comparison,edgeEvidence:'insufficient',preservation:{...comparison.preservation,result:'preserved'}}};
  expect(validateGeneralImageModelProposal({proposal},request)).toMatchObject({verdict:'uncertain',uncertainReason:'insufficient-evidence',summary:'Source comparison does not establish sufficient visual evidence.',metRequirementIds:[],unmetRequirementIds:[]});
 });
 it('does not rescue malformed canonical issues or unknown preservation states',()=>{
  expect(()=>validateGeneralImageModelProposal({proposal:{...critique,issues:null}},request)).toThrow();expect(()=>validateGeneralImageModelProposal({proposal:{...critique,sourceComparison:{...comparison,preservation:{...comparison.preservation,result:'probably-fine'}}}},request)).toThrow();
 });
 it('reconciles requirements blocked solely on unobservable alpha byte equality when verifiedFacts proves sourceAlphaPreserved',()=>{
  const verifiedFacts={dimensionsMatchSource:true,sourceWidth:1,sourceHeight:1,candidateWidth:1,candidateHeight:1,totalPixels:1,changedPixels:1,sourceAlphaPreserved:true,alphaMismatchPixels:0,maxAlphaDelta:0,permissionMaskPresent:false,outsidePermissionPreserved:null,outsidePermissionMismatchPixels:null,maxOutsidePermissionDelta:null};
  const multiReq={...request,verifiedFacts,requirements:[{id:'req-1',text:'Warm the subject lighting naturally.'},{id:'req-2',text:'Keep subject framing, identity, and every source alpha byte unchanged.'}]};
  const contract=prepareGeneralImageModelContract(multiReq);
  expect(modelMetadata(contract).verifiedFacts).toEqual(verifiedFacts);
  const proposal={
   kind:'critique',
   verdict:'uncertain',
   uncertainReason:'insufficient-evidence',
   summary:'Lighting is warmed naturally; exact source alpha byte equality cannot be confirmed from the rendered preview alone.',
   issues:['Every-source-alpha-byte preservation cannot be confirmed from the available visual evidence.'],
   metRequirementIds:['req-1'],
   unmetRequirementIds:[],
   sourceComparison:{
    revision:'source-comparison-v2',
    reviewScope:'individual-item',
    edgeEvidence:'sufficient',
    requirements:[
     {requirementId:'req-1',sourceObservation:'Neutral lighting on subject.',candidateObservation:'Subject lighting is warmed naturally.',result:'met'},
     {requirementId:'req-2',sourceObservation:'Subject framing and identity are visible.',candidateObservation:'Subject framing and identity match the source with no visible change; exact every-source-alpha-byte equality is not directly verifiable from the visual previews alone.',result:'unclear'},
    ],
    preservation:{sourceLandmarks:['Subject face and framing'],candidateDifferences:['Warmed subject lighting'],result:'preserved'},
   },
  };
  expect(validateGeneralImageModelProposal({proposal},multiReq)).toMatchObject({
   kind:'critique',
   verdict:'accept',
    issues:[],
   metRequirementIds:['req-1','req-2'],
   unmetRequirementIds:[],
  });
 });
 it('does not let a changed source alpha fail a requested transparency change it does not decide',()=>{
  const facts={dimensionsMatchSource:true,sourceWidth:1,sourceHeight:1,candidateWidth:1,candidateHeight:1,totalPixels:1,changedPixels:1,sourceAlphaPreserved:false,alphaMismatchPixels:1,maxAlphaDelta:255,permissionMaskPresent:false,outsidePermissionPreserved:null,outsidePermissionMismatchPixels:null,maxOutsidePermissionDelta:null};
  const transparent={...request,verifiedFacts:facts,requirements:[{id:'req-1',text:'Make the background fully transparent.'}]};
  const preserved={...critique,sourceComparison:{...comparison,preservation:{...comparison.preservation,result:'preserved'}}};
  expect(validateGeneralImageModelProposal({proposal:preserved},transparent)).toMatchObject({verdict:'accept',metRequirementIds:['req-1'],unmetRequirementIds:[]});
  expect(validateGeneralImageModelProposal({proposal:preserved},{...transparent,requirements:[{id:'req-1',text:'Keep the source alpha unchanged.'}]})).toMatchObject({verdict:'revise',metRequirementIds:[],unmetRequirementIds:['req-1'],issues:['Verified harness fact failed: candidate modified source alpha bytes.']});
 });
 it('refuses to let the critic override a failed verifiedFact',()=>{
  const failedFacts={dimensionsMatchSource:true,sourceWidth:1,sourceHeight:1,candidateWidth:1,candidateHeight:1,totalPixels:1,changedPixels:1,sourceAlphaPreserved:false,alphaMismatchPixels:1,maxAlphaDelta:12,permissionMaskPresent:false,outsidePermissionPreserved:null,outsidePermissionMismatchPixels:null,maxOutsidePermissionDelta:null};
  const alphaReq={...request,verifiedFacts:failedFacts,requirements:[{id:'req-1',text:'Preserve every source alpha byte.'}]};
  expect(validateGeneralImageModelProposal({proposal:critique},alphaReq)).toMatchObject({
   kind:'critique',
   verdict:'revise',
   issues:['Verified harness fact failed: candidate modified source alpha bytes.'],
   metRequirementIds:[],
   unmetRequirementIds:['req-1'],
  });
 });
});
