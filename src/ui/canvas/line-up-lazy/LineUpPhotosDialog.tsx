import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Layers } from 'lucide-react';

import type { AlignedLayerOutcome } from '@/lib/align/alignPhotosProtocol';
import { AlignPhotosCancelledError, AlignPhotosWorkerClient } from '@/lib/align/alignPhotosWorkerClient';
import { fitManualAlignment, type ManualPointPair } from '@/lib/align/manualAlignment';
import { IDENTITY_HOMOGRAPHY, maxCornerDisplacement } from '@/lib/align/subpixelHomography';
import { warpRgbaHomography } from '@/lib/align/warpRgba';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { MATCH_COLOR_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { invertHomography, type Homography } from '@/lib/homography';
import { buildLineUpDocumentPlan } from '@/lib/layer/lineUpDocumentPlan';
import { createMatchColorCube } from '@/lib/matchColor';
import { multiLayerMergeInputs } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import {
  chooseDefaultLineUpBaseId,
  closeLineUpPhotos,
  isLineUpLayerLocked,
  useLineUpPhotosDialog,
} from '@/lib/shell/lineUpPhotosState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import {
  flushPendingRasterCommit,
  normalizeLayerOperationIds,
  useEditorStore,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Checkbox, Dialog, Select } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { LineUpCanvasOverlay } from './LineUpCanvasOverlay';
import { commitLineUpDocument } from './lineUpCommit';
import { LINE_UP_PHOTOS_COPY as COPY } from './lineUpPhotosCopy';
import { ManualPointsStage } from './ManualPointsStage';

const SHEET_WIDTH_CLASS = 'w-[min(360px,calc(100vw-24px))]';
const MANUAL_WIDTH_CLASS = 'w-[min(860px,calc(100vw-32px))]';
const PREVIEW_SAMPLE_EDGE = 760;
const COMPARE_BITMAP_MAX_EDGE = 2048;
const COLOR_SAMPLE_EDGE = 320;
const YIELD_READBACK_MIN_PIXELS = 1_000_000;

interface CapturedLayer {
  readonly id: string;
  readonly name: string;
  readonly locked: boolean;
  /** Compact display-size RGBA copy for manual point picking & Match Color sampling. */
  readonly small: RgbaImage;
}

interface SessionData {
  readonly source: Document;
  readonly layers: readonly CapturedLayer[];
}

/** Fast RGBA downsample for display/compare/color samples so full-res readbacks can be freed at once. */
function downsampleRgba(src: RgbaImage, maxEdge: number): RgbaImage {
  const longEdge = Math.max(src.width, src.height);
  if (longEdge <= maxEdge) {
    return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  }
  const scale = maxEdge / longEdge;
  const outW = Math.max(8, Math.round(src.width * scale));
  const outH = Math.max(8, Math.round(src.height * scale));
  const out = new Uint8ClampedArray(outW * outH * 4);
  const stepX = src.width / outW;
  const stepY = src.height / outH;
  for (let y = 0; y < outH; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor((y + 0.5) * stepY));
    const sRow = sy * src.width;
    const dRow = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor((x + 0.5) * stepX));
      const sp = (sRow + sx) * 4;
      const dp = (dRow + x) * 4;
      out[dp] = src.data[sp]!;
      out[dp + 1] = src.data[sp + 1]!;
      out[dp + 2] = src.data[sp + 2]!;
      out[dp + 3] = src.data[sp + 3]!;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Scales a full-res backward homography (`refFull -> srcFull`) to small sample dimensions. */
function scaleHomographyToSmall(
  backwardFullH: Homography,
  fullW: number,
  fullH: number,
  smallW: number,
  smallH: number,
): Homography {
  const sx = fullW / smallW;
  const sy = fullH / smallH;
  const invSx = smallW / fullW;
  const invSy = smallH / fullH;
  return [
    backwardFullH[0] * invSx * sx, backwardFullH[1] * invSx * sy, backwardFullH[2] * invSx,
    backwardFullH[3] * invSy * sx, backwardFullH[4] * invSy * sy, backwardFullH[5] * invSy,
    backwardFullH[6] * sx, backwardFullH[7] * sy, backwardFullH[8],
  ];
}

async function rgbaToDisplayBitmap(img: RgbaImage): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function' || typeof ImageData !== 'function') return null;
  try {
    const sampled = downsampleRgba(img, COMPARE_BITMAP_MAX_EDGE);
    const copy = new Uint8ClampedArray(sampled.width * sampled.height * 4);
    copy.set(sampled.data);
    return await createImageBitmap(new ImageData(copy, sampled.width, sampled.height));
  } catch {
    return null;
  }
}

