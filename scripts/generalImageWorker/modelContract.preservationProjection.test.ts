import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { validateGeneralImageModelProposal } from './modelContract';

const request:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'critic',routingPolicyId:'a'.repeat(64),routing:{route:'critic',reason:'critic'},maxModelCostMicros:1000,planAllowed:false,goal:'Replace the background while keeping the mailbox and correcting the old seam',assets:[{id:'source',name:'Source',role:'source',width:1,height:1}],journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:2,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:[{id:'req-1',text:'Keep the mailbox intact'}],step:1};
const difference='The background changes to the requested setting.';
const comparison={revision:'source-comparison-v2',reviewScope:'individual-item',edgeEvidence:'sufficient',requirements:[{requirementId:'req-1',sourceObservation:'The mailbox has a flag and cap.',candidateObservation:'The mailbox retains its flag and cap.',result:'met'}],preservation:{sourceLandmarks:['Mailbox flag and cap'],candidateDifferences:[difference,'The mailbox flag remains intact.','The cap remains intact.'],result:'regressed'}};
const critique={kind:'critique',verdict:'accept',uncertainReason:null,summary:'Compared the visible result.',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],sourceComparison:comparison};

describe('preservation regression issue projection',()=>{
 it('keeps the typed regression verdict without inventing blockers from neutral or positive observations',()=>{
  const proposal=validateGeneralImageModelProposal({proposal:critique},request);expect(proposal).toMatchObject({kind:'critique',verdict:'revise',issues:['Source comparison reports a preservation regression.'],metRequirementIds:[]});expect(JSON.stringify(proposal)).not.toContain(difference);expect(JSON.stringify(proposal)).not.toContain('The mailbox flag remains intact.');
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
 it('does not rescue malformed canonical issues or unknown preservation states',()=>{
  expect(()=>validateGeneralImageModelProposal({proposal:{...critique,issues:null}},request)).toThrow();expect(()=>validateGeneralImageModelProposal({proposal:{...critique,sourceComparison:{...comparison,preservation:{...comparison.preservation,result:'probably-fine'}}}},request)).toThrow();
 });
});
