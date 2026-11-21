import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// An experiment used to receive one region mask at most, so a helper that needs a subject and a floor could not be called.
const planner = (side = 800): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'mask-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Ground the product on the floor.', assets: [{ id: 'source', name: 'Source', role: 'source', width: side, height: side }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Ground the product.', status: 'open' }], step: 2,
} as GeneralImageModelRequest);
const region = (id: string, sourceAssetId = 'source'): GeneralImageRegionReference => ({ id, taskId: 'mask-task', intentEpoch: 0, sourceAssetId, sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 800, height: 800, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: `${id}-overlay`, provenance: 'derived', modelId: null, checkpointSha256: null, score: null, scoreKind: null } as unknown as GeneralImageRegionReference);
const withRegions = (ids: readonly string[], side = 800) => ({ ...planner(side), regions: ids.map(id => region(id)) }) as GeneralImageModelRequest;
const proposal = (extra: Record<string, unknown>) => ({ proposal: { kind: 'experiment', program: 'def edit(images, context):\n    return {}', explanation: 'Ground it.', targetRegionId: null, requirementIds: null, ...extra } });
const guidance = (request: GeneralImageModelRequest) => generalImageModelInputParts(prepareGeneralImageModelContract(request)).map(part => 'text' in part ? part.text : '').join('\n');
const branch = (request: GeneralImageModelRequest) => JSON.stringify(prepareGeneralImageModelContract(request).schema).includes('maskRegionIds');

describe('experiments that name region masks', () => {
  it('offers the branch only where regions exist, and tells the planner how the masks arrive', () => {
    expect(branch(planner())).toBe(false);
    expect(guidance(planner())).not.toContain('maskRegionIds');
    const request = withRegions(['product', 'floor']);
    expect(branch(request)).toBe(true);
    expect(guidance(request)).toContain('images["<regionId>"][..., 3] > 0');
    expect(guidance(request)).toContain('ground_mask=images["<floor region>"][..., 3] > 0');
    expect(branch({ ...request, planRequired: true, planAllowed: true } as GeneralImageModelRequest)).toBe(false);
    expect(branch({ ...request, remainingExperiments: 0 } as GeneralImageModelRequest)).toBe(false);
  });

  it('admits named handles of this task and refuses unknown, working-raster or too many handles', () => {
    const request = withRegions(['product', 'floor']);
    const schema = prepareGeneralImageModelContract(request).schema;
    const named = proposal({ maskRegionIds: ['product', 'floor'] });
    expect(new Ajv().validate(schema, named)).toBe(true);
    expect(validateGeneralImageModelProposal(named, request)).toMatchObject({ kind: 'experiment', maskRegionIds: ['product', 'floor'] });
    expect(validateGeneralImageModelProposal(proposal({}), request)).not.toHaveProperty('maskRegionIds');
    expect(() => validateGeneralImageModelProposal(proposal({ maskRegionIds: ['wall'] }), request)).toThrow();
    const current = { ...request, regions: [region('product'), region('patch', 'CURRENT')] } as GeneralImageModelRequest;
    expect(() => validateGeneralImageModelProposal(proposal({ maskRegionIds: ['patch'] }), current)).toThrow();
    // A 2048 px source leaves room for one more source-sized raster after the previous-candidate reference: no mask fits.
    const large = withRegions(['product', 'floor'], 2048);
    expect(branch(large)).toBe(false);
    expect(() => validateGeneralImageModelProposal(proposal({ maskRegionIds: ['product'] }), large)).toThrow();
  });

  it('keeps the response schema byte-identical as regions are added to a task that can hold them', () => {
    const format = (request: GeneralImageModelRequest) => JSON.stringify(prepareGeneralImageModelContract(request).schema);
    expect(format(withRegions(['product', 'floor', 'wall']))).toBe(format(withRegions(['product'])));
  });

  it('admits maskRegionIds alongside input repair-integration when localRepairInput and regions are present', () => {
    const preview = { assetId: 'source', role: 'source' as const, width: 512, height: 512, dataUrl: 'data:image/png;base64,c291cmNl' };
    const repairPreview = { assetId: 'REPAIR', role: 'candidate' as const, width: 512, height: 512, dataUrl: 'data:image/png;base64,cmVwYWly' };
    const request: GeneralImageModelRequest = {
      ...withRegions(['product', 'floor']),
      previews: [preview, repairPreview],
      localRepairInput: {
        version: 'general-image-local-repair-input-v1',
        sourceAssetId: 'REPAIR',
        parentAssetId: 'source',
        verdict: 'revise',
        summary: 'Locker lighting solved; floor shadow missing.',
        issues: ['Add soft floor contact shadow'],
      },
    };
    const contract = prepareGeneralImageModelContract(request);
    const repairWithMasks = proposal({ input: 'repair-integration', maskRegionIds: ['product', 'floor'] });
    expect(new Ajv().validate(contract.schema, repairWithMasks)).toBe(true);
    expect(validateGeneralImageModelProposal(repairWithMasks, request)).toMatchObject({
      kind: 'experiment',
      input: 'repair-integration',
      maskRegionIds: ['product', 'floor'],
    });
    for (const repairScope of ['finding-boxes', 'full-mask'] as const) {
      const scopedWithMasks = proposal({ input: 'repair-integration', repairScope, maskRegionIds: ['product', 'floor'] });
      expect(new Ajv().validate(contract.schema, scopedWithMasks)).toBe(true);
      expect(validateGeneralImageModelProposal(scopedWithMasks, request)).toMatchObject({
        kind: 'experiment',
        input: 'repair-integration',
        repairScope,
        maskRegionIds: ['product', 'floor'],
      });
    }
    expect(() => validateGeneralImageModelProposal(proposal({ input: 'repair-integration', maskRegionIds: ['unknown'] }), request)).toThrow();
  });
});
