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

describe('review round 1 repros not covered above (sonnet B and E)', () => {
  it('a single open wire rack and a 120 px dark sticker on the backdrop is one product (3000 px)', () => {
    const m = atlasMask(3000, 3000, (x, y) => rack(x, y, 600, 2000, 700, 2300, 120) || (x >= 2500 && x < 2620 && y >= 1400 && y < 1520) ? 60 : null);
    expect(countSubjectComponents(m, 3000, 3000)).toBe(1);
  });
  it('a product with a soft separated shadow on a noisy backdrop gives a count (2000 px)', () => {
    const m = atlasMask(2000, 2000, (x, y, r) => {
      if (x >= 300 && x < 1000 && y >= 400 && y < 1400) return 60;
      const n = (r() - 0.5) * 20;
      if (x >= 1250 && x < 1900 && y >= 1300 && y < 1700) return Math.round(246 - 70 * (1 - Math.abs(x - 1575) / 325) + n);
      return Math.round(246 + n * 0.3);
    });
    expect(countSubjectComponents(m, 2000, 2000)).toBe(1);
  });
});

// Review round 2: a pixel's immediate neighbourhood cannot tell a slanted wire from a dust clump; its connected
// component's extent can. Slanted 1 px wires must keep their weight; clumped dust of any small size must not count.
const lcg = (seed: number) => { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
function slantedRack(size: number, angle: number): Uint8Array {
  const k = size / 1000; const m = rects(size, [[80 * k, 250 * k, 380 * k, 750 * k], [550 * k, 800 * k - 1, 920 * k, 800 * k]]);
  const t = Math.tan((angle * Math.PI) / 180);
  for (let y = 200 * k; y < 800 * k; y++) for (let x = 550 * k; x < 920 * k; x++) {
    const u = Math.round(x - (800 * k - y) / t); if (((u % (25 * k)) + 25 * k) % (25 * k) === 0) m[y * size + x] = 255;
  }
  return m;
}
// Clumps: each c x c block over x >= 1400 of a 2000 px frame is on with probability `density`.
function clumped(c: number, density: number, seed = 5): Uint8Array {
  const size = 2000; const m = rects(size, [[300, 800, 700, 1200]]); const r = lcg(seed);
  for (let y = 0; y < size - c; y += c) for (let x = 1400; x < size - c; x += c) if (r() < density) for (let b = 0; b < c; b++) m.fill(255, (y + b) * size + x, (y + b) * size + x + c);
  return m;
}
describe('slanted wires keep their weight (review round 2)', () => {
  for (const size of [1000, 2000, 3000]) for (const angle of [45, 30]) {
    it(`a solid box beside a rack of 1 px bars slanted ${angle} degrees is two products (${size} px)`, () => {
      expect(countSubjectComponents(slantedRack(size, angle), size, size)).toBe(2);
    });
  }
  for (const size of [2000, 3000]) {
    it(`through the atlas, a solid box beside a rack of 1 px 45-degree bars is two products (${size} px)`, () => {
      const k = size / 1000;
      const m = atlasMask(size, size, (x, y) => {
        if (x >= 80 * k && x < 380 * k && y >= 250 * k && y < 750 * k) return 60;
        if (x >= 550 * k && x < 920 * k && y >= 200 * k && y < 800 * k && ((x + y) % (25 * k) === 0 || y === 800 * k - 1)) return 60;
        return null;
      });
      expect(countSubjectComponents(m, size, size)).toBe(2);
    });
  }
  for (const size of [1000, 2000, 3000]) {
    it(`a solid box beside a 45-degree 1 px wire lattice basket is two products (${size} px)`, () => {
      const k = size / 1000; const p = 30 * k; const m = rects(size, [[80 * k, 250 * k, 380 * k, 750 * k]]);
      for (let y = 220 * k; y < 780 * k; y++) for (let x = 520 * k; x < 920 * k; x++) if ((x + y) % p === 0 || (((x - y) % p) + p) % p === 0) m[y * size + x] = 255;
      expect(countSubjectComponents(m, size, size)).toBe(2);
    });
  }
  it('a 1 px diamond wire outline beside a box stays below the floors, as at base (1000 px)', () => {
    const size = 1000; const m = rects(size, [[80, 250, 380, 750]]);
    for (let y = 320; y <= 680; y++) { const d = 180 - Math.abs(y - 500); m[y * size + 735 - d] = 255; m[y * size + 735 + d] = 255; }
    expect(countSubjectComponents(m, size, size)).toBe(1);
  });
});
describe('clumped dust never counts (review round 2)', () => {
  for (const c of [2, 3]) for (const density of [0.005, 0.01, 0.02, 0.03, 0.04, 0.06]) {
    it(`a small product with ${c}x${c} dust clumps on ${density * 100}% of blocks is one product (2000 px)`, () => {
      expect(countSubjectComponents(clumped(c, density), 2000, 2000)).toBe(1);
    });
  }
  for (const density of [0.015, 0.02, 0.03]) {
    it(`through the atlas, a small product with 2x2 clumps on ${density * 100}% of blocks is one product (2000 px)`, () => {
      const W = 2000; const r = lcg(5); const clump = new Uint8Array(W * W);
      for (let y = 0; y < W - 2; y += 2) for (let x = 1400; x < W - 2; x += 2) if (r() < density) clump[y * W + x] = clump[y * W + x + 1] = clump[(y + 1) * W + x] = clump[(y + 1) * W + x + 1] = 1;
      const m = atlasMask(W, W, (x, y) => (x >= 300 && x < 700 && y >= 800 && y < 1200) ? 60 : clump[y * W + x] ? 150 : null);
      expect(countSubjectComponents(m, W, W)).toBe(1);
    });
  }
  for (const [size, density] of [[3000, 0.02], [2000, 0.02], [1000, 0.02], [3000, 0.015], [2000, 0.015]] as const) {
    it(`through the atlas, a product with 2x2 clumps (${density * 100}%) on the right 30% is one product (${size} px)`, () => {
      const clump = new Set<number>(); const r = lcg(3);
      for (let y = 0; y < size; y += 2) for (let x = 0.7 * size; x < size; x += 2) if (r() < density) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) clump.add((y + b) * size + x + a);
      const k = size / 1000;
      const m = atlasMask(size, size, (x, y) => (x >= 150 * k && x < 350 * k && y >= 400 * k && y < 600 * k) ? 60 : clump.has(y * size + x) ? 150 : null);
      expect(countSubjectComponents(m, size, size)).toBe(1);
    });
  }
  it('a wide 3000x1000 frame, small product and 6% single-pixel dust is one product', () => {
    const w = 3000, h = 1000; const m = new Uint8Array(w * h); const r = lcg(9);
    for (let y = 400; y < 600; y++) m.fill(255, y * w + 300, y * w + 500);
    for (let y = 0; y < h; y++) for (let x = 2100; x < w; x++) if (r() < 0.06) m[y * w + x] = 255;
    expect(countSubjectComponents(m, w, h)).toBe(1);
  });
});
describe('dashed and wire products (review round 2)', () => {
  // Dashes of 40 px on, 6 px off: longer than the substantial extent (two cell sides, 15.6 px at 1000 px).
  const dashed = (m: Uint8Array, size: number, x0: number, y0: number, x1: number, y1: number, pitch: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const bar = (x - x0) % pitch === 0 || y === y1 - 1;
      if (bar && (y - y0 + x - x0) % 46 < 40) m[y * size + x] = 255;
    }
  };
  it('a single dashed 1 px wire product is one product (1000 px)', () => {
    const size = 1000; const m = new Uint8Array(size * size); dashed(m, size, 300, 200, 700, 800, 25);
    expect(countSubjectComponents(m, size, size)).toBe(1);
  });
  it('a solid box beside a dashed 1 px wire rack is two products (1000 px)', () => {
    const size = 1000; const m = rects(size, [[80, 250, 380, 750]]); dashed(m, size, 550, 200, 920, 800, 25);
    expect(countSubjectComponents(m, size, size)).toBe(2);
  });
  for (const size of [1000, 2000, 3000]) {
    it(`a solid box beside a 1 px wire grid basket is two products (${size} px)`, () => {
      const k = size / 1000; const m = rects(size, [[80 * k, 250 * k, 380 * k, 750 * k]]);
      for (let y = 220 * k; y < 780 * k; y++) for (let x = 520 * k; x < 920 * k; x++) if ((x - 520 * k) % (30 * k) === 0 || (y - 220 * k) % (30 * k) === 0) m[y * size + x] = 255;
      expect(countSubjectComponents(m, size, size)).toBe(2);
    });
  }
});
