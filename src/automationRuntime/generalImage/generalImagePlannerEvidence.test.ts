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
