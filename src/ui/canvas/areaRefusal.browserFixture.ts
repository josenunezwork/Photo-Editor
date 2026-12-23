// Browser-test fixture for areaRefusal.browser.test.ts: a real compositor on a graphics card that refuses
// adjustment areas on demand.
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { Compositor } from '@/engine/Compositor';
import { addAdjustments } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createCompositeExportActions } from '@/ui/canvas/hooks/compositeExportActions';
import type { CompositeExportPorts } from '@/ui/canvas/hooks/useCompositeExport';
import { useLayerMergeActions } from '@/ui/canvas/hooks/useLayerMergeActions';

const WIDTH = 5;
const HEIGHT = 8;
const REGION = { x: 1, y: 1, w: 3, h: 4 };
/** `storage`: a texture without storage and OUT_OF_MEMORY, as a full card leaves it. `texture`: no texture at all. */
type Refusal = 'storage' | 'texture';

function stage() {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const card = { refuse: null as Refusal | null, left: 0, refusals: 0 };
  const pending: number[] = [];
  const texImage2D = gl.texImage2D.bind(gl) as (...args: unknown[]) => void;
  const createTexture = gl.createTexture.bind(gl);
  const getError = gl.getError.bind(gl);
  const refused = () => {
    if (card.left <= 0) return false;
    card.left -= 1;
    card.refusals += 1;
    return true;
  };
  gl.texImage2D = ((...args: unknown[]) => {
    // An area is made without pixels and then filled; the first call refuses it and the second has nothing to fill.
    if (card.refuse !== 'storage' || args[2] !== gl.R8) { texImage2D(...args); return; }
    if (args[8] !== null || refused()) {
      if (!pending.length) pending.push(gl.OUT_OF_MEMORY);
      return;
    }
    card.refuse = null;
    texImage2D(...args);
  }) as typeof gl.texImage2D;
  // The area is the first texture such a frame asks for; the frame's own targets are not what is tested here.
  gl.createTexture = () => card.refuse === 'texture' && refused() ? null as unknown as WebGLTexture : createTexture();
  gl.getError = () => pending.shift() ?? getError();

  const renderer = new Compositor(canvas);
  const inside = renderer as unknown as { ops: { invalidateAll(): void; areaTextures: { dispose(): void } }; layerStyles: { invalidateAll(): void } };
  return {
    gl, renderer, card,
    /** From here the card refuses the next `times` areas; no area, and nothing drawn with one, is on it yet. */
    refuse(kind: Refusal, times: number) {
      inside.ops.areaTextures.dispose();
      inside.ops.invalidateAll();
      inside.layerStyles.invalidateAll();
      renderer.invalidate();
      card.refuse = kind; card.left = times; card.refusals = 0;
    },
    recover() { card.refuse = null; card.left = 0; pending.length = 0; },
    screen(shown: Document) {
      renderer.render(shown, { zoom: 1, panX: 0, panY: 0 }, { width: WIDTH, height: HEIGHT, dpr: 1 });
      const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels.join();
    },
  };
}
type Stage = ReturnType<typeof stage>;

const invert = (id: string): AdjustmentNode => ({ id, type: 'invert-perceptual', enabled: true, params: {} });
const OWNERS = ['raster', 'styled', 'adjustment', 'group', 'child of an adjusted group', 'below an adjustment'] as const;

/** One picture without the adjustment and the same with it, in the area selected on it. */
function picture({ renderer }: Stage, owner: typeof OWNERS[number], id: string) {
  const base = createRasterLayer({ id: `${id}-base`, name: 'Source', width: WIDTH, height: HEIGHT });
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
  for (let index = 0; index < pixels.length; index += 4) pixels[index] = index;
  renderer.uploadPixelsToLayer(base.id, WIDTH, HEIGHT, pixels);
  const group = createGroupLayer({ id: `${id}-group`, name: 'Group', width: WIDTH, height: HEIGHT, blendMode: 'normal' });
  const over = createAdjustmentLayer({ id: `${id}-over`, name: 'Over', width: WIDTH, height: HEIGHT, effects: [] });
  let list: Layer[] = [base];
  let target = base.id;
  if (owner === 'styled') base.styles = [{ ...createLayerStyle('color-overlay'), enabled: true }];
  if (owner === 'adjustment') { list = [base, over]; target = over.id; }
  if (owner === 'group' || owner === 'child of an adjusted group') {
    base.parentId = group.id;
    list = [group, base];
    if (owner === 'group') target = group.id;
    else group.effects = [invert(`${id}-whole`)];
  }
  if (owner === 'below an adjustment') { over.effects = [invert(`${id}-whole`)]; list = [base, over]; }
  const without = setDocumentSelection(createDocument({ id, name: 'Refusal', width: WIDTH, height: HEIGHT, layers: list }),
    rasterizeRectangle({ x: 1, y: 1, w: 3, h: 2 }, { width: WIDTH, height: HEIGHT, antialias: false }));
  const added = addAdjustments(without, target, [invert(`${id}-area`)]);
  if (!added.ok) throw new Error(added.message);
  return { without, whole: added.document, layerId: target };
}

