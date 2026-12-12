import { describe, expect, it } from 'vitest';
import { runLayerProgramFlow, type LayerProgramFlowInput } from '@/automationRuntime/generalImage/layerProgramFlow';
import type { LayerProgramWireScene } from './layerProgramContract';
import { isTouchUpRung, measureKeptDetailRepaint, RESIDUE_MATTE_RUNG, TOUCH_UP_KEPT_DETAIL_MAX_PIXELS, TOUCH_UP_KEPT_DETAIL_REASON } from './layerProgramRepair';
import type { LayerProgramExecutionResult } from './layerProgramRunner';
import type { Doubt, Layer, PartAtlas, Raster } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';

// Live t5 (locker recolour, w-liveproof12 M arm): the whole-surface recolour kept the handle plates, the critic flagged
// the fringe around them as protected detail, and the box touch-up and the residue-matte touch-up re-ran the recolour
// over a small region, where the worker's hardware detection lost its context, and painted the plates. Synthetic
// pixels only: a grey door with a grey handle plate the base recolour keeps.

const size = { width: 96, height: 96 };
const rect = (x: number, y: number, w: number, h: number) => {
  const mask = new Uint8Array(size.width * size.height);
  for (let yy = y; yy < y + h; yy++) mask.fill(255, yy * size.width + x, yy * size.width + x + w);
  return mask;
};
const product = rect(24, 16, 48, 64);
const backdrop = product.map(v => (v ? 0 : 255));
// The handle plate: 10 x 14 px, under the 6.5% of a surface pass the worker's hardware detection keeps.
const plate = rect(30, 40, 10, 14);
const plateBox = { left: 2900, top: 3900, right: 4300, bottom: 5900 };
const PAINT = [176, 178, 182] as const, METAL = [170, 172, 176] as const, NAVY = [20, 40, 100] as const, WHITE = 236;

