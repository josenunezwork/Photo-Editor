// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

import { createNewAdjustmentNode, OP_DEFINITIONS, opFindsItsArea } from '@/engine/ops/registry';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { executeMintedRecipeStep } from '@/lib/automation/recipe/mintedSteps';
import { adjustmentsLeftBehind, copyAdjustmentsOf } from '@/lib/effect/copiedAdjustments';
import { captureLookPreset } from '@/lib/effect/lookPresetCapture';
import { getRecentFilters, repeatLastFilter, repeatLastFilterBlockReason } from '@/lib/shell/repeatLastFilter';
import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { registerSmoothSkin } from '@/lib/shell/smoothSkinRequest';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { copyAdjustments, giveEditToProject } from '@/ui/dialogs/pasteAdjustments';
import { SMOOTH_SKIN_COPY as COPY } from './smoothSkinCopy';
import { addSmoothSkin } from './smoothSkinRun';

const finder = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./findSkin', () => ({ findSkin: finder.run }));

type SkinFound = NonNullable<Awaited<ReturnType<typeof import('./findSkin').findSkin>>>;
const W = 200, H = 100;
const store = () => useEditorStore.getState();
const steps = () => store().document!.layers[0]!.effects;
let pixels: Uint8Array, said: string[], running: Promise<void>;

/** Skin over the columns `from`..`to`, on a face `face` pixels wide. */
const skin = (from: number, to: number, face: number): SkinFound => {
  const coverage = new Float32Array(W * H);
  for (let y = 10; y < 50; y += 1) coverage.fill(1, y * W + from, y * W + to);
  return { coverage, face };
};
const open = (id: string, more: Partial<Document> = {}) => {
  const document = createDocument({ id, name: id, width: W, height: H, activeLayerId: 'photo', layers: [createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H })] });
  store().setDocument({ ...document, ...more });
};
const select = (from: number, to: number) => {
  const mask = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) mask.fill(1, y * W + from, y * W + to);
  store().applySelection(createSelectionFromNormalizedMask(W, H, mask), 'replace', 'Select');
};
/** Starts the finder and stops it at work; the returned call lets it go on. */
const lookingAt = async (found: SkinFound) => {
  let go = () => {};
  finder.run.mockImplementationOnce(() => new Promise((resolve) => { go = () => { resolve(found); }; }));
  store().addEffectToActiveLayer('smooth-skin');
  const asked = finder.run.mock.calls.length;
  await vi.waitFor(() => { expect(said).toEqual([COPY.finding]); expect(finder.run.mock.calls.length).toBeGreaterThan(asked); });
  return async () => { go(); await running; };
};

beforeEach(() => {
  pixels = new Uint8Array(W * H * 4);
  said = [];
  finder.run.mockReset().mockResolvedValue(skin(20, 80, 1000));
  registerShopReadyPort({ editIsActive: () => false, markDirty: vi.fn(), notify: (message) => { said.push(message); }, find: async () => null, mend: async () => {},
    renderer: () => ({ readLayerSampleSrgb: () => ({ pixels: { width: W, height: H, data: pixels } }) }) as never });
  registerSmoothSkin((settings) => { running = addSmoothSkin(settings); });
  getRecentFilters();
  open('first');
});
const addOnFirst = async () => { store().addEffectToActiveLayer('smooth-skin'); await running; expect(steps()).toHaveLength(1); };

it('Repeat finds the skin of the next photo, and measures its spots there', async () => {
  await addOnFirst();
  store().setEffectParam('photo', steps()[0]!.id, 'amount', 0.8);
  const [first] = steps();
  open('second');
  finder.run.mockResolvedValue(skin(120, 180, 2000));
  expect(repeatLastFilter()).toBe(true);
  await running;
  const [step] = steps();
  expect(step).toMatchObject({ type: 'smooth-skin', params: { amount: 0.8, spotSize: 80 } });
  expect(first!.params.spotSize).toBe(40);
  expect(step!.area).toBeDefined();
  expect(step!.area).not.toEqual(first!.area);
});

it('Repeat does not offer itself where there is no photo to look at', async () => {
  await addOnFirst();
  open('second', { layers: [createAdjustmentLayer({ id: 'photo', name: 'Light', width: W, height: H, effects: [] })] });
  expect(repeatLastFilterBlockReason()).not.toBeNull();
});

