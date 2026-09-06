import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { buildCreativeDirectionDocumentV1, buildCreativeTypedCandidateDocumentV1, creativeDirectionFramesDetectablyDifferV1, selectCreativeDistinctDirectionsV1 } from './candidateDerivationDirectionsV1';

function source() {
  return createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'source', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'source' });
}

describe('creative typed direction documents', () => {
  it('pins the full-preview numerical screen at one percent and two encoded RGB levels', () => {
    const frame = { width: 10, height: 10, data: Uint8Array.from({ length: 400 }, (_, i) => i % 4 === 3 ? 255 : 100) };
    const altered = { ...frame, data: frame.data.slice() };
    altered.data[0] = 101;
    expect(creativeDirectionFramesDetectablyDifferV1(frame, altered)).toBe(false);
    altered.data[0] = 102;
    expect(creativeDirectionFramesDetectablyDifferV1(frame, altered)).toBe(true);
    const larger = { width: 101, height: 1, data: Uint8Array.from({ length: 404 }, (_, i) => i % 4 === 3 ? 255 : 100) };
    const belowPercent = { ...larger, data: larger.data.slice() }; belowPercent.data[0] = 102;
    expect(creativeDirectionFramesDetectablyDifferV1(larger, belowPercent)).toBe(false);
    expect(creativeDirectionFramesDetectablyDifferV1(frame, { ...altered, width: 5 })).toBe(false);
    expect(creativeDirectionFramesDetectablyDifferV1({ ...frame, data: new Uint8Array(400) }, { ...frame, data: new Uint8Array(400) })).toBe(false);
  });
  it('shows fewer directions when actual frames are equivalent, neutral or absent', () => {
    const reference = { width: 2, height: 1, data: new Uint8Array([100, 100, 100, 255, 100, 100, 100, 255]) };
    const changed = { ...reference, data: new Uint8Array([102, 100, 100, 255, 100, 100, 100, 255]) };
    const offers = (['warm-color', 'tonal-contrast', 'soft-detail'] as const).map((directionId, sequence) => ({
      candidateId: `c${sequence}`, referenceCandidateId: 'ref', parentCandidateId: 'ref', directionId, sequence,
    }));
    expect(selectCreativeDistinctDirectionsV1('ref', reference, offers, new Map([['c0', changed], ['c1', changed], ['c2', reference]]))).toEqual([offers[0]]);
    expect(selectCreativeDistinctDirectionsV1('ref', reference, offers, new Map())).toEqual([]);
  });
  it('builds three different accepted transforms, never three strengths of one transform', () => {
    const document = source();
    const effects = (['warm-color', 'tonal-contrast', 'soft-detail'] as const).map(directionId => {
      const built = buildCreativeDirectionDocumentV1({ sourceDocument: document, sourceLayerId: 'source', directionId, ownedEffectId: directionId });
      if (!built.ok) throw new Error('direction refused');
      expect(built.document.layers).toHaveLength(1);
      expect(built.document.layers[0]!.hasMask).toBe(false);
      return built.document.layers[0]!.effects[0]!;
    });
    expect(effects.map(effect => effect.type)).toEqual(['color-temperature', 'brightness-contrast', 'clarity']);
    expect(effects.map(effect => effect.params)).toEqual([{ temperature: .18, tint: 0 }, { brightness: 0, contrast: .18 }, { amount: -.18, radius: 42 }]);
    expect(document.layers[0]!.effects).toEqual([]);
  });
  it('keeps provider composite order and rejects two-region intent on a whole-photo route', () => {
    const input = { sourceDocument: source(), sourceLayerId: 'source', ownedEffectIds: ['exposure', 'temp'] };
    const built = buildCreativeTypedCandidateDocumentV1({ ...input,
      treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: 100, temperaturePermille: 80 } });
    if (!built.ok) throw new Error('composite refused');
    expect(built.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
    expect(buildCreativeTypedCandidateDocumentV1({ ...input, treatment: { templateId: 'light-balance-v1', balanceMillistops: 0, liftMillistops: 0 } }))
      .toEqual({ ok: false, code: 'unsupported-target' });
  });
  it('does not flatten, overwrite existing effects or inherit a correction mask', () => {
    for (const modify of [
      (document: ReturnType<typeof source>) => { document.layers[0]!.hasMask = true; },
      (document: ReturnType<typeof source>) => { document.layers[0]!.effects.push({ id: 'other', type: 'exposure', params: { exposure: 1 }, enabled: true }); },
      (document: ReturnType<typeof source>) => { document.layers.push(structuredClone(document.layers[0]!)); },
    ]) {
      const document = source(); modify(document);
      expect(buildCreativeDirectionDocumentV1({ sourceDocument: document, sourceLayerId: 'source', directionId: 'warm-color', ownedEffectId: 'warm' }))
        .toEqual({ ok: false, code: 'unsupported-target' });
    }
  });
});