function photo(): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < product.length; i++) data.set(plate[i] ? [...METAL, 255] : product[i] ? [...PAINT, 255] : [WHITE, WHITE, WHITE, 255], i * 4);
  return { ...size, data };
}
// Touch-up queries ground to their box on the door (live: the mark-stroke query covered the critic's box).
const queryMasks = new Map<string, Uint8Array>();
const boxMask = (box: { left: number; top: number; right: number; bottom: number }) => {
  const x0 = Math.floor(box.left * size.width / 10000), y0 = Math.floor(box.top * size.height / 10000);
  const x1 = Math.ceil(box.right * size.width / 10000), y1 = Math.ceil(box.bottom * size.height / 10000);
  return rect(x0, y0, x1 - x0, y1 - y0).map((v, i) => (v && product[i] ? 255 : 0));
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size,
  getMask: (ref, _grid, roi) => {
    const mask = 'part' in ref ? ({ product, backdrop } as Record<string, Uint8Array>)[ref.part] ?? queryMasks.get(ref.part) : undefined;
    return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null;
  },
  isReliable: () => true, listParts: () => ['product', 'backdrop'], listPicks: () => [], listEdgeProtectedParts: () => [],
};
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 24, y: 16, width: 48, height: 64 },
  tilt: null, corners: [], logoReference: false, upscale: false, localSkills: 'qualified', localSkillSegmentation: true,
  parts: [{ id: 'product', kind: 'product', label: 'locker', reliable: true, box: { left: 2500, top: 1667, right: 7500, bottom: 8333 } },
    { id: 'backdrop', kind: 'backdrop', label: 'backdrop', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
const recolor: Extract<Layer, { kind: 'patch' }> = { id: 'recolor', kind: 'patch', where: { part: 'product' }, detail: 'none',
  source: { op: 'recolor-surface', params: { left: 2500, top: 1667, right: 7500, bottom: 8333, red: NAVY[0], green: NAVY[1], blue: NAVY[2] } } };

const at = (raster: Raster, x: number, y: number) => {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!] as const;
};
const platePainted = (raster: Raster) => {
  let painted = 0;
  for (let i = 0; i < plate.length; i++) if (plate[i] && raster.data[i * 4 + 2]! - raster.data[i * 4]! > 40) painted++;
  return painted;
};

type Finding = 'protected-detail' | 'seam';
async function run(finding: Finding) {
  const journal: string[] = [];
  let attempts: string[] = [];
  let reasons: string[] = [];
  let reviews = 0;
  const doubt: Doubt = finding === 'protected-detail'
    ? { findingId: 'f-hw', layerId: 'recolor', primitive: 'protected-detail', about: 'where', from: 'review', gating: true, repairable: true,
        box: plateBox, note: 'Light fringe around the handle plate; the mask bites into the hardware.' }
    // A plain residue seam away from any hardware: the touch-up is the repair and must stand as before.
    : { findingId: 'f-seam', layerId: 'recolor', primitive: 'seam', about: 'what', from: 'review', gating: true, repairable: true,
        box: { left: 5600, top: 2000, right: 6600, bottom: 3000 }, note: 'Grey residue left at the door seam.' };
  const seamIsland = rect(56, 21, 4, 4);
  queryMasks.clear();
  const input: LayerProgramFlowInput = {
    programId: `touchup-${finding}`, sourceSha256: 'b'.repeat(64), goal: 'Make the locker navy. Keep everything else the same.',
    workingSource: photo(), scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: entry => {
      const near = 'near' in entry.query && entry.query.near ? entry.query.near : { left: 0, top: 0, right: 10000, bottom: 10000 };
      queryMasks.set(entry.id, boxMask(near));
      return { kind: 'resolved', id: entry.id, reliable: true, box: near };
    },
    competitionConfig: { enabledKinds: { removal: false } },
    onJournal: (_kind, text) => { journal.push(text); },
    onProgram: program => {
      attempts = program.attempts.map(item => `${item.rung}/${item.outcome}`);
      reasons = program.attempts.map(item => item.reason ?? '');
    },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [recolor],
          intent: [{ id: 'i-recolor', layerId: 'recolor', say: input.goal! }], summary: input.goal! }
      : { kind: 'layer-program-repair', targetLayerId: 'recolor', queries: [], reframe: null, summary: 'Retry the recolour.',
          replacementLayers: [recolor] },
    review: async overview => {
      reviews++;
      // The critic misses a painted plate (live: the damaged draft was delivered); it repeats its finding otherwise.
      if (platePainted(overview.after) > 0) return { state: 'clean', doubts: [] };
      if (finding === 'seam') {
        const [r, , b] = at(overview.after, 57, 22);
        return Math.abs(r - b) < 20 ? { state: 'partial', doubts: [doubt] } : { state: 'clean', doubts: [] };
      }
      return { state: 'partial', doubts: [doubt] };
    },
    runSource: (operation, crop, alpha) => {
      const data = crop.data.slice();
      const area = alpha.filter(Boolean).length;
      let plateArea = 0;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        if (alpha[y * crop.width + x] && plate[(y + crop.roi.y) * size.width + x + crop.roi.x]) plateArea++;
      }
      // The worker keeps a fitting only while it is a small part of the pass (detectRecolorHardware's 6.5% bound).
      const keepsPlate = plateArea < area * 0.065;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const p = y * crop.width + x;
        if (!alpha[p] || !('op' in operation) || operation.op !== 'recolor-surface') continue;
        const g = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (plate[g] && keepsPlate) continue;
        // A whole-surface pass misses the seam island; a smaller pass recolours it.
        if (seamIsland[g] && area > 400) continue;
        data.set(NAVY, p * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  const execution = 'execution' in outcome ? outcome.execution as LayerProgramExecutionResult | null : null;
  return { outcome, attempts, reasons, reviews, journal, execution };
}

describe('touch-up rungs never repaint kept detail', () => {
  it('t5: the box touch-up over a protected-detail finding that paints the handle plate is refused; the plate stays metal', async () => {
    const { outcome, attempts, reasons, journal, execution } = await run('protected-detail');
    const touchUps = attempts.filter(item => isTouchUpRung(item));
    expect(touchUps.length, attempts.join(',')).toBeGreaterThanOrEqual(1);
    // Every touch-up that ran was rolled back for repainting kept detail; none was kept.
    expect(touchUps.every(item => item.endsWith('/superseded')), attempts.join(',')).toBe(true);
    expect(attempts.findIndex(item => isTouchUpRung(item))).toBeGreaterThanOrEqual(0);
    expect(reasons[attempts.findIndex(item => isTouchUpRung(item))]).toBe(TOUCH_UP_KEPT_DETAIL_REASON);
    // Rule 12: the flow reached the measure, once per touch-up, and it counted the plate interior.
    const checks = journal.filter(line => line.startsWith('Touch-up kept-detail check'));
    expect(checks.length, journal.join('\n')).toBe(touchUps.length);
    expect(Number(/: (\d+) px/.exec(checks[0]!)?.[1])).toBeGreaterThan(TOUCH_UP_KEPT_DETAIL_MAX_PIXELS);
    expect(execution, outcome.status).not.toBeNull();
    expect(platePainted(execution!.raster), attempts.join(',')).toBe(0);
    for (let i = 0; i < plate.length; i++) {
      if (plate[i]) expect([...at(execution!.raster, i % size.width, Math.floor(i / size.width))]).toEqual([...METAL]);
    }
  });

  it('a touch-up over a seam away from kept detail still stands (no keep region: the check never fires)', async () => {
    const { outcome, attempts, journal, execution } = await run('seam');
    expect(attempts.some(item => isTouchUpRung(item) && item.endsWith('/applied')), attempts.join(',')).toBe(true);
    expect(journal.some(line => line.startsWith('Touch-up kept-detail check')), journal.join('\n')).toBe(false);
    expect(outcome.status).toBe('completed');
    expect(platePainted(execution!.raster)).toBe(0);
  });
});

describe('measureKeptDetailRepaint', () => {
  it('guards every touch-up rung (box, fallback, residue matte) and no other', () => {
    expect(['host:touch-up-over', 'host:touch-up-over:fallback', RESIDUE_MATTE_RUNG].every(isTouchUpRung)).toBe(true);
    expect(['host:adjust-matte:ring-expand', 'host:adjust-matte:over-ring-expand', 'model:repair-layer'].some(isTouchUpRung)).toBe(false);
  });

  const source = photo();
  const paint = (base: Raster, mask: Uint8Array) => {
    const data = new Uint8Array(base.data);
    for (let i = 0; i < mask.length; i++) if (mask[i]) data.set(NAVY, i * 4);
    return { ...size, data };
  };
  const surface = product.map((v, i) => (v && !plate[i] ? 255 : 0));
  const before = paint(source, surface);

  it('counts the repainted interior of a plate the draft kept, inside a critic keep box', () => {
    const after = paint(before, plate);
    // 10 x 14 plate, 2 px inset: 6 x 10 interior.
    expect(measureKeptDetailRepaint({ source, before, after, keep: null, keepBoxes: [plateBox] })).toBe(60);
  });

  it('counts the same plate as a protected part, and nothing outside every keep region', () => {
    const after = paint(before, plate);
    expect(measureKeptDetailRepaint({ source, before, after, keep: plate, keepBoxes: [] })).toBe(60);
    expect(measureKeptDetailRepaint({ source, before, after, keep: null, keepBoxes: [{ left: 6000, top: 6000, right: 7000, bottom: 7000 }] })).toBe(0);
    expect(measureKeptDetailRepaint({ source, before, after, keep: null, keepBoxes: [] })).toBeNull();
  });

  it('leaves a repainted fringe around kept detail (the repair) and a repaint of pixels the draft already changed', () => {
    // A 1 px old-colour fringe the draft left around the plate, then painted by the touch-up.
    const fringe = rect(29, 39, 12, 16).map((v, i) => (v && !plate[i] ? 255 : 0));
    const withFringe = paint(source, surface.map((v, i) => (v && !fringe[i] ? 255 : 0)));
    expect(measureKeptDetailRepaint({ source, before: withFringe, after: paint(withFringe, fringe), keep: null, keepBoxes: [plateBox] })).toBe(0);
    // Repainting already-recoloured door paint inside the box changes nothing the draft kept.
    const repaint = paint(before, rect(40, 40, 3, 14));
    const shifted = { ...repaint, data: repaint.data.map((v, i) => (i % 4 === 2 && rect(40, 40, 3, 14)[i >> 2] ? 140 : v)) };
    expect(measureKeptDetailRepaint({ source, before, after: shifted, keep: null, keepBoxes: [plateBox] })).toBe(0);
  });
});