it('a Look leaves it out and names why', async () => {
  await addOnFirst();
  store().addEffectToActiveLayer('sepia');
  expect(captureLookPreset(steps()).map(({ exclusion }) => exclusion)).toEqual(['fitted', null]);
  store().saveCurrentLayerAsPreset('Mine');
  const look = store().customPresets.at(-1)!;
  open('second');
  store().applyPreset(look.id);
  expect(steps().map(({ type }) => type)).toEqual(['sepia']);
});

it('goes on for a selection made while it looks', async () => {
  const goOn = await lookingAt(skin(20, 80, 1000));
  select(0, 50);
  await goOn();
  const half = steps()[0]!.area;
  expect(half).toBeDefined();
  open('second');
  await addOnFirst();
  expect(half).not.toEqual(steps()[0]!.area);
});

it('says so when the pixels changed, or another photo was opened, while it looks', async () => {
  let goOn = await lookingAt(skin(20, 80, 1000));
  pixels = new Uint8Array(W * H * 4).fill(9);
  store().addEffectToActiveLayer('sepia');
  await goOn();
  expect(said).toEqual([COPY.finding, COPY.moved]);
  said = [];
  goOn = await lookingAt(skin(20, 80, 1000));
  open('second');
  await goOn();
  expect(said).toEqual([COPY.finding, COPY.moved]);
  expect(steps()).toEqual([]);
});

it('looks at a second photo too while the first is still being looked at', async () => {
  const goOn = await lookingAt(skin(20, 80, 1000));
  open('second');
  store().addEffectToActiveLayer('smooth-skin');
  await goOn();
  expect(steps().map(({ type }) => type)).toEqual(['smooth-skin']);
});

it('copied adjustments and Give This Edit leave it behind and say so', async () => {
  await addOnFirst();
  const only = store().document!;
  expect(copyAdjustmentsOf(only)).toBeNull();
  expect(adjustmentsLeftBehind(only)).toEqual(['Smooth Skin']);
  const told: string[] = [];
  copyAdjustments(only, undefined, (message) => { told.push(message); });
  giveEditToProject(only, (message) => { told.push(message); });
  store().addEffectToActiveLayer('sepia');
  const copied = copyAdjustmentsOf(store().document!)!;
  expect(copied.items.map(({ node }) => node.type)).toEqual(['sepia']);
  expect(copied.leftBehind).toEqual(['Smooth Skin']);
  copyAdjustments(store().document!, undefined, (message) => { told.push(message); });
  expect(told).toHaveLength(3);
  for (const message of told) expect(message).toContain('Smooth Skin stays behind');
});

it('a recording lists it as not repeated, and no recorded or agent step can put it on a photo', async () => {
  await addOnFirst();
  store().setEffectParam('photo', steps()[0]!.id, 'amount', 0.8);
  const { undoStack } = store().history;
  const recorded = recordedFromHistoryV1(undoStack, { startIndex: 0, endIndex: undoStack.length - 1 }, new Map());
  expect(recorded.steps).toEqual([]);
  expect(recorded.unrecorded.map(({ label }) => label)).toContain(COPY.history);
  expect(AGENT_EFFECT_OPS_V1.filter(opFindsItsArea)).toEqual([]);
  open('second');
  await expect(executeMintedRecipeStep({ type: 'minted-effect-add', op: 'smooth-skin', scope: 'layer', params: { amount: 1 } })).rejects.toThrow();
  expect(steps()).toEqual([]);
});

it('as an adjustment layer it looks for the skin too', async () => {
  store().addAdjustmentLayer('smooth-skin');
  await running;
  expect(store().document!.layers).toHaveLength(1);
  expect(steps()[0]!.area).toBeDefined();
});

it('a photo swapped into a frame does not take over the old one’s', async () => {
  await addOnFirst();
  store().addEffectToActiveLayer('sepia');
  store().replaceFramedPhoto('photo', createRasterLayer({ id: 'new', name: 'New', width: W, height: H }), 'Replace photo');
  expect(steps().map(({ type }) => type)).toEqual(['sepia']);
});

it('cancels finding skin cleanly without adding an effect or showing an error', async () => {
  let cancelAction: (() => void) | undefined;
  registerShopReadyPort({
    editIsActive: () => false, markDirty: vi.fn(),
    notify: (message, _tone, action) => { said.push(message); if (action?.label === COPY.cancel) cancelAction = action.run; },
    find: async () => null, mend: async () => {},
    renderer: () => ({ readLayerSampleSrgb: () => ({ pixels: { width: W, height: H, data: pixels } }) }) as never,
  });
  let receivedSignal: AbortSignal | undefined;
  let resolveFind!: (value: SkinFound | null) => void;
  finder.run.mockImplementationOnce((_photo: unknown, _doc: unknown, signal?: AbortSignal) => {
    receivedSignal = signal;
    return new Promise((resolve) => { resolveFind = resolve; });
  });
  store().addEffectToActiveLayer('smooth-skin');
  await vi.waitFor(() => { expect(cancelAction).toBeDefined(); expect(receivedSignal).toBeDefined(); });
  cancelAction!();
  expect(receivedSignal?.aborted).toBe(true);
  resolveFind(skin(20, 80, 1000));
  await running;
  expect(steps()).toEqual([]);
  expect(said).toEqual([COPY.finding]);
});