export function screenRows() {
  const card = stage();
  const rows = [];
  for (const kind of ['storage', 'texture'] as const) for (const owner of OWNERS) {
    const { without, whole } = picture(card, owner, `${owner}-${kind}`);
    const plain = card.screen(without), wanted = card.screen(whole);
    card.refuse(kind, 1);
    const first = card.screen(whole);
    card.recover();
    rows.push({ owner, kind, refusals: card.card.refusals, plain: first === plain, retried: card.screen(whole) === wanted,
      differs: wanted !== plain, error: card.gl.getError() });
  }
  card.renderer.dispose();
  return rows;
}

const text = (value: unknown) => JSON.stringify(value, (_key, entry: unknown) => ArrayBuffer.isView(entry) ? Array.from(entry as unknown as number[]) : entry);

type Read = (renderer: Compositor, shown: Document, layerId: string) => unknown;
/** Every way the compositor hands out drawn pixels. */
const READS: Record<string, Read> = {
  readCompositePixelsSrgb: (renderer, shown) => renderer.readCompositePixelsSrgb(shown),
  readEarlierCompositePixelsSrgb: (renderer, shown) => renderer.readEarlierCompositePixelsSrgb(shown),
  readCompositePixelsSrgbAsync: (renderer, shown) => renderer.readCompositePixelsSrgbAsync(shown),
  'readCompositePixelsSrgbAsync, exact': (renderer, shown) => renderer.readCompositePixelsSrgbAsync(shown, undefined, { exactSpatialOps: true }),
  readCompositeRegionPixelsSrgb: (renderer, shown) => renderer.readCompositeRegionPixelsSrgb(shown, REGION),
  readCompositeRegionPixelsSrgbAsync: (renderer, shown) => renderer.readCompositeRegionPixelsSrgbAsync(shown, REGION),
  readCompositePixelsSrgb16: (renderer, shown) => renderer.readCompositePixelsSrgb16(shown),
  captureCompositeSample: (renderer, shown) => renderer.captureCompositeSample(shown),
  'captureCompositeSample, smaller': (renderer, shown) => renderer.captureCompositeSample(shown, 4),
  captureCompositeSampleAsync: (renderer, shown) => renderer.captureCompositeSampleAsync(shown),
  captureCompositeRectSample: (renderer, shown) => renderer.captureCompositeRectSample(shown, { x: 1, y: 1, width: 3, height: 4 }),
  sampleCompositePixel: (renderer, shown) => renderer.sampleCompositePixel(shown, 2, 2),
  sampleCompositePixelSrgb16: (renderer, shown) => renderer.sampleCompositePixelSrgb16(shown, 2, 2),
  captureCreativeNativeSnapshot: (renderer, shown) => {
    const { width, height, data } = renderer.captureCreativeNativeSnapshot(shown) as unknown as { width: number; height: number; data: ArrayBufferView };
    return { width, height, data };
  },
  openCreativeNativeCapture: async (renderer, shown) => {
    const ticket = await renderer.openCreativeNativeCapture(shown, { signal: new AbortController().signal, isCurrent: () => true, maxRetainedBytes: 1e8 });
    if (!ticket) return null;
    renderer.releaseCreativeNativeCapture(ticket);
    return renderer.readCompositePixelsSrgb(shown);
  },
  createRasterStrokeSource: (renderer, shown, layerId) => {
    const source = renderer.createRasterStrokeSource(shown, shown.layers.find((layer) => layer.id === layerId)!, true, layerId);
    try { return source.readRegion(REGION); } finally { source.dispose(); }
  },
  createDraftThumbnailSampler: (renderer, shown) => {
    const sampler = renderer.createDraftThumbnailSampler(shown, HEIGHT)!;
    try { return sampler.sample(shown); } finally { sampler.dispose(); }
  },
};
/** Reads of one photo layer after its own adjustments. */
const LAYER_READS: Record<string, Read> = {
  captureLayerHistogram: (renderer, shown) => renderer.captureLayerHistogram(shown.layers[0]!),
  'captureLayerHistogram, smaller': (renderer, shown) => renderer.captureLayerHistogram(shown.layers[0]!, 256, 4),
  captureLayerHistogramAsync: (renderer, shown) => renderer.captureLayerHistogramAsync(shown.layers[0]!),
  captureLayerEffectInputSample: (renderer, shown) => renderer.captureLayerEffectInputSample(shown, shown.layers[0]!, HEIGHT),
  captureCurveInput: (renderer, shown) => renderer.captureCurveInput(withCurve(shown), shown.layers[0]!.id, 'curve'),
  captureCurveInputAsync: (renderer, shown) => renderer.captureCurveInputAsync(withCurve(shown), shown.layers[0]!.id, 'curve'),
};
const withCurve = (shown: Document): Document => ({ ...shown, layers: shown.layers.map((layer) => ({ ...layer, effects: [...layer.effects, invert('curve')] })) });

