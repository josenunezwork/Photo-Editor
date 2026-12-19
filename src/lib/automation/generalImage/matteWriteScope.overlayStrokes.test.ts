import { describe, expect, it } from 'vitest';
import type { Layer, LayerProgram, PartAtlas, PartAtlasPartMeta, Source } from './layerProgramTypes';
import { layerWriteScope } from './matteWriteScope';

// A caption crossing a product: its overlay-strokes area lies half on the product, half on the backdrop. Live (photo 03,
// 2026-12-18) the write scope admitted the product under the strokes only for `remove-mark`, so a LaMa fill on the
// strokes wrote 1,910 of 140,511 pixels (the strokes on the backdrop) and the flat ring fill, scoped another way, won.

const W = 40, H = 20;
const size = { width: W, height: H };
const product = new Uint8Array(W * H);
const strokes = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if (x < 24) product[y * W + x] = 255;
  if (y >= 6 && y < 14 && x >= 12 && x < 36) strokes[y * W + x] = 255;
}
const meta = (id: string, kind: string): PartAtlasPartMeta => ({ id, kind, label: id, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
  coverage: 0.5, dominantRgb: [200, 200, 200], reliable: true });
const masks: Record<string, Uint8Array> = { product, strokes };
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size,
  getMask: ref => ('part' in ref ? masks[ref.part] ?? null : null),
  getMarkCore: ref => ('part' in ref && ref.part === 'strokes' ? strokes : null),
  isReliable: () => true, listPicks: () => [], listParts: () => ['product', 'strokes'],
  listEdgeProtectedParts: () => [],
  getPartMeta: ref => ('part' in ref ? meta(ref.part, ref.part === 'product' ? 'product' : 'mark') : null),
  listPartMeta: () => [meta('product', 'product'), meta('strokes', 'mark')],
};

function written(source: Source, kind: 'overlay-strokes' | 'find'): { onProduct: number; offProduct: number } {
  const layer: Layer = { id: 'remove-text', kind: 'patch', where: { part: 'strokes' }, source, detail: 'none' };
  const program: LayerProgram = {
    programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0, pre: [layer], post: [], reframe: null, attempts: [],
    queries: [{ id: 'strokes', query: kind === 'find' ? { kind: 'find', noun: 'text', count: 'one' } : { kind: 'overlay-strokes', near: { left: 0, top: 0, right: 10_000, bottom: 10_000 } } }],
    intent: [{ id: 'text', layerId: 'remove-text', say: 'Remove the text printed over the product' }],
  };
  const scope = layerWriteScope(program, layer, {}, atlas, null, layer.where)!;
  const allowed = scope('working', { x: 0, y: 0, width: W, height: H });
  let onProduct = 0, offProduct = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (!allowed[i] || !strokes[i]) continue;
    if (product[i]) onProduct++; else offProduct++;
  }
  return { onProduct, offProduct };
}

describe('write scope of a local removal on lettering printed over a product', () => {
  it.each<[string, Source]>([['lama', { inpaint: 'lama' }], ['donor', { inpaint: 'donor' }], ['seam', { fill: 'continue-seam' }]])(
    'admits the product under an overlay-strokes area for %s, as for remove-mark', (_name, source) => {
      const fill = written(source, 'overlay-strokes');
      const mark = written({ op: 'remove-mark', params: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }, 'overlay-strokes');
      expect(fill.onProduct).toBe(12 * 8);
      expect(fill).toEqual(mark);
    });

  it('leaves a found mark that is not an overlay-strokes area as it was: the product stays out', () => {
    expect(written({ inpaint: 'lama' }, 'find')).toEqual({ onProduct: 0, offProduct: 12 * 8 });
  });
});
