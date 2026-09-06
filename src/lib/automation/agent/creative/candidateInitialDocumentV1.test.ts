import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';

function source() {
  return createDocument({ id: 'doc', name: 'Sample', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'base', name: 'Source', width: 8, height: 4 })], activeLayerId: 'base' });
}
function input() {
  return { sourceDocument: source(), sourceLayerId: 'base', ownedEffectId: 'warm',
    intent: { kind: 'initial' as const, templateId: 'cc-warm-evening-v1' as const } };
}

describe('creative initial audition document', () => {
  it('derives the exact mask-free initial temperature and leaves source untouched', () => {
    const args = input();
    const before = structuredClone(args.sourceDocument);
    const result = buildCreativeInitialDocumentV1(args);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('initial refused');
    expect(result.document.layers[0]!.effects).toEqual([{ id: 'warm', type: 'color-temperature',
      params: { temperature: .18, tint: 0 }, enabled: true, opacity: 1 }]);
    expect(result.document.layers[0]!.hasMask).toBe(false);
    expect(result.document.layers).toHaveLength(1);
    expect(args.sourceDocument).toEqual(before);
    result.document.layers[0]!.offset.x = 1;
    expect(args.sourceDocument).toEqual(before);
  });
  it('refuses masked, transformed, locked, effect-bearing and multilayer inputs', () => {
    for (const mutate of [
      (doc: ReturnType<typeof source>) => { doc.layers[0]!.hasMask = true; },
      (doc: ReturnType<typeof source>) => { doc.layers[0]!.rotation = 1; },
      (doc: ReturnType<typeof source>) => { doc.layers[0]!.locked = true; },
      (doc: ReturnType<typeof source>) => { doc.layers[0]!.effects.push({ id: 'foreign', type: 'exposure', params: {}, enabled: true }); },
      (doc: ReturnType<typeof source>) => { doc.layers.push(structuredClone(doc.layers[0]!)); },
    ]) {
      const args = input(); mutate(args.sourceDocument);
      expect(buildCreativeInitialDocumentV1(args)).toEqual({ ok: false, code: 'unsupported-target' });
    }
  });
});
