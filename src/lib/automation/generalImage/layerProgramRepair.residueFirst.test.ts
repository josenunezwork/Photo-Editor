import { describe, expect, it, vi } from 'vitest';
import type { Attempt, Doubt, Layer, LayerProgram, NormRect } from './layerProgramTypes';
import { applyHostRepairStep, nextRepairWithContext, RESIDUE_MATTE_RUNG, residueMattePartId, type NextRepairContext } from './layerProgramRepair';

// Programs and findings as recorded by the 2026-12-11 04:30 live runs (text receipts only, no pixels): R06-r1 (bronze
// recolour, residue at the door-seam junctions, ring-expand and touch-up-over both reviewed and rolled back) and t5-r1
// (navy recolour, a fringe at the handle recesses, touch-up-over kept).
const r06Source = { op: 'recolor-surface', params: { left: 2560, top: 440, right: 7400, bottom: 8680, red: 140, green: 100, blue: 55,
  featherPx: 0, protectHardware: true, unmixEdges: true } } as const;
const r06Layer: Extract<Layer, { kind: 'patch' }> = { id: 'recolor', kind: 'patch', where: { pick: 1 },
  protect: { union: [{ pick: 4 }, { pick: 5 }] }, source: r06Source, detail: 'none' };
const t5Layer: Extract<Layer, { kind: 'patch' }> = { id: 'recolor', kind: 'patch', where: { pick: 1 },
  protect: { union: [{ pick: 5 }, { pick: 2 }] },
  source: { op: 'recolor-surface', params: { left: 2630, top: 220, right: 7370, bottom: 9810, red: 20, green: 40, blue: 100 } },
  detail: 'preserve-hf' };
const program = (layers: readonly Layer[], attempts: readonly Attempt[] = []): LayerProgram => ({
  programId: 'rc', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Recolour the mailbox.', layerId: 'recolor' }],
  queries: [], pre: layers, reframe: null, post: [], attempts,
});
const finding = (box: NormRect | null, over: Partial<Doubt> = {}): Doubt => ({
  layerId: 'recolor', primitive: 'seam', about: 'where', from: 'review', gating: true, repairable: true, box,
  note: 'Unrecoloured grey cross-shaped residue at the door seam intersections.', ...over,
});
const r06Box: NormRect = { left: 4400, top: 5300, right: 4900, bottom: 5700 };
const t5Box: NormRect = { left: 3700, top: 4150, right: 4300, bottom: 5000 };

/** A residue hook answering `inBox` residue pixels, counting every call (rule 12: the ladder reaches it). */
function residueHook(inBox: number | null) {
  return vi.fn((_layerId: string, _box: NormRect) => inBox);
}
const rung = (step: ReturnType<typeof nextRepairWithContext>) => ('rung' in step ? step.rung : step.kind);

