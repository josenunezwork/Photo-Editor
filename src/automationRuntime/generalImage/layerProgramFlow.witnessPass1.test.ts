import { describe, expect, it } from 'vitest';
import type { Doubt, Layer, LayerProgram, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { regionalRemovalBrief, runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// Pass-1 witness route: a SAM-found removal target (a `find` query, no mark core) whose local draft the deterministic
// witness flags takes the one regional paid call straight after the draft, with no critic review or repair turn first.

const NOUN = 'white charging cable';
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, protect: { part: 'bowl' }, detail: 'none', source: { inpaint: 'lama' } };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'The white charging cable and its plugs remain clearly visible as ghosts.' };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: NOUN, count: 'one' as const } },
    { id: 'bowl', query: { kind: 'find' as const, noun: 'ceramic bowl', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

type LocalDraft = 'flat' | 'textured' | 'untouched';
const UNTOUCHED_EDITS = 8;

function setup(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const bowl = new Uint8Array(mask.length);
  for (let y = 70; y < 80; y++) bowl.fill(255, y * size.width + 10, y * size.width + 20);
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = surround(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const calls = { paid: [] as Source[], reviews: 0, reviewsBeforePaid: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[] };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    // A SAM text-query target: unconfirmed, no mark core, so neither the clean-plate pass nor a mark admission applies.
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'bowl' ? bowl : f.flowInput.atlas.getMask(ref, grid, roi) },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(query.id === 's1' ? { unconfirmed: true as const } : {}), box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      { id: 'watch', kind: 'product', label: 'watch', reliable: true, box: { left: 3000, top: 4200, right: 7000, bottom: 6000 } },
      { id: 'lamp', kind: 'product', label: 'lamp', reliable: true, box: { left: 100, top: 100, right: 900, bottom: 900 } },
    ] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async () => {
      calls.reviews++;
      if (!calls.paid.length) calls.reviewsBeforePaid++;
      return reviewFinds && !calls.paid.length ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) calls.paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        if (paid || local === 'textured') data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        else if (local === 'flat' || (local === 'untouched' && at % size.width < 32 + UNTOUCHED_EDITS && Math.floor(at / size.width) === 30)) {
          data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
        }
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { input, calls };
}

const witnessEvents = (trace: readonly RegionalRepairTraceEvent[]) => trace.filter(event => event.route === 'witness');
const promptOf = (source: Source | undefined) => source && 'generative' in source ? source.generative.prompt : '';

it('a flagged pass-1 draft on a SAM-found target takes the regional call with no review or repair turn first', async () => {
  const { input, calls } = setup('flat');
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(1);
  expect(calls.paid[0]).toMatchObject({ generative: { kind: 'remove' } });
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: expect.stringMatching(/^escalate: /) }));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
});

it('the witness call carries the grounded target and protected neighbours, not reviewer prose', async () => {
  const { input, calls } = setup('flat');
  await runLayerProgramFlow(input);
  const prompt = promptOf(calls.paid[0]);
  expect(prompt).toContain(`the ${NOUN}`);
  expect(prompt).toContain('keeping the ceramic bowl, the watch unchanged');
  expect(prompt).not.toMatch(/no trace of|remain|ghost|lamp/iu);
  // The compiled remove prompt keeps the clause (its detail slot keeps the first clause only).
  expect(paidPatchPrompt(prompt, { kind: 'remove' })).toContain(NOUN);
});

it('the witness call takes the name from the request when the target was found by its strokes', async () => {
  const picked = { ...plan, intent: [{ id: 'i-s1', layerId: 's1', say: 'Clean this up.' }],
    queries: [{ id: 's1', query: { kind: 'mark-stroke' as const, near: { left: 3000, top: 3000, right: 7000, bottom: 4400 } } }, plan.queries[1]!] };
  const { input, calls } = setup('flat', { goal: 'Erase the red caption, keep the bowl.',
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    propose: async () => picked });
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(1);
  expect(promptOf(calls.paid[0])).toContain('where the red caption was');
});

it('a pass-1 draft the witness calls clean never escalates (clean-sham guard)', async () => {
  const { input, calls } = setup('textured', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: 'clean' }));
  expect(calls.paid).toHaveLength(0);
});

