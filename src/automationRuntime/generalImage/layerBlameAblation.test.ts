// Measured layer blame (layerBlameAblation): a repeated colour finding against one adjust layer is retargeted at the
// layer whose removal removes the cast. Synthetic pixels only.
import { describe, expect, it, vi } from 'vitest';
import type { Doubt, Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { runSource } from '@/lib/automation/generalImage/sources';
import { ablateLayerBlame, blameAblationEligible, blameQuantityFor, measureBlameQuantity } from './layerBlameAblation';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';

const W = 48;
const H = 48;
const BEIGE = [214, 196, 168] as const;
const BOX = { left: 2500, top: 2500, right: 7500, bottom: 7500 };

function beigeSource(): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const inside = (i % W) >= 12 && (i % W) < 36 && Math.floor(i / W) >= 12 && Math.floor(i / W) < 36;
    data.set(inside ? [BEIGE[0], BEIGE[1], BEIGE[2], 255] : [235, 235, 235, 255], i * 4);
  }
  return { width: W, height: H, data };
}

const adjust = (id: string, node: Extract<Layer, { kind: 'adjust' }>['node']): Layer =>
  Object.freeze({ id, kind: 'adjust', where: { part: 'product' }, node });

const contrast = adjust('pop-contrast', { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.15 }, opacity: 1 });
const vibrance = adjust('pop-vibrance', { type: 'vibrance', params: { vibrance: 0.2 }, opacity: 1 });
// The layer the planner called clarity: here it carries the warm shift that turns the beige patch copper.
const clarity = adjust('pop-clarity', { type: 'color-temperature', params: { temperature: 0.8, tint: 0 }, opacity: 1 });

function program(layers: readonly Layer[], extra: Partial<LayerProgram> = {}): LayerProgram {
  return {
    programId: 'blame', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], reframe: null, post: [], attempts: [],
    intent: layers.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Make it pop.' })), pre: layers, ...extra,
  };
}

const castDoubt = (layerId = 'pop-vibrance'): Doubt => ({
  findingId: 'f-cast', layerId, primitive: 'edit-effect', about: 'what', box: BOX, from: 'review', gating: true,
  note: 'The beige mailbox turned copper: a strong orange colour cast.',
});

// A stand-in renderer: per-layer pixel effects on the beige patch (contrast moves lightness, vibrance adds a little
// chroma, clarity adds the copper cast), so the module can be read without the runner.
function fakeRender(source: Raster, castLayer: string) {
  const renders = vi.fn(async (p: LayerProgram) => {
    const data = source.data.slice();
    const ids = new Set(p.pre.map(layer => layer.id));
    for (let i = 0; i < data.length; i += 4) {
      if (ids.has('pop-contrast')) for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, Math.round((data[i + c]! - 128) * 1.2 + 128)));
      if (ids.has('pop-vibrance')) { data[i] = Math.min(255, data[i]! + 2); data[i + 2] = Math.max(0, data[i + 2]! - 2); }
      if (ids.has(castLayer)) { data[i] = Math.min(255, data[i]! + 20); data[i + 2] = Math.max(0, data[i + 2]! - 45); }
    }
    return { width: source.width, height: source.height, data } as Raster;
  });
  return renders;
}

