import { describe, expect, it, vi } from 'vitest';
import type { Attempt, Doubt, LayerProgram } from './layerProgramTypes';
import {
  applyHostRepairStep,
  GROUND_CONTACT_RUNG,
  GROUND_CONTACT_STRENGTH,
  nextRepairWithContext,
  RESIDUE_MATTE_RUNG,
  residueMattePartId,
  type NextRepairContext,
} from './layerProgramRepair';

// Programs and attempt histories as recorded by the 2026-12-10 agency runs (text receipts only, no pixels).
const frame = { kind: 'frame', width: 0, height: 0, square: true, margin: 0.1, marginPixels: null, subject: { pick: 1 },
  padding: [255, 255, 255] } as const;
const r01 = (strength: number, reframe: LayerProgram['reframe'], attempts: readonly Attempt[]): LayerProgram => ({
  programId: 'r01', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i2', say: 'Add a soft contact shadow.', layerId: 'shadow' }],
  queries: [],
  pre: [{ id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { pick: 1 },
    source: { op: 'studio-shadow', params: { light: 'top-front', strength } }, detail: 'none' }],
  reframe, post: [], attempts,
});
const shadowRepaired: Attempt = { attemptId: 'att-1', layerId: 'shadow', rung: 'model:repair-layer',
  sourceKind: 'source:op:studio-shadow', outcome: 'applied', costMicros: 0, replacementLayerIds: ['shadow'] };
const shadowDoubt = (about: Doubt['about']): Doubt => ({
  layerId: 'shadow', primitive: 'edit-effect', about, from: 'review', gating: true, repairable: true,
  box: { left: 1000, top: 8700, right: 8900, bottom: 9300 }, note: 'No visible soft contact shadow under the mailbox.',
});
const boxes = { subject: { left: 2500, top: 500, right: 7500, bottom: 8800 }, floor: { left: 1000, top: 8700, right: 8900, bottom: 9300 } };

const recolor = { op: 'recolor-surface', params: { left: 2560, top: 440, right: 7400, bottom: 8680, red: 128, green: 98, blue: 62 } } as const;
const r06 = (attempts: readonly Attempt[]): LayerProgram => ({
  programId: 'r06', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Make it bronze.', layerId: 'recolor-bronze' }],
  queries: [],
  pre: [{ id: 'recolor-bronze', kind: 'patch', where: { part: 'product' }, protect: { pick: 2 }, source: recolor, detail: 'preserve-hf' }],
  reframe: null, post: [], attempts,
});
const superseded = (n: number, rung: string): Attempt => ({ attemptId: `att-${n}`, layerId: 'recolor-bronze', rung,
  sourceKind: 'source:op:recolor-surface', outcome: 'superseded', costMicros: 0, reason: 'The repair did not improve the reviewed draft.' });
const r06History = [superseded(1, 'host:adjust-matte:ring-expand'), superseded(2, 'host:touch-up-over'), superseded(3, 'model:repair-layer')];
const residueDoubt: Doubt = {
  layerId: 'recolor-bronze', primitive: 'seam', about: 'where', from: 'review', gating: true, repairable: true,
  box: { left: 4500, top: 3900, right: 6100, bottom: 7400 }, note: 'Silver star-shaped residue at door-gap junctions.',
};
const r06Tried = new Set(['host:adjust-matte:ring-expand', 'host:touch-up-over', 'model:repair-layer']);

