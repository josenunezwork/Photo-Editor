import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { agentAdjustmentAfterDocumentV1 } from '@/lib/automation/agent/layer/agentAdjustmentDocumentMutation';
import type { CreativeSeriesDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeSeriesDocumentV1 } from './candidateDerivationSeriesV1';

function input(): CreativeSeriesDocumentInputV1 {
  return { sourceDocument: createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'source', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'source' }),
  sourceLayerId: 'source', treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: -40 },
  ownedEffectIds: ['exposure-node', 'temperature-node'], ownedAdjustmentLayerIds: ['exposure-layer', 'temperature-layer'] };
}

describe('creative series native document scope', () => {
  it('matches the exact native two-command after graph except caller-owned IDs', () => {
    const args = input(); const built = buildCreativeSeriesDocumentV1(args);
    if (!built.ok) throw new Error('series refused');
    let native = agentAdjustmentAfterDocumentV1(args.sourceDocument, null, { action: 'add', op: 'exposure', target: 'document', params: { exposure: .25, blackLevel: 0 } });
    if (typeof native === 'string') throw new Error(native);
    native = agentAdjustmentAfterDocumentV1(native, null, { action: 'add', op: 'color-temperature', target: 'document', params: { temperature: -.04, tint: 0 } });
    if (typeof native === 'string') throw new Error(native);
    for (let index = 0; index < 2; index++) {
      native.layers[index + 1]!.id = args.ownedAdjustmentLayerIds[index]!;
      native.layers[index + 1]!.effects[0]!.id = args.ownedEffectIds[index]!;
    }
    expect(built.document).toEqual(native);
    expect(built.document.layers.map(layer => layer.type)).toEqual(['raster', 'adjustment', 'adjustment']);
    expect(built.document.activeLayerId).toBe('source');
    expect(args.sourceDocument.layers).toHaveLength(1);
  });
  it('allows neutral probes and refuses wider model catalog values, duplicate IDs and source edits', () => {
    const args = input();
    expect(buildCreativeSeriesDocumentV1({ ...args, treatment: { ...args.treatment, exposureMilliEv: 0, temperaturePermille: 0 } }).ok).toBe(true);
    for (const treatment of [{ ...args.treatment, exposureMilliEv: 800 }, { ...args.treatment, exposureMilliEv: 25 }, { ...args.treatment, temperaturePermille: 110 }, { ...args.treatment, temperaturePermille: 5 }]) {
      expect(buildCreativeSeriesDocumentV1({ ...args, treatment })).toEqual({ ok: false, code: 'invalid-input' });
    }
    expect(buildCreativeSeriesDocumentV1({ ...args, ownedAdjustmentLayerIds: ['source', 'new'] })).toEqual({ ok: false, code: 'ownership-changed' });
    args.sourceDocument.layers[0]!.hasMask = true;
    expect(buildCreativeSeriesDocumentV1(args)).toEqual({ ok: false, code: 'unsupported-target' });
  });
});
