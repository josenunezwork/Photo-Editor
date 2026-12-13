import { describe, expect, it } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { reparseHostLayerProgram } from './layerProgramFlow';

const RECT = { left: 2500, top: 2500, right: 5000, bottom: 7500 };
const host = (where: unknown, protect?: unknown): LayerProgram => ({
  programId: 'host-rect', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Brighten the fixed place.', layerId: 'l1' }], queries: [],
  pre: [{ id: 'l1', kind: 'adjust', where, ...(protect ? { protect } : {}), node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }],
  reframe: null, post: [], attempts: [],
} as unknown as LayerProgram);
const verdict = (c: LayerProgram, b: LayerProgram) => (reparseHostLayerProgram(c, b) ? 'ACCEPTED' : 'refused');

describe('RE-VERIFY reparseHostLayerProgram: a candidate never adds, moves or widens a fixed place', () => {
  const base = host({ rect: RECT });
  it('sanity: identical candidate accepted, box-free on box-free accepted', () => {
    expect(verdict(base, base)).toBe('ACCEPTED');
    const plain = host({ pick: 1 });
    expect(verdict(plain, plain)).toBe('ACCEPTED');
    expect(verdict(host({ rect: RECT }), plain)).toBe('refused');
  });
  it('R1 inverting the fixed place ({ not: rect }) is refused', () => {
    console.log('R1', verdict(host({ not: { rect: RECT } }), base));
    expect(verdict(host({ not: { rect: RECT } }), base)).toBe('refused');
  });
  it('R2 widening it ({ union: [rect, pick] }) is refused', () => {
    console.log('R2', verdict(host({ union: [{ rect: RECT }, { pick: 1 }] }), base));
    expect(verdict(host({ union: [{ rect: RECT }, { pick: 1 }] }), base)).toBe('refused');
  });
  it('R3 moving it from where to protect on the same layer is refused', () => {
    console.log('R3', verdict(host({ pick: 1 }, { rect: RECT }), base));
    expect(verdict(host({ pick: 1 }, { rect: RECT }), base)).toBe('refused');
  });
  it('R4 dropping a rect protection is refused', () => {
    const b = host({ pick: 1 }, { rect: RECT });
    console.log('R4', verdict(host({ pick: 1 }), b));
    expect(verdict(host({ pick: 1 }), b)).toBe('refused');
  });
});
