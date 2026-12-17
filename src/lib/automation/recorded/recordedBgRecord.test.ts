// rec-bgrecord: on a clean light-grey or beige studio backdrop, "the product" is judged on the product Try on found
// (not held as "Couldn't find the product's outline"), products are counted there too, and a background selection no
// detector names is asked, never bound silently to the whole canvas. Synthetic scenes only (generated shapes, no photos).
import { describe, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { generalizeSelectionV1 } from './recordedGeneralize';
import { recordedAdmitSubjectV1, recordedJudgedProductsV1, recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedTryOnRenderV1 } from './useRecordedReplayDraft';

type Px = readonly [number, number, number];
const NAVY: Px = [28, 38, 88];
const W = 320, H = 240;
const BACKDROPS: Readonly<Record<string, Px>> = { 'light grey': [196, 196, 198], beige: [232, 218, 186], 'near-white': [247, 247, 247] };

/** Products as ellipses (centre x, centre y, radius x, radius y; fractions of the frame) on a flat backdrop. */
function scene(backdrop: Px, products: readonly (readonly [number, number, number, number])[] = [[0.5, 0.52, 0.2, 0.3]]): RecordedRoleSampleV1 {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inside = products.some(([cx, cy, rx, ry]) => ((x / W - cx) / rx) ** 2 + ((y / H - cy) / ry) ** 2 <= 1);
    data.set([...(inside ? NAVY : backdrop), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

/** A busy frame: a coarse random checkerboard of saturated colours, no plain backdrop anywhere. */
function busy(): RecordedRoleSampleV1 {
  const data = new Uint8Array(W * H * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const tiles: Px[] = [];
  for (let i = 0; i < 40 * 30; i++) tiles.push([Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256)]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...tiles[Math.floor(y / 8) * 40 + Math.floor(x / 8)]!, 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}

const brightenProduct = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.3 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const productAutomation: RecordedAutomationV1 = {
  schema: 'recorded-automation-v1', id: 'a', name: 'Brighter product', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints: [], steps: [brightenProduct],
};

describe('"the product" on a plain backdrop (recordedAdmitSubjectV1, recordedJudgedProductsV1)', () => {
  for (const name of ['light grey', 'beige'] as const) {
    it(`admits the product on a ${name} backdrop, so a product step applies in Try on and the run`, async () => {
      const sample = scene(BACKDROPS[name]!);
      expect(await recordedAdmitSubjectV1(sample, 'a'.repeat(64))).toBe(true);
      const { replay, roleTier } = await recordedTryOnRenderV1(productAutomation, sample);
      expect(replay.status).not.toBe('held');
      expect(roleTier).toBe('rendered');
    });

    it(`counts two products on a ${name} backdrop as two`, async () => {
      const two = scene(BACKDROPS[name]!, [[0.25, 0.5, 0.13, 0.3], [0.75, 0.5, 0.13, 0.3]]);
      expect((await recordedJudgedProductsV1(two)).count).toBe(2);
      expect((await recordedJudgedProductsV1(scene(BACKDROPS[name]!))).count).toBe(1);
    });
  }

  it('near-white is judged as before (the light flood found the backdrop)', async () => {
    const sample = scene(BACKDROPS['near-white']!);
    expect(await recordedAdmitSubjectV1(sample, 'b'.repeat(64))).toBe(true);
    expect((await recordedJudgedProductsV1(scene(BACKDROPS['near-white']!, [[0.25, 0.5, 0.13, 0.3], [0.75, 0.5, 0.13, 0.3]]))).count).toBe(2);
  });

  it('a busy frame still has no product: not admitted, counted 0', async () => {
    expect(await recordedAdmitSubjectV1(busy(), 'c'.repeat(64))).toBe(false);
    expect(await recordedJudgedProductsV1(busy())).toEqual({ count: 0, ambiguous: false });
  });
});

describe('a background no detector names (ruleUnnamedBackgroundV1)', () => {
  const DOC = { width: W, height: H, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: W, height: H } }] };
  /** A selection: 1 outside the ellipse (cx, cy, rx, ry), 0 inside; no ellipse is Select All. */
  const selectAllBut = (hole: readonly [number, number, number, number] | null) => {
    const data = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      data[y * W + x] = hole && ((x / W - hole[0]) / hole[2]) ** 2 + ((y / H - hole[1]) / hole[3]) ** 2 <= 1 ? 0 : 1;
    }
    return { width: W, height: H, data };
  };
  const isWholeFrame = (binding: { kind: string }) => JSON.stringify(binding) === JSON.stringify({ kind: 'role', where: { role: 'full-frame' } })
    || JSON.stringify(binding) === JSON.stringify({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1, y1: 1 });

  for (const [label, hole] of [['a large', [0.5, 0.52, 0.2, 0.3]], ['a small', [0.5, 0.5, 0.06, 0.08]]] as const) {
    it(`Select Background around ${label} product on a busy photo is asked, offering "the background", never decided as the whole frame`, () => {
      const sample = busy();
      const atlas = recordedRoleAtlasFromPixelsV1(sample);
      expect(atlas.listParts()).toEqual(['whole-photo']);
      const context = buildRecordedStepContextV1(DOC, selectAllBut(hole), atlas);
      expect(context.backdrop).toBe('none');
      const result = generalizeSelectionV1(context.selection, context);
      expect(result.status).toBe('needs-decision');
      expect(result.candidates[0]).toEqual({ kind: 'role', where: { role: 'backdrop' } });
    });
  }

  it('with no atlas at all (no thumbnail yet) the same selection is asked too', () => {
    const context = buildRecordedStepContextV1(DOC, selectAllBut([0.5, 0.52, 0.2, 0.3]), null);
    expect(generalizeSelectionV1(context.selection, context).status).toBe('needs-decision');
  });

  it('Select All stays the whole photo, decided', () => {
    const context = buildRecordedStepContextV1(DOC, selectAllBut(null), recordedRoleAtlasFromPixelsV1(busy()));
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.status).toBe('decided');
    expect(isWholeFrame(result.binding)).toBe(true);
  });

  it('a backdrop that was found keeps deciding "the background"', () => {
    const sample = scene(BACKDROPS['near-white']!);
    const context = buildRecordedStepContextV1(DOC, selectAllBut([0.5, 0.52, 0.2, 0.3]), recordedRoleAtlasFromPixelsV1(sample));
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.status).toBe('decided');
    expect(result.binding).toEqual({ kind: 'role', where: { role: 'backdrop' } });
  });
});
