import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, Layer, LayerProgram, PartAtlas, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { GROUND_CONTACT_RUNG, RESIDUE_MATTE_RUNG } from '@/lib/automation/generalImage/layerProgramRepair';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createPaidPatchCache } from './paidPatchCache';

// The post-paid refinement asks the ladder (image services off) with the same residue and contact-shadow hooks as the
// main repair call, so a paid draft whose single leftover is a recolour's residue or a missing contact shadow (on a
// layer beside the paid removal) can take that ONE $0 mechanism rung. Synthetic pixels only.
//
// Counts every hook call the ladder makes, split by whether the paid call had already gone (rule 12: the guard shows it
// reaches the post-paid ladder call, not only the main one).
const hooks = vi.hoisted(() => ({ recolorResidue: 0, contactShadowBoxes: 0, afterPaid: { recolorResidue: 0, contactShadowBoxes: 0 },
  paidGone: false }));
vi.mock('@/lib/automation/generalImage/layerProgramRepair', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/layerProgramRepair')>();
  const nextRepairWithContext: typeof actual.nextRepairWithContext = (program, doubt, context) => {
    const recolorResidue = context?.recolorResidue;
    const contactShadowBoxes = context?.contactShadowBoxes;
    return actual.nextRepairWithContext(program, doubt, context && {
      ...context,
      ...(recolorResidue ? { recolorResidue: (id: string) => {
        hooks.recolorResidue++;
        if (hooks.paidGone) hooks.afterPaid.recolorResidue++;
        return recolorResidue(id);
      } } : {}),
      ...(contactShadowBoxes ? { contactShadowBoxes: (id: string) => {
        hooks.contactShadowBoxes++;
        if (hooks.paidGone) hooks.afterPaid.contactShadowBoxes++;
        return contactShadowBoxes(id);
      } } : {}),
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
// The cable to remove, on the backdrop well away from the product and its floor band.
const cable = rect(4, 4, 14, 10);
// Island of the old finish the recolour misses (16 px, over the 9 px minimum).
const island = rect(44, 40, 4, 4);
const SILVER = [182, 184, 188] as const, BRONZE = [128, 98, 62] as const, WHITE = 236, CABLE = [30, 30, 30] as const;
const paidPx = (i: number) => [200 + i % 7, 201 + i % 5, 199 + i % 3, 255];

function photo(): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < product.length; i++) {
    data.set(product[i] ? [...SILVER, 255] : cable[i] ? [...CABLE, 255] : [WHITE, WHITE, WHITE, 255], i * 4);
  }
  return { ...size, data };
}
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size,
  getMask: (ref, _grid, roi) => {
    const mask = 'part' in ref ? ({ product, backdrop, cable } as Record<string, Uint8Array>)[ref.part] : undefined;
    return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null;
  },
  getMarkCore: (ref, _grid, roi) => 'part' in ref && ref.part === 'cable' ? roi ? projectWriteScope(cable, size, size, roi) : cable : null,
  isReliable: () => true, listParts: () => ['product', 'backdrop', 'cable'], listPicks: () => [], listEdgeProtectedParts: () => [],
};
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 24, y: 16, width: 48, height: 64 },
  tilt: null, corners: [], logoReference: false, upscale: false, localSkills: 'qualified', localSkillSegmentation: true,
  inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [{ id: 'product', kind: 'product', label: 'mailbox', reliable: true, box: { left: 2500, top: 1667, right: 7500, bottom: 8333 } },
    { id: 'backdrop', kind: 'backdrop', label: 'backdrop', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
    { id: 'cable', kind: 'mark', label: 'cable', reliable: true, box: { left: 417, top: 417, right: 1875, bottom: 1458 } }] };

const removal: Extract<Layer, { kind: 'patch' }> = { id: 'cable', kind: 'patch', where: { part: 'cable' }, detail: 'none', source: { inpaint: 'donor' } };
const recolorLayer = (red: number): Extract<Layer, { kind: 'patch' }> => ({ id: 'recolor', kind: 'patch', where: { part: 'product' }, detail: 'none',
  source: { op: 'recolor-surface', params: { left: 2500, top: 1667, right: 7500, bottom: 8333, red, green: 98, blue: 62 } } });
const shadowLayer = (strength: number): Extract<Layer, { kind: 'patch' }> => ({ id: 'shadow', kind: 'patch', where: { part: 'backdrop' },
  protect: { part: 'product' }, detail: 'none', source: { op: 'studio-shadow', params: { light: 'top-front', strength } } });

const cableDoubt: Doubt = { findingId: 'f-cable', layerId: 'cable', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'The cable is still there as a dark silhouette.' };
const residueDoubt: Doubt = { findingId: 'f-residue', layerId: 'recolor', primitive: 'seam', about: 'where', from: 'review', gating: true,
  repairable: true, box: { left: 4400, top: 3900, right: 5200, bottom: 4800 }, note: 'Silver residue left at the door-gap junction.' };
