import { afterEach, expect, it, vi } from 'vitest';
import { windowAskDraftDocument } from '@/engine/askDraftPreview';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { stepContactShadowV1 } from '@/lib/automation/agent/creativePartner/regions/contactShadowIntent';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import {
  checkCreativePartnerProductDraftV1, commitCreativePartnerProductDraftV1, prepareCreativePartnerProductPreviewV1, shopEditsInGraphV1,
} from './creativePartnerProductDraft';
import { PRODUCT_DRAFT_COPY } from './creativePartnerSubjectBackgroundCopy';
import { prepareDenoisePreviewDocumentV1, prepareSubjectFrameOrShadowPreviewDocumentV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { commitFullSizeSubjectFrameOrShadowKeepV1, createCreativePartnerKeepGuardV1 } from '@/ui/canvas/agent/creativePartnerKeepCommits';

const frame = {
  kind: 'frame-subject', square: 1, squarePixels: 100, marginPermille: 60, scope: { kind: 'whole-photo' }, instanceId: 'frame',
} as const;
const shadow = { kind: 'floor-shadow', softnessPermille: 1000, strengthPermille: 500 } as const;

function setup(...operations: CreativeAssignmentGraphV1['operations'][number][]) {
  const width = 80, height = 110;
  const layer = createRasterLayer({ name: 'Locker', width, height });
  useEditorStore.getState().setDocument(createDocument({ name: 'Shop photo', width, height, layers: [layer], activeLayerId: layer.id }));
  const before = useEditorStore.getState().document!;
  const history = useEditorStore.getState().history;
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inside = x >= 16 && x < 55 && y >= 14 && y < 86;
      alpha[i] = inside ? 255 : 0;
      data.set(inside ? [63, 91, 122, 255] : [245, 246, 247, 255], i * 4);
    }
  }
  alpha[85 * width + 15] = 45;
  const pixels = { width, height, data };
  const raster = new Map([[layer.id, data.slice()]]);
  const disposeLayerResource = vi.fn((id: string) => { raster.delete(id); });
  const bridge = { disposeLayer: disposeLayerResource } as unknown as LayerResourceBridge;
  useEditorStore.setState({ resourceBridge: bridge });
  const installLayerPixelsChecked = vi.fn((resource: { id: string }, w: number, h: number, next: Uint8Array) => {
    if (next.length !== w * h * 4 || raster.has(resource.id)) return false;
    raster.set(resource.id, next.slice());
    return true;
  });
  const renderer = {
    captureCompositeSampleAsync: async () => pixels, readLayerPixelsSrgb: () => pixels, isContextLost: () => false,
    installLayerPixelsChecked, disposeLayerResource, layerResourceAbsent: (id: string) => !raster.has(id), invalidate: vi.fn(),
  } as unknown as Compositor;
  const context = { getWorking: async () => ({ width, height, alpha }), getFullAlpha: vi.fn(async () => alpha) };
  const graph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null, operations,
  };
  const signal = new AbortController().signal;
  const edits = shopEditsInGraphV1(graph)!;
  const input = { sourceDocument: before, compiledDocument: before, graph, history, renderer, context, signal, edits,
    guard: createCreativePartnerKeepGuardV1({ document: before, history, bridge, renderer, sourceCurrent: () => true }) };
  return { before, layer, raster, input, alpha, data, installLayerPixelsChecked, disposeLayerResource };
}

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

it('refuses a missing product, unsafe enlargement, and a product with no floor below it', async () => {
  const t = setup(frame);
  const input = { ...t.input, document: t.before };
  expect(await checkCreativePartnerProductDraftV1({ ...input, context: { ...input.context, getWorking: async () => null } })).toBe('noSubject');
  const tooLarge = { frame: { ...frame, squarePixels: 1000 } };
  expect(await checkCreativePartnerProductDraftV1({ ...input, edits: tooLarge })).toBe('enlargement');
  expect(await prepareCreativePartnerProductPreviewV1({ ...t.input, edits: tooLarge })).toBeNull();
  const edgeMatte = t.alpha.slice();
  for (let y = 86; y < t.before.height; y++) {
    edgeMatte.fill(255, y * t.before.width + 16, y * t.before.width + 55);
  }
  expect(await checkCreativePartnerProductDraftV1({
    ...input, edits: { shadow }, context: {
      ...input.context, getWorking: async () => ({ width: t.before.width, height: t.before.height, alpha: edgeMatte }),
    },
  })).toBe('noFloor');
  expect(t.installLayerPixelsChecked).not.toHaveBeenCalled();
});

