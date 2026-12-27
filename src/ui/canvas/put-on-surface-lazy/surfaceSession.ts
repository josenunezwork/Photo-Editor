/** Session controller for Layer ▸ Put on a Surface: GPU-downsampled readback, transient native-layer preview, and 1-step History Keep. */
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { PutOnSurfaceRequest } from '@/lib/shell/putOnSurfaceRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { renderTextToPixels } from '@/lib/text/text';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, createRasterLayer, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { planUniformTextScale } from '@/state/textUniformScale';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { commitWithPixels, dropPixels, installPixels, noRoomFor, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';

import type { SurfaceWorkerReply, SurfaceWorkerRequest } from './surface.worker';
import { cylinderArtworkCorners, projectTrimmedQuadToSourceQuad, type CylinderPlacement, type SurfaceArtworkCrop, type SurfaceCylinder, type SurfacePoint, type SurfaceQuad, type WarpedCylinder } from './surfaceMath';

export const PUT_ON_SURFACE_COPY = {
  title: 'Put on a Surface', light: 'Light', lightLayer: 'Surface Light', shineLayer: 'Surface Shine',
  lightNote: 'How much of the photo’s light lies on the print.', loading: 'Reading the photo…', pick: 'Press the thing in the photo.',
  detecting: 'Looking at the surface…', roundHint: 'Wrapped to the round surface. Drag to move, or drag a corner to size.',
  edgesHint: 'Matched the four edges. Drag any corner to adjust.', quadHint: 'Drag the four corners onto the surface.',
  pickAgain: 'Pick Another', useCorners: 'Use Four Corners', wrap: 'Wrap Around It', shown: 'The photo shows the layer on the surface.',
  noPhoto: 'There is no photo here to place this layer on.', busy: 'Finish the current edit first.', unread: 'This photo could not be read.',
  changed: 'The photo has changed. Open this window again.', failed: 'That did not work. The photo is as it was.',
  occupied: 'Turn off Before/After compare to preview on the surface.', turnOffCompare: 'Turn Off Compare', cancel: 'Cancel', keep: 'Keep',
} as const;

export interface SurfacePickState {
  readonly mode: 'cylinder' | 'quad'; readonly cylinder: SurfaceCylinder; readonly placement: CylinderPlacement;
  readonly corners: SurfaceQuad; readonly snappedEdges: boolean; readonly warpReady: boolean;
}
export interface SurfaceSession {
  readonly artAspect: number; readonly crop: SurfaceArtworkCrop; readonly pick: (seedDoc: SurfacePoint) => void;
  readonly showPick: () => void; readonly showFlat: (corners: SurfaceQuad, light: number, showsBefore: boolean) => void;
  readonly updateCylinder: (cylinder: SurfaceCylinder, placement: CylinderPlacement, fullRes: boolean) => void;
  readonly showCylinder: (light: number, showsBefore: boolean) => void; readonly keep: (state: SurfacePickState, light: number) => string | null;
}

/** Finer than the surface is looked for at, so that the weave of a cloth lies on the print. */
const LIGHT_EDGE = 1280, FIND_EDGE = 640;
/** How much of the photo's longer side words are set for: corners rarely reach further. */
const TEXT_SHARE = 0.6, TEXT_EDGE_MAX = 3000;

/** Words set again as large as they may lie on the surface, still text; null when they are large enough or can only be stretched. */
function sharpText(target: Layer, document: Document): Layer | null {
  const src = layerSourceSize(target), scale = Math.min(TEXT_EDGE_MAX, TEXT_SHARE * Math.max(document.width, document.height)) / Math.max(src.w, src.h);
  if (!target.text || target.styles.length > 0 || scale < 1.15) return null;
  const plan = planUniformTextScale({ ...target, quad: undefined, rotation: 0, size: src }, scale, { x: 0, y: 0 }, true);
  return plan && { ...target, ...plan, id: createId('layer') };
}

