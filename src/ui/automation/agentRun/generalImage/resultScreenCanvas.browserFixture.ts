// Browser-test fixture (loaded into the page by resultScreenCanvas.browser.heavy.test.ts and the lane's proof harness): the
// real result layer over a real canvas showing the photo, and the same canvas once the result is kept. Loaded as a
// module script so the page can run under the site's real security policy; it publishes itself on `window`.
import '@/index.css';
import { renderGeneralImageAreaPreviewPatch } from '@/ui/canvas/agent/generalImage/generalImageLivePreview';
import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Compositor } from '@/engine/Compositor';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageCapture, GeneralImagePixels, GeneralImageTaskController, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { getDiagnostics } from '@/lib/platform/errorLog';
import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  createGeneralImageCanvasPort,
  renderGeneralImageNativePreviewPngAsync,
} from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { generalImageLiveCapture, generalImageShownPixels } from './generalImageAreaPreview';
import { GeneralImageCanvasResult } from './GeneralImageCanvasResult';

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;
/** Changes the request-size source into the result, in place. */
export type ResultEdit = (rgba: Uint8Array, width: number, height: number) => void;

export interface ResultOverlayStage {
  /** The photo's box in the workspace, CSS pixels. */
  readonly photo: Readonly<{ left: number; top: number; width: number; height: number }>;
  /** Removes the result layer and draws on the canvas what Keep leaves there. */
  readonly keep: () => Promise<void>;
  /** Moves the view; the canvas redraws, the result layer follows. */
  readonly view: (zoom: number, panX: number, panY: number) => void;
  /** Shows another result for the same photo, as a variant or Try Again does. */
  readonly variant: (edit: ResultEdit) => void;
  /** Session only: keeps the result on the document, then sends another request, as a person does. */
  readonly keepAndAskAgain: () => Promise<void>;
  /** Encoded results this stage has made (held, as the app holds its results). */
  readonly results: () => number;
  readonly diagnostics: () => readonly string[];
}

export interface ResultOverlayInput {
  readonly original: ImageData;
  /** Whole route only: the result at the photo's size. */
  readonly result?: ImageData;
  readonly edit?: ResultEdit;
  /** whole: sent at full size; scaled: a photo too large to send whole; area: a marked area. Whole by default. */
  readonly route?: 'whole' | 'scaled' | 'area';
  readonly area?: Rect;
  readonly workspace: Readonly<{ width: number; height: number }>;
  readonly zoom: number;
  /** Pan in CSS pixels; centred and rounded to whole CSS pixels when absent. */
  readonly pan?: Readonly<{ x: number; y: number }>;
  /** The result comes from Ask's real follow-up session, which chooses the pixels and capture shown, as in the panel. */
  readonly session?: boolean;
  /** Mounted inside React StrictMode, as development builds are. */
  readonly strict?: boolean;
}

function imageData(width: number, height: number, rgba: Uint8Array): ImageData {
  return new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), width, height);
}

function paste(target: Uint8Array, targetWidth: number, patch: Uint8Array, rect: Rect): void {
  for (let row = 0; row < rect.height; row += 1) {
    target.set(patch.subarray(row * rect.width * 4, (row + 1) * rect.width * 4), ((rect.y + row) * targetWidth + rect.x) * 4);
  }
}

/** An engine that answers every request at once with the same change to the photo it was sent. */
function answeringEngine(answer: (source: GeneralImagePixels) => GeneralImagePixels, keep: GeneralImageTaskController['keep']): GeneralImageTaskController {
  let view: GeneralImageTaskView = initialGeneralImageTaskView();
  const listeners = new Set<() => void>();
  const nothing = async () => undefined;
  return {
    getSnapshot: () => view,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: async (request) => {
      const source = request.assets.find(asset => asset.role === 'source')!;
      const candidate: GeneralImageCandidate = {
        id: 'candidate-1', pixels: answer(source), summary: '', hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0,
        measurement: { changedPixels: 1, totalPixels: source.width * source.height, meanAbsoluteDelta: 1, maxOutsideMaskDelta: 0, opaquePixels: 1 },
        requirementIds: [], metRequirementIds: [],
      };
      view = { ...view, taskId: 'task', assignmentId: 'assignment', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id };
      for (const listener of listeners) listener();
    },
    keep, answer: nothing, correct: nothing, steer: () => 'refused', withdrawDirection: () => undefined, hold: () => false, resume: nothing,
    setPace: () => undefined, selectCandidate: () => undefined, proceed: nothing, continueAssignment: nothing, stop: () => undefined, dispose: () => undefined,
  };
}

