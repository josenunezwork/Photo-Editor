import { describe, expect, it } from 'vitest';

import type { PartAtlas } from './layerProgramTypes';
import { compileRoleProgramToLayerProgram } from './roleProgram';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from './roleProgramTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { recordedBatchRouteV1, toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';

type Rect = readonly [number, number, number, number];
function facts(size: number, parts: Readonly<Record<string, readonly Rect[]>>, native = size) {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => {
    const mask = new Uint8Array(size * size);
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return [id, mask] as const;
  }));
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: native, height: native },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const box = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
  ...brighten, id, literal: { ...brighten.literal, id }, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });

const layer = (where: RoleMatteExpr, protect?: RoleMatteExpr): RoleLayer => ({ id: 'l1', kind: 'adjust', intent: 'Brighten.', where,
  ...(protect ? { protect } : {}), node: { type: 'brightness-contrast', params: { brightness: 0.4 } } } as RoleLayer);
const programOf = (where: RoleMatteExpr, protect?: RoleMatteExpr): RoleProgram => {
  const base = toProjectRoleMethodProgram(compileRecordedV1(automationOf([brighten])))!;
  return { ...base, pre: [layer(where, protect)], post: [] };
};
const compile = (program: RoleProgram, photo: ReturnType<typeof facts>) =>
  compileRoleProgramToLayerProgram(program, { sourceSha256: photo.sourceSha256, atlas: photo.atlas, tier: 'browser-only' });