/** Reads the compositor has and the table does not name, so that a new one cannot be forgotten. */
export function unlistedReads(): string[] {
  const listed = new Set([...Object.keys(READS), ...Object.keys(LAYER_READS)].map((name) => name.split(',')[0]));
  return Object.getOwnPropertyNames(Compositor.prototype)
    .filter((name) => /^(read|capture|sample).*(Composite|Histogram|CurveInput|EffectInput)/u.test(name) && !/Witness/u.test(name) && !listed.has(name));
}

export async function readRows() {
  const card = stage();
  await card.renderer.loadAsyncReadback();
  const rows = [];
  const attempt = async (read: Read, shown: Document, layerId: string) => {
    try { return text(await read(card.renderer, shown, layerId)); } catch { return 'failed'; }
  };
  for (const owner of ['raster', 'adjustment'] as const) {
    for (const [name, read] of Object.entries(owner === 'raster' ? { ...READS, ...LAYER_READS } : READS)) {
      const { without, whole, layerId } = picture(card, owner, `${owner}-${name}`);
      const plain = await attempt(read, without, layerId), wanted = await attempt(read, whole, layerId);
      card.refuse('storage', 1);
      const once = await attempt(read, whole, layerId);
      card.refuse('storage', Infinity);
      const always = [await attempt(read, whole, layerId), await attempt(read, whole, layerId)];
      // The screen draws the picture without the adjustment, and no read may take that frame for the whole picture.
      card.screen(whole);
      always.push(await attempt(read, whole, layerId));
      const { refusals } = card.card;
      card.recover();
      rows.push({ owner, name, readable: wanted !== 'failed' && wanted !== 'null' && wanted !== plain, once: once === wanted, refused: refusals > 0,
        always: always.every((value) => value === 'failed' || value === 'null'), after: await attempt(read, whole, layerId) === wanted });
    }
  }
  card.renderer.dispose();
  return rows;
}

/** Export and Flatten Image as the app runs them, on a card that refuses every area and then one that no longer does. */
export async function appRows() {
  const card = stage();
  const { whole } = picture(card, 'raster', 'app');
  const wanted = text(card.renderer.readCompositePixelsSrgb(whole).data);
  useEditorStore.getState().setDocument(whole);
  const toasts: string[] = [];
  const showToast = (_message: string, tone = 'info') => { toasts.push(tone); };
  const compositorRef = { current: card.renderer };
  const files: string[] = [];
  document.addEventListener('click', (event) => {
    if (event.target instanceof HTMLAnchorElement && event.target.download) { event.preventDefault(); files.push(event.target.download); }
  }, true);
  const exporter = createCompositeExportActions({
    compositorRef, showToast, hasInlineTextDraft: () => false, rememberRecentFile: () => {}, compositeSnapshotIdentityMatches: () => true,
    reviewedExportSourceFitsBound: () => true, consumedReviewedExportsRef: { current: new Set() }, reviewedExportsRef: { current: new Map() },
  } as unknown as CompositeExportPorts);
  let merge: ReturnType<typeof useLayerMergeActions> | null = null;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const Host = () => {
    merge = useLayerMergeActions({ compositorRef, showToast, commitCropRef: { current: null }, deferHeavyWork: async (_label, work) => { await work(); },
      commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand });
    return null;
  };
  flushSync(() => { root.render(createElement(Host)); });

  const run = async (action: () => unknown) => {
    toasts.length = 0;
    files.length = 0;
    await Promise.resolve(action()).catch(() => {});
    return { toasts: [...toasts], files: files.length };
  };
  const exportPng = () => exporter.runCompositeExport({ format: 'png', quality: 1 });
  const flatten = () => { merge!.flattenImage(); };
  card.refuse('storage', Infinity);
  const refused = { export: await run(exportPng), exportAgain: await run(exportPng), flatten: await run(flatten), unchanged: useEditorStore.getState().document === whole };
  card.recover();
  const after = { export: await run(exportPng), flatten: await run(flatten) };
  const flat = useEditorStore.getState().document!;
  const result = { refused, after, effects: flat.layers.flatMap((layer) => layer.effects).length, whole: text(card.renderer.readCompositePixelsSrgb(flat).data) === wanted };
  root.unmount();
  useEditorStore.getState().setDocument(null);
  card.renderer.dispose();
  return result;
}

(window as unknown as { __areaRefusal: unknown }).__areaRefusal = { screenRows, unlistedReads, readRows, appRows };