it('uses the product for the frame and leaves detached captions behind', async () => {
  const t = setup(frame);
  for (let y = 25; y < 36; y++) for (let x = 0; x < 6; x++) {
    t.alpha[y * t.before.width + x] = 255;
  }
  const draft = await prepareCreativePartnerProductPreviewV1(t.input);
  expect(draft).not.toBeNull();
  draft!.install();
  const product = draft!.document.layers[1]!;
  const installed = t.raster.get(product.id)!;
  expect(installed[(30 * t.before.width + 2) * 4 + 3]).toBe(0);
  expect(installed[(30 * t.before.width + 20) * 4 + 3]).toBe(255);
  expect(product.offset.x + (15 + 40 / 2) * product.size.w / t.before.width).toBeCloseTo(50);
});

it('refuses to choose between two comparably sized separated products', async () => {
  const t = setup(frame);
  for (let y = 14; y < 86; y++) for (let x = 62; x < t.before.width; x++) {
    t.alpha[y * t.before.width + x] = 255;
  }
  expect(await checkCreativePartnerProductDraftV1({ ...t.input, document: t.before })).toBe('noSubject');
});

it('previews and steers the frame with no History, then Keeps editable layers and undoes to the exact original', async () => {
  const t = setup(frame);
  const preview = await prepareCreativePartnerProductPreviewV1(t.input);
  const tighter = await prepareCreativePartnerProductPreviewV1({ ...t.input, edits: { frame: { ...frame, marginPermille: 20 } } });
  expect(preview?.document).toMatchObject({ width: 100, height: 100 });
  expect(tighter!.document.layers[1]!.size.h).toBeGreaterThan(preview!.document.layers[1]!.size.h);
  for (const draft of [preview!, tighter!]) {
    draft.install();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(t.before);
    for (const id of draft.previewLayerIds) t.disposeLayerResource(id);
  }

  const result = await commitCreativePartnerProductDraftV1(t.input);
  expect(result.code).toBe('committed');
  let state = useEditorStore.getState();
  expect(state.history.undoStack).toHaveLength(1);
  const [plate, product] = state.document!.layers;
  expect(plate).toMatchObject({ name: PRODUCT_DRAFT_COPY.whiteLayer, size: { w: 100, h: 100 } });
  expect(t.raster.get(plate!.id)).toEqual(new Uint8Array([255, 255, 255, 255]));
  expect(product!.sourceSize).toEqual({ w: 80, h: 110 });
  expect(product!.offset.y + product!.size.h * (14 / 110)).toBeCloseTo(6);
  expect(await state.undo()).not.toBe(false);
  state = useEditorStore.getState();
  expect(state.document).toBe(t.before);
  expect(state.history.undoStack).toHaveLength(0);
  expect(t.raster).toEqual(new Map([[t.layer.id, t.data]]));
  await state.redo();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(t.raster.get(product!.id)).toBeDefined();
});

it.each(['a background removed in the same draft', 'a photo that is already a cut-out'])('centers with a contact shadow and no background layer on %s', async kind => {
  const centred = { kind: 'frame-subject', marginPermille: 75, square: 0, scope: { kind: 'whole-photo' }, instanceId: 'centre' } as const;
  const t = setup(centred, { ...shadow, scope: { kind: 'whole-photo' }, instanceId: 'shadow' });
  const cutout = kind.startsWith('a photo');
  if (cutout) for (let i = 0; i < t.alpha.length; i++) t.data[i * 4 + 3] = t.alpha[i]!;
  const working = { width: t.before.width, height: t.before.height, alpha: t.alpha, ...(cutout ? { sourceAlphaCutout: true } : {}) };
  const input = { ...t.input, edits: { ...t.input.edits, transparent: !cutout }, context: { ...t.input.context, getWorking: async () => working } };
  expect((await commitCreativePartnerProductDraftV1(input)).code).toBe('committed');
  const layers = useEditorStore.getState().document!.layers;
  expect(layers.map(layer => layer.name)).toEqual([PRODUCT_DRAFT_COPY.shadowLayer, t.layer.name]);
  expect(t.raster.get(layers[1]!.id)![3]).toBe(0);
});

