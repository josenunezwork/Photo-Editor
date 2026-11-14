import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';

const png = (id: string) => `data:image/png;base64,${Buffer.from(id).toString('base64')}`;
const request = (size: number, previewSize: number, role: GeneralImageModelRequest['role']): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'full-resolution', intentEpoch: 0, role, routingPolicyId: 'policy', routing: role === 'critic' ? { route: 'critic', reason: 'critic' } : { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000,
  planAllowed: false, goal: 'Recolor the bag.', assets: [{ id: 'source', name: 'Source', role: 'source', width: size, height: size }], journal: [], feedback: '', previousProgram: null,
  previews: [
    { assetId: 'source', role: 'source', width: previewSize, height: previewSize, dataUrl: png('source') },
    { assetId: 'candidate-1', role: 'candidate', width: previewSize, height: previewSize, dataUrl: png('candidate') },
    { assetId: 'source', role: 'source', width: 40, height: 40, dataUrl: png('crop'), crop: { x: 0, y: 0, width: 40, height: 40, sourceWidth: size, sourceHeight: size } },
  ],
  shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the bag.' }], step: 1,
});
const metadata = (value: GeneralImageModelRequest) => prepareGeneralImageModelContract(value).previews.map(preview => JSON.parse(preview.metadata) as Record<string, unknown>);

describe('a preview at the image’s own size', () => {
  it('is marked fullResolution for the source and a candidate, never for a crop', () => {
    for (const role of ['planner', 'critic'] as const) {
      expect(metadata(request(480, 480, role)).map(entry => entry.fullResolution ?? false)).toEqual([true, true, false]);
    }
  });

  it('is not marked when the preview was downsampled', () => {
    expect(metadata(request(1024, 512, 'critic')).map(entry => entry.fullResolution ?? false)).toEqual([false, false, false]);
  });

  it('is not offered to the critic for inspection, while a downsampled image and the planner keep inspections', () => {
    const kinds = (value: GeneralImageModelRequest) => ((prepareGeneralImageModelContract(value).schema as { properties: { proposal: { anyOf: { properties: { kind: { enum: string[] } } }[] } } }).properties.proposal.anyOf).map(variant => variant.properties.kind.enum[0]);
    expect(kinds(request(480, 480, 'critic'))).toEqual(['critique']);
    expect(kinds(request(1024, 512, 'critic'))).toEqual(['critique', 'inspect']);
    expect(kinds(request(480, 480, 'planner'))).toContain('inspect');
  });

  it('tells both roles that inspecting such a preview returns the pixels they already have', () => {
    for (const role of ['planner', 'critic'] as const) expect(prepareGeneralImageModelContract(request(480, 480, role)).instructions).toContain('fullResolution true already shows every pixel of that image at its own size');
  });
});

describe('the scope of a recolour', () => {
  it('tells the planner and the critic that unnamed parts of another colour keep theirs', () => {
    const planner = prepareGeneralImageModelContract(request(480, 480, 'planner')).instructions, critic = prepareGeneralImageModelContract(request(480, 480, 'critic')).instructions;
    for (const instructions of [planner, critic]) expect(instructions).toContain("A request to recolour a named object means the surface that carries the object's main colour");
    expect(planner).toContain('protect such parts (protect_mask, or keep_details=True for neutral ones) rather than including them');
    expect(critic).toContain('such a part changed to the new colour is a preservation regression');
  });
});