describe('distinct repair mechanism after the same op failed twice', () => {
  it('main behaviour without the host hooks: R01 and R06 still end in cannot-meet (byte-identical ladder)', () => {
    for (const about of ['what', 'intent'] as const) {
      const step = nextRepairWithContext(r01(0.8, null, [shadowRepaired]), shadowDoubt(about), { imageServicesAllowed: false });
      expect(step.kind).toBe('cannot-meet');
    }
    const step = nextRepairWithContext(r06(r06History), residueDoubt, { imageServicesAllowed: false, triedForFinding: r06Tried });
    expect(step.kind).toBe('cannot-meet');
  });

  it.each(['what', 'intent'] as const)('R01 (%s): offers the ground-composite contact shadow instead of cannot-meet', about => {
    const contactShadowBoxes = vi.fn(() => boxes);
    const step = nextRepairWithContext(r01(0.8, null, [shadowRepaired]), shadowDoubt(about), {
      imageServicesAllowed: false, contactShadowBoxes,
    });
    expect(step).toMatchObject({ kind: 'host-step', action: 'retry-source', rung: GROUND_CONTACT_RUNG, layerId: 'shadow' });
    const source = step.kind === 'host-step' && 'source' in step.patch ? step.patch.source : null;
    expect(source).toEqual({ op: 'ground-composite', params: {
      left: 2500, top: 500, right: 7500, bottom: 8800, floorLeft: 1000, floorTop: 8700, floorRight: 8900, floorBottom: 9300,
      harmonize: 0, contact: GROUND_CONTACT_STRENGTH,
    } });
    expect(contactShadowBoxes).toHaveBeenCalledTimes(1);
    // Once tried, the ladder moves on to cannot-meet rather than repeating it.
    const after = nextRepairWithContext(r01(0.8, null, [shadowRepaired, { ...shadowRepaired, attemptId: 'att-2',
      rung: GROUND_CONTACT_RUNG, sourceKind: 'source:op:ground-composite', outcome: 'superseded' }]), shadowDoubt(about), {
      imageServicesAllowed: false, contactShadowBoxes,
    });
    expect(after.kind).toBe('cannot-meet');
  });

  it('R01 as recorded (square reframe): the contact swap is not offered, the contract refuses ground-composite there', () => {
    const contactShadowBoxes = vi.fn(() => boxes);
    const step = nextRepairWithContext(r01(0.8, frame, [shadowRepaired]), shadowDoubt('intent'), {
      imageServicesAllowed: false, contactShadowBoxes,
    });
    expect(step.kind).toBe('cannot-meet');
    expect(contactShadowBoxes).not.toHaveBeenCalled();
  });

  it('never fires before the same op ran twice: first draft goes to the model repair turn as before', () => {
    const contactShadowBoxes = vi.fn(() => boxes);
    const recolorResidue = vi.fn(() => 'measured' as const);
    const first = nextRepairWithContext(r01(0.4, null, []), shadowDoubt('intent'), { imageServicesAllowed: false, contactShadowBoxes });
    expect(first).toMatchObject({ kind: 'model-prompt', rung: 'model:repair-layer' });
    // A model turn that already changed the op does not count as the same op failing twice.
    const otherOp = nextRepairWithContext(r01(0.8, null, [{ ...shadowRepaired, sourceKind: 'source:op:harmonize-appearance' }]),
      shadowDoubt('intent'), { imageServicesAllowed: false, contactShadowBoxes });
    expect(otherOp.kind).toBe('cannot-meet');
    const r06First = nextRepairWithContext(r06([]), residueDoubt, { imageServicesAllowed: false, recolorResidue });
    expect(r06First).toMatchObject({ rung: 'host:adjust-matte:ring-expand' });
    expect(contactShadowBoxes).not.toHaveBeenCalled();
    expect(recolorResidue).not.toHaveBeenCalled();
  });

  it('R06: offers the residue-matte over layer with the same recolour source, then cannot-meet', () => {
    const recolorResidue = vi.fn(() => 'measured' as const);
    const program = r06(r06History);
    const step = nextRepairWithContext(program, residueDoubt, { imageServicesAllowed: false, triedForFinding: r06Tried, recolorResidue });
    expect(step).toMatchObject({ kind: 'host-step', action: 'touch-up-over', rung: RESIDUE_MATTE_RUNG });
    expect(recolorResidue).toHaveBeenCalledWith('recolor-bronze');
    if (step.kind !== 'host-step') throw new Error('expected host step');
    const repaired = applyHostRepairStep(program, step, residueDoubt, 'att-4');
    const over = repaired.pre.find(layer => layer.id !== 'recolor-bronze')!;
    expect(over).toMatchObject({ kind: 'patch', over: 'recolor-bronze', where: { part: residueMattePartId('recolor-bronze') },
      protect: { pick: 2 }, source: recolor, detail: 'none' });
    // No mark-stroke query: the host-registered residue part is the whole matte.
    expect(repaired.queries).toEqual([]);
    expect(repaired.attempts.at(-1)).toMatchObject({ rung: RESIDUE_MATTE_RUNG, replacementLayerIds: [over.id] });
    const again = nextRepairWithContext({ ...repaired, pre: program.pre, attempts: [...repaired.attempts.slice(0, -1),
      { ...repaired.attempts.at(-1)!, outcome: 'superseded' }] }, residueDoubt,
    { imageServicesAllowed: false, triedForFinding: new Set([...r06Tried, RESIDUE_MATTE_RUNG]), recolorResidue });
    expect(again.kind).toBe('cannot-meet');
  });

  it('R06: a residue the host did not measure keeps cannot-meet', () => {
    const step = nextRepairWithContext(r06(r06History), residueDoubt, {
      imageServicesAllowed: false, triedForFinding: r06Tried, recolorResidue: () => false,
    });
    expect(step.kind).toBe('cannot-meet');
  });
});