it('keeps the contact shadow on its own opacity-adjustable layer outside every subject pixel', async () => {
  const t = setup({ ...shadow, scope: { kind: 'whole-photo' }, instanceId: 'shadow' });
  const draft = await prepareCreativePartnerProductPreviewV1(t.input);
  const softer = await prepareCreativePartnerProductPreviewV1({ ...t.input, edits: { shadow: { ...shadow, softnessPermille: 1900 } } });
  expect(softer!.document.layers[1]!.size.h).toBeGreaterThan(draft!.document.layers[1]!.size.h);
  expect((await commitCreativePartnerProductDraftV1(t.input)).code).toBe('committed');
  const state = useEditorStore.getState();
  expect(state.history.undoStack).toHaveLength(1);
  expect(state.document!.layers[0]).toBe(t.layer);
  // The next step is meant for the photo, not for its shadow.
  expect(state.activeLayerId).toBe(t.layer.id);
  expect(state.selectedLayerIds).toEqual([t.layer.id]);
  const layer = state.document!.layers[1]!;
  expect(layer).toMatchObject({ name: PRODUCT_DRAFT_COPY.shadowLayer, opacity: 0.5 });
  const coverage = t.raster.get(layer.id)!;
  const { w, h } = layer.sourceSize;
  let nonzero = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!coverage[(y * w + x) * 4 + 3]) continue;
    nonzero++;
    expect(t.alpha[(y + layer.offset.y) * t.before.width + x + layer.offset.x]).toBe(0);
  }
  expect(nonzero).toBeGreaterThan(0);
  expect(t.raster.get(t.layer.id)).toEqual(t.data);
  await state.undo();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(t.raster).toEqual(new Map([[t.layer.id, t.data]]));
});

it('keeps a softened floor shadow outside the product in preview and at native size', async () => {
  const floor = { kind: 'floor-shadow', strengthPermille: 500 } as const;
  const softened = stepContactShadowV1('Make the shadow softer', floor, false);
  expect(softened).toMatchObject({ softnessPermille: 1350, strengthPermille: 500 });
  const t = setup({ ...softened!, scope: { kind: 'whole-photo' }, instanceId: 'shadow' });
  const draft = (await prepareCreativePartnerProductPreviewV1(t.input))!;
  draft.install();

  function expectOutsideSubject(layer: (typeof draft.document.layers)[number]) {
    const pixels = t.raster.get(layer.id)!;
    const { w, h } = layer.sourceSize;
    let coverage = 0;
    let overlap = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!pixels[(y * w + x) * 4 + 3]) continue;
      coverage++;
      if (t.alpha[(y + layer.offset.y) * t.before.width + x + layer.offset.x]) overlap++;
    }
    expect(coverage).toBeGreaterThan(0);
    expect(overlap).toBe(0);
  }

  expectOutsideSubject(draft.document.layers[1]!);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  for (const id of draft.previewLayerIds) t.disposeLayerResource(id);

  expect((await commitCreativePartnerProductDraftV1(t.input)).code).toBe('committed');
  const state = useEditorStore.getState();
  expectOutsideSubject(state.document!.layers[1]!);
  expect(t.raster.get(t.layer.id)).toEqual(t.data);
  expect(state.history.undoStack).toHaveLength(1);
  await state.undo();
  expect(useEditorStore.getState().document).toBe(t.before);
  expect(t.raster).toEqual(new Map([[t.layer.id, t.data]]));
});

