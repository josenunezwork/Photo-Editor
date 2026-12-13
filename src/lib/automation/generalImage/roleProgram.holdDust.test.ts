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