it('cancelling a second photo that waits for the first lets it be chosen again at once', async () => {
  const cancels: (() => void)[] = [];
  registerShopReadyPort({
    editIsActive: () => false, markDirty: vi.fn(),
    notify: (message, _tone, action) => { said.push(message); if (action?.label === COPY.cancel) cancels.push(action.run); },
    find: async () => null, mend: async () => {},
    renderer: () => ({ readLayerSampleSrgb: () => ({ pixels: { width: W, height: H, data: pixels } }) }) as never,
  });
  let finishFirst!: () => void;
  finder.run
    .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = () => resolve(skin(20, 80, 1000)); }))
    // The second look waits for the first.
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(skin(40, 120, 1000));
  store().addEffectToActiveLayer('smooth-skin');
  await vi.waitFor(() => { expect(cancels).toHaveLength(1); expect(finder.run).toHaveBeenCalledTimes(1); });
  open('second');
  store().addEffectToActiveLayer('smooth-skin');
  await vi.waitFor(() => { expect(cancels).toHaveLength(2); expect(finder.run).toHaveBeenCalledTimes(2); });
  cancels[1]!();
  // Immediately retry on 'second' while 'first' is still running.
  store().addEffectToActiveLayer('smooth-skin');
  await vi.waitFor(() => { expect(cancels).toHaveLength(3); });
  finishFirst();
  await running;
  expect(steps().map(({ type }) => type)).toEqual(['smooth-skin']);
});

it('is the only step of its kind, so a new one is met here first', () => {
  expect(OP_DEFINITIONS.filter(({ type }) => opFindsItsArea(type)).map(({ type }) => type)).toEqual(['smooth-skin']);
  expect(createNewAdjustmentNode('smooth-skin').area).toBeUndefined();
});

it('refuses a live text layer without running skin detection, and Repeat refuses it too', async () => {
  await addOnFirst();
  finder.run.mockClear();
  const textLayer = { ...createRasterLayer({ id: 'txt', name: 'Words', width: W, height: H }), text: { text: 'Hi' } as never };
  open('text-doc', { activeLayerId: 'txt', layers: [textLayer] });
  expect(repeatLastFilterBlockReason()).toBe(COPY.noPhoto);
  open('locked-doc', { activeLayerId: 'locked', layers: [{ ...createRasterLayer({ id: 'locked', name: 'Photo', width: W, height: H }), locked: true }] });
  expect(repeatLastFilterBlockReason()).toBeNull();
  open('text-doc', { activeLayerId: 'txt', layers: [textLayer] });
  said = [];
  await addSmoothSkin();
  expect(finder.run).not.toHaveBeenCalled();
  expect(said).toEqual([COPY.noPhoto]);
});

it('goes on the photo below what lies clear or as a mere tint over it, and makes the photo the chosen layer in the same step', async () => {
  finder.run.mockResolvedValue(skin(20, 80, 1000));
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
  const beside = createRasterLayer({ id: 'beside', name: 'Beside', width: 10, height: 10, offset: { x: 150, y: 80 } });
  const tint = createRasterLayer({ id: 'tint', name: 'Shine', width: W, height: H, blendMode: 'multiply' });
  registerShopReadyPort({ editIsActive: () => false, markDirty: vi.fn(), notify: (message) => { said.push(message); }, find: async () => null, mend: async () => {},
    renderer: () => ({ readLayerSampleSrgb: () => ({ pixels: { width: W, height: H, data: pixels } }), captureCompositeSampleAsync: async () => ({ width: W, height: H, data: pixels }) }) as never });
  open('layers', { activeLayerId: 'beside', layers: [photo, beside, tint] });
  store().addEffectToActiveLayer('smooth-skin');
  await running;
  expect(store().document!.layers.map(({ effects }) => effects.length)).toEqual([1, 0, 0]);
  expect(store().document!.activeLayerId).toBe('photo');
  store().undo();
  expect(store().document).toMatchObject({ activeLayerId: 'beside', layers: [{ effects: [] }, {}, {}] });
});
