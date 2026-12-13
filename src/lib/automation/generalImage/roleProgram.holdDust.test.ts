import { describe, expect, it } from 'vitest';
import { countSubjectComponents } from '@/lib/automation/generalImage/roleProgram';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { recordedRoleAtlasFromPixelsV1 } from '@/lib/automation/recorded/recordedRoleAtlas';

// One product on a white backdrop with sparse dark dust specks (single pixels) on part of the backdrop.
const W = 1000, H = 1000;
function photo(density: number, second = false) {
  const d = new Uint8ClampedArray(W * H * 4); let s = 7; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4; const product = (x >= 150 && x < 550 && y >= 200 && y < 800) || (second && x >= 700 && x < 950 && y >= 300 && y < 700); const speck = !product && x >= 700 && r() < density;
    const v = product ? 60 : speck ? 150 : 246; d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  const atlas = recordedRoleAtlasFromPixelsV1({ width: W, height: H, data: d });
  const document = { width: W, height: H, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: W, height: H } }] };
  return { sourceSha256: 'f'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const where = { role: 'subject' };
const step = { id: 's1', say: 'B', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'B', where, node: { type: 'brightness-contrast', params: { brightness: 0.3 } } }, binding: { kind: 'role', where }, status: 'decided' } as unknown as RecordedStepV1;
const held: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'a', name: 'A', createdAt: '2026-12-12T00:00:00.000Z', steer: null,
  constraints: [{ kind: 'hold-if', role: 'subject', count: 'more-than-one' } as RecordedConstraintV1], steps: [step] };
describe('one product + backdrop dust is not two products', () => {
  for (const density of [0.001, 0.002, 0.005, 0.01]) {
    it(`dust density ${density * 100}% over the right 30% of the backdrop`, () => {
      const p = photo(density);
      expect(p.atlas.listParts()).toContain('subject');
      const mask = p.atlas.getMask({ part: 'subject' }, 'working')!;
      let dust = 0; for (let y = 0; y < H; y++) for (let x = 700; x < W; x++) if (mask[y * W + x]! > 127) dust++;
      console.log('DUST', density, 'dust px', dust, 'count', countSubjectComponents(mask, W, H));
      expect(countSubjectComponents(mask, W, H)).toBe(1);
      expect(planRecordedReplayV1(compileRecordedForReplayV1(held), p).status).not.toBe('held');
    });
  }
  it('two real products with the same dust still count two and hold', () => {
    const p = photo(0.01, true);
    const mask = p.atlas.getMask({ part: 'subject' }, 'working')!;
    expect(countSubjectComponents(mask, W, H)).toBe(2);
    expect(planRecordedReplayV1(compileRecordedForReplayV1(held), p).status).toBe('held');
  });
});

type Rect = readonly [number, number, number, number];
function rects(size: number, list: readonly Rect[]): Uint8Array {
  const out = new Uint8Array(size * size);
  for (const [x0, y0, x1, y1] of list) for (let y = y0; y < y1; y++) out.fill(255, y * size + x0, y * size + x1);
  return out;
}
describe('thin-wire single products stay one (F1)', () => {
  it('a 1 px wire outline alone is one product', () => {
    const size = 1000;
    const m = rects(size, [[200, 200, 800, 201], [200, 799, 800, 800], [200, 200, 201, 800], [799, 200, 800, 800]]);
    expect(countSubjectComponents(m, size, size)).toBe(1);
  });
  it('two bodies joined by a 1 px wire are one product', () => {
    const size = 1000;
    expect(countSubjectComponents(rects(size, [[100, 400, 300, 600], [700, 400, 900, 600], [300, 500, 700, 501]]), size, size)).toBe(1);
  });
  it('a solid body with a long 1 px wire handle is one product', () => {
    const size = 1000;
    expect(countSubjectComponents(rects(size, [[100, 300, 400, 700], [400, 500, 950, 501], [949, 200, 950, 800]]), size, size)).toBe(1);
  });
});

// Review round 1 repros: sparse-but-real products and heavy single-pixel dust, through the real atlas path.
function atlasMask(w: number, h: number, paint: (x: number, y: number, r: () => number) => number | null) {
  const d = new Uint8ClampedArray(w * h * 4); let s = 11; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const v = paint(x, y, r) ?? 246; d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255; }
  const mask = recordedRoleAtlasFromPixelsV1({ width: w, height: h, data: d }).getMask({ part: 'subject' }, 'working');
  if (!mask) throw new Error('no subject');
  return mask;
}
// Open wire rack: vertical 3 px bars every `pitch` px joined by a 3 px base, open top (its interior is backdrop).
const rack = (x: number, y: number, x0: number, x1: number, y0: number, y1: number, pitch: number) =>
  x >= x0 && x < x1 && y >= y0 && y < y1 && ((x - x0) % pitch < 3 || y >= y1 - 3);
describe('sparse products and heavy dust (review round 1)', () => {
  it('a 2 px wire-frame product with a small solid detached part beside it is one product', () => {
    const size = 1000;
    const frame = rects(size, [[50, 200, 650, 202], [50, 798, 650, 800], [50, 200, 52, 800], [648, 200, 650, 800], [800, 470, 850, 520]]);
    expect(countSubjectComponents(frame, size, size)).toBe(1);
  });
  it('a solid box beside an open wire rack is two products (2400 px)', () => {
    const m = atlasMask(2400, 2400, (x, y) => (x >= 200 && x < 900 && y >= 600 && y < 1800) || rack(x, y, 1300, 2200, 500, 1900, 60) ? 60 : null);
    expect(countSubjectComponents(m, 2400, 2400)).toBe(2);
  });
  it('a solid box beside an open wire rack is two products (1000 px)', () => {
    const m = atlasMask(1000, 1000, (x, y) => (x >= 80 && x < 380 && y >= 250 && y < 750) || rack(x, y, 550, 920, 200, 800, 25) ? 60 : null);
    expect(countSubjectComponents(m, 1000, 1000)).toBe(2);
  });
  for (const density of [0.02, 0.03, 0.04, 0.06, 0.1]) {
    it(`a small product (4% of the frame) with ${density * 100}% dust on the right 30% is one product (2000 px)`, () => {
      const m = atlasMask(2000, 2000, (x, y, r) => (x >= 300 && x < 700 && y >= 800 && y < 1200) ? 60 : (x >= 1400 && r() < density ? 150 : null));
      expect(countSubjectComponents(m, 2000, 2000)).toBe(1);
    });
  }
  it('a product with 2x2 dust clumps over the right 30% is one product (3000 px)', () => {
    const clump = new Set<number>(); let s = 3; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let y = 0; y < 3000; y += 2) for (let x = 2100; x < 3000; x += 2) if (r() < 0.01) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) clump.add((y + b) * 3000 + x + a);
    const m = atlasMask(3000, 3000, (x, y) => (x >= 450 && x < 1650 && y >= 600 && y < 2400) ? 60 : clump.has(y * 3000 + x) ? 150 : null);
    expect(countSubjectComponents(m, 3000, 3000)).toBe(1);
  });
  for (const size of [1000, 2000, 3000]) {
    it(`a solid box beside an open rack of 1 px bars is two products (${size} px)`, () => {
      const k = size / 1000; const list: Rect[] = [[80 * k, 250 * k, 380 * k, 750 * k], [550 * k, 800 * k - 1, 920 * k, 800 * k]];
      for (let x = 550 * k; x < 920 * k; x += 25 * k) list.push([x, 200 * k, x + 1, 800 * k]);
      expect(countSubjectComponents(rects(size, list), size, size)).toBe(2);
    });
  }
});