describe('blameAblationEligible', () => {
  const tried = new Set(['model:repair-layer']);
  const three = program([contrast, vibrance, clarity]);
  it.each([
    ['three adjust layers, repeated colour finding', three, castDoubt(), tried, true],
    ['first review (nothing tried yet)', three, castDoubt(), new Set<string>(), false],
    ['one-layer program', program([vibrance]), castDoubt(), tried, false],
    ['program with a patch layer', program([vibrance, clarity, { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } }]), castDoubt(), tried, false],
    ['removal program', program([{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } } }]), castDoubt('s1'), tried, false],
    ['program with a reframe', program([contrast, vibrance], { reframe: { kind: 'upscale', scale: 2, width: 96, height: 96 } }), castDoubt(), tried, false],
    ['measured doubt', three, { ...castDoubt(), from: 'measured' as const }, tried, false],
    ['non-colour finding', three, { ...castDoubt(), note: 'The product looks slightly soft.' }, tried, false],
  ] as const)('%s -> %s', (_name, p, doubt, t, expected) => {
    expect(blameAblationEligible(p, doubt, t)).toBe(expected);
  });
  it('reads seams as edge halo and colour words as a cast', () => {
    expect(blameQuantityFor(castDoubt())).toBe('colour-cast');
    expect(blameQuantityFor({ ...castDoubt(), primitive: 'seam', note: 'A bright halo along the edge.' })).toBe('edge-halo');
  });
});

describe('ablateLayerBlame', () => {
  const source = beigeSource();
  it('names the clarity layer when switching it off removes the copper cast', async () => {
    const render = fakeRender(source, 'pop-clarity');
    const result = await ablateLayerBlame({ program: program([contrast, vibrance, clarity]), doubt: castDoubt(), source, render });
    expect(result).toMatchObject({ quantity: 'colour-cast', blamedLayerId: 'pop-vibrance', culpritLayerId: 'pop-clarity', renders: 4 });
    const cut = Object.fromEntries(result!.ablations.map(entry => [entry.layerId, entry.cut]));
    expect(cut['pop-clarity']).toBeGreaterThan(result!.baseline * 0.5);
    expect(cut['pop-clarity']).toBeGreaterThan(cut['pop-vibrance']! * 1.5);
    // Contrast mostly moves lightness, which the cast quantity ignores.
    expect(Math.abs(cut['pop-contrast']!)).toBeLessThan(cut['pop-clarity']! / 3);
  });
  it('keeps the blamed layer when it is the cause', async () => {
    const result = await ablateLayerBlame({ program: program([contrast, vibrance, clarity]), doubt: castDoubt(), source, render: fakeRender(source, 'pop-vibrance') });
    expect(result?.culpritLayerId).toBeNull();
  });
  it('switches off at most four layers', async () => {
    const many = [contrast, vibrance, clarity, ...[1, 2, 3].map(n => adjust(`extra-${n}`, { type: 'exposure', params: { exposure: 0.01 * n }, opacity: 1 }))];
    const render = fakeRender(source, 'pop-clarity');
    const result = await ablateLayerBlame({ program: program(many), doubt: castDoubt(), source, render });
    expect(render).toHaveBeenCalledTimes(5);
    expect(result?.ablations.map(entry => entry.layerId)).toEqual(['pop-vibrance', 'pop-contrast', 'pop-clarity', 'extra-1']);
  });
  it('measures inside the product matte only', () => {
    const draft = beigeSource();
    draft.data.set([255, 0, 0, 255], 0);
    const matte = new Uint8Array(W * H);
    matte[W * 20 + 20] = 1;
    expect(measureBlameQuantity(source, draft, null, matte, 'colour-cast')).toBe(0);
    expect(measureBlameQuantity(source, draft, null, null, 'colour-cast')).toBeGreaterThan(0);
  });
});