it('grounds the shadow along a sloping product base', async () => {
  const t = setup({ ...shadow, scope: { kind: 'whole-photo' }, instanceId: 'shadow' });
  for (let x = 16; x < 55; x++) {
    const depth = Math.floor((x - 16) / 10);
    for (let y = 86 - depth; y < 86; y++) t.alpha[y * t.before.width + x] = 0;
  }
  const draft = await prepareCreativePartnerProductPreviewV1(t.input);
  expect(draft).not.toBeNull();
  draft!.install();
  const layer = draft!.document.layers[1]!;
  const data = t.raster.get(layer.id)!;
  const at = (x: number, y: number) =>
    data[((y - layer.offset.y) * layer.sourceSize.w + x - layer.offset.x) * 4 + 3];
  expect(at(21, 86)).toBeGreaterThan(70);
  expect(at(53, 83)).toBeGreaterThan(70);
  expect(at(53, 88)).toBeLessThan(at(53, 83)!);
});

it('never publishes a stale draft when the photo changes during full-size matte preparation', async () => {
  const t = setup(frame);
  let resolveMatte!: (alpha: Uint8Array) => void;
  const getFullAlpha = vi.fn(() => new Promise<Uint8Array>(resolve => { resolveMatte = resolve; }));
  const keeping = commitCreativePartnerProductDraftV1({ ...t.input, context: { ...t.input.context, getFullAlpha } });
  await vi.waitFor(() => expect(getFullAlpha).toHaveBeenCalledOnce());
  useEditorStore.getState().setDocument(createDocument({ name: 'New photo', width: 10, height: 10 }));
  const current = useEditorStore.getState().document;
  resolveMatte(t.alpha);
  expect(await keeping).toEqual({ code: 'refused', reason: 'stale-source' });
  expect(useEditorStore.getState().document).toBe(current);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(t.installLayerPixelsChecked).not.toHaveBeenCalled();
});

it('never publishes a draft when the stored pixels change during full-size matte preparation', async () => {
  const t = setup(frame);
  let stored = true;
  const guard = { ...t.input.guard, current: () => stored && t.input.guard.current() };
  const getFullAlpha = async () => { stored = false; return t.alpha; };
  expect(await commitCreativePartnerProductDraftV1({ ...t.input, guard, context: { ...t.input.context, getFullAlpha } })).toEqual({ code: 'refused', reason: 'stale-source' });
  expect(t.installLayerPixelsChecked).not.toHaveBeenCalled();
});

it('removes a partially installed frame if the next layer fails, leaving the document and History unchanged', async () => {
  const t = setup(frame);
  const install = t.installLayerPixelsChecked.getMockImplementation()!;
  t.installLayerPixelsChecked.mockImplementation((layer, w, h, data) => w === 1 && install(layer, w, h, data));
  expect(await commitCreativePartnerProductDraftV1(t.input)).toEqual({ code: 'refused', reason: 'publication-refused' });
  expect(t.installLayerPixelsChecked).toHaveBeenCalledTimes(2);
  expect(useEditorStore.getState().document).toBe(t.before);
  expect(useEditorStore.getState().history).toBe(t.input.history);
  expect(t.raster).toEqual(new Map([[t.layer.id, t.data]]));
});

/** A photo larger than its draft copies, with a blur measured in its own pixels. */
function setupLargeBlurredPhoto() {
  const width = 2400, height = 1800;
  const layer = createRasterLayer({ name: 'Locker', width, height });
  layer.effects = [{ id: 'blur', type: 'gaussian-blur', enabled: true, params: { stdDevX: 20, stdDevY: 10 } }];
  useEditorStore.getState().setDocument(createDocument({ name: 'Shop photo', width, height, layers: [layer], activeLayerId: layer.id }));
  const before = useEditorStore.getState().document!;
  const history = useEditorStore.getState().history;
  const draw = (w: number) => {
    const h = Math.round(w * height / width);
    const alpha = new Uint8Array(w * h), data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, inside = x > w * 0.3 && x < w * 0.7 && y > h * 0.2 && y < h * 0.75;
      alpha[i] = inside ? 255 : 0;
      data.set(inside ? [63, 91, 122, 255] : [245, 246, 247, 255], i * 4);
    }
    return { width: w, height: h, data, alpha };
  };
  const bridge = { disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
  useEditorStore.setState({ resourceBridge: bridge });
  const full = draw(width), working = draw(896);
  const renderer = {
    captureCompositeSample: (_: Document, edge: number) => draw(Math.min(edge, width)),
    captureCompositeSampleAsync: async (_: Document, edge: number) => draw(Math.min(edge, width)),
    readLayerPixelsSrgb: () => full, readLayerPixelsSrgbAsync: async () => full, whenGpuIdle: async () => undefined, installLayerPixelsChecked: () => true,
    installLayerPixelsCheckedAsync: async () => true, uploadPixelsToLayer: vi.fn(),
    disposeLayerResource: vi.fn(), layerResourceAbsent: () => true, invalidate: vi.fn(), isContextLost: () => false,
  } as unknown as Compositor;
  const context = { getWorking: async () => working, getFullAlpha: async () => full.alpha };
  const guard = createCreativePartnerKeepGuardV1({ document: before, history, bridge, renderer, sourceCurrent: () => true });
  return { before, layer, renderer, bridge, context, guard, signal: new AbortController().signal };
}

