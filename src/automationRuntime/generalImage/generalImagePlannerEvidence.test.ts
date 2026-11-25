import { describe, expect, it } from 'vitest';
import type { GeneralImageAsset, GeneralImagePreview, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GeneralImagePlannerEvidence, type GeneralImagePlannerEvidenceBinding } from './generalImagePlannerEvidence';
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', width: 863, height: 864, rgbaBase64: '' };
const repair = { width: 863, height: 864, rgbaBase64: '' };
const binding: GeneralImagePlannerEvidenceBinding = { taskId: 'task', intentEpoch: 0, source, mask: null, assets: [{ id: 'source', identity: source, pixels: source }, { id: 'REPAIR', identity: repair, pixels: repair }], regions: [] };
const crop = (assetId: string, x: number, y: number, width: number, height: number): GeneralImagePreview => ({ assetId, role: assetId === 'source' ? 'source' : 'candidate', width, height, dataUrl: 'data:image/png;base64,AA==', crop: { x, y, width, height, sourceWidth: 863, sourceHeight: 864 } });
const inspect = (...views: [string, number, number, number, number][]): Extract<GeneralImageProposal, { kind: 'inspect' }> => ({ kind: 'inspect', views: views.map(([assetId, x, y, width, height]) => ({ assetId, rect: { x, y, width, height } })) });
describe('planner close-ups inside captured native crops', () => {
  it('drops zooms inside an attached critique-finding crop of the same asset (s04 planner calls 14-18)', () => {
    const state = new GeneralImagePlannerEvidence(); const previews = [crop('source', 104, 653, 141, 128), crop('REPAIR', 104, 653, 141, 128)];
    for (const rect of [[150, 695, 80, 70], [155, 700, 45, 40], [158, 706, 40, 28]] as const) expect(state.inspection(binding, inspect(['source', ...rect], ['REPAIR', ...rect]), { previews })).toBeNull();
    expect(state.inspection(binding, inspect(['source', 150, 695, 80, 70], ['REPAIR', 75, 285, 300, 512]), { previews })?.proposal.views).toEqual([{ assetId: 'REPAIR', rect: { x: 75, y: 285, width: 300, height: 512 } }]);
  });
  it('reattaches a retained container crop instead of capturing a zoom inside it', () => {
    const state = new GeneralImagePlannerEvidence(); const container = crop('source', 0, 0, 200, 200);
    state.retain(binding, [container, crop('source', 300, 0, 10, 10)], []);
    expect(state.inspection(binding, inspect(['source', 20, 20, 40, 40]), { previews: [] })).toBeNull();
    expect(state.read(binding).at(-1)).toEqual(container);
  });
});
describe('planner evidence across region changes', () => {
  const region = { id: 'region_1' }; const overlay = { width: 863, height: 864, rgbaBase64: '' };
  const withRegion: GeneralImagePlannerEvidenceBinding = { ...binding, assets: [...binding.assets, { id: 'region-region_1', identity: region, pixels: overlay }], regions: [region] };
  it('keeps a retained source crop when a region is added and drops a removed region overlay crop', () => {
    const state = new GeneralImagePlannerEvidence(); const sourceCrop = crop('source', 0, 0, 200, 200);
    state.retain(binding, [sourceCrop], []);
    expect(state.read(withRegion)).toEqual([sourceCrop]);
    state.retain(withRegion, [crop('region-region_1', 10, 10, 128, 128)], []);
    expect(state.read(withRegion).map(item => item.assetId)).toEqual(['source', 'region-region_1']);
    state.retainHost(withRegion, [crop('region-region_1', 300, 300, 128, 128)]);
    expect(state.read(withRegion)).toHaveLength(3);
    expect(state.read(binding)).toEqual([sourceCrop]);
    expect(state.read({ ...binding, intentEpoch: 1 })).toEqual([]);
  });
});
describe('host-attached planner crops', () => {
  it('keeps at most four host crops after model crops, without capture records or focus spend', () => {
    const state = new GeneralImagePlannerEvidence(); const model = crop('source', 0, 0, 100, 100);
    state.retain(binding, [model], []);
    state.retainHost(binding, [model, ...[1, 2, 3, 4, 5].map(index => crop('source', index * 100, 300, 100, 100))]);
    expect(state.read(binding).map(item => item.crop!.x)).toEqual([0, 200, 300, 400, 500]);
    expect(state.feedback(binding, [])).toContain('"rect":[0,0,100,100]');
    expect(state.feedback(binding, [])).not.toContain('"rect":[200,300,100,100]');
    // A zoom inside a host crop reattaches it as model evidence rather than capturing new pixels.
    expect(state.inspection(binding, inspect(['source', 210, 310, 40, 40]), { previews: [] })).toBeNull();
    state.retainHost(binding, [6, 7, 8, 9].map(index => crop('source', index * 50, 600, 50, 50)));
    expect(state.read(binding).map(item => item.crop!.x)).toEqual([0, 200, 300, 350, 400, 450]);
  });
  it('never lets a host crop displace a model-requested crop', () => {
    const state = new GeneralImagePlannerEvidence(); const models = Array.from({ length: 7 }, (_, index) => crop('source', index * 100, 0, 100, 100));
    state.retain(binding, models, []);
    state.retainHost(binding, [crop('source', 0, 500, 100, 100), crop('source', 100, 500, 100, 100)]);
    expect(state.read(binding)).toEqual([...models, crop('source', 100, 500, 100, 100)]);
    state.retain(binding, [crop('REPAIR', 0, 0, 100, 100)], []);
    expect(state.read(binding)).toEqual([...models, crop('REPAIR', 0, 0, 100, 100)]);
  });
});