describe('roleProgram box edges agree with the recorded binder', () => {
  it('P1 a part box that runs off the canvas holds on the role-method batch route as in single replay', () => {
    // Product hugs the right edge (96..128 of 128); the box extends half a product-width to the right of it.
    const photo = facts(128, { subject: [[96, 32, 128, 96]] });
    const compiled = compileRecordedV1(automationOf([box('b1', { role: 'subject' }, 0.5, 0.25, 1.5, 0.75)]));
    const replay = planRecordedReplayV1(compiled, photo);
    expect(replay.status).toBe('held');
    expect(replay.binding.preconditions.find(p => p.stepId === 'b1')?.reason).toBe('box-outside');
    expect(recordedBatchRouteV1(compiled)).toBe('role-method');
    const result = compile(toProjectRoleMethodProgram(compiled)!, photo);
    console.log('P1 batch', JSON.stringify(result.program.pre.map(l => l.where)), 'boxHolds', JSON.stringify(result.boxHolds ?? []));
    expect(result.boxHolds).toEqual(['A fixed place falls off the canvas on this photo.']);
    expect(result.program.pre).toHaveLength(0);
  });

  it('an edge-hugging box, and one within half a pixel of the edge, still compile unchanged', () => {
    const photo = facts(128, { subject: [[96, 32, 128, 96]] });
    const hug = compile(programOf({ box: { x0: 0.5, y0: 0.25, x1: 1, y1: 0.75 }, of: { role: 'subject' } }), photo);
    expect(hug.boxHolds).toBeUndefined();
    expect(hug.program.pre[0]?.where).toEqual({ rect: { left: 8750, top: 3750, right: 10_000, bottom: 6250 } });
    // 0.4 px past the right edge (32 px product: 0.0125 of its width) rounds onto the edge, as the binder allows.
    const near = compile(programOf({ box: { x0: 0.5, y0: 0.25, x1: 1.0125, y1: 0.75 }, of: { role: 'subject' } }), photo);
    expect(near.boxHolds).toBeUndefined();
    expect(near.program.pre[0]?.where).toEqual({ rect: { left: 8750, top: 3750, right: 10_000, bottom: 6250 } });
    // 0.6 px past it holds.
    const past = compile(programOf({ box: { x0: 0.5, y0: 0.25, x1: 1.01875, y1: 0.75 }, of: { role: 'subject' } }), photo);
    expect(past.boxHolds).toEqual(['A fixed place falls off the canvas on this photo.']);
    // A canvas box at the full frame is inside.
    const full = compile(programOf({ box: { x0: 0, y0: 0, x1: 1, y1: 1 } }), photo);
    expect(full.boxHolds).toBeUndefined();
    expect(full.program.pre[0]?.where).toEqual({ rect: { left: 0, top: 0, right: 10_000, bottom: 10_000 } });
  });

  it('a part box off the top-left holds', () => {
    const photo = facts(128, { subject: [[0, 0, 32, 32]] });
    expect(compile(programOf({ box: { x0: -0.5, y0: 0, x1: 0.5, y1: 0.5 }, of: { role: 'subject' } }), photo).boxHolds?.length).toBe(1);
  });

  it('note 1: a box in protect on a part that is absent holds instead of dropping the protection', () => {
    const photo = facts(128, { subject: [[32, 32, 96, 96]] });
    const result = compile(programOf({ role: 'subject' }, { box: { x0: 0, y0: 0, x1: 1, y1: 0.5 }, of: { role: 'corner-marks' } }), photo);
    expect(result.boxHolds).toEqual(['A fixed place on a part could not be placed on this photo.']);
    // A plain absent role in protect keeps main's answer: nothing to protect, no hold.
    const plain = compile(programOf({ role: 'subject' }, { role: 'corner-marks' }), photo);
    expect(plain.boxHolds).toBeUndefined();
    expect(plain.program.pre).toHaveLength(1);
    // A part box in a where of an absent role keeps main's missing-role answer.
    const where = compile(programOf({ box: { x0: 0, y0: 0, x1: 1, y1: 0.5 }, of: { role: 'corner-marks' } }), photo);
    expect(where.boxHolds).toBeUndefined();
    expect(where.missingRequiredRoles).toContain('corner-marks');
  });

  it('note 2: a box that rounds to no pixel on the photo holds on the role-method route', () => {
    const photo = facts(128, { subject: [[32, 32, 96, 96]] });
    // 0.3 px wide on a 128 px grid: inside 0..10000 as a rect, but no pixel is written.
    const thin = compile(programOf({ box: { x0: 0.5, y0: 0.1, x1: 0.5 + 0.3 / 128, y1: 0.9 } }), photo);
    expect(thin.boxHolds).toEqual(['A fixed place is too small to cover a pixel on this photo.']);
    const onePixel = compile(programOf({ box: { x0: 0.5, y0: 0.1, x1: 0.5 + 1 / 128, y1: 0.9 } }), photo);
    expect(onePixel.boxHolds).toBeUndefined();
  });

  describe('fix round 1', () => {
    it('F1 a post-frame box is judged on the frame output grid, as single replay judges it', () => {
      const photo = facts(128, { subject: [[32, 32, 96, 96]] });
      const base = programOf({ role: 'subject' });
      const post: RoleLayer = { ...layer({ box: { x0: 0.5, y0: 0.1, x1: 0.5 + 4 / 1024, y1: 0.9 } }), id: 'p1' };
      const program: RoleProgram = { ...base, pre: [], post: [post],
        reframe: { kind: 'frame', width: 1024, height: 1024, square: true, margin: 0.08, marginPixels: null, padding: 'auto' } };
      // 4 px wide on the 1024 px output it runs on (0.5 px on the 128 px source).
      const wide = compile(program, photo);
      expect(wide.boxHolds).toBeUndefined();
      expect(wide.program.post).toHaveLength(1);
      // 0.3 px on the output holds.
      const thin = compile({ ...program, post: [{ ...post, where: { box: { x0: 0.5, y0: 0.1, x1: 0.5 + 0.3 / 1024, y1: 0.9 } } }] }, photo);
      expect(thin.boxHolds).toEqual(['A fixed place is too small to cover a pixel on this photo.']);
    });

    it('F2 a protect box that runs off the photo is clipped to it, in the batch and in single replay', () => {
      const photo = facts(128, { subject: [[32, 32, 96, 96]], logo: [[112, 0, 128, 16]] });
      const padded: RoleMatteExpr = { box: { x0: -0.25, y0: -0.25, x1: 1.25, y1: 1.25 }, of: { role: 'corner-marks' } };
      const result = compile(programOf({ role: 'subject' }, padded), photo);
      expect(result.boxHolds).toBeUndefined();
      expect(JSON.stringify(result.program.pre[0]?.protect)).toContain('"rect":{"left":8438,"top":0,"right":10000,"bottom":1563}');
      const step = { ...brighten, literal: { ...brighten.literal, protect: padded } } as unknown as RecordedStepV1;
      expect(planRecordedReplayV1(compileRecordedV1(automationOf([step])), photo).status).toBe('ready');
      // A minus subtrahend only keeps the edit out too: clipped, no hold.
      const minus = compile(programOf({ minus: [{ role: 'subject' }, padded] }), photo);
      expect(minus.boxHolds).toBeUndefined();
      // A write box that runs off the photo still holds (P1).
      const write = compile(programOf({ box: { x0: 0, y0: -0.25, x1: 0.5, y1: 0.5 }, of: { role: 'corner-marks' } }), photo);
      expect(write.boxHolds).toEqual(['A fixed place falls off the canvas on this photo.']);
    });

    it('F3 a protect union holds only when every member is absent', () => {
      const photo = facts(128, { subject: [[32, 32, 96, 96]], hardware: [[40, 40, 60, 60]] });
      const of = (role: RoleMatteExpr) => ({ box: { x0: 0, y0: 0, x1: 1, y1: 1 }, of: role }) as RoleMatteExpr;
      const partly = compile(programOf({ role: 'subject' }, { union: [of({ role: 'hardware' }), of({ role: 'corner-marks' })] }), photo);
      expect(partly.boxHolds).toBeUndefined();
      expect(JSON.stringify(partly.program.pre[0]?.protect)).toContain('"rect":{"left":3125,"top":3125,"right":4688,"bottom":4688}');
      // Every member absent: nothing is left to protect what the person marked.
      const none = compile(programOf({ role: 'subject' }, { union: [of({ role: 'corner-marks' }), of({ role: 'margin-text' })] }), photo);
      expect(none.boxHolds).toEqual(['A fixed place on a part could not be placed on this photo.']);
      // A subtrahend with a present member does not hold either.
      const minus = compile(programOf({ minus: [{ role: 'subject' }, { union: [of({ role: 'hardware' }), of({ role: 'corner-marks' })] }] }), photo);
      expect(minus.boxHolds).toBeUndefined();
    });

    it('F4 a pre-frame box is judged on the native grid it is written at, not the working grid', () => {
      const photo = facts(128, { subject: [[32, 32, 96, 96]] }, 1024);
      // 2 native px wide, 0.26 working px.
      const result = compile(programOf({ box: { x0: 0.5, y0: 0.1, x1: 0.5 + 2 / 1024, y1: 0.9 } }), photo);
      expect(result.boxHolds).toBeUndefined();
      expect(result.program.pre[0]?.where).toEqual({ rect: { left: 5000, top: 1000, right: 5020, bottom: 9000 } });
    });
  });
});
