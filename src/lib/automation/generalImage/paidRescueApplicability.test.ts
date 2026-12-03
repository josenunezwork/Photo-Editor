import { expect, it, vi } from 'vitest';
import type { Layer, LayerProgram, PartAtlas, PartQuery } from './layerProgramTypes';
import { evaluatePaidEligibleMarks, findPaidEligibleConfirmedLayerIds } from './markGroundingConfirmation';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModelBuilder';
import { classifyPaidRescueMembership, firstFailingOperand } from './paidRescueApplicability';
import type { PaidRescuePrerequisites } from './types';

const mark = { id: 'layer', kind: 'patch', where: { part: 'mark' }, detail: 'none',
  source: { op: 'remove-mark', params: {} } } as const satisfies Layer;
const donor = { ...mark, source: { inpaint: 'donor' } } as const satisfies Layer;
const bank = [
  [{ ...mark, source: { op: 'studio-shadow', params: {} } }, false, 'not-removal', 'not-removal'],
  [{ ...mark, source: { fill: [1, 2, 3] } }, false, 'not-removal', 'not-removal'],
  [{ id: mark.id, kind: 'adjust', where: mark.where, node: { type: 'exposure', params: {} } }, false, 'not-removal', 'not-removal'],
  [donor, false, 'removal-not-member', 'removal-not-member'],
  [donor, true, 'member', 'member'],
  [{ ...donor, over: 'other' }, false, 'removal-not-member', 'removal-not-member'],
  [{ ...donor, over: 'other' }, true, 'member', 'removal-not-member'],
  [{ ...mark, blend: { grainMatch: true } }, false, 'member', 'removal-not-member'],
  [mark, false, 'member', 'member'],
  [{ ...mark, source: { op: 'remove-corner-mark', params: {} } }, false, 'member', 'member'],
  [{ ...mark, where: { part: 'frame-extension' } }, true, 'not-removal', 'not-removal'],
] as const satisfies readonly (readonly [Layer, boolean, string, string])[];

it.each(bank)('classifies a rescue membership cell (%#)', (layer, attempted, single, union) => {
  const unmix = new Set(attempted ? [layer.id] : []);
  expect(classifyPaidRescueMembership(layer, unmix, 'single')).toBe(single);
  expect(classifyPaidRescueMembership(layer, unmix, 'union')).toBe(union);
});

it('reports the first operand in the order of the rescue guard', () => {
  const passing: PaidRescuePrerequisites = {
    candidateWasPaid: false, resumedLocal: false, evaluatingRepair: false, fastFailed: false,
    activeOpenMemoryCandidate: false, prefersLocalRemoval: true, generativeEditAvailable: true,
    questions: 0, groundingDoubts: 0, hasPaidBlockingUnconfirmedLayers: false,
    unconfirmedQueryLayers: 0, unconfirmedMatteLayers: 0, capacityAvailable: true,
  };
  const failures = {
    candidateWasPaid: true, resumedLocal: true, evaluatingRepair: true, fastFailed: true,
    activeOpenMemoryCandidate: true, prefersLocalRemoval: false, generativeEditAvailable: false,
    questions: 1, groundingDoubts: 1, hasPaidBlockingUnconfirmedLayers: true, capacityAvailable: false,
  } as const;
  let stillFailing = { ...passing, ...failures } as PaidRescuePrerequisites;
  for (const key of Object.keys(failures) as (keyof typeof failures)[]) {
    expect(firstFailingOperand(stillFailing)).toBe(key);
    stillFailing = { ...stillFailing, [key]: passing[key] };
  }
  expect(firstFailingOperand(stillFailing)).toBeNull();
});


it.each([
  ['door number', 'Remove the door number.', 'not-mark-removal'],
  ['lock', 'Remove the lock.', 'not-mark-removal'],
  ['seam', 'Remove the seam.', 'not-mark-removal'],
  ['label', 'Remove the label.', 'not-mark-removal'],
  ['hands', 'Remove the red text and the person’s hands.', 'person-request'],
  ['person-protect', 'Remove the red text.', 'person-protection'],
  ['margin-overlap', 'Remove the red text.', 'margin-on-product'],
  ['keep-door-numbers', 'Remove the grey note. Keep the door numbers.', 'not-mark-removal'],
  ['cut-red-stroke', 'Remove the red text.', 'cut-component'],
] as const)('keeps the %s adversarial cell ineligible', async (cell, goal, reason) => {
  const size = { width: 96, height: 96 };
  const rectangle = (x: number, y: number, width: number, height: number) => {
    const alpha = new Uint8Array(size.width * size.height);
    for (let row = y; row < y + height; row++) alpha.fill(255, row * size.width + x, row * size.width + x + width);
    return alpha;
  };
  const productMask = rectangle(24, 8, 48, 80);
  const red = rectangle(32, 30, 32, 10);
  const source = { ...size, data: new Uint8Array(red.length * 4) };
  for (let i = 0; i < red.length; i++) source.data.set(red[i] ? [220, 35, 35, 255]
    : productMask[i] ? [135, 135, 135, 255] : [255, 255, 255, 255], i * 4);
  const found = cell === 'cut-red-stroke' ? rectangle(40, 30, 12, 10) : red;
  const scene = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(size.width, size.height, source.data)!,
    nativeSize: size, documentRevision: 'paid-eligibility' })!;
  const product = scene.getPart('product')!;
  const model = Object.create(scene) as typeof scene;
  model.getPart = id => id === 'product' ? { ...product, unreliable: undefined } : scene.getPart(id);
  model.getPartByPick = pick => pick === 2 ? {
    ...product, kind: 'mark', name: 'candidate-pick', unreliable: undefined, provenance: 'tier0-margin-mark',
  } : scene.getPartByPick(pick);
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size, listParts: () => ['product', 'mark'], listPicks: () => [2],
    isReliable: () => true,
    getMask: ref => 'part' in ref && ref.part === 'product' ? productMask : found,
  };
  const query: PartQuery = { kind: 'find', noun: goal.includes('red text') ? 'red text' : cell, count: 'all' };
  const program: LayerProgram = {
    programId: 'eligibility', steerEpoch: 0, sourceSha256: 'a'.repeat(64), attempts: [], post: [], reframe: null,
    pre: [{ ...mark, ...(cell === 'margin-overlap' ? { where: { pick: 2 } } : {}),
      ...(cell === 'person-protect' ? { protect: { part: 'protected' } } : {}) }],
    intent: [{ id: 'intent', layerId: mark.id, say: goal }],
    queries: [{ id: 'mark', query },
      ...(cell === 'person-protect' ? [{ id: 'protected', query: { kind: 'auto-people' as const } }] : [])],
  };
  const clearsPeople = vi.fn(async () => true);
  const input = { program, workingSource: source, atlas, sceneModel: model, candidateLayerIds: [mark.id],
    unconfirmedQueryIds: program.queries.map(entry => entry.id), goalForLayer: () => goal, clearsPeople,
    signal: new AbortController().signal };
  const traced = await evaluatePaidEligibleMarks(input);
  expect(traced.reports.get(mark.id)?.reason).toBe(reason);
  expect([...traced.eligibleLayerIds]).toEqual([]);
  expect(JSON.stringify([...traced.eligibleLayerIds])).toBe(JSON.stringify([...await findPaidEligibleConfirmedLayerIds(input)]));
  expect(clearsPeople).not.toHaveBeenCalled();
});
