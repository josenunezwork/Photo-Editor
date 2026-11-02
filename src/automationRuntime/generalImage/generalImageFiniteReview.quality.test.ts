import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels, createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageFiniteMethodInput, GeneralImageFiniteMethodWorker } from './generalImageFiniteTypes';
import { reviewGeneralImageFiniteCandidate } from './generalImageFiniteReview';
const capability={version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,ready:true};
const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(2,1,new Uint8Array([10,20,30,255,40,50,60,255]))!};
const pixels=encodeGeneralImagePixels(2,1,new Uint8Array([80,20,30,255,40,50,60,255]))!;
function fixture(kind:'collection'|'cohort',verdict:'accept'|'revise'='accept') {
 const input:GeneralImageFiniteMethodInput={kind,qualityEvidenceCapability:capability,taskId:'task',source,signal:new AbortController().signal,task:{method:{methodId:'method',version:1,contentDigest:'a'.repeat(64),parentDigest:null,provenance:{model:'planner',route:'repair'},definition:{schema:'general-image-method-v1',name:'Tint',purpose:'Tint',appliesWhen:'Photo',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}}},goal:'Tint',visualRequirements:[{id:'req',text:'Preserve source detail'}],routingPolicy:GENERAL_IMAGE_TEST_POLICY,imageService:null,serviceContextDigest:null,budgets:{modelMicros:5_000_000,imageMicros:0,totalMicros:5_000_000}},invocation:{parameters:[],referenceBindings:[]},invocationDigest:'b'.repeat(64),requirementsDigest:'c'.repeat(64),budget:{reserve:vi.fn(async()=>({dispatched:vi.fn(async()=>{}),releaseNotSent:vi.fn(async()=>{})}))},isCanary:false};
 const worker:GeneralImageFiniteMethodWorker={experiment:vi.fn(),imageEdit:vi.fn(),propose:vi.fn(async request=>{const turn=generalImageTestTurn(request,{kind:'critique',verdict,summary:'Reviewed',issues:[],metRequirementIds:verdict==='accept'?['req']:[],unmetRequirementIds:verdict==='revise'?['req']:[]});return {...turn,proposal:{...turn.proposal,...(request.qualityEvidence?{qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,viewSetDigest:request.qualityEvidence.viewSetDigest,findings:[]}}:{})}};})};
 return {input,worker};
}
describe('finite localized review evidence',()=>{
 it.each(['collection','cohort'] as const)('retains exact context/findings for %s without another model call',async kind=>{
  const f=fixture(kind);const result=await reviewGeneralImageFiniteCandidate(f.worker,f.input,pixels);
  expect(result.status).toBe('ready');expect(result.qualityEvidence?.findings).toEqual([]);expect(result.qualityReviewContext).toMatchObject({taskId:'task',intentEpoch:0,reviewUnitId:'candidate',sourceWidth:2});expect(f.worker.propose).toHaveBeenCalledOnce();
 });
 it('retains settled negative diagnostics but never invents them for a legacy capability',async()=>{
  const f=fixture('collection','revise');const result=await reviewGeneralImageFiniteCandidate(f.worker,f.input,pixels);expect(result).toMatchObject({status:'needs-repair',settlementEligible:true});expect(result.qualityReviewContext).toBeDefined();
  const old=fixture('cohort');const legacy=await reviewGeneralImageFiniteCandidate(old.worker,{...old.input,qualityEvidenceCapability:undefined},pixels);expect(legacy.status).toBe('ready');expect(legacy.qualityEvidence).toBeUndefined();expect(vi.mocked(old.worker.propose).mock.calls[0]?.[0].qualityEvidence).toBeUndefined();
 });
 it('refuses substituted findings before accepting the finite result',async()=>{
  const f=fixture('cohort');vi.mocked(f.worker.propose).mockImplementation(async request=>({...generalImageTestTurn(request,{kind:'critique',verdict:'accept',summary:'Reviewed',issues:[],metRequirementIds:['req'],unmetRequirementIds:[]}),proposal:{kind:'critique',verdict:'accept',summary:'Reviewed',issues:[],metRequirementIds:['req'],unmetRequirementIds:[],qualityEvidence:{version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,viewSetDigest:'f'.repeat(64),findings:[]}}}));
  expect((await reviewGeneralImageFiniteCandidate(f.worker,f.input,pixels)).status).toBe('needs-repair');
 });
 it('does not dispatch after Stop during actual preview preparation',async()=>{
  const f=fixture('cohort');const abort=new AbortController();const result=await reviewGeneralImageFiniteCandidate(f.worker,{...f.input,signal:abort.signal,preview:async(...args)=>{const preview=await createGeneralImagePreview(...args);abort.abort();return preview;}},pixels);expect(result.status).toBe('unresolved');expect(f.worker.propose).not.toHaveBeenCalled();
 });
});
