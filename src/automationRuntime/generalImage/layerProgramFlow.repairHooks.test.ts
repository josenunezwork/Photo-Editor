import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { GROUND_CONTACT_RUNG, RESIDUE_MATTE_RUNG, residueMattePartId } from '@/lib/automation/generalImage/layerProgramRepair';
import { contactShadowBoxesFor, hostPartsAtlas, runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';

// Counts every call the flow's ladder makes into the two host hooks (rule 12: the guard shows it reaches them).
const hooks = vi.hoisted(() => ({ ladder: 0, recolorResidue: 0, recolorResidueInBox: 0, contactShadowBoxes: 0,
  residue: [] as (false | 'measured')[], inBox: [] as (number | null)[] }));
vi.mock('@/lib/automation/generalImage/layerProgramRepair', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/layerProgramRepair')>();
  const nextRepairWithContext: typeof actual.nextRepairWithContext = (program, doubt, context) => {
    hooks.ladder++;
    const recolorResidue = context?.recolorResidue;
    const recolorResidueInBox = context?.recolorResidueInBox;
    const contactShadowBoxes = context?.contactShadowBoxes;
    return actual.nextRepairWithContext(program, doubt, context && {
      ...context,
      ...(recolorResidue ? { recolorResidue: (id: string) => {
        hooks.recolorResidue++;
        const answer = recolorResidue(id);
        hooks.residue.push(answer);
        return answer;
      } } : {}),
      ...(recolorResidueInBox ? { recolorResidueInBox: (id: string, box: Parameters<typeof recolorResidueInBox>[1]) => {
        hooks.recolorResidueInBox++;
        const answer = recolorResidueInBox(id, box);
        hooks.inBox.push(answer);
        return answer;
      } } : {}),
      ...(contactShadowBoxes ? { contactShadowBoxes: (id: string) => { hooks.contactShadowBoxes++; return contactShadowBoxes(id); } } : {}),
    });
  };
  return { ...actual, nextRepairWithContext };
});

const size = { width: 96, height: 96 };
const rect = (x: number, y: number, w: number, h: number) => {
  const mask = new Uint8Array(size.width * size.height);
  for (let yy = y; yy < y + h; yy++) mask.fill(255, yy * size.width + x, yy * size.width + x + w);
  return mask;
};
const product = rect(24, 16, 48, 64);
const backdrop = product.map(v => (v ? 0 : 255));
// Island of the old finish the recolour misses (16 px, over the 9 px minimum).
const island = rect(44, 40, 4, 4);
const SILVER = [182, 184, 188] as const, BRONZE = [128, 98, 62] as const, WHITE = 236;

function photo(): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < product.length; i++) data.set(product[i] ? [...SILVER, 255] : [WHITE, WHITE, WHITE, 255], i * 4);
  return { ...size, data };
}
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size,
  getMask: (ref, _grid, roi) => {
    const mask = 'part' in ref ? ({ product, backdrop } as Record<string, Uint8Array>)[ref.part] : undefined;
    return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null;
  },
  isReliable: () => true, listParts: () => ['product', 'backdrop'], listPicks: () => [],
};
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 24, y: 16, width: 48, height: 64 },
  tilt: null, corners: [], logoReference: false, upscale: false, localSkills: 'qualified', localSkillSegmentation: true,
  parts: [{ id: 'product', kind: 'product', label: 'mailbox', reliable: true, box: { left: 2500, top: 1667, right: 7500, bottom: 8333 } },
    { id: 'backdrop', kind: 'backdrop', label: 'backdrop', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };

const recolorLayer = (red: number): Extract<Layer, { kind: 'patch' }> => ({ id: 'recolor', kind: 'patch', where: { part: 'product' }, detail: 'none',
  source: { op: 'recolor-surface', params: { left: 2500, top: 1667, right: 7500, bottom: 8333, red, green: 98, blue: 62 } } });
const shadowLayer = (strength: number): Extract<Layer, { kind: 'patch' }> => ({ id: 'shadow', kind: 'patch', where: { part: 'backdrop' },
  protect: { part: 'product' }, detail: 'none', source: { op: 'studio-shadow', params: { light: 'top-front', strength } } });

const residueDoubt: Doubt = { findingId: 'f-residue', layerId: 'recolor', primitive: 'seam', about: 'where', from: 'review', gating: true,
  repairable: true, box: { left: 4400, top: 3900, right: 5200, bottom: 4800 }, note: 'Silver residue left at the door-gap junction.' };
const shadowDoubt: Doubt = { findingId: 'f-shadow', layerId: 'shadow', primitive: 'edit-effect', about: 'intent', from: 'review', gating: true,
  repairable: true, box: { left: 1000, top: 8000, right: 9000, bottom: 9300 }, note: 'No visible soft contact shadow under the mailbox.' };

const at = (raster: Raster, x: number, y: number) => {
  const sx = Math.floor(x * raster.width / size.width), sy = Math.floor(y * raster.height / size.height);
  const o = (sy * raster.width + sx) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!] as const;
};

