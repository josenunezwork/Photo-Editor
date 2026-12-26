import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Eye, Plus, Sun, Trash2 } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import {
  admitAddLightKeep,
  buildAddLightPlan,
  createAddLightLayerIds,
  createInitialLamp,
  type LightMaskPayload,
} from '@/lib/light/addLightPlan';
import {
  alpha8ToBottomUpFloatMask,
  alpha8ToFloatMask,
  computeLampMasks,
  LightFieldCancelledError,
  suggestLampPosition,
  type LightPhotoAnalysis,
} from '@/lib/light/lightField';
import { createLightFieldSession, type LightFieldSession } from '@/lib/light/lightFieldWorkerClient';
import {
  addedLightEditRefusalReason,
  closeAddLight,
  findAddedLightGroup,
  isReplacedAddedLightChild,
  useAddLightDialog,
} from '@/lib/shell/addLightState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import {
  ADDED_LIGHT_DEFAULTS,
  MAX_ADDED_LAMPS,
  cloneAddedLightContent,
  type AddedLightLamp,
} from '@/model/AddedLight';
import type { Document } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, DraftNumberInput, Slider, Tooltip } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { ADD_LIGHT_COPY as COPY } from './addLightCopy';
import { LightCanvasOverlay } from './LightCanvasOverlay';

const LABEL_CLASS = 'text-[12px] leading-4 text-secondary';
/** Idle delay after dragging/adjusting before refining preview masks to full photo resolution in the worker. */
const SETTLED_REFINE_DELAY_MS = 120;

interface PreparedLight {
  readonly source: Document;
  readonly existingGroupId: string | null;
  readonly analysis: LightPhotoAnalysis;
  readonly initialLamps: readonly AddedLightLamp[];
}

interface CapturedOldMask {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
}

interface InstalledSettledMasks {
  readonly bridge: LayerResourceBridge;
  readonly layerIds: readonly string[];
  readonly lamps: readonly AddedLightLamp[];
}

interface SettledMaskCache {
  readonly lamps: readonly AddedLightLamp[];
  readonly alpha8ByLampId: ReadonlyMap<string, Uint8Array>;
}

interface SettledInFlight {
  readonly lamps: readonly AddedLightLamp[];
  readonly promise: Promise<ReadonlyMap<string, Uint8Array>>;
}

function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function disposeLayerIds(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layerIds[i]!); } catch { /* Best-effort GPU cleanup. */ }
  }
}

/**
 * Installs full-resolution lamp masks onto uncommitted layer ids without stalling the main thread.
 * Prefers `installLayerMaskCheckedAsync` (8 ms yielding slices, no 96 MB Float32Array on 24 MP)
 * and falls back to `createMask` + `uploadMaskTopDown` with frame yields when unavailable.
 */
async function installFullMasksAsync(
  bridge: LayerResourceBridge,
  document: Document,
  items: readonly LightMaskPayload[],
  signal: AbortSignal,
): Promise<string[] | null> {
  const installed: string[] = [];
  const isLarge = document.width * document.height > 4_000_000;
  try {
    for (let i = 0; i < items.length; i += 1) {
      if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayerIds(bridge, installed);
        return null;
      }
      const item = items[i]!;
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;

      if (typeof bridge.installLayerMaskCheckedAsync === 'function') {
        const ok = await bridge.installLayerMaskCheckedAsync(layer, item.width, item.height, item.alpha8, { signal });
        if (!ok || signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
          if (ok) installed.push(layer.id);
          disposeLayerIds(bridge, installed);
          return null;
        }
        installed.push(layer.id);
      } else {
        bridge.createMask(layer, 1);
        installed.push(layer.id);
        if (bridge.uploadMaskTopDown) {
          bridge.uploadMaskTopDown(layer.id, item.width, item.height, alpha8ToFloatMask(item.alpha8));
        } else {
          bridge.uploadMask(layer.id, item.width, item.height, alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height));
        }
        if (isLarge && i + 1 < items.length) {
          await nextFrame();
        }
      }
    }
    if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
      disposeLayerIds(bridge, installed);
      return null;
    }
    return installed;
  } catch {
    disposeLayerIds(bridge, installed);
    return null;
  }
}

/** Reads masks of replaced lamp adjustment children asynchronously so 24 MP re-edit Keep never stalls or corrupts Undo. */
async function captureExistingLampMasksAsync(
  document: Document,
  existingGroupId: string | null,
  signal: AbortSignal,
): Promise<CapturedOldMask[] | null> {
  if (!existingGroupId) return [];
  const renderer = shopReadyPort()?.renderer();
  const bridge = useEditorStore.getState().resourceBridge;
  const captured: CapturedOldMask[] = [];

  for (const layer of document.layers) {
    if (!isReplacedAddedLightChild(layer, existingGroupId) || !layer.hasMask) continue;
    if (signal.aborted) return null;
    const pixels = renderer && typeof renderer.readMaskPixelsSrgbAsync === 'function'
      ? await renderer.readMaskPixelsSrgbAsync(layer, signal)
      : bridge?.readMaskPixels?.(layer) ?? null;
    if (signal.aborted || !pixels) return null;
    const alpha8 = new Uint8Array(pixels.width * pixels.height);
    for (let i = 0, off = 0; i < alpha8.length; i += 1, off += 4) {
      alpha8[i] = pixels.data[off]!;
    }
    captured.push({ layerId: layer.id, width: pixels.width, height: pixels.height, alpha8 });
  }
  return captured;
}