/** The blur a document shows, in its own pixels: the filter runs in the layer's texture, which is then drawn at the layer's size. */
function shownBlur(document: Document) {
  const layer = document.layers.find(candidate => candidate.effects.length > 0)!;
  const params = layer.effects[0]!.params as { stdDevX: number; stdDevY: number };
  return { x: params.stdDevX * layer.size.w / layer.sourceSize.w, y: params.stdDevY * layer.size.h / layer.sourceSize.h };
}

// Ask refuses noise reduction together with a frame, so the subject frame, which cannot draw both, has no such row.
it.each([
  ['sized product', false], ['sized product', true], ['subject', false],
] as const)('blurs the %s frame draft as strongly as Keep at every zoom (noise reduction: %s)', async (kind, denoise) => {
  const t = setupLargeBlurredPhoto();
  const { before: sourceDocument, renderer, context, signal, guard } = t;
  const compiledDocument = !denoise ? sourceDocument : (await prepareDenoisePreviewDocumentV1({
    compiledDocument: sourceDocument, sourceDocument, renderer, denoisePermille: 500, signal, runDenoise: pixels => Promise.resolve(pixels),
  }))!.document;
  const sized = { ...frame, squarePixels: 1800 }, subject = { ...frame, squarePixels: undefined };
  const graph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [kind === 'subject' ? subject : sized],
  };
  const common = { sourceDocument, compiledDocument, renderer, context, signal };
  const draft = kind === 'subject'
    ? await prepareSubjectFrameOrShadowPreviewDocumentV1({ ...common, frameSubject: subject, floorShadow: null, backdropRgb: null, transparentBackdrop: false })
    : await prepareCreativePartnerProductPreviewV1({ ...common, edits: { frame: sized } });
  // Keep never sees the draft's smaller noise copy.
  const kept = kind === 'subject'
    ? await commitFullSizeSubjectFrameOrShadowKeepV1({
      beforeDocument: sourceDocument, afterModelDocument: sourceDocument, graph, guard, renderer, bridge: t.bridge,
      frameSubject: subject, floorShadow: null, backdropRgb: null, transparentBackdrop: false, context, hasModelAdjustments: true, signal,
    })
    : await commitCreativePartnerProductDraftV1({ ...common, compiledDocument: sourceDocument, edits: { frame: sized }, graph, guard });
  expect(kept.code).toBe('committed');
  const after = useEditorStore.getState().document!;
  expect(after.layers.find(layer => layer.effects.length > 0)!.effects).toEqual(t.layer.effects);
  const keep = shownBlur(after);

  for (const scale of [0.15, 0.25, 0.5, 1]) {
    const width = Math.round(draft!.document.width * scale), height = Math.round(draft!.document.height * scale);
    const shown = shownBlur(windowAskDraftDocument(
      draft!.document, { scale, x: 0, y: 0, width, height, fullWidth: width, fullHeight: height, cropped: false }, undefined, true,
    ));
    // The draft texture is a whole number of pixels, so its filter may be a fraction of a percent off.
    expect(Math.abs(shown.x / scale / keep.x - 1)).toBeLessThan(0.01);
    expect(Math.abs(shown.y / scale / keep.y - 1)).toBeLessThan(0.01);
  }
});