type Case = 'r06' | 'r01';
async function run(kind: Case, firstTryPasses = false, r06Doubt: Doubt = residueDoubt) {
  let reviews = 0;
  const ops: string[] = [];
  const touchUpWrites: number[] = [];
  let attempts: string[] = [];
  let finalProgram = null as LayerProgram | null;
  const plan = kind === 'r06' ? recolorLayer(128) : shadowLayer(0.5);
  const input: LayerProgramFlowInput = {
    programId: `hooks-${kind}`, sourceSha256: 'a'.repeat(64), goal: kind === 'r06' ? 'Make the mailbox bronze.' : 'Add a soft contact shadow.',
    workingSource: photo(), scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } },
    onProgram: program => { finalProgram = program; attempts = program.attempts.map(item => `${item.rung}/${item.outcome}`); },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [plan],
          intent: [{ id: `i-${plan.id}`, layerId: plan.id, say: input.goal! }], summary: input.goal! }
      // The model's repair turn retries the same op with a parameter change: the "same op failed twice" precondition.
      : { kind: 'layer-program-repair', targetLayerId: plan.id, queries: [], reframe: null, summary: 'Retry the same op.',
          replacementLayers: [kind === 'r06' ? recolorLayer(130) : shadowLayer(0.8)] },
    review: async overview => {
      reviews++;
      if (firstTryPasses) return { state: 'clean', doubts: [] };
      if (kind === 'r06') {
        const [r, , b] = at(overview.after, 45, 41);
        return Math.abs(r - b) < 20 ? { state: 'partial', doubts: [r06Doubt] } : { state: 'clean', doubts: [] };
      }
      const [r] = at(overview.after, 48, 82);
      return r > 200 ? { state: 'partial', doubts: [shadowDoubt] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop, alpha) => {
      const op = 'op' in operation ? operation.op : JSON.stringify(operation);
      ops.push(op);
      const data = crop.data.slice();
      let written = 0;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const p = y * crop.width + x;
        if (!alpha[p]) continue;
        const g = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (op === 'recolor-surface') {
          // A whole-surface pass misses the island; a pass over a small residue matte recolours everything it gets.
          if (island[g] && alpha.filter(Boolean).length > 200) continue;
          data.set(BRONZE, p * 4);
          written++;
        } else if (op === 'ground-composite') {
          if (product[g] || y + crop.roi.y < 78) continue;
          data.set([150, 150, 150], p * 4);
        }
        // studio-shadow: renders nothing visible (the invisible studio shadow of the R01 runs).
      }
      if (op === 'recolor-surface' && alpha.filter(Boolean).length <= 200) touchUpWrites.push(written);
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, ops, attempts, touchUpWrites, reviews, program: finalProgram as LayerProgram | null };
}

beforeEach(() => {
  hooks.ladder = 0; hooks.recolorResidue = 0; hooks.recolorResidueInBox = 0; hooks.contactShadowBoxes = 0; hooks.residue = []; hooks.inBox = [];
});