function uploadMaskItemsSync(
  document: Document,
  items: ReadonlyArray<Pick<LightMaskPayload, 'layerId' | 'width' | 'height' | 'alpha8'>>,
): string[] {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) throw new Error('The canvas backing store is unavailable for light masks.');
  const installed: string[] = [];
  try {
    for (const item of items) {
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;
      bridge.createMask(layer, 1);
      installed.push(layer.id);
      if (bridge.uploadMaskTopDown) {
        bridge.uploadMaskTopDown(layer.id, item.width, item.height, alpha8ToFloatMask(item.alpha8));
      } else {
        bridge.uploadMask(layer.id, item.width, item.height, alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height));
      }
    }
    if (useEditorStore.getState().resourceBridge !== bridge) {
      throw new Error('The canvas backing store changed while creating light masks.');
    }
    return installed;
  } catch (error) {
    for (const id of installed.reverse()) {
      try { bridge.disposeLayer(id); } catch { /* Preserve original upload error. */ }
    }
    throw error;
  }
}

function installCommittedLightMasks(
  before: Document,
  after: Document,
  newMasks: readonly LightMaskPayload[],
  oldMasks: readonly CapturedOldMask[],
): { redo: () => void; undo: () => void } {
  const redo = () => {
    uploadMaskItemsSync(after, newMasks);
    const bridge = useEditorStore.getState().resourceBridge;
    if (bridge) {
      for (const old of oldMasks) {
        try { bridge.disposeLayer(old.layerId); } catch { /* Best-effort cleanup of replaced children. */ }
      }
    }
  };
  const undo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for light mask undo.');
    for (let i = newMasks.length - 1; i >= 0; i -= 1) {
      bridge.disposeLayer(newMasks[i]!.layerId);
    }
    if (oldMasks.length > 0) {
      uploadMaskItemsSync(before, oldMasks);
    }
  };
  return { redo, undo };
}

function buildUnlitDocument(source: Document, existingGroupId: string): Document {
  const dropIds = new Set<string>([existingGroupId]);
  for (const candidate of source.layers) {
    if (isReplacedAddedLightChild(candidate, existingGroupId)) dropIds.add(candidate.id);
  }
  return {
    ...source,
    layers: source.layers.filter((layer) => !dropIds.has(layer.id)),
    revision: source.revision,
  };
}

/** True when zoomed past Fit so `Compositor.prepareAskDraft` may crop to a viewport window. */
function viewportMayCropPreview(docWidth: number, docHeight: number, zoom: number): boolean {
  if (docWidth <= 0 || docHeight <= 0 || !Number.isFinite(zoom) || zoom <= 0) return false;
  const el = typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById('canvas-workspace') : null;
  const rect = el?.getBoundingClientRect();
  const canvasW = rect && rect.width > 0 ? rect.width : 960;
  const canvasH = rect && rect.height > 0 ? rect.height : 720;
  const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  const scale = Math.min(1, zoom * dpr);
  const fullPixels = docWidth * scale * docHeight * scale;
  const canvasPixels = canvasW * dpr * canvasH * dpr;
  return fullPixels > canvasPixels * 1.5;
}

function lampsEqual(a: readonly AddedLightLamp[], b: readonly AddedLightLamp[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const la = a[i]!;
    const lb = b[i]!;
    if (
      la.id !== lb.id
      || Math.abs(la.x - lb.x) > 1e-4
      || Math.abs(la.y - lb.y) > 1e-4
      || la.strength !== lb.strength
      || la.size !== lb.size
      || la.warmth !== lb.warmth
      || la.softness !== lb.softness
    ) {
      return false;
    }
  }
  return true;
}

function AddLightSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const viewportZoom = useEditorStore((state) => state.viewport.zoom);
  const requestedGroupId = useAddLightDialog((state) => state.editGroupId);
  const sheetStyle = usePhotoSheetOverPanels(true);

  const [prepared, setPrepared] = useState<PreparedLight | null>(null);
  const [lamps, setLamps] = useState<readonly AddedLightLamp[]>([]);
  const [activeLampId, setActiveLampId] = useState<string>('');
  const [status, setStatus] = useState<string>(COPY.preparing);
  const [progress, setProgress] = useState<number | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [comparingBefore, setComparingBefore] = useState(false);
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewShown, setPreviewShown] = useState(false);
  const [previewQuality, setPreviewQuality] = useState<'none' | 'fast' | 'full'>('none');

  const [ownerToken] = useState(() => createId('add-light-review'));
  const previewIds = useMemo(() => createAddLightLayerIds(MAX_ADDED_LAMPS, 'light-preview'), []);
  const sessionRef = useRef<LightFieldSession | null>(null);
  const leaseTokenRef = useRef<string | null>(null);
  const previewGenRef = useRef(0);
  const fastRafRef = useRef<number | null>(null);
  const settledTimerRef = useRef<number | null>(null);
  const settledAbortRef = useRef<AbortController | null>(null);
  const settledMasksRef = useRef<InstalledSettledMasks | null>(null);
  const settledCacheRef = useRef<SettledMaskCache | null>(null);
  const settledInFlightRef = useRef<SettledInFlight | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const firstFocusRef = useRef<HTMLButtonElement>(null);
  const hasShownFirstPreviewRef = useRef(false);

  const disposeSettledPreviewMasks = useCallback(() => {
    const installed = settledMasksRef.current;
    settledMasksRef.current = null;
    if (installed) disposeLayerIds(installed.bridge, installed.layerIds);
  }, []);

  const cancelPendingPreviewWork = useCallback(() => {
    if (fastRafRef.current !== null) {
      window.cancelAnimationFrame(fastRafRef.current);
      fastRafRef.current = null;
    }
    if (settledTimerRef.current !== null) {
      window.clearTimeout(settledTimerRef.current);
      settledTimerRef.current = null;
    }
    if (settledAbortRef.current) {
      settledAbortRef.current.abort();
      settledAbortRef.current = null;
    }
    settledInFlightRef.current = null;
  }, []);

  const clearPreview = useCallback(() => {
    const leaseToken = leaseTokenRef.current;
    leaseTokenRef.current = null;
    if (leaseToken && actions) {
      try {
        actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken });
      } catch {
        // Best-effort clear; transient preview already auto-clears on document change.
      }
    }
    setPreviewShown(false);
    setPreviewQuality('none');
  }, [actions, ownerToken]);

  // Analyze the composite below the light group in a Web Worker on open.
  useEffect(() => {
    previewGenRef.current += 1;
    cancelPendingPreviewWork();
    clearPreview();
    disposeSettledPreviewMasks();
    settledCacheRef.current = null;
    hasShownFirstPreviewRef.current = false;
    setPrepared(null);
    setLamps([]);
    setActiveLampId('');
    setProgress(null);
    setComparingBefore(false);

    const port = shopReadyPort();
    try {
      flushPendingRasterCommit();
    } catch {
      // Handled by the pending-commit check below.
    }
    const opened = useEditorStore.getState().document;
    if (!port || !opened) {
      setStatus(COPY.unavailable);
      return undefined;
    }
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine)) {
      setStatus(COPY.busy);
      return undefined;
    }

    const existingGroup = requestedGroupId
      ? findLayerById(opened.layers, requestedGroupId)
      : findAddedLightGroup(opened, opened.activeLayerId);
    const editingGroup = existingGroup?.type === 'group' && existingGroup.addedLight ? existingGroup : null;

    if (editingGroup) {
      const refusal = addedLightEditRefusalReason(opened, editingGroup);
      if (refusal) {
        setStatus(refusal);
        return undefined;
      }
    }

    const abort = new AbortController();
    const session = createLightFieldSession();
    sessionRef.current = session;
    const startedAt = Date.now();
    setStatus(COPY.preparing);

    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) setProgress((current) => current ?? 0.05);
    }, 950);

    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const currentDoc = useEditorStore.getState().document;
        const renderer = port.renderer();
        if (!currentDoc || currentDoc.id !== opened.id || !renderer || renderer.isContextLost()) {
          setStatus(COPY.unavailable);
          return;
        }

        // Read the photo BELOW the existing light group when reopening, so relief and highlights
        // are measured on the unlit photo underneath rather than compounding old light or top overlays.
        let readDoc = currentDoc;
        if (editingGroup) {
          const groupIndex = currentDoc.layers.findIndex((layer) => layer.id === editingGroup.id);
          if (groupIndex >= 0) {
            const dropIds = new Set<string>([editingGroup.id]);
            for (const candidate of currentDoc.layers) {
              if (isReplacedAddedLightChild(candidate, editingGroup.id)) dropIds.add(candidate.id);
            }
            readDoc = {
              ...currentDoc,
              layers: currentDoc.layers.slice(0, groupIndex).filter((layer) => !dropIds.has(layer.id)),
              revision: nextTransientRenderRevision(0),
            };
          }
        }

        const composite = typeof renderer.readCompositePixelsSrgbAsync === 'function'
          ? await renderer.readCompositePixelsSrgbAsync(readDoc, abort.signal)
          : renderer.readCompositePixelsSrgb(readDoc);
        if (abort.signal.aborted) return;
        if (!composite || composite.width !== currentDoc.width || composite.height !== currentDoc.height) {
          setStatus(COPY.unavailable);
          return;
        }

        // Transfer `composite.data.buffer` zero-copy to the worker (saves 96 MB memcpy & RAM on 24 MP).
        const analysis = await session.analyze(composite.data, composite.width, composite.height, {
          signal: abort.signal,
          transfer: true,
          onProgress: (p) => {
            if (abort.signal.aborted) return;
            if (Date.now() - startedAt >= 900) setProgress(p);
          },
        });
        if (abort.signal.aborted) return;
        if (useEditorStore.getState().document !== currentDoc) {
          setStatus(COPY.changed);
          return;
        }

        const initialLamps: readonly AddedLightLamp[] = editingGroup?.addedLight
          ? cloneAddedLightContent(editingGroup.addedLight).lamps
          : [createInitialLamp(analysis.initialLamp)];

        setPrepared({
          source: currentDoc,
          existingGroupId: editingGroup?.id ?? null,
          analysis,
          initialLamps,
        });
        setLamps(initialLamps);
        setActiveLampId(initialLamps[0]?.id ?? '');
        setProgress(null);
        setStatus('');
      } catch (error) {
        if (abort.signal.aborted || error instanceof LightFieldCancelledError) return;
        setProgress(null);
        setStatus(COPY.unavailable);
      } finally {
        window.clearTimeout(progressTimer);
      }
    })();

    return () => {
      window.clearTimeout(progressTimer);
      abort.abort();
      cancelPendingPreviewWork();
      keepAbortRef.current?.abort();
      keepAbortRef.current = null;
      disposeSettledPreviewMasks();
      settledCacheRef.current = null;
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [document?.id, requestedGroupId, cancelPendingPreviewWork, clearPreview, disposeSettledPreviewMasks]);

  useEffect(() => () => {
    previewGenRef.current += 1;
    cancelPendingPreviewWork();
    clearPreview();
    disposeSettledPreviewMasks();
  }, [cancelPendingPreviewWork, clearPreview, disposeSettledPreviewMasks]);

  const hasAnyActiveLight = lamps.some((lamp) => lamp.strength > 0);
  const fastNeedsFullCanvas = Boolean(
    prepared && viewportMayCropPreview(prepared.source.width, prepared.source.height, viewportZoom),
  );

  // Two-tier live preview:
  // 1. Instant drag/slider preview at 768 px (rAF-coalesced, viewport-safe at 100% zoom).
  // 2. Settled full-resolution refinement in the worker + yielding GPU upload (`installLayerMaskCheckedAsync`),
  //    so 100% live preview is pixel-identical to Keep with zero blockiness and zero main-thread stall.
  useEffect(() => {
    if (!prepared || !actions || keeping) {
      previewGenRef.current += 1;
      cancelPendingPreviewWork();
      if (!keeping) {
        clearPreview();
        disposeSettledPreviewMasks();
      }
      return;
    }

    // Holding Before or lowering all lamps to 0% shows the unlit photo cleanly.
    if (comparingBefore || !hasAnyActiveLight) {
      const gen = previewGenRef.current + 1;
      previewGenRef.current = gen;
      cancelPendingPreviewWork();
      if (prepared.existingGroupId) {
        const unlitDoc = buildUnlitDocument(prepared.source, prepared.existingGroupId);
        const shown = actions.previewTransientDocument({
          kind: 'show',
          ownerToken,
          sourceDocument: prepared.source,
          previewDocument: unlitDoc,
          affectedEffectNodeIds: [],
          presentation: { previewAtViewport: true, visualLabel: '', announceShown: '', announceCleared: '' },
          onCleared: (reason) => {
            if (previewGenRef.current !== gen) return;
            leaseTokenRef.current = null;
            if (reason === 'source-changed') setStatus(COPY.changed);
          },
        });
        leaseTokenRef.current = shown.code === 'shown' ? shown.leaseToken : null;
      } else {
        clearPreview();
      }
      disposeSettledPreviewMasks();
      setPreviewShown(false);
      setPreviewQuality('none');
      return;
    }

    // If the exact full-res masks for these lamps are already live on screen (e.g. only viewport zoom
    // changed after settling), keep the resident full-res preview untouched with zero re-upload.
    const liveSettled = settledMasksRef.current;
    if (
      liveSettled
      && leaseTokenRef.current !== null
      && useEditorStore.getState().resourceBridge === liveSettled.bridge
      && lampsEqual(liveSettled.lamps, lamps)
    ) {
      return;
    }

    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    cancelPendingPreviewWork();

    const showFullPreview = async (alpha8ByLampId: ReadonlyMap<string, Uint8Array>, signal: AbortSignal) => {
      if (signal.aborted || previewGenRef.current !== gen) return;
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge || useEditorStore.getState().document !== prepared.source) return;

      const settledIds = createAddLightLayerIds(lamps.length, 'light-settled');
      for (const id of settledIds.lampLayerIds) {
        if (!transientLayerIdIsUncommitted(prepared.source, id)) return;
      }

      const fullPlan = buildAddLightPlan({
        document: prepared.source,
        lamps,
        alpha8ByLampId,
        maskWidth: prepared.source.width,
        maskHeight: prepared.source.height,
        ids: settledIds,
        existingGroupId: prepared.existingGroupId,
        isPreview: true,
      });

      const installedIds = await installFullMasksAsync(bridge, fullPlan.after, fullPlan.masks, signal);
      if (!installedIds) return;
      if (signal.aborted || previewGenRef.current !== gen || useEditorStore.getState().document !== prepared.source) {
        disposeLayerIds(bridge, installedIds);
        return;
      }

      const shown = actions.previewTransientDocument({
        kind: 'show',
        ownerToken,
        sourceDocument: prepared.source,
        previewDocument: { ...fullPlan.after, revision: prepared.source.revision },
        affectedEffectNodeIds: fullPlan.affectedEffectNodeIds,
        presentation: {
          // Full-res masks cover the exact document grid, so `previewAtViewport: true`
          // crops exact 1:1 pixels at 100% zoom with zero drift or blockiness.
          previewAtViewport: true,
          visualLabel: '',
          announceShown: COPY.previewShown,
          announceCleared: '',
        },
        onCleared: (reason) => {
          if (previewGenRef.current !== gen) return;
          leaseTokenRef.current = null;
          disposeSettledPreviewMasks();
          setPreviewShown(false);
          setPreviewQuality('none');
          if (reason === 'source-changed') setStatus(COPY.changed);
        },
      });
      if (shown.code !== 'shown') {
        disposeLayerIds(bridge, installedIds);
        if (shown.code === 'occupied') setStatus(COPY.occupied);
        else if (shown.code === 'stale') setStatus(COPY.changed);
        return;
      }

      const previousSettled = settledMasksRef.current;
      settledMasksRef.current = { bridge, layerIds: installedIds, lamps };
      if (previousSettled) disposeLayerIds(previousSettled.bridge, previousSettled.layerIds);
      leaseTokenRef.current = shown.leaseToken;
      setPreviewShown(true);
      setPreviewQuality('full');
      setStatus('');
    };

    // If we already have exact full-res masks cached for these lamps (e.g. releasing Before or zooming),
    // install and show the full-res preview directly without dropping to 768 px.
    const cached = settledCacheRef.current;
    if (cached && lampsEqual(cached.lamps, lamps)) {
      const abort = new AbortController();
      settledAbortRef.current = abort;
      void showFullPreview(cached.alpha8ByLampId, abort.signal);
      return;
    }

    const showFastPreview = () => {
      if (previewGenRef.current !== gen) return;
      const { analysis } = prepared;
      const { alpha8ByLampId } = computeLampMasks({
        analysis,
        lamps,
        targetWidth: analysis.previewWidth,
        targetHeight: analysis.previewHeight,
      });
      const plan = buildAddLightPlan({
        document: prepared.source,
        lamps,
        alpha8ByLampId,
        maskWidth: analysis.previewWidth,
        maskHeight: analysis.previewHeight,
        ids: previewIds,
        existingGroupId: prepared.existingGroupId,
        isPreview: true,
      });

      const shown = actions.previewTransientDocument({
        kind: 'show',
        ownerToken,
        sourceDocument: prepared.source,
        previewDocument: { ...plan.after, revision: prepared.source.revision },
        affectedEffectNodeIds: plan.affectedEffectNodeIds,
        presentation: {
          // When zoomed in past Fit, render uncropped during the transient 768 px drag frame so
          // the small mask never detaches from lamp coordinates; settled full-res switches back to viewport cropping.
          previewAtViewport: !fastNeedsFullCanvas,
          visualLabel: '',
          announceShown: COPY.previewShown,
          announceCleared: '',
        },
        onCleared: (reason) => {
          if (previewGenRef.current !== gen) return;
          leaseTokenRef.current = null;
          setPreviewShown(false);
          setPreviewQuality('none');
          if (reason === 'source-changed') setStatus(COPY.changed);
        },
      });

      if (shown.code !== 'shown') {
        clearPreview();
        disposeSettledPreviewMasks();
        setStatus(shown.code === 'occupied' ? COPY.occupied : shown.code === 'stale' ? COPY.changed : COPY.unavailable);
        return;
      }
      leaseTokenRef.current = shown.leaseToken;

      const resources = plan.masks.map((item) => ({
        kind: 'mask' as const,
        layerId: item.layerId,
        width: item.width,
        height: item.height,
        data: alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height),
      }));

      const installed = actions.previewTransientResources({
        ownerToken,
        leaseToken: shown.leaseToken,
        resources,
      });
      if (installed.code !== 'installed') {
        clearPreview();
        disposeSettledPreviewMasks();
        setStatus(installed.code === 'stale' ? COPY.changed : COPY.unavailable);
        return;
      }

      // Free previous settled full-res textures now that the fast preview is live.
      disposeSettledPreviewMasks();
      setPreviewShown(true);
      setPreviewQuality('fast');
      setStatus('');

      // Schedule background full-resolution refinement in the worker.
      const refineDelay = hasShownFirstPreviewRef.current ? SETTLED_REFINE_DELAY_MS : 0;
      hasShownFirstPreviewRef.current = true;
      settledTimerRef.current = window.setTimeout(() => {
        settledTimerRef.current = null;
        if (previewGenRef.current !== gen || !sessionRef.current) return;
        const abort = new AbortController();
        settledAbortRef.current = abort;
        const lampsSnapshot = lamps;
        const promise = sessionRef.current.renderFullMasks(
          lampsSnapshot,
          prepared.source.width,
          prepared.source.height,
          { signal: abort.signal, terminateOnAbort: false },
        );
        settledInFlightRef.current = { lamps: lampsSnapshot, promise };
        void promise.then(
          (fullMasks) => {
            if (settledInFlightRef.current?.promise === promise) settledInFlightRef.current = null;
            settledCacheRef.current = { lamps: lampsSnapshot, alpha8ByLampId: fullMasks };
            if (abort.signal.aborted || previewGenRef.current !== gen) return;
            void showFullPreview(fullMasks, abort.signal);
          },
          (error) => {
            if (settledInFlightRef.current?.promise === promise) settledInFlightRef.current = null;
            if (abort.signal.aborted || error instanceof LightFieldCancelledError) return;
            // Fast preview stays active if background refinement fails.
          },
        );
      }, refineDelay);
    };

    if (!hasShownFirstPreviewRef.current) {
      showFastPreview();
    } else {
      fastRafRef.current = window.requestAnimationFrame(() => {
        fastRafRef.current = null;
        showFastPreview();
      });
    }
  }, [
    prepared,
    lamps,
    comparingBefore,
    hasAnyActiveLight,
    keeping,
    fastNeedsFullCanvas,
    ownerToken,
    previewIds,
    previewRetry,
    actions,
    cancelPendingPreviewWork,
    clearPreview,
    disposeSettledPreviewMasks,
  ]);

  const activeLamp = lamps.find((item) => item.id === activeLampId) ?? lamps[0] ?? null;

  const updateLamp = useCallback((id: string, patch: Partial<AddedLightLamp>) => {
    setComparingBefore(false);
    setLamps((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const handleMoveLamp = useCallback((id: string, x: number, y: number) => {
    setComparingBefore(false);
    setLamps((current) => current.map((item) => (item.id === id ? { ...item, x, y } : item)));
  }, []);

  const handleAddLamp = () => {
    if (!prepared || keeping || lamps.length >= MAX_ADDED_LAMPS) return;
    setComparingBefore(false);
    const pos = suggestLampPosition(prepared.analysis.lumaForm, prepared.analysis.width, prepared.analysis.height, lamps);
    const next = createInitialLamp(pos);
    setLamps((current) => [...current, next]);
    setActiveLampId(next.id);
  };

  const handleRemoveLamp = (id: string) => {
    if (keeping || lamps.length <= 1) return;
    setComparingBefore(false);
    setLamps((current) => {
      const next = current.filter((item) => item.id !== id);
      if (activeLampId === id) setActiveLampId(next[0]?.id ?? '');
      return next;
    });
  };

  const isDefault = Boolean(prepared && lampsEqual(lamps, prepared.initialLamps));
  const isBusy = (!prepared && status === COPY.preparing) || keeping;
  const isWarnStatus = Boolean(status) && !isBusy && status !== COPY.zeroStrength;
  const canKeep = Boolean(prepared && hasAnyActiveLight && (previewShown || comparingBefore) && !keeping && !isWarnStatus);

  const handleReset = () => {
    if (!prepared || keeping || isDefault) return;
    setClampNotice(null);
    setComparingBefore(false);
    setLamps(prepared.initialLamps);
    setActiveLampId(prepared.initialLamps[0]?.id ?? '');
  };

  const handleClose = () => {
    cancelPendingPreviewWork();
    keepAbortRef.current?.abort();
    keepAbortRef.current = null;
    setKeeping(false);
    previewGenRef.current += 1;
    clearPreview();
    disposeSettledPreviewMasks();
    closeAddLight();
  };

  const handleTurnOffCompare = () => {
    useEditorStore.getState().setCompareEffectsEnabled(false);
    setStatus('');
    setPreviewRetry((count) => count + 1);
  };

  const handleKeep = async () => {
    if (!prepared || !hasAnyActiveLight || keeping || isWarnStatus || !sessionRef.current) return;
    const session = sessionRef.current;
    const storeAtStart = useEditorStore.getState();
    if (storeAtStart.document !== prepared.source) {
      setStatus(COPY.changed);
      return;
    }

    const abort = new AbortController();
    keepAbortRef.current = abort;
    setKeeping(true);
    setProgress(null);
    const startedAt = Date.now();
    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) {
        setStatus(COPY.keeping);
        setProgress((cur) => cur ?? 0.05);
      }
    }, 950);

    try {
      // 1. Reuse already-computed full-res masks (or await an in-flight settled job for these exact lamps).
      let alpha8ByLampId: ReadonlyMap<string, Uint8Array>;
      const cached = settledCacheRef.current;
      const inFlight = settledInFlightRef.current;
      if (cached && lampsEqual(cached.lamps, lamps)) {
        alpha8ByLampId = cached.alpha8ByLampId;
      } else if (inFlight && lampsEqual(inFlight.lamps, lamps)) {
        alpha8ByLampId = await new Promise<ReadonlyMap<string, Uint8Array>>((resolve, reject) => {
          const onKeepAbort = () => {
            settledAbortRef.current?.abort();
            reject(new LightFieldCancelledError());
          };
          abort.signal.addEventListener('abort', onKeepAbort, { once: true });
          inFlight.promise.then(
            (res) => {
              abort.signal.removeEventListener('abort', onKeepAbort);
              resolve(res);
            },
            (err) => {
              abort.signal.removeEventListener('abort', onKeepAbort);
              reject(err);
            },
          );
        });
      } else {
        cancelPendingPreviewWork();
        alpha8ByLampId = await session.renderFullMasks(
          lamps,
          prepared.source.width,
          prepared.source.height,
          {
            signal: abort.signal,
            terminateOnAbort: true,
            onProgress: (p) => {
              if (abort.signal.aborted) return;
              if (Date.now() - startedAt >= 900) {
                setStatus(COPY.keeping);
                setProgress(p);
              }
            },
          },
        );
      }
      if (abort.signal.aborted) return;

      // 2. Capture replaced lamp masks asynchronously before touching any live resource.
      const oldMasks = await captureExistingLampMasksAsync(prepared.source, prepared.existingGroupId, abort.signal);
      if (abort.signal.aborted) return;
      if (oldMasks === null) {
        setStatus(COPY.unavailable);
        return;
      }

      const store = useEditorStore.getState();
      if (store.document !== prepared.source) {
        setStatus(COPY.changed);
        return;
      }

      const plan = buildAddLightPlan({
        document: prepared.source,
        lamps,
        alpha8ByLampId,
        maskWidth: prepared.source.width,
        maskHeight: prepared.source.height,
        ids: createAddLightLayerIds(lamps.length, 'add-light'),
        existingGroupId: prepared.existingGroupId,
        isPreview: false,
      });

      // 3. Verify document + History memory admission before allocating durable GPU masks.
      const retainedOldMaskBytes = oldMasks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
      const newMaskBytes = plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
      const admission = admitAddLightKeep({
        beforeDocument: prepared.source,
        plan,
        retainedOldMaskBytes,
        historyBytes: store.history.estimatedMemoryBytes,
        history: store.history,
      });
      if (!admission.admitted) {
        setStatus(admission.refusal.message);
        return;
      }

      // 4. Release transient preview textures BEFORE durable allocation so VRAM is reused, not doubled.
      cancelPendingPreviewWork();
      previewGenRef.current += 1;
      clearPreview();
      disposeSettledPreviewMasks();

      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge) {
        setStatus(COPY.unavailable);
        return;
      }

      // 5. Install committed masks asynchronously in yielding 8 ms slices (zero 24 MP main-thread freeze).
      const installedIds = await installFullMasksAsync(bridge, plan.after, plan.masks, abort.signal);
      if (!installedIds) {
        if (!abort.signal.aborted) setStatus(COPY.unavailable);
        return;
      }

      if (abort.signal.aborted || useEditorStore.getState().document !== prepared.source || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayerIds(bridge, installedIds);
        if (!abort.signal.aborted) setStatus(COPY.changed);
        return;
      }

      const { redo, undo } = installCommittedLightMasks(prepared.source, plan.after, plan.masks, oldMasks);
      const memoryBytes = newMaskBytes + retainedOldMaskBytes;

      try {
        const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
          plan.historyLabel,
          prepared.source,
          plan.after,
          redo,
          undo,
          [],
          memoryBytes,
          { selectedLayerIdsAfter: [plan.groupId] },
        );
        if (!witness) {
          disposeLayerIds(bridge, installedIds);
          setStatus(COPY.changed);
          return;
        }
        // Only dispose replaced old lamp masks AFTER the new document committed cleanly.
        for (const old of oldMasks) {
          try { bridge.disposeLayer(old.layerId); } catch { /* Best-effort cleanup of replaced children. */ }
        }
        shopReadyPort()?.markDirty();
        closeAddLight();
      } catch {
        disposeLayerIds(bridge, installedIds);
        setStatus(COPY.unavailable);
      }
    } catch (error) {
      if (abort.signal.aborted || error instanceof LightFieldCancelledError) return;
      setStatus(COPY.unavailable);
    } finally {
      window.clearTimeout(progressTimer);
      if (keepAbortRef.current === abort) keepAbortRef.current = null;
      setKeeping(false);
      setProgress(null);
    }
  };

  const beforePress = useBeforePress({
    showing: comparingBefore,
    onChange: (showing) => setComparingBefore(showing),
  });

  const statusDisplay = isBusy && progress !== null
    ? `${keeping ? COPY.keeping : COPY.preparing} ${Math.round(progress * 100)}%`
    : status || (prepared && !hasAnyActiveLight ? COPY.zeroStrength : '');

  const isEditing = Boolean(prepared?.existingGroupId);
  const activeIndex = Math.max(0, lamps.findIndex((item) => item.id === activeLamp?.id));

  return (
    <>
      {prepared && !comparingBefore ? (
        <LightCanvasOverlay
          activeLampId={activeLamp?.id ?? ''}
          disabled={keeping}
          documentHeight={prepared.source.height}
          documentWidth={prepared.source.width}
          lamps={lamps}
          onMoveLamp={handleMoveLamp}
          onSelectLamp={setActiveLampId}
        />
      ) : null}

      <Dialog
        icon={Sun}
        initialFocusRef={firstFocusRef}
        onOpenChange={(open) => { if (!open) handleClose(); }}
        open
        overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
        subtitle={COPY.subtitle}
        surfaceClassName="!z-[51]"
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
        title={isEditing ? COPY.editTitle : COPY.title}
        tone="tool"
        footer={
          <>
            <button
              aria-disabled={isDefault || !prepared || keeping || undefined}
              className={DIALOG_RESET_BUTTON_CLASS}
              onClick={handleReset}
              type="button"
            >
              {COPY.reset}
            </button>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">
              {COPY.cancel}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              disabled={!canKeep}
              onClick={() => { void handleKeep(); }}
              type="button"
            >
              {COPY.keep}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4" data-add-light-quality={previewQuality}>
          {/* Lamp switcher + Add (up to 3) + Before compare */}
          <div className="flex items-center justify-between gap-2">
            <div aria-label={COPY.lightsLabel} className="flex items-center gap-1" role="group">
              {lamps.map((lamp, index) => {
                const selected = lamp.id === activeLamp?.id;
                return (
                  <button
                    aria-pressed={selected}
                    className={
                      'focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors '
                      + (selected
                        ? 'bg-accent-surface-strong text-primary ring-1 ring-inset ring-[var(--door)]'
                        : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary')
                    }
                    disabled={!prepared || keeping}
                    key={lamp.id}
                    onClick={() => setActiveLampId(lamp.id)}
                    ref={index === 0 ? firstFocusRef : undefined}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: selected ? 'var(--door)' : 'var(--text-muted)' }}
                    />
                    <span>{COPY.lampLabel(index)}</span>
                  </button>
                );
              })}
              {lamps.length < MAX_ADDED_LAMPS ? (
                <button
                  aria-label={COPY.addLampAria}
                  className="focus-ring mo-press inline-flex h-7 items-center gap-1 rounded bg-button-fill px-2 text-[12px] font-medium text-secondary hover:bg-button-fill-hover hover:text-primary disabled:opacity-45"
                  disabled={!prepared || keeping}
                  onClick={handleAddLamp}
                  type="button"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>{COPY.addLamp}</span>
                </button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {lamps.length > 1 && activeLamp ? (
                <Tooltip content={COPY.removeLampAria(activeIndex)} side="top">
                  <button
                    aria-label={COPY.removeLampAria(activeIndex)}
                    className="focus-ring mo-press inline-flex h-7 w-7 items-center justify-center rounded text-secondary hover:bg-button-fill hover:text-primary disabled:opacity-45"
                    disabled={!prepared || keeping}
                    onClick={() => handleRemoveLamp(activeLamp.id)}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              ) : null}
              <Tooltip content={comparingBefore ? COPY.afterTip : COPY.beforeTip} side="top">
                <button
                  aria-disabled={!prepared || !hasAnyActiveLight || keeping || undefined}
                  aria-pressed={comparingBefore}
                  className={
                    'focus-ring mo-press inline-flex h-7 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim '
                    + (comparingBefore ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')
                  }
                  data-add-light-compare={comparingBefore ? 'before' : 'after'}
                  type="button"
                  {...(prepared && hasAnyActiveLight && !keeping ? beforePress : {})}
                >
                  <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>{COPY.before}</span>
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Strength */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL_CLASS}>{COPY.strength}</span>
              <div className="flex shrink-0 items-center gap-0.5">
                <DraftNumberInput
                  aria-label={`${COPY.strength} value`}
                  disabled={!activeLamp || keeping}
                  label=""
                  max={100}
                  min={0}
                  onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.strength, typed, committed, '%'))}
                  onCommit={(next) => {
                    if (!activeLamp) return;
                    setClampNotice(null);
                    updateLamp(activeLamp.id, { strength: Math.round(next) });
                  }}
                  step={1}
                  value={activeLamp?.strength ?? ADDED_LIGHT_DEFAULTS.strength}
                  variant="inline"
                />
                <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
              </div>
            </div>
            <Slider
              defaultValue={ADDED_LIGHT_DEFAULTS.strength}
              disabled={!activeLamp || keeping}
              label={COPY.strength}
              max={100}
              min={0}
              onChange={(next) => { if (activeLamp) updateLamp(activeLamp.id, { strength: Math.round(next) }); }}
              onThumbDoubleClick={() => { if (activeLamp) updateLamp(activeLamp.id, { strength: ADDED_LIGHT_DEFAULTS.strength }); }}
              value={activeLamp?.strength ?? ADDED_LIGHT_DEFAULTS.strength}
              valueText={`${activeLamp?.strength ?? ADDED_LIGHT_DEFAULTS.strength}%`}
            />
          </div>

          {/* Size */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL_CLASS}>{COPY.size}</span>
              <div className="flex shrink-0 items-center gap-0.5">
                <DraftNumberInput
                  aria-label={`${COPY.size} value`}
                  disabled={!activeLamp || keeping}
                  label=""
                  max={100}
                  min={10}
                  onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.size, typed, committed, '%'))}
                  onCommit={(next) => {
                    if (!activeLamp) return;
                    setClampNotice(null);
                    updateLamp(activeLamp.id, { size: Math.round(next) });
                  }}
                  step={1}
                  value={activeLamp?.size ?? ADDED_LIGHT_DEFAULTS.size}
                  variant="inline"
                />
                <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
              </div>
            </div>
            <Slider
              defaultValue={ADDED_LIGHT_DEFAULTS.size}
              disabled={!activeLamp || keeping}
              label={COPY.size}
              max={100}
              min={10}
              onChange={(next) => { if (activeLamp) updateLamp(activeLamp.id, { size: Math.round(next) }); }}
              onThumbDoubleClick={() => { if (activeLamp) updateLamp(activeLamp.id, { size: ADDED_LIGHT_DEFAULTS.size }); }}
              value={activeLamp?.size ?? ADDED_LIGHT_DEFAULTS.size}
              valueText={`${activeLamp?.size ?? ADDED_LIGHT_DEFAULTS.size}%`}
            />
          </div>

          {/* Warmth */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL_CLASS}>{COPY.warmth}</span>
              <div className="flex shrink-0 items-center gap-0.5">
                <DraftNumberInput
                  aria-label={`${COPY.warmth} value`}
                  disabled={!activeLamp || keeping}
                  label=""
                  max={100}
                  min={-100}
                  onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.warmth, typed, committed, ''))}
                  onCommit={(next) => {
                    if (!activeLamp) return;
                    setClampNotice(null);
                    updateLamp(activeLamp.id, { warmth: Math.round(next) });
                  }}
                  step={1}
                  value={activeLamp?.warmth ?? ADDED_LIGHT_DEFAULTS.warmth}
                  variant="inline"
                />
              </div>
            </div>
            <Slider
              defaultValue={ADDED_LIGHT_DEFAULTS.warmth}
              disabled={!activeLamp || keeping}
              label={COPY.warmth}
              max={100}
              min={-100}
              onChange={(next) => { if (activeLamp) updateLamp(activeLamp.id, { warmth: Math.round(next) }); }}
              onThumbDoubleClick={() => { if (activeLamp) updateLamp(activeLamp.id, { warmth: ADDED_LIGHT_DEFAULTS.warmth }); }}
              value={activeLamp?.warmth ?? ADDED_LIGHT_DEFAULTS.warmth}
              valueText={`${(activeLamp?.warmth ?? ADDED_LIGHT_DEFAULTS.warmth) > 0 ? '+' : ''}${activeLamp?.warmth ?? ADDED_LIGHT_DEFAULTS.warmth}`}
            />
            <div aria-hidden="true" className="flex justify-between text-[11px] leading-3 text-muted">
              <span>{COPY.warmthCool}</span>
              <span>{COPY.warmthWarm}</span>
            </div>
          </div>

          {/* Softness */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL_CLASS}>{COPY.softness}</span>
              <div className="flex shrink-0 items-center gap-0.5">
                <DraftNumberInput
                  aria-label={`${COPY.softness} value`}
                  disabled={!activeLamp || keeping}
                  label=""
                  max={100}
                  min={0}
                  onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.softness, typed, committed, '%'))}
                  onCommit={(next) => {
                    if (!activeLamp) return;
                    setClampNotice(null);
                    updateLamp(activeLamp.id, { softness: Math.round(next) });
                  }}
                  step={1}
                  value={activeLamp?.softness ?? ADDED_LIGHT_DEFAULTS.softness}
                  variant="inline"
                />
                <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
              </div>
            </div>
            <Slider
              defaultValue={ADDED_LIGHT_DEFAULTS.softness}
              disabled={!activeLamp || keeping}
              label={COPY.softness}
              max={100}
              min={0}
              onChange={(next) => { if (activeLamp) updateLamp(activeLamp.id, { softness: Math.round(next) }); }}
              onThumbDoubleClick={() => { if (activeLamp) updateLamp(activeLamp.id, { softness: ADDED_LIGHT_DEFAULTS.softness }); }}
              value={activeLamp?.softness ?? ADDED_LIGHT_DEFAULTS.softness}
              valueText={`${activeLamp?.softness ?? ADDED_LIGHT_DEFAULTS.softness}%`}
            />
          </div>

          <ClampNotice
            text={heldClampText(clampNotice, {
              [COPY.strength]: activeLamp?.strength ?? ADDED_LIGHT_DEFAULTS.strength,
              [COPY.size]: activeLamp?.size ?? ADDED_LIGHT_DEFAULTS.size,
              [COPY.warmth]: activeLamp?.warmth ?? ADDED_LIGHT_DEFAULTS.warmth,
              [COPY.softness]: activeLamp?.softness ?? ADDED_LIGHT_DEFAULTS.softness,
            })}
          />

          {statusDisplay ? (
            <div
              className={
                isWarnStatus
                  ? 'flex flex-wrap items-center justify-between gap-2 rounded-floating border border-[var(--hairline)] bg-control-fill px-3 py-2 text-[12px] leading-4 text-primary'
                  : 'text-[12px] leading-4 text-secondary'
              }
            >
              <p aria-live="polite" role="status">{statusDisplay}</p>
              {status === COPY.occupied ? (
                <button
                  className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                  onClick={handleTurnOffCompare}
                  type="button"
                >
                  {COPY.turnOffCompare}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}

export function AddLightDialog() {
  const open = useAddLightDialog((state) => state.open);
  return open ? <AddLightSheet /> : null;
}
