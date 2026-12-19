import { expect, it, vi } from 'vitest';
import { buildTier0SceneModel } from './sceneModelBuilder';
import { encodeGeneralImagePixels } from './pixels';
import { evaluatePaidEligibleMarks } from './markGroundingConfirmation';
import type { PaidMarkEligibilityInput } from './markGroundingConfirmation';
import type { LayerProgram, PartAtlas, Raster } from './layerProgramTypes';

function fixture() {
  const size = { width: 96, height: 96 };
  const source: Raster = { ...size, data: new Uint8Array(96 * 96 * 4) };
  for (let i = 0; i < 96 * 96; i++) source.data.set([135, 135, 135, 255], i * 4);
  const rect = (x: number, y: number, w: number, h: number) => {
    const alpha = new Uint8Array(96 * 96);
    for (let yy = y; yy < y + h; yy++) alpha.fill(255, yy * 96 + x, yy * 96 + x + w);
    return alpha;
  };
  const masks: Record<string, Uint8Array> = { product: rect(24, 8, 48, 80), mark: rect(32, 30, 32, 10), seam: rect(26, 8, 1, 80) };
  for (let i = 0; i < masks.mark!.length; i++) if (masks.mark![i]) source.data.set([220, 35, 35, 255], i * 4);
  const atlas: PartAtlas = { workingSize: size, nativeSize: size,
    getMask: ref => 'part' in ref ? masks[ref.part] ?? null : null,
    isReliable: () => true, listParts: () => Object.keys(masks), listPicks: () => [],
    listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Product', reliable: true, coverage: 0.42,
      box: { left: 2500, top: 800, right: 7500, bottom: 9200 }, dominantRgb: [135, 135, 135] }],
  };
  const program: LayerProgram = { programId: 'host-mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], reframe: null, post: [],
    pre: [{ id: 'remove', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    intent: [{ id: 'intent', layerId: 'remove', say: 'Remove the red words.' }],
    queries: [{ id: 'mark', query: { kind: 'find', noun: 'red words', count: 'all' } }],
  };
  const clearsPeople = vi.fn(async () => true);
  const input: PaidMarkEligibilityInput = { program, workingSource: source, atlas, candidateLayerIds: ['remove'],
    unconfirmedQueryIds: ['mark'], goalForLayer: () => 'Remove the red words. Keep door handles.',
    clearsPeople, signal: new AbortController().signal };
  return { input, program, source, masks, rect, clearsPeople };
}
async function reason(input: PaidMarkEligibilityInput) {
  const result = await evaluatePaidEligibleMarks(input);
  expect(result.reports.size).toBe(1);
  return result.reports.get('remove')!;
}
it('confirms a complete chromatic component without mutating the input or grounding flags', async () => {
  const f = fixture();
  const before = f.source.data.slice(), program = JSON.stringify(f.program);
  expect(await reason(f.input)).toMatchObject({ reason: 'eligible', positiveLeaves: 1, confirmedLeaves: 1 });
  expect(f.clearsPeople).toHaveBeenCalledOnce();
  expect(f.source.data).toEqual(before);
  expect(JSON.stringify(f.program)).toBe(program);
  expect(f.input.unconfirmedQueryIds).toEqual(['mark']);
});
it('refuses a tag cutting a translucent red component with strokes above and below', async () => {
  const f = fixture();
  for (const y of [20, 45]) for (let x = 32; x < 64; x++) f.source.data.set([220, 35, 35, 255], (y * 96 + x) * 4);
  f.masks.mark = f.rect(40, 30, 12, 10);
  expect((await reason(f.input)).reason).toBe('cut-component');
  expect(f.clearsPeople).not.toHaveBeenCalled();
});
it.each([[155, 72, 72], [205, 35, 35]])('refuses a painted product with colour %j', async (r, g, b) => {
  const f = fixture();
  for (let i = 0; i < f.masks.product!.length; i++) if (f.masks.product![i] && !f.masks.mark![i]) f.source.data.set([r!, g!, b!, 255], i * 4);
  expect((await reason(f.input)).reason).toBe('no-chroma-witness');
});
it('refuses neutral printed digits even when the goal mentions a preserved logo', async () => {
  const f = fixture();
  expect((await reason({ ...f.input, goalForLayer: () => 'Remove the digits. Leave the corner logo alone.' })).reason).toBe('not-mark-removal');
  const program: LayerProgram = { ...f.program, intent: [], queries: [{ id: 'mark', query: { kind: 'find', noun: 'black text', count: 'one' } }] };
  expect((await reason({ ...f.input, program, goalForLayer: () => 'Remove the black text.' })).reason).toBe('no-requested-colour');
});
it('refuses a footprint collar without chromatic core support', async () => {
  const f = fixture();
  f.masks.mark = f.rect(32, 29, 32, 1);
  expect((await reason(f.input)).reason).toBe('core-support');
});
it('refuses a whole cabinet mask before asking for people clearance', async () => {
  const f = fixture(); f.masks.mark = f.masks.product!.slice();
  expect((await reason(f.input)).reason).toBe('footprint-precision');
  expect(f.clearsPeople).not.toHaveBeenCalled();
});
it('requires a successful people probe after all chromatic leaves pass', async () => {
  const f = fixture();
  expect((await reason({ ...f.input, clearsPeople: null })).reason).toBe('people-unconfirmed');
  const probe = vi.fn(async (masks: readonly Uint8Array[]) => {
    expect(masks[0]![30 * 96 + 32]).toBe(255);
    return false;
  });
  expect((await reason({ ...f.input, clearsPeople: probe })).reason).toBe('people-unconfirmed');
  expect(probe).toHaveBeenCalledOnce();
});
it.each(['person', 'face', 'hand', 'body', 'worker', 'people'])('refuses %s in the goal, any intent, or a query noun', async noun => {
  const f = fixture();
  for (const input of [
    { ...f.input, goalForLayer: () => `Remove the red words and the ${noun}.` },
    { ...f.input, program: { ...f.program, intent: [...f.program.intent, { id: 'other', layerId: 'remove', say: `Remove the ${noun}.` }] } },
    { ...f.input, program: { ...f.program, queries: [{ id: 'mark', query: { kind: 'find' as const, noun: `red words on ${noun}`, count: 'one' as const } }] } },
  ]) expect((await reason(input)).reason).toBe('person-request');
});
it.each(['seam', 'person', 'auto-people'])('partitions the unconfirmed %s protect query', async kind => {
  const f = fixture();
  const program: LayerProgram = { ...f.program, pre: [{ ...f.program.pre[0]!, protect: { part: 'protection' } }],
    queries: [...f.program.queries, { id: 'protection', query: kind === 'auto-people' ? { kind: 'auto-people' } : { kind: 'find', noun: kind, count: 'all' } }] };
  expect((await reason({ ...f.input, program, unconfirmedQueryIds: ['mark', 'protection'] })).reason)
    .toBe(kind === 'seam' ? 'eligible' : kind === 'person' ? 'person-request' : 'person-protection');
});
it('does not exempt an unconfirmed subtractive where query as protect-only', async () => {
  const f = fixture();
  const program: LayerProgram = { ...f.program, pre: [{ ...f.program.pre[0]!, where: { minus: [{ part: 'mark' }, { part: 'seam' }] } }] };
  expect((await reason({ ...f.input, program, unconfirmedQueryIds: ['mark', 'seam'] })).reason).toBe('unsupported-where');
});
it('propagates cancellation before any clearance can become eligible', async () => {
  const f = fixture(), controller = new AbortController();
  const input = { ...f.input, signal: controller.signal, clearsPeople: async () => { controller.abort(); return true; } };
  await expect(evaluatePaidEligibleMarks(input)).rejects.toThrow();
});

it('executes the host-paint veto for a small painted cabinet', async () => {
  const f = fixture();
  f.masks.product = f.rect(28, 22, 40, 30);
  for (let i = 0; i < f.masks.product.length; i++) if (f.masks.product[i] && !f.masks.mark![i]) f.source.data.set([155, 72, 72, 255], i * 4);
  expect((await reason(f.input)).reason).toBe('host-paint');
});

it('executes the product coverage cap with complete chroma and a narrow collar', async () => {
  const f = fixture();
  f.masks.product = f.rect(28, 20, 40, 20);
  f.masks.mark = f.rect(31, 29, 34, 12);
  expect((await reason(f.input)).reason).toBe('product-coverage');
});

it('reports lettering over the product (only coverage failed) apart from eligibility, and never for another failure', async () => {
  const f = fixture();
  f.masks.product = f.rect(28, 20, 40, 20);
  f.masks.mark = f.rect(31, 29, 34, 12);
  const over = await evaluatePaidEligibleMarks(f.input);
  expect(over.reports.get('remove')).toEqual(expect.objectContaining({ reason: 'product-coverage', confirmedLeaves: 0 }));
  expect([...over.eligibleLayerIds]).toEqual([]);
  expect([...over.letteringOverProductLayerIds]).toEqual(['remove']);
  // The people probe still holds it back.
  f.clearsPeople.mockResolvedValueOnce(false);
  expect([...(await evaluatePaidEligibleMarks(f.input)).letteringOverProductLayerIds]).toEqual([]);
  // A mark that fails another check first is not lettering over the product.
  const painted = fixture();
  painted.masks.product = painted.rect(28, 22, 40, 30);
  for (let i = 0; i < painted.masks.product.length; i++) if (painted.masks.product[i] && !painted.masks.mark![i]) painted.source.data.set([155, 72, 72, 255], i * 4);
  expect([...(await evaluatePaidEligibleMarks(painted.input)).letteringOverProductLayerIds]).toEqual([]);
});

it.each(['corner', 'overlap', 'detached'] as const)('checks the provenance and product bounds of a %s pick', async kind => {
  const f = fixture();
  const data = f.source.data.slice();
  for (let i = 0; i < f.masks.product!.length; i++) if (!f.masks.product![i]) data.set([255, 255, 255, 255], i * 4);
  const scene = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(96, 96, data)!, nativeSize: { width: 96, height: 96 }, documentRevision: 'pick-clearance' })!;
  const product = scene.getPart('product')!;
  expect(product).toBeTruthy();
  const bounds = kind === 'overlap' ? product.bounds.working : { x: 0, y: 30, width: 1, height: 10 };
  vi.spyOn(scene, 'getPartByPick').mockReturnValue({ ...product, name: 'candidate-pick', kind: 'mark',
    provenance: kind === 'corner' ? 'tier0-corner' : 'tier0-margin-mark', bounds: { ...product.bounds, working: bounds } });
  const atlas: PartAtlas = { ...f.input.atlas, getMask: (ref, ...rest) => 'pick' in ref ? f.rect(0, 30, 1, 10) : f.input.atlas.getMask(ref, ...rest) };
  const program: LayerProgram = { ...f.program, pre: [{ ...f.program.pre[0]!, where: { pick: 6 } }] };
  const result = await reason({ ...f.input, program, atlas, sceneModel: scene, unconfirmedQueryIds: [] });
  expect(result.reason).toBe(kind === 'corner' ? 'not-margin-mark' : kind === 'overlap' ? 'margin-on-product' : 'eligible');
  expect(f.clearsPeople).toHaveBeenCalledTimes(kind === 'detached' ? 1 : 0);
});