it('a draft that left its matte unedited does not take the pass-1 call', async () => {
  // The draft rewrites 8 matte pixels: past the measured zero-change check, short of a real local attempt.
  const { input, calls } = setup('untouched', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: expect.stringMatching(/^escalate: /),
    reason: expect.stringContaining('unedited') }));
  expect(calls.paid).toHaveLength(0);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
] as const) {
  it(`a flagged pass-1 draft makes no paid call when the ${gate} gate refuses`, async () => {
    const { input, calls } = setup('flat', overrides as Partial<LayerProgramFlowInput>);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('a flagged pass-1 draft makes no paid call when the runtime offers no image service', async () => {
  const base = setup('flat');
  const { generativeEditAvailable: _available, ...withoutImageService } = base.input.scene;
  const { input, calls } = setup('flat', { scene: withoutImageService });
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(0);
});

it('the witness route spends at most one call per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = setup('flat', { spentPaidRemovals });
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = setup('flat', { spentPaidRemovals });
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});

describe('the witness brief names the target', () => {
  const layer = { id: 'x', kind: 'patch', where: { part: 'x' }, detail: 'none', source: { inpaint: 'lama' } };
  const program = { programId: 'p', sourceSha256: 'a', steerEpoch: 0, intent: [], reframe: null, post: [], attempts: [], pre: [layer],
    queries: [{ id: 'x', query: { kind: 'mark-stroke' } }] } as unknown as LayerProgram;
  const scene = createFixture('single').flowInput.scene;
  const box = { left: 0, top: 0, right: 10, bottom: 10 };
  const labelled = (label: string) => ({ ...scene, parts: [{ id: 'x', kind: 'mark' as const, label, reliable: true, box }] });
  const where = (name: string) => `the surrounding surface continuing where the ${name} was`;

  it('takes the name from the person, then the stated intent, then the part label', () => {
    const intended = { ...program, intent: [{ id: 'i', layerId: 'x', say: 'Remove the stacked red words.' }] } as LayerProgram;
    expect(regionalRemovalBrief(intended, 'x', labelled('price tag'), ['', 'Erase the red caption, keep the door.'])).toBe(where('red caption'));
    expect(regionalRemovalBrief(intended, 'x', labelled('price tag'), ['', 'Clean up this photo'])).toBe(where('stacked red words'));
    expect(regionalRemovalBrief(program, 'x', labelled('price "tag". Remove it'), ['Remove this'])).toBe(where('price tag Remove it'));
  });

  it('sends no stand-in noun when nobody named the target', () => {
    for (const parts of [labelled('mark-stroke (x)'), labelled('mark'), labelled('clicked area'), labelled('selected area'), { ...scene, parts: [] }]) {
      const sent = paidPatchPrompt(regionalRemovalBrief(program, 'x', parts, ['Remove this']), { kind: 'remove', width: 512, height: 512 });
      expect(sent).toContain('remove what is marked. Fill the space');
      expect(sent).not.toMatch(/the mark\b|removed object|marked object/u);
    }
  });
});

// Live-shaped: the worker offers measured mark removal (scene.markRemoval), so competition proposes 'remove-mark' on the
// removal layer as well (it refuses or loses on a SAM find with no mark core). The clean-plate pass needs a grounded mark
// core to act, so the layer must still take the witness route (live w11/w12 watch: "The clean-plate pass weighs this layer."
// with no clean-plate call, then a review turn and a repair turn before the paid call).
function liveShaped(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true) {
  const base = setup(local, {}, reviewFinds);
  return setup(local, { scene: { ...base.input.scene, markRemoval: true }, competitionConfig: { enabledKinds: { removal: true } },
    ...overrides }, reviewFinds);
}

it('live-shaped: a SAM find with no mark core still takes the pass-1 witness call when competition proposed remove-mark', async () => {
  const { input, calls } = liveShaped('flat');
  await runLayerProgramFlow(input);
  const pass1 = witnessEvents(calls.trace).find(event => event.stage === 'pass-1');
  expect(pass1?.reason, 'the clean-plate pass cannot act on a layer with no mark core').not.toBe('The clean-plate pass weighs this layer.');
  expect(calls.paid).toHaveLength(1);
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
  // The seam: the paid request carries the grounded-target brief, not reviewer prose.
  expect(promptOf(calls.paid[0])).toContain(`the ${NOUN}`);
  expect(promptOf(calls.paid[0])).not.toMatch(/ghost|remain/iu);
});

// Live-shaped with a grounded mark core (production SAM parts project one), so the pass-1 route leaves the layer to the
// clean-plate pass. Coverage is what that pass did: when it skips or declines the layer, the witness call follows at once.
const CORE_REF = createFixture('single');
const confirmed: LayerProgramFlowInput['groundQuery'] = query => ({ kind: 'resolved', id: query.id, reliable: true,
  box: { left: 0, top: 0, right: 10000, bottom: 10000 } });
function withMarkCore(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true,
  bowlOverMark = false) {
  const base = liveShaped(local, {}, reviewFinds);
  // A protected neighbour over a third of the mark: the clean-plate admission refuses the clipped mark.
  const bowl = new Uint8Array(size.width * size.height);
  for (let y = 30; y < 40; y++) bowl.fill(255, y * size.width + 32, y * size.width + 44);
  return liveShaped(local, { atlas: { ...base.input.atlas,
    getMarkCore: (ref, grid, roi) => 'part' in ref && ref.part === 's1' ? CORE_REF.flowInput.atlas.getMarkCore!(ref, grid, roi) : null,
    ...(bowlOverMark ? { getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'bowl'
      ? roi ? projectWriteScope(bowl, size, size, roi) : bowl : base.input.atlas.getMask(ref, grid, roi) } : {}),
  }, ...overrides }, reviewFinds);
}
const cleanPlateReason = 'The clean-plate pass weighs this layer.';

it('mark core, confirmed target: the clean-plate pass acts and the witness route makes no call', async () => {
  const { input, calls } = withMarkCore('flat', { groundQuery: confirmed });
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(calls.paid).toEqual([expect.objectContaining({ generative: expect.objectContaining({ kind: 'clean-plate' }) })]);
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
});

it('mark core, unconfirmed SAM target: the clean-plate pass skips it and the witness call follows before any review', async () => {
  const { input, calls } = withMarkCore('flat');
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
  expect(calls.paid).toHaveLength(1);
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(promptOf(calls.paid[0])).toContain(`the ${NOUN}`);
  expect(promptOf(calls.paid[0])).not.toMatch(/ghost|remain/iu);
});

it('mark core, confirmed target: a layer the clean-plate admission vetoes for clipping stays local', async () => {
  const { input, calls } = withMarkCore('flat', { groundQuery: confirmed }, false, true);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

it('mark core, unconfirmed target: a draft that is the measured unmix stays with the mark-rescue policy', async () => {
  const unmix = { ...removal, source: { op: 'remove-mark' as const, params: { left: 0, top: 0, right: 10000, bottom: 10000 } } };
  const { input, calls } = withMarkCore('flat', { competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => context.mode === 'plan' ? { ...plan, pre: [unmix] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' } }, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

it('mark core: a draft the witness calls clean takes no call from either route', async () => {
  const { input, calls } = withMarkCore('textured', {}, false);
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(0);
});

it('mark core: a draft that left its matte unedited takes no fallback call', async () => {
  const { input, calls } = withMarkCore('untouched', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
  ['feasibility', { allowPaidRemoval: () => false }],
] as const) {
  it(`mark core: the clean-plate fallback makes no call when the ${gate} gate refuses`, async () => {
    const { input, calls } = withMarkCore('flat', overrides as Partial<LayerProgramFlowInput>, false);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('mark core: the clean-plate fallback is spent once per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = withMarkCore('flat', { spentPaidRemovals }, false);
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = withMarkCore('flat', { spentPaidRemovals }, false);
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
  ['feasibility', { allowPaidRemoval: () => false }],
] as const) {
  it(`live-shaped: a flagged pass-1 draft makes no witness call when the ${gate} gate refuses`, async () => {
    const { input, calls } = liveShaped('flat', overrides as Partial<LayerProgramFlowInput>, false);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('live-shaped: the witness call is spent once per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = liveShaped('flat', { spentPaidRemovals });
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = liveShaped('flat', { spentPaidRemovals });
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});