export async function openSurfaceSession(
  actions: CanvasActions, request: PutOnSurfaceRequest, signal: AbortSignal,
  callbacks: { readonly onPicked: (next: SurfacePickState) => void; readonly onWarpReady: (ready: boolean) => void; readonly onTrouble: (reason: string) => void },
): Promise<SurfaceSession | string> {
  const read = await readOpenPhoto(PUT_ON_SURFACE_COPY, signal, async (compositor, photo) => {
    const { document } = photo, target = findLayerById(document.layers, request.layerId);
    if (!target || target.type !== 'raster') return null;
    const oldSiblings: string[] = [];
    for (let i = document.layers.indexOf(target) + 1; i < document.layers.length; i += 1) {
      const l = document.layers[i]!;
      if (!l.clipToBelow || l.parentId !== target.parentId) break;
      if (l.name === PUT_ON_SURFACE_COPY.lightLayer || l.name === PUT_ON_SURFACE_COPY.shineLayer) oldSiblings.push(l.id);
    }
    const excluded = new Set([target.id, ...oldSiblings]);
    const below: Document = { ...document, layers: document.layers.filter((l) => !excluded.has(l.id)) };
    const seen = (edge: number) => readPixelOnlyDocumentOutput('editor-composite-readback', below, (t) => compositor.captureCompositeSampleAsync(t, edge, signal, undefined, true));
    const backdrop = await seen(LIGHT_EDGE), small = backdrop && await seen(FIND_EDGE);
    if (!backdrop || !small) return null;
    const sharp = sharpText(target, document), src = layerSourceSize(sharp ?? target), srcW = Math.max(1, Math.round(src.w)), srcH = Math.max(1, Math.round(src.h));
    const solo: Document = { ...document, width: srcW, height: srcH, layers: [{ ...(sharp ?? target), parentId: null, offset: { x: 0, y: 0 }, size: { w: srcW, h: srcH }, rotation: 0, quad: undefined, opacity: 1, blendMode: 'normal', visible: true, effects: [], styles: [], clipToBelow: false }] };
    const art = target.text && !(target.hasMask && target.maskEnabled)
      ? { width: srcW, height: srcH, data: renderTextToPixels((sharp ?? target).text!, srcW, srcH) }
      : await readPixelOnlyDocumentOutput('editor-composite-readback', solo, (t) => compositor.captureCompositeSampleAsync(t, 1280, signal, undefined, true));
    return art ? { document, target, sharp, oldSiblings, backdrop, small, art, srcW, srcH } : null;
  }).catch(() => PUT_ON_SURFACE_COPY.unread);
  const bridge = useEditorStore.getState().resourceBridge;
  if (typeof read === 'string' || !bridge || signal.aborted) return typeof read === 'string' ? read : PUT_ON_SURFACE_COPY.unread;

  const { art, backdrop, small, document, oldSiblings, sharp, srcH, srcW, target } = read;
  const flat = sharp ?? target;
  let sharpKept: KeptPixels | null = sharp && { layer: sharp, columns: srcW, rows: srcH, bytes: 1024, lay: () => renderTextToPixels(sharp.text!, srcW, srcH) };
  if (sharpKept && !await installPixels(sharpKept, bridge, signal)) return PUT_ON_SURFACE_COPY.unread;
  const worker = new Worker(new URL('./surface.worker.ts', import.meta.url), { type: 'module' });
  const ownerToken = createId('surface-preview'), oldSet = new Set(oldSiblings);
  let lease: string | null = null, previewTurn = 0, pickSeq = 0, warpSeq = 0;
  let lightKept: KeptPixels | null = null, shineKept: KeptPixels | null = null, warpedKept: KeptPixels | null = null;
  let warpedWhole = false, lastLight = 85, lastBefore = false, inCylinder = false, chain = Promise.resolve();
  const drop = (list: (KeptPixels | null)[]) => { const v = list.filter((k): k is KeptPixels => k !== null); if (v.length && useEditorStore.getState().resourceBridge === bridge) dropPixels(v, bridge); };
  const clearPreview = () => { const token = lease; previewTurn += 1; lease = null; if (token) actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: token }); };
  const showDoc = (previewDoc: Document) => {
    const mine = (previewTurn += 1);
    const ans = actions.previewTransientDocument({
      kind: 'show', ownerToken, sourceDocument: document, previewDocument: { ...previewDoc, revision: document.revision }, affectedEffectNodeIds: [],
      presentation: { previewAtViewport: true, visualLabel: '', announceShown: PUT_ON_SURFACE_COPY.shown, announceCleared: '' },
      onCleared: (reason) => { if (mine === previewTurn) { lease = null; if (reason === 'source-changed') callbacks.onTrouble(PUT_ON_SURFACE_COPY.changed); } },
    });
    lease = ans.code === 'shown' ? ans.leaseToken : null;
    if (ans.code !== 'shown') callbacks.onTrouble(ans.code === 'occupied' ? PUT_ON_SURFACE_COPY.occupied : ans.code === 'stale' ? PUT_ON_SURFACE_COPY.changed : PUT_ON_SURFACE_COPY.failed);
  };
  const buildAfterDoc = (design: Layer, lightOpacity: number): Document => {
    const ins: Layer[] = [design, ...(lightKept ? [{ ...lightKept.layer, opacity: lightOpacity }] : []), ...(shineKept ? [{ ...shineKept.layer, opacity: lightOpacity }] : [])];
    return replaceLayers(document, document.layers.flatMap((l) => (l === target ? ins : oldSet.has(l.id) ? [] : [l])), design.id);
  };
  const makeWarped = (w: WarpedCylinder): KeptPixels => ({
    bytes: w.rgba.byteLength, columns: w.columns, rows: w.rows, lay: () => w.rgba,
    layer: { ...createRasterLayer({ name: target.name, parentId: target.parentId, blendMode: target.blendMode, opacity: target.opacity, colorLabel: target.colorLabel, sourceSize: { w: w.columns, h: w.rows }, width: w.bounds.w, height: w.bounds.h, offset: { x: w.bounds.x, y: w.bounds.y } }), effects: target.effects, styles: target.styles, ...(target.blendIf ? { blendIf: target.blendIf } : {}), ...(target.transparencyLocked ? { transparencyLocked: target.transparencyLocked } : {}) },
  });
  const makeLight = (name: string, blendMode: 'multiply' | 'screen', rgba: Uint8Array, columns: number, rows: number): KeptPixels => ({
    bytes: rgba.byteLength, columns, rows, lay: () => rgba,
    layer: createRasterLayer({ name, parentId: target.parentId, blendMode, clipToBelow: true, sourceSize: { w: columns, h: rows }, width: document.width, height: document.height, offset: { x: 0, y: 0 } }),
  });
  const showPick = () => { inCylinder = false; showDoc(replaceLayers(document, document.layers.map((l) => (l === target || oldSet.has(l.id) ? { ...l, visible: false } : l)), document.activeLayerId)); };
  const ask = (req: SurfaceWorkerRequest, transfer: Transferable[] = []) => worker.postMessage(req, transfer);
  const bgBytes = new Uint8Array(backdrop.data), smallBytes = new Uint8Array(small.data), artBytes = new Uint8Array(art.data);
  const inited = await new Promise<{ readonly crop: SurfaceArtworkCrop; readonly artAspect: number } | null>((resolve) => {
    const stop = () => resolve(null);
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = stop;
    worker.onmessage = ({ data }: MessageEvent<SurfaceWorkerReply>) => { if (data.kind === 'inited') resolve({ crop: data.crop, artAspect: data.artAspect }); else if (data.kind === 'error') stop(); };
    ask({ kind: 'init', backdrop: { width: backdrop.width, height: backdrop.height, data: bgBytes }, small: { width: small.width, height: small.height, data: smallBytes }, rawArtwork: { width: art.width, height: art.height, data: artBytes }, artOrigW: srcW, artOrigH: srcH, docWidth: document.width, docHeight: document.height }, [bgBytes.buffer, smallBytes.buffer, artBytes.buffer]);
  });
  if (!inited || signal.aborted) { worker.terminate(); drop([sharpKept]); return PUT_ON_SURFACE_COPY.unread; }
  const { artAspect, crop } = inited;

  worker.onerror = () => { if (!signal.aborted) callbacks.onTrouble(PUT_ON_SURFACE_COPY.failed); };
  worker.onmessage = ({ data }: MessageEvent<SurfaceWorkerReply>) => {
    if (signal.aborted) return;
    if (data.kind === 'error') { callbacks.onTrouble(data.message); return; }
    if (data.kind === 'picked') {
      chain = chain.then(async () => {
        if (signal.aborted || data.id !== pickSeq) return;
        const nextL = makeLight(PUT_ON_SURFACE_COPY.lightLayer, 'multiply', data.lightRgba, data.lightW, data.lightH);
        const nextS = data.shineRgba ? makeLight(PUT_ON_SURFACE_COPY.shineLayer, 'screen', data.shineRgba, data.lightW, data.lightH) : null;
        const nextW = data.warped ? makeWarped(data.warped) : null;
        const [lOk, sOk, wOk] = [await installPixels(nextL, bridge, signal), !nextS || await installPixels(nextS, bridge, signal), !nextW || await installPixels(nextW, bridge, signal)];
        if (!lOk || !sOk || !wOk || signal.aborted || data.id !== pickSeq) { drop([lOk ? nextL : null, sOk ? nextS : null, wOk ? nextW : null]); if (!signal.aborted && data.id === pickSeq) callbacks.onTrouble(PUT_ON_SURFACE_COPY.failed); return; }
        const old = [lightKept, shineKept, warpedKept];
        lightKept = nextL; shineKept = nextS; warpedKept = nextW; warpedWhole = Boolean(data.warped?.isWhole);
        const corners = data.mode === 'cylinder' ? (cylinderArtworkCorners(data.cylinder, data.placement, artAspect) ?? data.corners) : data.corners;
        callbacks.onPicked({ mode: data.mode, cylinder: data.cylinder, placement: data.placement, corners, snappedEdges: data.snappedEdges, warpReady: data.mode === 'quad' || warpedWhole });
        drop(old);
      });
    } else if (data.kind === 'warped') {
      chain = chain.then(async () => {
        if (!data.warped || signal.aborted || data.id !== warpSeq) return;
        const next = makeWarped(data.warped), ok = await installPixels(next, bridge, signal);
        if (!ok || signal.aborted || data.id !== warpSeq) { if (ok) drop([next]); return; }
        const prev = warpedKept; warpedKept = next; warpedWhole = data.warped.isWhole;
        if (inCylinder && !lastBefore) showDoc(buildAfterDoc(next.layer, lastLight / 100));
        drop([prev]); callbacks.onWarpReady(data.warped.isWhole);
      });
    }
  };
  signal.addEventListener('abort', () => { worker.terminate(); clearPreview(); drop([sharpKept, lightKept, shineKept, warpedKept]); sharpKept = lightKept = shineKept = warpedKept = null; }, { once: true });
  showPick();

  return {
    artAspect, crop, showPick,
    pick(seedDoc) { pickSeq += 1; warpSeq += 1; ask({ kind: 'pick', id: pickSeq, seedDoc }); },
    showFlat(corners, light, showsBefore) {
      inCylinder = false; lastLight = light; lastBefore = showsBefore;
      if (showsBefore) { clearPreview(); return; }
      const src = projectTrimmedQuadToSourceQuad(crop, corners), quad = src ? layerQuadFromCorners(src) : null;
      if (quad) showDoc(buildAfterDoc({ ...flat, quad, rotation: 0 }, light / 100));
    },
    updateCylinder(cylinder, placement, fullRes) { warpSeq += 1; warpedWhole = false; callbacks.onWarpReady(false); ask({ kind: 'warp', id: warpSeq, cylinder, placement, fullRes }); },
    showCylinder(light, showsBefore) {
      lastLight = light; lastBefore = showsBefore; inCylinder = true; if (showsBefore) clearPreview(); else if (warpedKept) showDoc(buildAfterDoc(warpedKept.layer, light / 100));
    },
    keep(pickState, light) {
      if (useEditorStore.getState().document !== document) return PUT_ON_SURFACE_COPY.changed;
      if (!lightKept) return PUT_ON_SURFACE_COPY.failed;
      const kept: KeptPixels[] = [{ ...lightKept, layer: { ...lightKept.layer, opacity: light / 100 } }, ...(shineKept ? [{ ...shineKept, layer: { ...shineKept.layer, opacity: light / 100 } }] : [])];
      let design: Layer;
      if (pickState.mode === 'cylinder') { if (!warpedKept || !warpedWhole) return PUT_ON_SURFACE_COPY.failed; design = warpedKept.layer; kept.unshift(warpedKept); }
      else { const src = projectTrimmedQuadToSourceQuad(crop, pickState.corners), quad = src ? layerQuadFromCorners(src) : null; if (!quad) return PUT_ON_SURFACE_COPY.failed; design = { ...flat, quad, rotation: 0 }; if (sharpKept) kept.unshift({ ...sharpKept, layer: design }); }
      const after = buildAfterDoc(design, light / 100), refusal = noRoomFor(document, after, kept);
      if (refusal) return refusal;
      clearPreview();
      const retired = [...oldSiblings, ...(design.id !== target.id ? [target.id] : [])];
      const ok = commitWithPixels(PUT_ON_SURFACE_COPY.title, document, after, kept, {
        selectedLayerIdsAfter: [design.id],
        onRetire: () => { const cur = useEditorStore.getState(); if (cur.document?.id === document.id) for (const id of retired) if (!findLayerById(cur.document.layers, id)) cur.resourceBridge?.disposeLayer(id); },
      });
      if (!ok) return PUT_ON_SURFACE_COPY.changed;
      drop([pickState.mode === 'quad' ? warpedKept : sharpKept]);
      sharpKept = lightKept = shineKept = warpedKept = null;
      shopReadyPort()?.markDirty();
      return null;
    },
  };
}