export async function mountResultOverlay(input: ResultOverlayInput): Promise<ResultOverlayStage> {
  const { original, workspace: size, zoom } = input;
  const route = input.route ?? 'whole';
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  workspace.style.cssText = `position:fixed;left:0;top:0;width:${String(size.width)}px;height:${String(size.height)}px;overflow:hidden;background:#222`;
  const canvas = document.createElement('canvas');
  const dpr = window.devicePixelRatio;
  canvas.width = Math.round(size.width * dpr);
  canvas.height = Math.round(size.height * dpr);
  canvas.style.cssText = `position:absolute;left:0;top:0;width:${String(size.width)}px;height:${String(size.height)}px`;
  workspace.append(canvas);
  document.body.style.margin = '0';
  document.body.append(workspace);
  const renderer = new Compositor(canvas);
  const photo = createRasterLayer({ id: 'photo', name: 'photo', width: original.width, height: original.height });
  let model = createDocument({ name: 'photo', width: original.width, height: original.height, layers: [photo], activeLayerId: 'photo' });
  const canvasSize = { width: size.width, height: size.height, dpr };
  const viewport = {
    zoom,
    panX: input.pan?.x ?? Math.round((size.width - original.width * zoom) / 2),
    panY: input.pan?.y ?? Math.round((size.height - original.height * zoom) / 2),
  };
  useEditorStore.setState({ document: model, viewport, canvasSize });
  // The store may settle the view (it fits a new document); the canvas follows the store, as the editor's canvas does.
  const draw = () => {
    const state = useEditorStore.getState();
    renderer.render(model, state.viewport, state.canvasSize);
  };
  renderer.uploadImageToLayer('photo', original);
  draw();
  // Lives as long as the page: each test opens a fresh one.
  useEditorStore.subscribe((state, previous) => {
    if (state.viewport !== previous.viewport || state.canvasSize !== previous.canvasSize) draw();
  });
  useEditorStore.setState({ viewport: { ...viewport } });

  let capture: GeneralImageCapture | null = null;
  let port = null as GeneralImageCanvasPort | null;
  if (route !== 'whole' || input.session) {
    // The canvas view's resource bridge, as far as capturing the photo needs it.
    useEditorStore.setState({ resourceBridge: {
      createLayer: (layer, fill) => renderer.createLayerTexture(layer, fill),
      installLayerPixelsChecked: (layer, width, height, data) => renderer.installLayerPixelsChecked(layer, width, height, data),
      installLayerPixelsCheckedAsync: (layer, width, height, data, options) => renderer.installLayerPixelsCheckedAsync(layer, width, height, data, options),
      maxTextureSize: renderer.caps.maxTextureSize,
      duplicateLayer: (sourceId, layer) => renderer.duplicateLayerTexture(sourceId, layer),
      disposeLayer: layerId => renderer.disposeLayerResource(layerId),
      disposeBackup: backupId => renderer.disposeBackupResource(backupId),
      flipLayer: (layerId, horizontal, vertical, within) => renderer.flipLayerResources(layerId, horizontal, vertical, within),
      rotateLayer: (layerId, clockwise) => renderer.rotateLayerResources(layerId, clockwise),
      clearLayer: layerId => renderer.clearLayer(layerId, [0, 0, 0, 0]),
      createMask: (layer, fill) => renderer.createMask(layer, fill),
    } as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
    port = createGeneralImageCanvasPort({ compositor: () => renderer as never, generation: () => 1 });
    let areaMask: Float32Array | null = null;
    if (route === 'area') {
      const area = input.area ?? { x: Math.round(original.width * 0.2), y: Math.round(original.height * 0.15), width: Math.round(original.width * 0.3), height: Math.round(original.height * 0.25) };
      const raw = new Float32Array(original.width * original.height);
      for (let y = area.y; y < area.y + area.height; y += 1) raw.fill(1, y * original.width + area.x, y * original.width + area.x + area.width);
      areaMask = ensureFeatheredAreaMask(raw, original.width, original.height, { featherRadiusPx: 6 });
    }
    capture = await port.capture(new AbortController().signal, route === 'area'
      ? { selection: 'editable', areaMask, providerTarget: { provider: 'openai' }, areaEdit: true }
      : { selection: 'ignore', areaEdit: false });
    if (!capture) throw new Error('The photo did not capture.');
    if (route === 'scaled' && !capture.scaledPhoto?.downscaled) throw new Error('The photo was not sent downscaled.');
    if (route === 'area' && !capture.areaEdit) throw new Error('The photo was not sent as an area.');
  }

  const made: GeneralImagePixels[] = [];
  const resultFor = (edit: ResultEdit | undefined): GeneralImagePixels => {
    let pixels: GeneralImagePixels | null;
    if (!capture) {
      const base = new Uint8Array(original.data.buffer.slice(0));
      if (edit) edit(base, original.width, original.height);
      else if (input.result) base.set(new Uint8Array(input.result.data.buffer.slice(0)));
      pixels = encodeGeneralImagePixels(original.width, original.height, base);
    } else {
      const source = decodeGeneralImagePixels(capture.asset)!;
      edit?.(source, capture.asset.width, capture.asset.height);
      pixels = encodeGeneralImagePixels(capture.asset.width, capture.asset.height, source);
    }
    if (!pixels) throw new Error('The result does not encode.');
    made.push(pixels);
    return pixels;
  };

  // What Keep does to the document: the photo's pixels and its revision change, and the photo can be sent again.
  const keepOnDocument = async (): Promise<Awaited<ReturnType<GeneralImageTaskController['keep']>>> => {
    renderer.uploadImageToLayer('photo', await kept());
    model = { ...model, revision: model.revision + 1 };
    useEditorStore.setState({ document: model });
    draw();
    const again = await port!.capture(new AbortController().signal, { selection: 'ignore' });
    if (!again) throw new Error('The kept photo did not capture.');
    return { status: 'published', historyEntryId: 'entry', layerId: 'photo', form: 'replacement', binding: again.binding, sourceKey: again.sourceKey };
  };
  let asked = 0;
  const session = input.session ? createGeneralImageFollowupController(() => answeringEngine((source) => {
    const rgba = decodeGeneralImagePixels(source)!;
    input.edit?.(rgba, source.width, source.height);
    // Later requests change something else too: the first change is already in the photo by then.
    if (asked > 0) for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width / 2; x += 1) rgba[(y * source.width + x) * 4 + 1]! ^= 64;
    asked += 1;
    pixels = encodeGeneralImagePixels(source.width, source.height, rgba)!;
    return pixels;
  }, keepOnDocument), port!) : null;
  let pixels: GeneralImagePixels;
  if (session) {
    await session.start({ goal: 'Change it', assets: [capture!.asset], binding: capture!.binding, sourceKey: capture!.sourceKey,
      sharePreviews: false, allowImageServices: false, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 } as unknown as Parameters<GeneralImageTaskController['start']>[0]);
  } else pixels = resultFor(input.edit);
  let candidate = 1;
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const noop = () => undefined;
  const render = () => {
    const view = session?.getSnapshot();
    const followups = generalImageFollowups(session);
    const shownCapture = view && capture ? generalImageLiveCapture(followups, view.source, capture) : capture;
    const layer = createElement(GeneralImageCanvasResult, {
      candidateId: `result-${String(candidate)}`, documentId: model.id, sourceCapture: shownCapture,
      pixels: view && shownCapture ? generalImageShownPixels(view.candidates[0]!, followups) : pixels, keepLabel: 'Keep', busy: false,
      onKeep: noop, onTryAgain: noop, onDiscard: noop,
    });
    root.render(input.strict ? createElement(StrictMode, null, layer) : layer);
  };
  render();

  /** What Keep leaves on the canvas, from Keep's own compositor (whole: the result; area: its patch; scaled: tiles). */
  const kept = async (): Promise<ImageData> => {
    if (!capture || (input.session && !capture.scaledPhoto?.downscaled)) return imageData(original.width, original.height, decodeGeneralImagePixels(pixels)!);
    // Keep publishes to the document as it is now, whatever the shown result was measured against.
    const binding = (input.session ? await port!.capture(new AbortController().signal, { selection: 'ignore', areaEdit: false }) : capture)!.binding;
    const out = new Uint8Array(original.data.buffer.slice(0));
    if (capture.areaEdit) {
      const patch = renderGeneralImageAreaPreviewPatch(capture.binding, pixels, 'replacement', false);
      if (!patch) throw new Error('The area result does not composite.');
      paste(out, original.width, patch.compositedCropRgba, patch.plan.cropRect);
      return imageData(original.width, original.height, out);
    }
    const tile = 1600;
    for (let y = 0; y < original.height; y += tile) {
      for (let x = 0; x < original.width; x += tile) {
        const rect = { x, y, width: Math.min(tile, original.width - x), height: Math.min(tile, original.height - y) };
        const png = await renderGeneralImageNativePreviewPngAsync(binding, pixels, rect);
        if (!png) throw new Error('The full-size result does not composite.');
        paste(out, original.width, (await decodeRgba8Png(png)).data, rect);
      }
    }
    return imageData(original.width, original.height, out);
  };

  return {
    get photo() {
      const view = useEditorStore.getState().viewport;
      return { left: view.panX, top: view.panY, width: original.width * view.zoom, height: original.height * view.zoom };
    },
    keep: async () => {
      const after = await kept();
      root.unmount();
      renderer.uploadImageToLayer('photo', after);
      draw();
    },
    view: (nextZoom, panX, panY) => {
      useEditorStore.setState({ viewport: { zoom: nextZoom, panX, panY } });
    },
    variant: (edit) => {
      pixels = resultFor(edit);
      candidate += 1;
      render();
    },
    keepAndAskAgain: async () => {
      root.render(null);
      const publication = await session!.keep('human');
      if (publication.status !== 'published') throw new Error(`Keep: ${publication.status}`);
      await generalImageFollowups(session)!.send('Once more');
      if (session!.getSnapshot().phase !== 'ready') throw new Error(`Second request: ${session!.getSnapshot().phase} ${session!.getSnapshot().summary}`);
      candidate += 1;
      render();
    },
    results: () => made.length,
    diagnostics: () => getDiagnostics().map(entry => entry.detail ?? '').filter(detail => detail.startsWith('result-screen:')),
  };
}

// A page under the site's security policy cannot import by script text, so the module publishes itself when loaded.
(window as unknown as { __resultScreenFixture?: { mountResultOverlay: typeof mountResultOverlay } }).__resultScreenFixture = { mountResultOverlay };