const shadowDoubt: Doubt = { findingId: 'f-shadow', layerId: 'shadow', primitive: 'edit-effect', about: 'intent', from: 'review', gating: true,
  repairable: true, box: { left: 1000, top: 8000, right: 9000, bottom: 9300 }, note: 'No visible soft contact shadow under the mailbox.' };

const at = (raster: Raster, x: number, y: number) => {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!] as const;
};

afterEach(() => { vi.restoreAllMocks(); });
beforeEach(() => {
  hooks.recolorResidue = 0; hooks.contactShadowBoxes = 0; hooks.afterPaid = { recolorResidue: 0, contactShadowBoxes: 0 }; hooks.paidGone = false;
});

type Case = 'r06' | 'r01';
interface RunOptions {
  /** The critic reads the paid draft clean: nothing to refine. */
  readonly paidClean?: boolean;
  /** The ground-composite also paints over the cable's paid fill (must be rolled back). */
  readonly shadowOverPaid?: boolean;
}

async function run(kind: Case, options: RunOptions = {}) {
  const dispatches: Source[] = [];
  const ops: string[] = [];
  let edited = null as Extract<Layer, { kind: 'patch' }> | null;
  let repairTurns = 0;
  let finalProgram = null as LayerProgram | null;
  const editLayer = kind === 'r06' ? recolorLayer(128) : shadowLayer(0.5);
  const leftover = kind === 'r06' ? residueDoubt : shadowDoubt;
  const leftoverPresent = (after: Raster) => {
    if (kind === 'r06') { const [r, , b] = at(after, 45, 41); return Math.abs(r - b) < 20; }
    return at(after, 48, 82)[0] > 200;
  };
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const input: LayerProgramFlowInput = {
    paidPatchCache: createPaidPatchCache(), programId: `refine-hooks-${kind}`, sourceSha256: 'c'.repeat(64),
    goal: kind === 'r06' ? 'Remove the cable and refinish the mailbox.' : 'Remove the cable and add a soft contact shadow.',
    workingSource: photo(), scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    hasImageServiceCapacity: () => true, hasPaidComparisonCapacity: () => true, mayRefineNearMiss: () => true,
    onProgram: program => { finalProgram = program; },
    propose: async context => {
      if (context.mode === 'plan') {
        return { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [removal, editLayer],
          intent: [{ id: 'i-cable', layerId: 'cable', say: 'Remove the cable.' }, { id: `i-${editLayer.id}`, layerId: editLayer.id, say: input.goal! }],
          summary: input.goal! };
      }
      // The edit layer's repair turn retries the same op with a parameter change ("same op failed twice"); the cable's
      // repair turn keeps the local result, so the cable goes to the paid call.
      if (context.repair?.targetLayerId === editLayer.id) {
        repairTurns++;
        edited = kind === 'r06' ? recolorLayer(130) : shadowLayer(0.8);
        return { kind: 'layer-program-repair', targetLayerId: editLayer.id, queries: [], reframe: null, summary: 'Retry the same op.',
          replacementLayers: [edited] };
      }
      return { kind: 'layer-program-cannot-meet', layerId: 'cable', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain.' };
    },
    review: async overview => {
      const after = overview.after;
      if (dispatches.length === 0) {
        // Local drafts: the edit's leftover is reported until its same-op repair turn ran; the cable always is.
        return { state: 'partial', doubts: repairTurns === 0 && leftoverPresent(after) ? [leftover, cableDoubt] : [cableDoubt] };
      }
      if (options.paidClean) return { state: 'clean', doubts: [] };
      // The paid draft: the cable is gone; the critic re-reads the edit's leftover while it is there.
      return leftoverPresent(after) ? { state: 'partial', doubts: [leftover] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop, alpha) => {
      const op = 'op' in operation ? operation.op : 'generative' in operation ? 'generative' : JSON.stringify(operation);
      ops.push(op);
      if (op === 'generative') { dispatches.push(operation); hooks.paidGone = true; }
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const p = y * crop.width + x;
        if (!alpha[p]) continue;
        const g = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (op === 'generative') {
          if (cable[g]) data.set(paidPx(g), p * 4);
        } else if (op === 'recolor-surface') {
          // A whole-surface pass misses the island; a pass over a small residue matte recolours everything it gets.
          if (island[g] && alpha.filter(Boolean).length > 200) continue;
          const red = 'op' in operation && operation.op === 'recolor-surface' ? Number((operation.params as Record<string, unknown>).red) : 0;
          data.set([red, BRONZE[1], BRONZE[2]], p * 4);
        } else if (op === 'ground-composite') {
          if (!product[g] && (y + crop.roi.y >= 78 || (options.shadowOverPaid && cable[g]))) data.set([150, 150, 150], p * 4);
        }
        // Local inpaint and studio-shadow write nothing visible (the cable stays; the invisible studio shadow of R01).
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, ops, dispatches, program: finalProgram as LayerProgram | null };
}

const attemptsOf = (outcome: LayerProgramFlowOutcome, program: LayerProgram | null) =>
  ((outcome.program ?? program)?.attempts ?? []).map(a => `${a.rung}/${a.outcome}`);
const executionOf = (outcome: LayerProgramFlowOutcome) => 'execution' in outcome ? outcome.execution ?? null : null;

describe('the post-paid refinement reaches the ladder\'s residue and contact-shadow rungs', () => {
  it('R06: a paid draft with a recolour residue takes the ONE $0 residue-matte touch-up, and no second paid call', async () => {
    const { outcome, dispatches, program } = await run('r06');
    const attempts = attemptsOf(outcome, program);
    expect(dispatches, attempts.join(',')).toHaveLength(1);
    expect(hooks.afterPaid.recolorResidue, attempts.join(',')).toBeGreaterThanOrEqual(1);
    expect(hooks.afterPaid.contactShadowBoxes).toBe(0);
    const paidAt = attempts.findIndex(item => item.startsWith('model:generative-source/') || item.includes('generative'));
    const residue = attempts.filter(item => item.startsWith(`${RESIDUE_MATTE_RUNG}/`));
    expect(residue, attempts.join(',')).toEqual([`${RESIDUE_MATTE_RUNG}/applied`]);
    expect(attempts.indexOf(residue[0]!), attempts.join(',')).toBeGreaterThan(paidAt);
    expect(outcome.status, attempts.join(',')).toBe('completed');
    const execution = executionOf(outcome)!;
    expect(at(execution.raster, 45, 41)).toEqual([130, BRONZE[1], BRONZE[2]]);
    // The paid fill is untouched, in the draft and in the Keep replay.
    const kept = renderLayerProgramPublication(photo(), buildLayerProgramOperationRaster(execution).programSteps!).after;
    for (const raster of [execution.raster, kept]) {
      for (let i = 0; i < cable.length; i++) if (cable[i]) expect(Array.from(raster.data.subarray(i * 4, i * 4 + 4))).toEqual(paidPx(i));
    }
  });

  it('R01: a paid draft with no visible contact shadow takes the ONE $0 ground-contact rung, and no second paid call', async () => {
    const { outcome, dispatches, ops, program } = await run('r01');
    const attempts = attemptsOf(outcome, program);
    expect(dispatches, attempts.join(',')).toHaveLength(1);
    expect(hooks.afterPaid.contactShadowBoxes, attempts.join(',')).toBeGreaterThanOrEqual(1);
    expect(hooks.afterPaid.recolorResidue).toBe(0);
    expect(attempts.filter(item => item.startsWith(`${GROUND_CONTACT_RUNG}/`)), attempts.join(',')).toEqual([`${GROUND_CONTACT_RUNG}/applied`]);
    expect(ops.lastIndexOf('ground-composite')).toBeGreaterThan(ops.indexOf('generative'));
    expect(outcome.status, attempts.join(',')).toBe('completed');
    const execution = executionOf(outcome)!;
    expect(at(execution.raster, 48, 82)[0]).toBe(150);
    for (let i = 0; i < cable.length; i++) if (cable[i]) expect(Array.from(execution.raster.data.subarray(i * 4, i * 4 + 4))).toEqual(paidPx(i));
  });

  it('R01: a ground-contact rung that repaints the paid fill is rolled back and the paid draft stands', async () => {
    const { outcome, dispatches, program } = await run('r01', { shadowOverPaid: true });
    const attempts = attemptsOf(outcome, program);
    expect(dispatches, attempts.join(',')).toHaveLength(1);
    expect(attempts.filter(item => item.startsWith(`${GROUND_CONTACT_RUNG}/`)), attempts.join(',')).toEqual([`${GROUND_CONTACT_RUNG}/superseded`]);
    const execution = executionOf(outcome)!;
    for (let i = 0; i < cable.length; i++) if (cable[i]) expect(Array.from(execution.raster.data.subarray(i * 4, i * 4 + 4))).toEqual(paidPx(i));
    // The reviewed paid draft is delivered: no ground-contact band under the mailbox.
    expect(at(execution.raster, 48, 82)[0], attempts.join(',')).not.toBe(150);
  });

  it.each(['r06', 'r01'] as const)('%s: a clean paid draft never calls either hook after the paid call', async kind => {
    const { outcome, dispatches, program } = await run(kind, { paidClean: true });
    const attempts = attemptsOf(outcome, program);
    expect(dispatches, attempts.join(',')).toHaveLength(1);
    expect(outcome.status, attempts.join(',')).toBe('completed');
    expect(hooks.afterPaid).toEqual({ recolorResidue: 0, contactShadowBoxes: 0 });
    expect(attempts.some(item => item.startsWith(`${RESIDUE_MATTE_RUNG}/`) || item.startsWith(`${GROUND_CONTACT_RUNG}/`))).toBe(false);
  });
});
