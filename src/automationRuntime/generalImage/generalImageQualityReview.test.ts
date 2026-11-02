import { describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { generalImageQualityCoverage } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { createGeneralImageHostQualityReview, createGeneralImageHostQualityPlannerFeedback, retainGeneralImageHostQualityReview } from './generalImageQualityReview';
const capability = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true };
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10,20,30,255,40,50,60,255]))! };
const candidate = encodeGeneralImagePixels(2, 1, new Uint8Array([80,20,30,255,40,50,60,255]))!;
async function fixture() {
  const previews = await Promise.all([createGeneralImagePreview(source,'source','source'),createGeneralImagePreview(candidate,'candidate','candidate')]);
  return { capability, taskId: 'task', intentEpoch: 0, reviewUnitId: 'candidate', source, candidate, previews, isCurrent: () => true };
}
describe('host localized quality context', () => {
  it('binds native identities and only individual source/candidate views, excluding reference and support overlays', async () => {
    const input = await fixture(); const context = await createGeneralImageHostQualityReview({ ...input, previews: [...input.previews, await createGeneralImagePreview(source,'reference','reference'), await createGeneralImagePreview(source,'region','region')] });
    expect(context?.views.map(view => view.previewIndex)).toEqual([0,1]); expect(context?.sourceSha256).not.toBe(context?.candidateSha256);
    expect(context?.sourceWidth).toBe(2); expect(context?.reviewUnitId).toBe('candidate'); expect(generalImageQualityCoverage(context!).wholeNativeView).toBe(true);
  });
  it('classifies actual crops as native detail with exact source extents', async () => {
    const input = await fixture(); const rect = { x: 0, y: 0, width: 1, height: 1 };
    const crops = await Promise.all([createGeneralImagePreviewCrop(source,'source','source',rect),createGeneralImagePreviewCrop(candidate,'candidate','candidate',rect)]);
    const context = await createGeneralImageHostQualityReview({ ...input, previews: [...input.previews,...crops] });
    expect(context?.views.slice(2).map(view => view.kind)).toEqual(['native-detail','native-detail']);
    expect(context?.views[2]?.sourceRect).toEqual(rect);
  });
  it('does not require native coverage or manufacture it from a downsampled full view', async () => {
    const bytes = new Uint8Array(513 * 4); for (let i=3;i<bytes.length;i+=4) bytes[i]=255;
    const large = { ...source, ...encodeGeneralImagePixels(513,1,bytes)! };
    const input = await fixture(); const previews = await Promise.all([createGeneralImagePreview(large,'source','source'),createGeneralImagePreview(large,'candidate','candidate')]);
    const context = await createGeneralImageHostQualityReview({ ...input, source: large, candidate: large, previews });
    expect(context).not.toBeNull(); expect(generalImageQualityCoverage(context!)).toMatchObject({ individualFullView: true, wholeNativeView: false, detailUnavailable: true });
  });
  it('does not hash or negotiate absent/false capability and refuses unrelated candidate aliases', async () => {
    const input = await fixture(); const spy = vi.spyOn(crypto.subtle,'digest');
    expect(await createGeneralImageHostQualityReview({ ...input, capability: undefined })).toBeNull();
    expect(await createGeneralImageHostQualityReview({ ...input, capability: { ...capability, ready: false } })).toBeNull(); expect(spy).not.toHaveBeenCalled(); spy.mockRestore();
    expect(await createGeneralImageHostQualityReview({ ...input, previews: [...input.previews,{...input.previews[1]!,assetId:'other'}] })).toBeNull();
  });
  it('refuses context after currentness changes during hashing', async () => {
    const input = await fixture(); let current=true; const original=crypto.subtle.digest.bind(crypto.subtle);
    const spy=vi.spyOn(crypto.subtle,'digest').mockImplementation(async (...args) => { const result=await original(...args);current=false;return result; });
    try { expect(await createGeneralImageHostQualityReview({ ...input,isCurrent:()=>current })).toBeNull(); } finally { spy.mockRestore(); }
  });
  it('retains validated inherited nonissues but refuses digest and requirement substitution', async () => {
    const input=await fixture(); const context=(await createGeneralImageHostQualityReview(input))!;
    const evidence={version:GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,viewSetDigest:context.viewSetDigest,findings:[{requirementId:'r',viewIds:context.views.map(view=>view.viewId),bbox:{x:0,y:0,width:1,height:1},category:'contact' as const,sourceObservation:'The contact shadow exists in the source',candidateObservation:'The contact shadow is preserved',origin:'inherited' as const,disposition:'nonissue' as const,severity:'none' as const,confidence:'high' as const,suggestedIntervention:'none' as const}]};
    const proposal={kind:'critique' as const,verdict:'accept' as const,summary:'Preserved',issues:[],qualityEvidence:evidence};
    expect(retainGeneralImageHostQualityReview(proposal,context,[{id:'r',text:'Preserve shadow'}])?.qualityEvidence.findings[0]?.origin).toBe('inherited');
    const retained = { id: 'candidate', pixels: candidate, qualityEvidence: evidence, qualityReviewContext: context };
    const feedbackInput = { taskId: 'task', intentEpoch: 0, source, requirements: [{ id: 'r', text: 'Preserve shadow' }], candidates: [{ candidate: retained, role: 'previous' as const }], isCurrent: () => true };
    expect(await createGeneralImageHostQualityPlannerFeedback(feedbackInput)).toContain('nonissue');
    expect(await createGeneralImageHostQualityPlannerFeedback({ ...feedbackInput, candidates: [{ candidate: { ...retained, pixels: source }, role: 'previous' }] })).toBe('');
    expect(await createGeneralImageHostQualityPlannerFeedback({ ...feedbackInput, isCurrent: () => false })).toBe('');
    expect(retainGeneralImageHostQualityReview({...proposal,qualityEvidence:{...evidence,viewSetDigest:'f'.repeat(64)}},context,[{id:'r',text:'Preserve shadow'}])).toBeNull();
    expect(retainGeneralImageHostQualityReview(proposal,context,[{id:'other',text:'Other'}])).toBeNull(); expect(retainGeneralImageHostQualityReview(proposal,undefined,[{id:'r',text:'Preserve shadow'}])).toBeNull();
  });
});