describe('residue-first repair choice on a recolour layer', () => {
  it('R06: residue measured outside the reviewed box takes the residue-matte rung first, before ring-expand', () => {
    const recolorResidueInBox = residueHook(0);
    const step = nextRepairWithContext(program([r06Layer]), finding(r06Box), { imageServicesAllowed: false, recolorResidueInBox });
    expect(step).toMatchObject({ kind: 'host-step', action: 'touch-up-over', rung: RESIDUE_MATTE_RUNG, layerId: 'recolor' });
    expect(recolorResidueInBox).toHaveBeenCalledTimes(1);
    expect(recolorResidueInBox).toHaveBeenCalledWith('recolor', r06Box);
    // The same over layer the distinct-mechanism rung builds: the recolour's own source over the registered residue part.
    if (step.kind !== 'host-step') throw new Error('expected a host step');
    const repaired = applyHostRepairStep(program([r06Layer]), step, finding(r06Box), 'att-1');
    expect(repaired.pre.find(layer => layer.id !== 'recolor')).toMatchObject({ kind: 'patch', over: 'recolor',
      where: { part: residueMattePartId('recolor') }, protect: r06Layer.protect, source: r06Source, detail: 'none' });
  });

  it.each([
    ['seam', 'what'], ['surface', 'what'], ['surface', 'where'], ['edit-effect', 'where'], ['edit-effect', 'what'],
  ] as const)('R06: a boxed %s/%s finding takes it too', (primitive, about) => {
    const recolorResidueInBox = residueHook(0);
    const step = nextRepairWithContext(program([r06Layer]), finding(r06Box, { primitive, about }), { recolorResidueInBox });
    expect(rung(step)).toBe(RESIDUE_MATTE_RUNG);
    expect(recolorResidueInBox).toHaveBeenCalledTimes(1);
  });

  it('R06: after ring-expand was rolled back (main order) the next choice is still residue-matte, not touch-up-over', () => {
    const rolledBack: Attempt = { attemptId: 'att-1', layerId: 'recolor', rung: 'host:adjust-matte:ring-expand',
      sourceKind: 'source:op:recolor-surface', outcome: 'superseded', costMicros: 0, reason: 'The repair did not improve the reviewed draft.' };
    const step = nextRepairWithContext(program([r06Layer], [rolledBack]), finding(r06Box), { recolorResidueInBox: residueHook(0) });
    expect(rung(step)).toBe(RESIDUE_MATTE_RUNG);
  });

  it('t5: residue inside the reviewed box keeps main ring-expand, then the box touch-up', () => {
    const recolorResidueInBox = residueHook(1790);
    const first = nextRepairWithContext(program([t5Layer]), finding(t5Box), { recolorResidueInBox });
    expect(rung(first)).toBe('host:adjust-matte:ring-expand');
    expect(first).toEqual(nextRepairWithContext(program([t5Layer]), finding(t5Box)));
    const noOp: Attempt = { attemptId: 'att-1', layerId: 'recolor', rung: 'host:adjust-matte:ring-expand',
      sourceKind: 'source:op:recolor-surface', outcome: 'superseded', costMicros: 0, reason: 'The repair leaves the same pixels at full size.' };
    const second = nextRepairWithContext(program([t5Layer], [noOp]), finding(t5Box), { recolorResidueInBox });
    expect(rung(second)).toBe('host:touch-up-over');
    expect(second).toEqual(nextRepairWithContext(program([t5Layer], [noOp]), finding(t5Box)));
  });

  it('no measured residue, or no hook, is byte-identical to main', () => {
    const main = nextRepairWithContext(program([r06Layer]), finding(r06Box));
    expect(rung(main)).toBe('host:adjust-matte:ring-expand');
    expect(nextRepairWithContext(program([r06Layer]), finding(r06Box), { recolorResidueInBox: residueHook(null) })).toEqual(main);
    // The older hook alone (the distinct-mechanism measure) is not asked on a first repair, as before.
    const recolorResidue = vi.fn(() => 'measured' as const);
    expect(nextRepairWithContext(program([r06Layer]), finding(r06Box), { recolorResidue })).toEqual(main);
    expect(recolorResidue).not.toHaveBeenCalled();
  });

  it('never asks the hook off its finding kinds, layers or once the residue rung was tried', () => {
    const recolorResidueInBox = residueHook(0);
    const ctx: NextRepairContext = { imageServicesAllowed: false, recolorResidueInBox };
    const cases: [LayerProgram, Doubt][] = [
      [program([r06Layer]), finding(null)],
      [program([r06Layer]), finding(r06Box, { about: 'intent' })],
      [program([r06Layer]), finding(r06Box, { primitive: 'protected-detail' })],
      [program([r06Layer]), finding(r06Box, { primitive: 'composition' })],
      [program([r06Layer]), finding(r06Box, { primitive: 'intent', about: 'what' })],
      // The residue over layer itself (R06's over-ring-expand rung stays as main).
      [program([r06Layer, { ...r06Layer, id: 'recolor_over_4', over: 'recolor', where: { part: residueMattePartId('recolor') } }]),
        finding(r06Box, { layerId: 'recolor_over_4' })],
      [program([{ id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { pick: 1 },
        source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' }]), finding(r06Box, { layerId: 'shadow' })],
      [program([{ id: 'remove-text', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }]),
        finding(r06Box, { layerId: 'remove-text', primitive: 'edit-effect' })],
      [program([r06Layer], [{ attemptId: 'att-1', layerId: 'recolor', rung: RESIDUE_MATTE_RUNG, sourceKind: 'source:op:recolor-surface',
        outcome: 'superseded', costMicros: 0, reason: 'The repair did not improve the reviewed draft.' }]), finding(r06Box)],
    ];
    for (const [p, d] of cases) {
      const withHook = nextRepairWithContext(p, d, ctx);
      expect(rung(withHook), `${d.layerId} ${d.primitive}/${d.about}`).not.toBe(RESIDUE_MATTE_RUNG);
      expect(withHook).toEqual(nextRepairWithContext(p, d, { imageServicesAllowed: false }));
    }
    expect(recolorResidueInBox).not.toHaveBeenCalled();
  });
});