// End to end through runLayerProgramFlow with the real runner: the critic blames the vibrance layer every time the
// cast is in the draft (the live R02 pattern). Main repairs vibrance, sees the same finding and stops; with the blame
// ablation the second repair goes to the layer that makes the cast and the run completes.
async function runFlow(layers: readonly Layer[]) {
  const source = beigeSource();
  const scene: LayerProgramWireScene = { native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain',
    subject: { x: 12, y: 12, width: 24, height: 24 }, tilt: null, corners: [], logoReference: false, upscale: false,
    inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: [{ id: 'product', kind: 'product', label: 'Mailbox', box: BOX, reliable: true }] };
  const productMask = new Uint8Array(W * H);
  for (let y = 12; y < 36; y++) productMask.fill(255, y * W + 12, y * W + 36);
  const atlas: PartAtlas = { workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
    getMask: ref => 'part' in ref && ref.part === 'product' ? productMask : null, isReliable: () => true,
    listParts: () => ['product'], listPicks: () => [],
    listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Mailbox', box: BOX, coverage: 0.25, dominantRgb: BEIGE, reliable: true }] };
  const repairTargets: string[] = [];
  let castLayer: string | null = layers.some(layer => layer.id === 'pop-clarity') ? 'pop-clarity' : 'pop-vibrance';
  const journal: string[] = [];
  const input: LayerProgramFlowInput = {
    programId: 'blame-flow', sourceSha256: 'a'.repeat(64), goal: 'Make it pop.', workingSource: source, scene, atlas,
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true, runSource,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: BOX }),
    onJournal: (_stage, text) => { journal.push(text); },
    propose: async context => {
      if (context.mode === 'plan') {
        return { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: layers,
          intent: layers.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Make it pop.' })), summary: 'Make it pop.' };
      }
      const target = context.repair!.targetLayerId;
      repairTargets.push(target);
      const current = [...context.currentProgram!.pre].find(layer => layer.id === target)!;
      if (target === castLayer) castLayer = null;
      const softened: Layer = current.kind === 'adjust' && current.node.type === 'color-temperature'
        ? { ...current, id: `${target}-r${repairTargets.length}`, node: { ...current.node, params: { temperature: 0, tint: 0 } } }
        : { ...current, id: `${target}-r${repairTargets.length}`, ...(current.kind === 'adjust' ? { node: { ...current.node, opacity: 0.6 } } : {}) };
      return { kind: 'layer-program-repair', targetLayerId: target, queries: [], reframe: null, replacementLayers: [softened], summary: 'Soften.' };
    },
    // The critic blames the vibrance layer whenever the cast is in the draft.
    review: async () => castLayer ? { state: 'partial', doubts: [castDoubt()] } : { state: 'clean', doubts: [] },
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, repairTargets, journal };
}

describe('runLayerProgramFlow layer blame', () => {
  it('retargets the second repair of a repeated cast at the layer that makes it', async () => {
    const { outcome, repairTargets, journal } = await runFlow([contrast, vibrance, clarity]);
    // The ladder's free adjust step on the vibrance layer left the cast; the measured blame sends the next repair
    // (the free step, then the repair turn) to the clarity layer. Main sends the repair turn to vibrance and stops.
    expect(repairTargets).toEqual(['pop-clarity']);
    expect(outcome.status).toBe('completed');
    const blame = journal.filter(line => line.startsWith('Layer blame'));
    expect(blame).toHaveLength(1);
    expect(blame[0]).toContain('repair moves from pop-vibrance to pop-clarity');
    const attempts = outcome.program?.attempts.map(attempt => [attempt.layerId, attempt.rung, attempt.outcome]);
    expect(attempts).toEqual([
      ['pop-vibrance', 'host:retry-source:adjust-step', 'superseded'],
      ['pop-clarity', 'host:retry-source:adjust-step', 'superseded'],
      ['pop-clarity', 'model:repair-layer', 'applied'],
    ]);
  });
  it('leaves a one-layer program on main\'s path (no ablation render)', async () => {
    const { outcome, repairTargets, journal } = await runFlow([vibrance]);
    expect(journal.some(line => line.startsWith('Layer blame'))).toBe(false);
    expect(repairTargets).toEqual(['pop-vibrance']);
    expect(outcome.status).toBe('completed');
    expect(outcome.program?.attempts.map(attempt => [attempt.layerId, attempt.rung, attempt.outcome])).toEqual([
      ['pop-vibrance', 'host:retry-source:adjust-step', 'superseded'],
      ['pop-vibrance', 'model:repair-layer', 'applied'],
    ]);
  });
});