async function readIsolatedLayerPixels(
  doc: Document,
  layer: Layer,
  revisionOffset: number,
  signal: AbortSignal,
): Promise<RgbaImage | null> {
  const compositor = shopReadyPort()?.renderer() ?? null;
  if (!compositor || compositor.isContextLost() || signal.aborted) return null;
  const isolated: Document = {
    ...doc,
    layers: [{ ...layer, parentId: null, clipToBelow: false }],
    activeLayerId: layer.id,
    selection: null,
    revision: doc.revision + revisionOffset,
  };
  if (doc.width * doc.height >= 4_000_000 && typeof compositor.readCompositePixelsSrgbAsync === 'function') {
    const asyncRead = await readPixelOnlyDocumentOutput(
      'flatten',
      isolated,
      (target) => compositor.readCompositePixelsSrgbAsync(target, signal),
    );
    if (!asyncRead || signal.aborted) return null;
    return {
      width: asyncRead.width,
      height: asyncRead.height,
      data: new Uint8ClampedArray(asyncRead.data.buffer, asyncRead.data.byteOffset, asyncRead.data.length),
    };
  }
  const readback = readPixelOnlyDocumentOutput(
    'flatten',
    isolated,
    (target) => compositor.readCompositePixelsSrgb(target),
  );
  return {
    width: readback.width,
    height: readback.height,
    data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
  };
}

/** Builds a Match Color 3D LUT over ONLY the shared overlapping pixels of two aligned photos. */
async function buildOverlapMatchColorLut(
  baseSmall: RgbaImage,
  movingSmall: RgbaImage,
  backwardFullH: Homography,
  docW: number,
  docH: number,
  baseName: string,
): Promise<LutAsset | null> {
  const refSample = downsampleRgba(baseSmall, COLOR_SAMPLE_EDGE);
  const movSample = downsampleRgba(movingSmall, COLOR_SAMPLE_EDGE);
  const smallBackH = scaleHomographyToSmall(backwardFullH, docW, docH, refSample.width, refSample.height);
  const warpedMov = warpRgbaHomography(movSample, refSample.width, refSample.height, smallBackH, 'bilinear');

  // Mask both samples to their shared opaque overlap so non-overlapping borders never bias tone stats.
  const n = refSample.width * refSample.height;
  const refMasked = new Uint8ClampedArray(refSample.data);
  const movMasked = new Uint8ClampedArray(warpedMov.data);
  let shared = 0;
  for (let i = 0; i < n; i += 1) {
    const a = i * 4 + 3;
    if (refMasked[a]! > 128 && movMasked[a]! > 128) {
      shared += 1;
    } else {
      refMasked[a] = 0;
      movMasked[a] = 0;
    }
  }
  if (shared < 64) return null;

  const cube = createMatchColorCube(
    { width: refSample.width, height: refSample.height, data: movMasked },
    { width: refSample.width, height: refSample.height, data: refMasked },
    matchColorLutTitle(baseName),
  );
  return createLutAsset(createId(MATCH_COLOR_LUT_ID), cube);
}

function nextPaintFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

function LineUpPhotosSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const liveDocumentId = useEditorStore((state) => state.document?.id ?? null);
  const [ownerToken] = useState(() => `line-up-photos:${createId('preview')}`);
  const [session, setSession] = useState<SessionData | null>(null);
  const [baseLayerId, setBaseLayerId] = useState<string>('');
  const [baseBitmap, setBaseBitmap] = useState<ImageBitmap | null>(null);
  const [homographies, setHomographies] = useState<ReadonlyMap<string, Homography>>(() => new Map());
  const [identityIds, setIdentityIds] = useState<ReadonlySet<string>>(() => new Set());
  const [unalignedIds, setUnalignedIds] = useState<readonly string[]>([]);
  const [progress, setProgress] = useState<{ fraction: number; step: string } | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [busy, setBusy] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [showCompare, setShowCompare] = useState(true);
  const [cropToShared, setCropToShared] = useState(true);
  const [matchColor, setMatchColor] = useState(false);
  const [matchColorLuts, setMatchColorLuts] = useState<ReadonlyMap<string, LutAsset>>(() => new Map());
  const [matchingColor, setMatchingColor] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [manualLayerId, setManualLayerId] = useState<string>('');
  const [manualPairsByLayer, setManualPairsByLayer] = useState<Readonly<Record<string, readonly ManualPointPair[]>>>({});
  const [manualError, setManualError] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);

  const clientRef = useRef<AlignPhotosWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const leaseRef = useRef<string | null>(null);
  const activeBitmapRef = useRef<ImageBitmap | null>(null);

  const sheetPosition = usePhotoSheetOverPanels(!manualMode);

  const replaceBaseBitmap = useCallback((next: ImageBitmap | null) => {
    const prev = activeBitmapRef.current;
    activeBitmapRef.current = next;
    setBaseBitmap(next);
    if (prev && prev !== next) {
      try { prev.close(); } catch { /* already closed */ }
    }
  }, []);

  const clearPreview = useCallback(() => {
    const token = leaseRef.current;
    leaseRef.current = null;
    if (token && actions?.previewTransientDocument) {
      actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: token });
    }
  }, [actions, ownerToken]);

  const cleanupResources = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clientRef.current?.dispose();
    clientRef.current = null;
    clearPreview();
    replaceBaseBitmap(null);
  }, [clearPreview, replaceBaseBitmap]);

  const handleClose = useCallback(() => {
    cleanupResources();
    closeLineUpPhotos();
  }, [cleanupResources]);

  // Close cleanly if the user switches to another document tab while this sheet is open.
  useEffect(() => {
    if (session && liveDocumentId !== session.source.id) {
      handleClose();
    }
  }, [handleClose, liveDocumentId, session]);

  const applyAlignmentResult = useCallback((
    captured: readonly CapturedLayer[],
    refId: string,
    outcomes: readonly AlignedLayerOutcome[],
    docWidth: number,
    docHeight: number,
  ) => {
    const nextMap = new Map<string, Homography>();
    const nextIdentity = new Set<string>();
    const failed: string[] = [];
    for (const item of outcomes) {
      const layer = captured[item.layerIndex];
      if (!layer || layer.id === refId || layer.locked) continue;
      if (item.aligned) {
        const isId = item.isIdentity || maxCornerDisplacement(item.forwardH, docWidth, docHeight) < 0.35;
        nextMap.set(layer.id, isId ? IDENTITY_HOMOGRAPHY : item.forwardH);
        if (isId) nextIdentity.add(layer.id);
      } else {
        failed.push(layer.id);
      }
    }

    setHomographies(nextMap);
    setIdentityIds(nextIdentity);
    setUnalignedIds(failed);
    setMatchColorLuts(new Map());
    setBusy(false);
    setProgress(null);
    setShowProgress(false);

    if (failed.length > 0 && nextMap.size === 0) {
      setManualLayerId(failed[0]!);
    }
  }, []);

  const readAllForWorker = useCallback(async (
    doc: Document,
    eligible: readonly Layer[],
    refId: string,
    abort: AbortSignal,
    onReadStep: (fraction: number, step: string) => void,
  ): Promise<{
    readonly captured: CapturedLayer[];
    readonly buffers: Uint8ClampedArray[];
    readonly refBitmap: ImageBitmap | null;
  } | null> => {
    const compositor = shopReadyPort()?.renderer() ?? null;
    if (!compositor || compositor.isContextLost()) return null;

    const yieldBetween = doc.width * doc.height >= YIELD_READBACK_MIN_PIXELS;
    const captured: CapturedLayer[] = [];
    const buffers: Uint8ClampedArray[] = [];
    let refBitmap: ImageBitmap | null = null;

    compositor.invalidate();
    for (let i = 0; i < eligible.length; i += 1) {
      if (abort.aborted) {
        refBitmap?.close();
        return null;
      }
      if (yieldBetween) {
        onReadStep(0.02 + (0.20 * i) / eligible.length, COPY.readingPhoto(i + 1, eligible.length));
        await nextPaintFrame();
        if (abort.aborted) {
          refBitmap?.close();
          return null;
        }
      }
      const layer = eligible[i]!;
      const fullRgba = await readIsolatedLayerPixels(doc, layer, 2000003 + i, abort);
      if (!fullRgba || abort.aborted) {
        refBitmap?.close();
        return null;
      }
      const small = downsampleRgba(fullRgba, PREVIEW_SAMPLE_EDGE);
      captured.push({ id: layer.id, name: layer.name, locked: isLineUpLayerLocked(doc, layer), small });
      buffers.push(fullRgba.data);

      // Allocate only ONE display-sized bitmap for the active base layer instead of N full-res bitmaps.
      if (layer.id === refId) {
        refBitmap = await rgbaToDisplayBitmap(fullRgba);
        if (abort.aborted) {
          refBitmap?.close();
          return null;
        }
      }
    }
    return { captured, buffers, refBitmap };
  }, []);

  // Capture selected layers once on mount and run initial automatic alignment.
  useEffect(() => {
    let disposed = false;
    const abort = new AbortController();
    abortRef.current = abort;

    const start = async () => {
      flushPendingRasterCommit();
      const state = useEditorStore.getState();
      const doc = state.document;
      const compositor = shopReadyPort()?.renderer() ?? null;
      if (!doc || !compositor || compositor.isContextLost()) {
        setBusy(false);
        setStatusError(COPY.unavailable);
        return;
      }

      const normalizedIds = normalizeLayerOperationIds(doc, state.selectedLayerIds, 'property');
      const eligible = multiLayerMergeInputs(doc, normalizedIds);
      if (eligible.length < 2) {
        setBusy(false);
        setStatusError(COPY.unavailable);
        return;
      }

      const inputBytes = eligible.length * doc.width * doc.height * 4;
      if (inputBytes > MAX_RGBA8_BUFFER_BYTES) {
        setBusy(false);
        setStatusError(COPY.memoryLimit);
        return;
      }

      const defaultBaseId = chooseDefaultLineUpBaseId(doc, eligible);
      const isLarge = doc.width * doc.height >= 4_000_000;
      setProgress({ fraction: 0.04, step: COPY.preparing });
      setShowProgress(isLarge);

      const progressTimer = isLarge
        ? null
        : window.setTimeout(() => {
          if (!abort.signal.aborted && !disposed) setShowProgress(true);
        }, 450);

      try {
        const readResult = await readAllForWorker(
          doc,
          eligible,
          defaultBaseId,
          abort.signal,
          (fraction, step) => {
            if (!abort.signal.aborted && !disposed) setProgress({ fraction, step });
          },
        );
        if (!readResult || disposed || abort.signal.aborted) {
          readResult?.refBitmap?.close();
          if (!disposed && !abort.signal.aborted) {
            setBusy(false);
            setProgress(null);
            setShowProgress(false);
            setStatusError(COPY.unavailable);
          }
          return;
        }

        const { captured, buffers, refBitmap } = readResult;
        replaceBaseBitmap(refBitmap);
        const firstUnlockedMoving = captured.find((c) => c.id !== defaultBaseId && !c.locked);
        setSession({ source: doc, layers: captured });
        setBaseLayerId(defaultBaseId);
        if (firstUnlockedMoving) setManualLayerId(firstUnlockedMoving.id);

        const skipIndices = captured
          .map((c, idx) => (c.id !== defaultBaseId && c.locked ? idx : -1))
          .filter((idx) => idx >= 0);

        if (skipIndices.length >= captured.length - 1) {
          setHomographies(new Map());
          setUnalignedIds([]);
          setBusy(false);
          setProgress(null);
          setShowProgress(false);
          return;
        }

        const refIdx = Math.max(0, captured.findIndex((c) => c.id === defaultBaseId));
        const client = clientRef.current ?? new AlignPhotosWorkerClient();
        clientRef.current = client;

        // Transfer the single readback buffer array directly into the worker with zero main-thread copy.
        const result = await client.align({
          width: doc.width,
          height: doc.height,
          referenceIndex: refIdx,
          skipIndices,
          layers: buffers,
          signal: abort.signal,
          onProgress: (fraction, step) => {
            if (!abort.signal.aborted && !disposed) {
              setProgress({ fraction: 0.22 + fraction * 0.78, step });
            }
          },
        });
        if (abort.signal.aborted || disposed) return;
        applyAlignmentResult(captured, defaultBaseId, result.alignments, doc.width, doc.height);
      } catch (error) {
        if (error instanceof AlignPhotosCancelledError || abort.signal.aborted || disposed) return;
        setBusy(false);
        setProgress(null);
        setShowProgress(false);
        setStatusError('Alignment could not finish. Try again or set points by hand.');
      } finally {
        if (progressTimer !== null) window.clearTimeout(progressTimer);
      }
    };

    void start();
    return () => {
      disposed = true;
      cleanupResources();
    };
  }, [applyAlignmentResult, cleanupResources, readAllForWorker, replaceBaseBitmap]);

  // Recompute overlap Match Color LUTs whenever Match light & color is toggled on or homographies update.
  useEffect(() => {
    if (!session || !matchColor || homographies.size === 0) {
      setMatchColorLuts(new Map());
      setMatchingColor(false);
      return undefined;
    }
    let cancelled = false;
    setMatchingColor(true);
    const compute = async () => {
      const baseLayer = session.layers.find((l) => l.id === baseLayerId);
      if (!baseLayer) return;
      const nextLuts = new Map<string, LutAsset>();
      for (const [layerId, fwdH] of homographies) {
        if (layerId === baseLayerId) continue;
        const movingLayer = session.layers.find((l) => l.id === layerId);
        if (!movingLayer || movingLayer.locked) continue;
        const backH = invertHomography(fwdH);
        if (!backH) continue;
        try {
          const asset = await buildOverlapMatchColorLut(
            baseLayer.small,
            movingLayer.small,
            backH,
            session.source.width,
            session.source.height,
            baseLayer.name,
          );
          if (cancelled) return;
          if (asset) nextLuts.set(layerId, asset);
        } catch { /* Skip LUT if overlap has no visible pixels. */ }
      }
      if (!cancelled) {
        setMatchColorLuts(nextLuts);
        setMatchingColor(false);
      }
    };
    void compute();
    return () => { cancelled = true; };
  }, [baseLayerId, homographies, matchColor, session]);

  const plan = useMemo(() => {
    if (!session || !baseLayerId) return null;
    return buildLineUpDocumentPlan({
      before: session.source,
      layerIds: session.layers.map((l) => l.id),
      baseLayerId,
      homographyByLayerId: homographies,
      cropToShared,
      matchColorLuts: matchColor ? matchColorLuts : undefined,
    });
  }, [baseLayerId, cropToShared, homographies, matchColor, matchColorLuts, session]);

  // Identify the primary compared layer (topmost aligned unlocked moving layer) for the sliding compare line.
  const comparedLayer = useMemo(() => {
    if (!session) return null;
    const moving = session.layers.filter((l) => l.id !== baseLayerId && !l.locked);
    const aligned = moving.filter((l) => homographies.has(l.id));
    return aligned.at(-1) ?? moving.at(-1) ?? null;
  }, [baseLayerId, homographies, session]);

  // Publish live non-destructive preview to the WebGL2 canvas.
  useEffect(() => {
    if (!session || !plan || busy || manualMode || !actions?.previewTransientDocument || plan.movedLayerCount === 0) {
      clearPreview();
      return;
    }

    const baseIdx = session.source.layers.findIndex((l) => l.id === baseLayerId);
    const cmpIdx = comparedLayer ? session.source.layers.findIndex((l) => l.id === comparedLayer.id) : -1;
    // If the stationary base sits above the aligned photo in the stack, hide the base in the live
    // right-side preview ONLY while the sliding compare line is active so the right side reveals the aligned photo.
    let previewDoc = plan.previewDocument;
    if (showCompare && baseIdx > cmpIdx && cmpIdx >= 0) {
      previewDoc = {
        ...previewDoc,
        layers: previewDoc.layers.map((layer: Layer) => (layer.id === baseLayerId ? { ...layer, visible: false } : layer)),
      };
    }

    const res = actions.previewTransientDocument({
      kind: 'show',
      ownerToken,
      sourceDocument: session.source,
      previewDocument: { ...previewDoc, revision: session.source.revision },
      affectedEffectNodeIds: [],
      presentation: {
        previewAtViewport: false,
        visualLabel: '',
        announceShown: '',
        announceCleared: '',
      },
      onCleared: (reason) => {
        leaseRef.current = null;
        if (reason === 'source-changed') setStatusError(COPY.changed);
      },
    });
    if (res.code === 'shown') {
      leaseRef.current = res.leaseToken;
    } else if (res.code === 'occupied') {
      setStatusError(COPY.occupied);
    } else if (res.code === 'stale') {
      setStatusError(COPY.changed);
    }
  }, [actions, baseLayerId, busy, clearPreview, comparedLayer, manualMode, ownerToken, plan, session, showCompare]);

  const handleChangeBase = useCallback(async (nextBaseId: string) => {
    if (!session || nextBaseId === baseLayerId) return;
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    setBaseLayerId(nextBaseId);
    setManualMode(false);
    setManualPairsByLayer({});
    setManualError(null);
    setStatusError(null);
    setMatchColorLuts(new Map());

    const nextMoving = session.layers.find((l) => l.id !== nextBaseId && !l.locked);
    setManualLayerId(nextMoving?.id ?? '');

    const skipIndices = session.layers
      .map((c, idx) => (c.id !== nextBaseId && c.locked ? idx : -1))
      .filter((idx) => idx >= 0);

    if (skipIndices.length >= session.layers.length - 1) {
      setHomographies(new Map());
      setIdentityIds(new Set());
      setUnalignedIds([]);
      setBusy(false);
      setProgress(null);
      setShowProgress(false);
      return;
    }

    const isLarge = session.source.width * session.source.height >= 4_000_000;
    setBusy(true);
    setProgress({ fraction: 0.06, step: COPY.aligning });
    setShowProgress(isLarge);
    const progressTimer = isLarge
      ? null
      : window.setTimeout(() => {
        if (!abort.signal.aborted) setShowProgress(true);
      }, 450);

    try {
      // Build a single display-sized bitmap on demand for the newly chosen base layer.
      const targetDocLayer = session.source.layers.find((l) => l.id === nextBaseId);
      if (targetDocLayer) {
        if (isLarge) await nextPaintFrame();
        if (abort.signal.aborted) return;
        const basePixels = await readIsolatedLayerPixels(session.source, targetDocLayer, 2000101, abort.signal);
        if (abort.signal.aborted) return;
        if (basePixels) {
          const nextBmp = await rgbaToDisplayBitmap(basePixels);
          if (abort.signal.aborted) {
            nextBmp?.close();
            return;
          }
          replaceBaseBitmap(nextBmp);
        }
      }

      const refIdx = Math.max(0, session.layers.findIndex((c) => c.id === nextBaseId));
      const client = clientRef.current ?? new AlignPhotosWorkerClient();
      clientRef.current = client;

      let result = client.hasSession
        ? await client.realign({
          referenceIndex: refIdx,
          skipIndices,
          signal: abort.signal,
          onProgress: (fraction, step) => {
            if (!abort.signal.aborted) setProgress({ fraction, step });
          },
        })
        : null;

      if (!result && !abort.signal.aborted) {
        const docLayers = session.layers
          .map((c) => session.source.layers.find((l) => l.id === c.id))
          .filter((l): l is Layer => l !== undefined);
        const reread = await readAllForWorker(
          session.source,
          docLayers,
          nextBaseId,
          abort.signal,
          (fraction, step) => {
            if (!abort.signal.aborted) setProgress({ fraction, step });
          },
        );
        if (!reread || abort.signal.aborted) {
          reread?.refBitmap?.close();
          return;
        }
        replaceBaseBitmap(reread.refBitmap);
        result = await client.align({
          width: session.source.width,
          height: session.source.height,
          referenceIndex: refIdx,
          skipIndices,
          layers: reread.buffers,
          signal: abort.signal,
          onProgress: (fraction, step) => {
            if (!abort.signal.aborted) setProgress({ fraction: 0.22 + fraction * 0.78, step });
          },
        });
      }

      if (result && !abort.signal.aborted) {
        applyAlignmentResult(session.layers, nextBaseId, result.alignments, session.source.width, session.source.height);
      }
    } catch (error) {
      if (error instanceof AlignPhotosCancelledError || abort.signal.aborted) return;
      setBusy(false);
      setProgress(null);
      setShowProgress(false);
      setStatusError('Alignment could not finish. Try again or set points by hand.');
    } finally {
      if (progressTimer !== null) window.clearTimeout(progressTimer);
    }
  }, [applyAlignmentResult, baseLayerId, readAllForWorker, replaceBaseBitmap, session]);

  const handleApplyManualPoints = () => {
    if (!session || !manualLayerId) return;
    const pairs = manualPairsByLayer[manualLayerId] ?? [];
    const fit = fitManualAlignment(
      pairs,
      session.source.width,
      session.source.height,
      session.source.width,
      session.source.height,
    );
    if (!fit.ok) {
      setManualError(fit.reason);
      return;
    }
    setManualError(null);
    setHomographies((prev) => {
      const next = new Map(prev);
      next.set(manualLayerId, fit.forwardH);
      return next;
    });
    setIdentityIds((prev) => {
      if (!prev.has(manualLayerId)) return prev;
      const next = new Set(prev);
      next.delete(manualLayerId);
      return next;
    });
    setUnalignedIds((prev) => prev.filter((id) => id !== manualLayerId));
    setStatusError(null);
    setManualMode(false);
  };

  const handleKeep = async () => {
    if (!session || !plan || keeping || busy || plan.movedLayerCount === 0) return;
    const live = useEditorStore.getState();
    if (live.document !== session.source) {
      setStatusError(COPY.changed);
      return;
    }
    setKeeping(true);
    clearPreview();

    const witness = await commitLineUpDocument({
      source: session.source,
      layerIds: session.layers.map((l) => l.id),
      plan,
      historyLabel: COPY.historyLabel,
      activeTabId: actions?.activeDocumentTabId ?? '',
      renderPrecision: actions?.renderPrecision ?? null,
      showToast: actions?.showToast ?? (() => undefined),
      fitToWindow: actions?.fitToWindow,
    });

    if (witness) {
      showDocumentEditSuccess(
        actions?.showToast ?? (() => undefined),
        COPY.done(plan.movedLayerCount, plan.croppedInCommit, matchColor && matchColorLuts.size > 0),
        witness,
      );
      cleanupResources();
      closeLineUpPhotos();
      return;
    }
    setKeeping(false);
  };

  const baseLayer = session?.layers.find((l) => l.id === baseLayerId) ?? null;
  const movingLayers = session?.layers.filter((l) => l.id !== baseLayerId && !l.locked) ?? [];
  const allOthersLocked = Boolean(session && session.layers.length >= 2 && movingLayers.length === 0);
  const manualTargetLayer = movingLayers.find((l) => l.id === manualLayerId) ?? movingLayers[0] ?? null;
  const currentManualPairs = manualTargetLayer ? (manualPairsByLayer[manualTargetLayer.id] ?? []) : [];

  const allUnaligned = !busy && session !== null && !allOthersLocked && homographies.size === 0 && unalignedIds.length > 0;
  const someUnaligned = !busy && unalignedIds.length > 0 && homographies.size > 0;
  const unalignedNames = unalignedIds.map((id) => session?.layers.find((l) => l.id === id)?.name ?? id);
  const isAlreadyAligned = !busy && homographies.size > 0 && [...homographies.keys()].every((id) => identityIds.has(id));
  const canCrop = Boolean(
    plan?.sharedCrop
    && session
    && (plan.sharedCrop.x !== 0 || plan.sharedCrop.y !== 0
      || plan.sharedCrop.width !== session.source.width || plan.sharedCrop.height !== session.source.height),
  );
  const hasActionableChange = !isAlreadyAligned
    || (cropToShared && canCrop)
    || (matchColor && matchColorLuts.size > 0);
  const canKeep = Boolean(
    session && plan && !busy && !keeping && !matchingColor && plan.movedLayerCount > 0 && hasActionableChange,
  );

  const noticeText = busy
    ? (progress?.step ?? COPY.aligning)
    : statusError
      ? statusError
      : allOthersLocked
        ? COPY.allOthersLocked
        : allUnaligned
          ? COPY.tooLittleInCommon
          : someUnaligned
            ? COPY.partialUnaligned(unalignedNames)
            : isAlreadyAligned
              ? COPY.alreadyAligned
              : null;
  const isWarningNotice = !busy && Boolean(statusError || allOthersLocked || allUnaligned || someUnaligned);

  const subtitle = manualMode
    ? COPY.manualTitle
    : session
      ? COPY.subtitleMeta(session.layers.length, session.source.width, session.source.height)
      : COPY.preparing;

  const pct = Math.max(4, Math.min(100, Math.round((progress?.fraction ?? 0.1) * 100)));

  return (
    <>
      <Dialog
        dismissable={false}
        escapeDismissable
        footer={
          manualMode ? (
            <>
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                onClick={() => { setManualError(null); setManualMode(false); }}
                type="button"
              >
                {COPY.manualBack}
              </button>
              <button
                className={DIALOG_SUBMIT_BUTTON_CLASS}
                disabled={currentManualPairs.length < 2}
                onClick={handleApplyManualPoints}
                type="button"
              >
                {COPY.manualApply}
              </button>
            </>
          ) : (
            <>
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                onClick={handleClose}
                type="button"
              >
                {COPY.cancel}
              </button>
              <button
                className={DIALOG_SUBMIT_BUTTON_CLASS}
                disabled={!canKeep}
                onClick={() => { void handleKeep(); }}
                type="button"
              >
                {keeping ? COPY.keeping : COPY.keep}
              </button>
            </>
          )
        }
        icon={Layers}
        onOpenChange={(open) => { if (!open) handleClose(); }}
        open
        overlayClassName={manualMode ? undefined : PHOTO_SHEET_OVERLAY_CLASS}
        subtitle={subtitle}
        surfaceStyle={manualMode ? undefined : sheetPosition}
        surfaceWidthClass={manualMode ? MANUAL_WIDTH_CLASS : SHEET_WIDTH_CLASS}
        title={COPY.title}
        tone="tool"
      >
        <div className="space-y-4" data-line-up-photos-dialog="true">
          {manualMode && session && baseLayer && manualTargetLayer ? (
            <>
              {movingLayers.length > 1 ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] leading-4 text-secondary">{COPY.manualLayerLabel}</span>
                  <div className="min-w-0 flex-1 max-w-[240px]">
                    <Select
                      className="h-8 w-full text-[13px]"
                      label={COPY.manualLayerLabel}
                      onChange={(id) => { setManualLayerId(id); setManualError(null); }}
                      options={movingLayers.map((l) => ({ value: l.id, label: l.name }))}
                      value={manualTargetLayer.id}
                    />
                  </div>
                </div>
              ) : null}
              <ManualPointsStage
                baseImage={baseLayer.small}
                baseName={baseLayer.name}
                docHeight={session.source.height}
                docWidth={session.source.width}
                error={manualError}
                movingImage={manualTargetLayer.small}
                movingName={manualTargetLayer.name}
                onChangePairs={(next) => {
                  setManualError(null);
                  setManualPairsByLayer((prev) => ({ ...prev, [manualTargetLayer.id]: next }));
                }}
                pairs={currentManualPairs}
              />
            </>
          ) : (
            <>
              {noticeText ? (
                <div
                  className={
                    'space-y-2 rounded-floating px-3 py-2 text-[12px] leading-5 text-primary '
                    + (isWarningNotice ? 'bg-warn-surface' : 'bg-control-fill')
                  }
                  data-line-up-status="true"
                  role="status"
                >
                  <div className="flex items-start gap-2">
                    {busy ? <span className="flex h-5 shrink-0 items-center"><BusyMark size={14} /></span> : null}
                    <p className="min-w-0 flex-1">{noticeText}</p>
                  </div>
                  {busy && showProgress ? (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-button-fill" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                      <div
                        className="h-full rounded-full transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none"
                        style={{ width: `${pct}%`, background: 'var(--door)' }}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {session && session.layers.length >= 2 && !busy ? (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] leading-4 text-secondary">{COPY.baseLabel}</span>
                    <Select
                      className="h-8 w-full text-[13px]"
                      label={COPY.baseLabel}
                      onChange={(id) => { void handleChangeBase(id); }}
                      options={session.layers.map((l) => ({ value: l.id, label: l.name }))}
                      value={baseLayerId}
                    />
                  </div>

                  {plan && plan.movedLayerCount > 0 ? (
                    <div className="flex flex-col gap-1 border-t border-hairline pt-3">
                      <Checkbox
                        checked={showCompare}
                        data-line-up-toggle="compare"
                        label={COPY.compareToggle}
                        onChange={(e) => setShowCompare(e.target.checked)}
                      />

                      <Checkbox
                        checked={cropToShared && canCrop}
                        data-line-up-toggle="crop"
                        description={canCrop && plan.sharedCrop ? COPY.cropSize(plan.sharedCrop.width, plan.sharedCrop.height) : undefined}
                        disabled={!canCrop}
                        disabledReason={COPY.cropUnavailable}
                        label={COPY.cropToggle}
                        onChange={(e) => setCropToShared(e.target.checked)}
                      />

                      <Checkbox
                        checked={matchColor}
                        data-line-up-toggle="match-color"
                        description={matchingColor ? COPY.matchingColor : COPY.matchColorHint}
                        label={COPY.matchColorToggle}
                        onChange={(e) => setMatchColor(e.target.checked)}
                      />
                    </div>
                  ) : null}

                  {movingLayers.length > 0 ? (
                    <div className="border-t border-hairline pt-3">
                      <button
                        className={`${BUTTON_SECONDARY} w-full`}
                        data-line-up-open-manual="true"
                        onClick={() => {
                          if (!manualLayerId && movingLayers[0]) setManualLayerId(movingLayers[0].id);
                          setManualMode(true);
                        }}
                        type="button"
                      >
                        <Crosshair className="h-3.5 w-3.5" />
                        {COPY.manualButton}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </Dialog>

      {!manualMode && !busy && session && baseLayer && comparedLayer && plan && plan.movedLayerCount > 0 ? (
        <LineUpCanvasOverlay
          alignedLabel={comparedLayer.name}
          baseBitmap={baseBitmap}
          baseLabel={baseLayer.name}
          cropRect={plan.sharedCrop}
          showCompare={showCompare}
          showCropGuide={cropToShared && canCrop}
        />
      ) : null}
    </>
  );
}

export function LineUpPhotosDialog() {
  const open = useLineUpPhotosDialog((state) => state.open);
  return open ? <LineUpPhotosSheet /> : null;
}