describe('repair ladder host hooks are wired into the flow', () => {
  it('R06: after the same recolour failed twice the ladder measures the residue and the residue-matte touch-up clears it', async () => {
    const { outcome, attempts, touchUpWrites, program } = await run('r06');
    // The residue sits inside the critic's box: the residue-first choice declines and the ladder keeps main's order.
    expect(hooks.inBox[0], attempts.join(',')).toBeGreaterThan(0);
    expect(hooks.recolorResidue, attempts.join(',')).toBeGreaterThanOrEqual(1);
    expect(hooks.residue).toContain('measured');
    expect(hooks.contactShadowBoxes).toBe(0);
    const residueAt = attempts.findIndex(item => item.startsWith(`${RESIDUE_MATTE_RUNG}/`));
    // Reached only after a same-op repair turn (rule: a parameter change is not a new attempt).
    expect(residueAt, attempts.join(',')).toBeGreaterThan(attempts.findIndex(item => item.startsWith('model:repair-layer/')));
    expect(attempts.findIndex(item => item.startsWith('model:repair-layer/')), attempts.join(',')).toBeGreaterThanOrEqual(0);
    // The touch-up layer is bound to the registered residue part and wrote only the residue (16 px island + 1 px rim).
    const touch = program?.pre.find(layer => layer.kind === 'patch' && layer.over === 'recolor'
      && 'part' in layer.where && layer.where.part === residueMattePartId('recolor'));
    expect(touch, JSON.stringify(program?.pre)).toBeDefined();
    expect(touchUpWrites.at(-1)).toBe(36);
    expect(outcome.status, attempts.join(',')).toBe('completed');
  });

  it('R06 with the critic box beside the residue (live R06-r1): the residue-matte rung comes first, no rolled-back rungs', async () => {
    // The critic boxes the lower door seam; the measured residue (the island) is above it, inside the matte.
    const besideDoubt: Doubt = { ...residueDoubt, findingId: 'f-beside', box: { left: 4400, top: 6000, right: 5200, bottom: 6800 } };
    const { outcome, attempts, touchUpWrites, reviews } = await run('r06', false, besideDoubt);
    expect(hooks.recolorResidueInBox, attempts.join(',')).toBe(1);
    expect(hooks.inBox).toEqual([0]);
    // main: ring-expand, touch-up-over and a model repair turn before the residue rung (three reviewed drafts more).
    expect(attempts, attempts.join(',')).toEqual([`${RESIDUE_MATTE_RUNG}/applied`]);
    expect(reviews).toBe(2);
    expect(touchUpWrites.at(-1)).toBe(36);
    expect(outcome.status, attempts.join(',')).toBe('completed');
  });

  it('R01: after the same studio shadow failed twice the ladder swaps in the ground-composite contact shadow', async () => {
    const { outcome, attempts, ops } = await run('r01');
    expect(hooks.contactShadowBoxes, attempts.join(',')).toBeGreaterThanOrEqual(1);
    expect(hooks.recolorResidue).toBe(0);
    const contactAt = attempts.findIndex(item => item.startsWith(`${GROUND_CONTACT_RUNG}/`));
    expect(contactAt, attempts.join(',')).toBeGreaterThan(attempts.findIndex(item => item.startsWith('model:repair-layer/')));
    expect(attempts.findIndex(item => item.startsWith('model:repair-layer/')), attempts.join(',')).toBeGreaterThanOrEqual(0);
    expect(ops).toContain('ground-composite');
    expect(outcome.status, attempts.join(',')).toBe('completed');
  });

  it.each(['r06', 'r01'] as const)('%s: a first-try pass never calls either hook (main behaviour unchanged)', async kind => {
    const { outcome, attempts } = await run(kind, true);
    expect(outcome.status).toBe('completed');
    expect(attempts).toEqual([]);
    expect(hooks.ladder).toBe(0);
    expect(hooks.recolorResidue).toBe(0);
    expect(hooks.recolorResidueInBox).toBe(0);
    expect(hooks.contactShadowBoxes).toBe(0);
  });
});

describe('hostPartsAtlas', () => {
  it('answers exactly as the base atlas until a part is registered, then serves it reliably on both grids', () => {
    const parts = new Map<string, Uint8Array>();
    const wrapped = hostPartsAtlas(atlas, parts);
    expect(wrapped.getMask({ part: 'product' }, 'working')).toBe(product);
    expect(wrapped.getMask({ part: 'recolor_residue' }, 'working')).toBeNull();
    parts.set('recolor_residue', island);
    expect(wrapped.isReliable({ part: 'recolor_residue' })).toBe(true);
    expect(wrapped.getMask({ part: 'recolor_residue' }, 'working')).toEqual(island);
    expect(wrapped.getMask({ part: 'recolor_residue' }, 'native-roi', { x: 44, y: 40, width: 4, height: 4 })).toEqual(new Uint8Array(16).fill(255));
  });
});

describe('contactShadowBoxesFor', () => {
  it('prefers a measured floor, falls back to the base band only on a plain backdrop, and refuses without a subject', () => {
    const floor = { left: 0, top: 8000, right: 10000, bottom: 10000 };
    expect(contactShadowBoxesFor({ ...scene, parts: [...scene.parts, { id: 'floor', kind: 'floor', label: 'floor', reliable: true, box: floor }] })?.floor)
      .toEqual(floor);
    const band = contactShadowBoxesFor(scene)!;
    expect(band.subject).toEqual({ left: 2500, top: 1667, right: 7500, bottom: 8333 });
    expect(band.floor.top).toBeLessThan(band.subject.bottom);
    expect(band.floor.bottom).toBeGreaterThan(band.subject.bottom);
    expect(contactShadowBoxesFor({ ...scene, backdrop: 'uncertain' })).toBeNull();
    expect(contactShadowBoxesFor({ ...scene, subject: null })).toBeNull();
  });
});
