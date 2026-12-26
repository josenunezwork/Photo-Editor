import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  ArrowUpRight,
  Copy,
  Eye,
  EyeOff,
  Focus,
  Image as ImageIcon,
  Search,
  Trash2,
} from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import {
  loadScreenshotBackdropPhoto,
  loadScreenshotLastLook,
  saveScreenshotBackdropPhoto,
  saveScreenshotLastLook,
} from '@/lib/screenshot/screenshotLastLook';
import {
  buildScreenshotDocumentPlan,
  collectScreenshotPatchJobs,
  computeScreenshotLayout,
  type ScreenshotLayout,
} from '@/lib/screenshot/screenshotPlan';
import { normalizeUiBoxes } from '@/lib/screenshot/screenshotSnap';
import {
  DEFAULT_SCREENSHOT_LOOK,
  SCREENSHOT_ACCENT_SWATCHES,
  SCREENSHOT_MAGNIFY_ZOOMS,
  SCREENSHOT_PLAIN_SWATCHES,
  SCREENSHOT_SIZE_PRESETS,
  type ScreenshotAnalysis,
  type ScreenshotAnnotation,
  type ScreenshotBackgroundMode,
  type ScreenshotExplainTool,
  type ScreenshotFrameKind,
  type ScreenshotHideStyle,
  type ScreenshotLook,
  type ScreenshotPixelBuffer,
  type ScreenshotShadowStrength,
  type ScreenshotSizePreset,
  type StepAnnotation,
} from '@/lib/screenshot/screenshotTypes';
import {
  createScreenshotAnalysisSession,
  ScreenshotAnalysisCancelledError,
  type ScreenshotAnalysisSession,
} from '@/lib/screenshot/screenshotWorkerClient';
import { dimensionText } from '@/lib/shell/copyFormat';
import { closeScreenshotStudio, useScreenshotStudio } from '@/lib/shell/screenshotState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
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
import { ScreenshotFrame } from '@/ui/icons/glyphs/place';
import { Dialog, Slider, Switch, TextField, ToggleGroup, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_GHOST, BUTTON_SECONDARY, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { ScreenshotCanvasOverlay } from './ScreenshotCanvasOverlay';
import { SCREENSHOT_COPY as COPY } from './screenshotCopy';
import {
  commitScreenshotPlan,
  decodeLocalBackdropPhoto,
  disposeScreenshotLayerIds,
  installScreenshotPlanResources,
} from './screenshotResources';

const PREVIEW_MAX_EDGE = 1600;
const SETTLED_WARM_DELAY_MS = 160;
const MAX_CACHED_PATCHES = 32;

interface PreparedScreenshot {
  readonly source: Document;
  readonly analysis: ScreenshotAnalysis;
}

interface LoadedBackdropPhoto extends ScreenshotPixelBuffer {
  readonly key: string;
  readonly name: string;
}

interface InstalledPreview {
  readonly bridge: LayerResourceBridge;
  readonly layerIds: readonly string[];
  /** Maps deterministic content key -> live preview layer id so unchanged GPU textures are reused. */
  readonly byContentKey: ReadonlyMap<string, string>;
}

const FRAME_CHOICES: readonly { readonly id: ScreenshotFrameKind; readonly label: string }[] = [
  { id: 'none', label: COPY.frames.none },
  { id: 'browser', label: COPY.frames.browser },
  { id: 'window', label: COPY.frames.window },
  { id: 'phone', label: COPY.frames.phone },
  { id: 'laptop', label: COPY.frames.laptop },
];

function StepBadgeIcon({ className }: { readonly className?: string }) {
  return (
    <span className={clsx('inline-grid h-4 w-4 place-items-center rounded-full border border-current text-[10px] font-bold leading-none', className)}>
      1
    </span>
  );
}

const EXPLAIN_TOOLS: readonly {
  readonly id: Exclude<ScreenshotExplainTool, 'move'>;
  readonly label: string;
  readonly icon: typeof ArrowUpRight | typeof StepBadgeIcon;
}[] = [
  { id: 'step', label: COPY.tools.step, icon: StepBadgeIcon },
  { id: 'arrow', label: COPY.tools.arrow, icon: ArrowUpRight },
  { id: 'highlight', label: COPY.tools.highlight, icon: Focus },
  { id: 'magnify', label: COPY.tools.magnify, icon: Search },
  { id: 'hide', label: COPY.tools.hide, icon: EyeOff },
];

function renumberSteps(annotations: readonly ScreenshotAnnotation[]): ScreenshotAnnotation[] {
  let num = 1;
  return annotations.map((ann) => {
    if (ann.kind !== 'step') return ann;
    const next: StepAnnotation = { ...ann, number: num };
    num += 1;
    return next;
  });
}

function mergePatchCache(
  cache: Map<string, ScreenshotPixelBuffer>,
  incoming: ReadonlyMap<string, ScreenshotPixelBuffer>,
  keepKeys: ReadonlySet<string>,
): void {
  for (const [k, v] of incoming) {
    cache.delete(k);
    cache.set(k, v);
  }
  if (cache.size > MAX_CACHED_PATCHES) {
    for (const key of cache.keys()) {
      if (cache.size <= MAX_CACHED_PATCHES) break;
      if (!keepKeys.has(key)) cache.delete(key);
    }
  }
}

function isDefaultLook(look: ScreenshotLook): boolean {
  return look.trimEmptyRim === DEFAULT_SCREENSHOT_LOOK.trimEmptyRim
    && look.backgroundMode === DEFAULT_SCREENSHOT_LOOK.backgroundMode
    && look.softenedIndex === DEFAULT_SCREENSHOT_LOOK.softenedIndex
    && look.plainColor.toLowerCase() === DEFAULT_SCREENSHOT_LOOK.plainColor
    && look.photoBlur === DEFAULT_SCREENSHOT_LOOK.photoBlur
    && look.padding === DEFAULT_SCREENSHOT_LOOK.padding
    && look.cornerRadius === DEFAULT_SCREENSHOT_LOOK.cornerRadius
    && look.shadow === DEFAULT_SCREENSHOT_LOOK.shadow
    && look.frame === DEFAULT_SCREENSHOT_LOOK.frame
    && look.browserAddress === DEFAULT_SCREENSHOT_LOOK.browserAddress
    && look.sizePreset === DEFAULT_SCREENSHOT_LOOK.sizePreset
    && look.accentColor.toLowerCase() === DEFAULT_SCREENSHOT_LOOK.accentColor
    && look.hideStyle === DEFAULT_SCREENSHOT_LOOK.hideStyle
    && look.magnifyZoom === DEFAULT_SCREENSHOT_LOOK.magnifyZoom;
}

function ScreenshotSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const docId = useEditorStore((state) => state.document?.id ?? null);
  const sheetStyle = usePhotoSheetOverPanels(true);

  const [prepared, setPrepared] = useState<PreparedScreenshot | null>(null);
  const [look, setLook] = useState<ScreenshotLook>(() => ({ ...loadScreenshotLastLook(), chromeTone: 'auto' }));
  const [backdropPhoto, setBackdropPhoto] = useState<LoadedBackdropPhoto | null>(null);
  const [annotations, setAnnotations] = useState<readonly ScreenshotAnnotation[]>([]);
  const [activeTool, setActiveTool] = useState<ScreenshotExplainTool>('move');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>(COPY.preparing);
  const [commitError, setCommitError] = useState<string>('');
  const [progress, setProgress] = useState<number | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [comparingBefore, setComparingBefore] = useState(false);
  const [previewLayout, setPreviewLayout] = useState<ScreenshotLayout | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);

  const [ownerToken] = useState(() => createId('screenshot-studio'));
  const openedDocIdRef = useRef<string | null>(docId);
  const sessionRef = useRef<ScreenshotAnalysisSession | null>(null);
  const leaseTokenRef = useRef<string | null>(null);
  const installedRef = useRef<InstalledPreview | null>(null);
  const patchCacheRef = useRef<Map<string, ScreenshotPixelBuffer>>(new Map());
  const backdropPhotoDirtyRef = useRef(false);
  const backdropSeqRef = useRef(1);
  const previewGenRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const warmTimerRef = useRef<number | null>(null);
  const warmAbortRef = useRef<AbortController | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const disposeInstalledPreview = useCallback(() => {
    const installed = installedRef.current;
    installedRef.current = null;
    if (installed) disposeScreenshotLayerIds(installed.bridge, installed.layerIds);
  }, []);

  const cancelPendingPreviewWork = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    if (warmTimerRef.current !== null) {
      window.clearTimeout(warmTimerRef.current);
      warmTimerRef.current = null;
    }
    if (warmAbortRef.current) {
      warmAbortRef.current.abort();
      warmAbortRef.current = null;
    }
  }, []);

  const clearPreview = useCallback(() => {
    cancelPendingPreviewWork();
    const leaseToken = leaseTokenRef.current;
    leaseTokenRef.current = null;
    if (leaseToken && actions) {
      try {
        actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken });
      } catch {
        // Best-effort clear.
      }
    }
    disposeInstalledPreview();
  }, [actions, cancelPendingPreviewWork, disposeInstalledPreview, ownerToken]);

  // Read screenshot pixels + analyze rim, palette, and UI control edges in a Web Worker on open.
  useEffect(() => {
    previewGenRef.current += 1;
    clearPreview();
    patchCacheRef.current.clear();
    backdropPhotoDirtyRef.current = false;
    setPrepared(null);
    setAnnotations([]);
    setSelectedId(null);
    setActiveTool('move');
    setProgress(null);
    setComparingBefore(false);

    const port = shopReadyPort();
    try { flushPendingRasterCommit(); } catch { /* Checked below. */ }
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

    const abort = new AbortController();
    const session = createScreenshotAnalysisSession();
    sessionRef.current = session;
    const startedAt = Date.now();
    setStatus(COPY.preparing);

    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) setProgress((cur) => cur ?? 0.1);
    }, 950);

    void (async () => {
      try {
        const storedPhoto = await loadScreenshotBackdropPhoto();
        if (!abort.signal.aborted && storedPhoto) {
          const loaded: LoadedBackdropPhoto = { ...storedPhoto, key: `stored-${backdropSeqRef.current++}` };
          await session.setBackdropPhoto(loaded);
          if (!abort.signal.aborted) setBackdropPhoto(loaded);
        }

        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const currentDoc = useEditorStore.getState().document;
        const renderer = port.renderer();
        if (!currentDoc || currentDoc.id !== opened.id || !renderer || renderer.isContextLost()) {
          setStatus(COPY.unavailable);
          return;
        }

        const composite = typeof renderer.readCompositePixelsSrgbAsync === 'function'
          ? await renderer.readCompositePixelsSrgbAsync(currentDoc, abort.signal)
          : renderer.readCompositePixelsSrgb(currentDoc);
        if (abort.signal.aborted) return;
        if (!composite || composite.width !== currentDoc.width || composite.height !== currentDoc.height) {
          setStatus(COPY.unavailable);
          return;
        }

        // Transfer the composite buffer zero-copy into the worker so main thread holds zero duplicate 24 MP buffer.
        const analysis = await session.analyze(composite.data, composite.width, composite.height, {
          signal: abort.signal,
          transfer: true,
          onProgress: (p) => {
            if (!abort.signal.aborted && Date.now() - startedAt >= 900) setProgress(p);
          },
        });
        if (abort.signal.aborted) return;
        if (useEditorStore.getState().document !== currentDoc) {
          setStatus(COPY.changed);
          return;
        }

        setPrepared({ source: currentDoc, analysis });
        setProgress(null);
        setStatus('');
      } catch (error) {
        if (abort.signal.aborted || error instanceof ScreenshotAnalysisCancelledError) return;
        setProgress(null);
        setStatus(COPY.unavailable);
      } finally {
        window.clearTimeout(progressTimer);
      }
    })();

    return () => {
      window.clearTimeout(progressTimer);
      abort.abort();
      keepAbortRef.current?.abort();
      keepAbortRef.current = null;
      clearPreview();
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [docId, clearPreview]);

  // Live WebGL2 transient preview: offloads Hide/Magnify/Photo pixels to the worker, reuses unchanged GPU textures,
  // and pre-warms full-res patches after brief idle so Keep / Copy as Picture commits synchronously in the click gesture.
  useEffect(() => {
    if (!prepared || !actions || keeping) {
      if (!keeping) clearPreview();
      return;
    }

    if (comparingBefore) {
      clearPreview();
      return;
    }

    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    cancelPendingPreviewWork();

    const applyPreview = () => {
      if (previewGenRef.current !== gen) return;
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge || useEditorStore.getState().document !== prepared.source) {
        setStatus(COPY.changed);
        return;
      }

      const maxTextureSize = bridge.maxTextureSize ?? 8192;
      const previous = installedRef.current;
      const reuseLayerIds = previous && previous.bridge === bridge ? previous.byContentKey : undefined;

      const plan = buildScreenshotDocumentPlan({
        before: prepared.source,
        analysis: prepared.analysis,
        look,
        annotations,
        backdropPhoto,
        backdropPhotoKey: backdropPhoto?.key,
        renderedPatches: patchCacheRef.current,
        previewMaxEdge: PREVIEW_MAX_EDGE,
        reuseLayerIds,
        maxTextureSize,
        idPrefix: createId('shot-preview'),
      });

      let newlyInstalled: string[] = [];
      try {
        newlyInstalled = installScreenshotPlanResources(plan, bridge, prepared.source);
      } catch {
        setStatus(COPY.unavailable);
        return;
      }

      const affectedEffectNodeIds = plan.after.layers.flatMap((l) => l.effects.map((e) => e.id));
      const shown = actions.previewTransientDocument({
        kind: 'show',
        ownerToken,
        sourceDocument: prepared.source,
        previewDocument: { ...plan.after, revision: prepared.source.revision },
        affectedEffectNodeIds,
        presentation: {
          allowDimensionChange: true,
          previewAtViewport: false,
          visualLabel: '',
          announceShown: COPY.previewShown,
          announceCleared: '',
        },
        onCleared: (reason) => {
          if (previewGenRef.current !== gen) return;
          leaseTokenRef.current = null;
          disposeInstalledPreview();
          if (reason === 'source-changed') setStatus(COPY.changed);
        },
      });

      if (shown.code !== 'shown') {
        disposeScreenshotLayerIds(bridge, newlyInstalled);
        if (shown.code === 'occupied') setStatus(COPY.occupied);
        else if (shown.code === 'stale') setStatus(COPY.changed);
        else setStatus(COPY.unavailable);
        return;
      }

      const activeLayerIds = [...new Set([...plan.reusedLayerIds, ...newlyInstalled])];
      const activeSet = new Set(activeLayerIds);
      const byContentKey = new Map<string, string>();
      for (const [layerId, key] of plan.layerContentKeys) {
        if (activeSet.has(layerId)) byContentKey.set(key, layerId);
      }
      installedRef.current = { bridge, layerIds: activeLayerIds, byContentKey };

      if (previous) {
        const obsolete = previous.bridge === bridge
          ? previous.layerIds.filter((id) => !activeSet.has(id))
          : previous.layerIds;
        if (obsolete.length > 0) disposeScreenshotLayerIds(previous.bridge, obsolete);
      }

      leaseTokenRef.current = shown.leaseToken;
      setPreviewLayout(plan.layout);
      setStatus('');

      // After brief idle, pre-warm full-res Keep patches in the worker if they differ from preview sizes.
      const session = sessionRef.current;
      if (session) {
        const fullSpec = collectScreenshotPatchJobs({
          layout: plan.layout,
          look,
          annotations,
          hasBackdropPhoto: Boolean(backdropPhoto),
          backdropPhotoKey: backdropPhoto?.key,
          preview: false,
        });
        const missingFull = fullSpec.allJobs.filter((j) => !patchCacheRef.current.has(j.key));
        if (missingFull.length > 0) {
          warmTimerRef.current = window.setTimeout(() => {
            warmTimerRef.current = null;
            if (previewGenRef.current !== gen) return;
            const warmAbort = new AbortController();
            warmAbortRef.current = warmAbort;
            const keepSet = new Set(fullSpec.allJobs.map((j) => j.key));
            void session.renderPatches(missingFull, { signal: warmAbort.signal }).then(
              (rendered) => {
                if (warmAbort.signal.aborted) return;
                mergePatchCache(patchCacheRef.current, rendered, keepSet);
              },
              () => { /* Keep will compute on demand if warming was cancelled. */ },
            );
          }, SETTLED_WARM_DELAY_MS);
        }
      }
    };

    const bridge = useEditorStore.getState().resourceBridge;
    const maxTextureSize = bridge?.maxTextureSize ?? 8192;
    const layout = computeScreenshotLayout(prepared.analysis, look, maxTextureSize);
    const previewSpec = collectScreenshotPatchJobs({
      layout,
      look,
      annotations,
      hasBackdropPhoto: Boolean(backdropPhoto),
      backdropPhotoKey: backdropPhoto?.key,
      preview: true,
    });
    const missingPreview = previewSpec.allJobs.filter((j) => !patchCacheRef.current.has(j.key));

    if (missingPreview.length === 0) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        applyPreview();
      });
      return;
    }

    const session = sessionRef.current;
    if (!session) return;
    const abort = new AbortController();
    previewAbortRef.current = abort;
    const keepSet = new Set(previewSpec.allJobs.map((j) => j.key));

    void session.renderPatches(missingPreview, { signal: abort.signal }).then(
      (rendered) => {
        if (abort.signal.aborted || previewGenRef.current !== gen) return;
        mergePatchCache(patchCacheRef.current, rendered, keepSet);
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          applyPreview();
        });
      },
      (error) => {
        if (abort.signal.aborted || error instanceof ScreenshotAnalysisCancelledError) return;
        setStatus(COPY.unavailable);
      },
    );
  }, [
    prepared,
    look,
    annotations,
    backdropPhoto,
    comparingBefore,
    keeping,
    previewRetry,
    actions,
    ownerToken,
    cancelPendingPreviewWork,
    clearPreview,
    disposeInstalledPreview,
  ]);

  const handleClose = useCallback(() => {
    keepAbortRef.current?.abort();
    keepAbortRef.current = null;
    previewGenRef.current += 1;
    clearPreview();
    closeScreenshotStudio();
  }, [clearPreview]);

  // Switching to another tab closes this sheet cleanly instead of leaving stale chrome over another document.
  useEffect(() => {
    if (docId !== openedDocIdRef.current) {
      handleClose();
    }
  }, [docId, handleClose]);

  const updateLook = useCallback((patch: Partial<ScreenshotLook>) => {
    setComparingBefore(false);
    setCommitError('');
    setLook((current) => ({ ...current, ...patch }));
  }, []);

  const normalizedBoxes = useMemo(() => {
    if (!prepared || !previewLayout) return [];
    return normalizeUiBoxes(prepared.analysis.uiBoxesSource, previewLayout.activeSourceRect);
  }, [prepared, previewLayout]);

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedId) ?? null,
    [annotations, selectedId],
  );

  const finalizeCommit = useCallback((
    source: Document,
    analysis: ScreenshotAnalysis,
    andCopy: boolean,
  ) => {
    if (!actions) return;
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge || useEditorStore.getState().document !== source) {
      setKeeping(false);
      setStatus(COPY.changed);
      return;
    }

    const plan = buildScreenshotDocumentPlan({
      before: source,
      analysis,
      look,
      annotations,
      backdropPhoto,
      backdropPhotoKey: backdropPhoto?.key,
      renderedPatches: patchCacheRef.current,
      maxTextureSize: bridge.maxTextureSize ?? 8192,
      idPrefix: createId('shot'),
    });

    previewGenRef.current += 1;
    clearPreview();

    const committed = commitScreenshotPlan(source, plan, COPY.historyLabel);
    if (!committed.ok) {
      setKeeping(false);
      setCommitError(committed.reason);
      setPreviewRetry((n) => n + 1);
      return;
    }

    // Persist "the last look" and any newly chosen backdrop photo ONLY after Keep succeeds (Cancel never overwrites).
    saveScreenshotLastLook(look);
    if (backdropPhotoDirtyRef.current && backdropPhoto) {
      backdropPhotoDirtyRef.current = false;
      void saveScreenshotBackdropPhoto(backdropPhoto);
    }

    shopReadyPort()?.markDirty();
    if (andCopy) {
      void actions.copyCompositeToClipboard();
    }
    closeScreenshotStudio();
  }, [actions, annotations, backdropPhoto, clearPreview, look]);

  const commitCurrent = useCallback((andCopy: boolean) => {
    if (!prepared || keeping || !actions) return;
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge || useEditorStore.getState().document !== prepared.source) {
      setStatus(COPY.changed);
      return;
    }

    const layout = computeScreenshotLayout(prepared.analysis, look, bridge.maxTextureSize ?? 8192);
    const fullSpec = collectScreenshotPatchJobs({
      layout,
      look,
      annotations,
      hasBackdropPhoto: Boolean(backdropPhoto),
      backdropPhotoKey: backdropPhoto?.key,
      preview: false,
    });
    const missing = fullSpec.allJobs.filter((j) => !patchCacheRef.current.has(j.key));

    setCommitError('');
    setKeeping(true);
    if (missing.length === 0) {
      // Fast synchronous commit inside the click gesture so Copy as Picture writes to clipboard directly.
      finalizeCommit(prepared.source, prepared.analysis, andCopy);
      return;
    }

    const session = sessionRef.current;
    if (!session) {
      setKeeping(false);
      setStatus(COPY.unavailable);
      return;
    }

    const abort = new AbortController();
    keepAbortRef.current = abort;
    const keepSet = new Set(fullSpec.allJobs.map((j) => j.key));
    const timer = window.setTimeout(() => {
      if (!abort.signal.aborted) {
        setStatus(COPY.keeping);
        setProgress(0.5);
      }
    }, 900);

    void session.renderPatches(missing, { signal: abort.signal }).then(
      (rendered) => {
        window.clearTimeout(timer);
        if (keepAbortRef.current === abort) keepAbortRef.current = null;
        if (abort.signal.aborted) return;
        mergePatchCache(patchCacheRef.current, rendered, keepSet);
        setProgress(null);
        finalizeCommit(prepared.source, prepared.analysis, andCopy);
      },
      (error) => {
        window.clearTimeout(timer);
        if (keepAbortRef.current === abort) keepAbortRef.current = null;
        if (abort.signal.aborted || error instanceof ScreenshotAnalysisCancelledError) return;
        setKeeping(false);
        setProgress(null);
        setStatus(COPY.unavailable);
      },
    );
  }, [actions, annotations, backdropPhoto, finalizeCommit, keeping, look, prepared]);

  const handleChoosePhoto = async (file: File | null) => {
    if (!file) return;
    const decoded = await decodeLocalBackdropPhoto(file);
    if (!decoded) {
      setStatus(COPY.photoFailed);
      return;
    }
    const nextPhoto: LoadedBackdropPhoto = { ...decoded, key: `chosen-${backdropSeqRef.current++}` };
    await sessionRef.current?.setBackdropPhoto(nextPhoto);
    backdropPhotoDirtyRef.current = true;
    setBackdropPhoto(nextPhoto);
    updateLook({ backgroundMode: 'photo' });
  };

  const handleReset = () => {
    setComparingBefore(false);
    setCommitError('');
    setLook(DEFAULT_SCREENSHOT_LOOK);
    setAnnotations([]);
    setSelectedId(null);
    setActiveTool('move');
  };

  const beforePress = useBeforePress({
    showing: comparingBefore,
    onChange: (showing) => setComparingBefore(showing),
  });

  const isAtDefault = annotations.length === 0 && isDefaultLook(look);
  const isBusy = (!prepared && status === COPY.preparing) || keeping;
  const activeNotice = commitError || status;
  const isWarnStatus = Boolean(activeNotice) && !isBusy;
  const canCommit = Boolean(prepared && previewLayout && !keeping && !(status && !isBusy));

  const softenedOptions = prepared?.analysis.softenedOptions ?? [];
  const subtitle = previewLayout
    ? dimensionText(previewLayout.canvasWidth, previewLayout.canvasHeight)
    : COPY.subtitle;

  const statusDisplay = isBusy && progress !== null
    ? `${keeping ? COPY.keeping : COPY.preparing} ${Math.round(progress * 100)}%`
    : activeNotice;

  // In Select mode (`move`), contextual options read/edit the selected callout.
  // While a creation tool is active, options configure the next callout to draw without mutating the last placed one.
  const editingSelected = activeTool === 'move' && selectedAnnotation !== null;
  const optionsKind = activeTool !== 'move' ? activeTool : (selectedAnnotation?.kind ?? null);
  const activeColor = (
    editingSelected && (selectedAnnotation.kind === 'step' || selectedAnnotation.kind === 'arrow' || selectedAnnotation.kind === 'highlight')
      ? selectedAnnotation.color
      : look.accentColor
  ).toLowerCase();

  return (
    <>
      {prepared && previewLayout && !comparingBefore ? (
        <ScreenshotCanvasOverlay
          accentColor={look.accentColor}
          activeTool={activeTool}
          annotations={annotations}
          disabled={keeping}
          hideStyle={look.hideStyle}
          layout={previewLayout}
          magnifyZoom={look.magnifyZoom}
          onAddAnnotation={(ann) => { setCommitError(''); setAnnotations((cur) => [...cur, ann]); }}
          onCancelTool={() => setActiveTool('move')}
          onDeleteAnnotation={(id) => {
            setCommitError('');
            setAnnotations((cur) => renumberSteps(cur.filter((a) => a.id !== id)));
            setSelectedId((cur) => (cur === id ? null : cur));
          }}
          onSelect={setSelectedId}
          onUpdateAnnotation={(id, next) => { setCommitError(''); setAnnotations((cur) => cur.map((a) => (a.id === id ? next : a))); }}
          selectedId={selectedId}
          sourceDocSize={{ width: prepared.source.width, height: prepared.source.height }}
          uiBoxes={normalizedBoxes}
        />
      ) : null}

      <Dialog
        escapeDismissable={activeTool === 'move'}
        icon={ScreenshotFrame}
        onOpenChange={(open) => { if (!open) handleClose(); }}
        open
        overlayClassName={`${PHOTO_SHEET_OVERLAY_CLASS} !z-[48]`}
        subtitle={subtitle}
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
        title={COPY.title}
        tone="tool"
        footer={
          <>
            <button
              className={clsx(DIALOG_RESET_BUTTON_CLASS, '!px-2 whitespace-nowrap')}
              type="button"
              {...busyRefusal(isAtDefault || !prepared || keeping, handleReset)}
            >
              {COPY.reset}
            </button>
            <button className={clsx(DIALOG_CANCEL_BUTTON_CLASS, '!px-2.5 whitespace-nowrap')} onClick={handleClose} type="button">
              {COPY.cancel}
            </button>
            <button
              className={clsx(BUTTON_SECONDARY_LARGE, '!px-2.5 whitespace-nowrap')}
              data-screenshot-keep="true"
              type="button"
              {...busyRefusal(!canCommit, () => commitCurrent(false))}
            >
              {COPY.keep}
            </button>
            <button
              className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, 'inline-flex items-center gap-1.5 whitespace-nowrap !px-3')}
              data-screenshot-copy="true"
              type="button"
              {...busyRefusal(!canCommit, () => commitCurrent(true))}
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              {COPY.copyAsPicture}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-2.5" data-screenshot-dialog="true">
          {/* Top bar: Size preset + Before compare */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <ToggleGroup
                items={(['auto', 'post', 'slide', 'page'] as const).map((preset) => ({
                  label: COPY.sizes[preset],
                  tooltip: SCREENSHOT_SIZE_PRESETS[preset]?.label ?? 'Fits screenshot',
                  value: preset,
                }))}
                label={COPY.sizeLabel}
                onValueChange={(value) => updateLook({ sizePreset: value as ScreenshotSizePreset })}
                value={look.sizePreset}
              />
            </div>
            <Tooltip content={comparingBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top">
              <button
                aria-disabled={!prepared || keeping || undefined}
                aria-pressed={comparingBefore}
                className={clsx(
                  'focus-ring mo-press inline-flex h-7 shrink-0 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim',
                  comparingBefore ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill',
                )}
                data-screenshot-compare={comparingBefore ? 'before' : 'after'}
                type="button"
                {...(prepared && !keeping ? beforePress : {})}
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
                {BEFORE_COPY.before}
              </button>
            </Tooltip>
          </div>

          {/* Background: Softened / Plain / Photo */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">{COPY.backgroundLabel}</span>
              <ToggleGroup
                items={(['softened', 'plain', 'photo'] as const).map((mode) => ({
                  label: COPY.backgrounds[mode],
                  value: mode,
                }))}
                label={COPY.backgroundLabel}
                onValueChange={(value) => updateLook({ backgroundMode: value as ScreenshotBackgroundMode })}
                value={look.backgroundMode}
              />
            </div>

            {look.backgroundMode === 'softened' && softenedOptions.length > 0 ? (
              <div aria-label="Softened backgrounds" className="flex items-center gap-2" role="radiogroup">
                {softenedOptions.map((opt, idx) => {
                  const active = look.softenedIndex === idx;
                  return (
                    <Tooltip content={opt.name} key={opt.id} side="top">
                      <button
                        aria-checked={active}
                        aria-label={opt.name}
                        className={clsx(
                          'focus-ring mo-press h-6 flex-1 rounded-inner border transition-transform duration-150',
                          active ? 'border-primary ring-2 ring-action' : 'border-control hover:scale-[1.02]',
                        )}
                        data-screenshot-softened={opt.id}
                        onClick={() => updateLook({ softenedIndex: idx })}
                        role="radio"
                        style={{ background: `linear-gradient(${opt.angleDeg}deg, ${opt.from}, ${opt.to})` }}
                        type="button"
                      />
                    </Tooltip>
                  );
                })}
              </div>
            ) : null}

            {look.backgroundMode === 'plain' ? (
              <div className="flex items-center gap-1.5">
                {SCREENSHOT_PLAIN_SWATCHES.map((swatch) => {
                  const active = look.plainColor.toLowerCase() === swatch.color;
                  return (
                    <Tooltip content={swatch.name} key={swatch.color} side="top">
                      <button
                        aria-label={swatch.name}
                        aria-pressed={active}
                        className={clsx(
                          'focus-ring mo-press h-6 flex-1 rounded-inner border',
                          active ? 'border-primary ring-2 ring-action' : 'border-control',
                        )}
                        onClick={() => updateLook({ plainColor: swatch.color })}
                        style={{ backgroundColor: swatch.color }}
                        type="button"
                      />
                    </Tooltip>
                  );
                })}
                <label className="focus-ring relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-inner border border-control" title="Custom color">
                  <input
                    aria-label="Custom background color"
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    onChange={(e) => updateLook({ plainColor: e.currentTarget.value })}
                    type="color"
                    value={look.plainColor}
                  />
                  <span className="block h-full w-full" style={{ backgroundColor: look.plainColor }} />
                </label>
              </div>
            ) : null}

            {look.backgroundMode === 'photo' ? (
              <div className="space-y-2 rounded-floating bg-control-fill p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[12px] text-secondary">
                    {backdropPhoto ? backdropPhoto.name : COPY.photoNone}
                  </span>
                  <button
                    className={clsx(BUTTON_SECONDARY, 'inline-flex shrink-0 items-center gap-1.5')}
                    data-screenshot-choose-photo="true"
                    onClick={() => fileInputRef.current?.click()}
                    type="button"
                  >
                    <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    {backdropPhoto ? COPY.replacePhoto : COPY.choosePhoto}
                  </button>
                  <input
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      void handleChoosePhoto(e.currentTarget.files?.[0] ?? null);
                      e.currentTarget.value = '';
                    }}
                    ref={fileInputRef}
                    type="file"
                  />
                </div>
                {backdropPhoto ? (
                  <div className="grid grid-cols-[54px_minmax(0,1fr)_42px] items-center gap-x-2">
                    <span className="text-[12px] text-secondary">{COPY.photoBlur}</span>
                    <Slider
                      defaultValue={DEFAULT_SCREENSHOT_LOOK.photoBlur}
                      label={COPY.photoBlur}
                      max={100}
                      min={0}
                      onChange={(photoBlur) => updateLook({ photoBlur })}
                      value={look.photoBlur}
                      valueText={`${look.photoBlur} px`}
                    />
                    <span className="numeric text-right text-[12px] text-primary">{look.photoBlur} px</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* Frame: None / Browser / Window / Phone / Laptop */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">{COPY.frameLabel}</span>
            </div>
            <div className="w-full [&>div]:grid [&>div]:w-full">
              <ToggleGroup
                items={FRAME_CHOICES.map((choice) => ({
                  label: choice.label,
                  value: choice.id,
                }))}
                label={COPY.frameLabel}
                onValueChange={(value) => updateLook({ frame: value as ScreenshotFrameKind })}
                value={look.frame}
              />
            </div>
            {look.frame === 'browser' ? (
              <TextField
                data-screenshot-address="true"
                label={COPY.addressLabel}
                labelWidth={54}
                onChange={(e) => updateLook({ browserAddress: e.currentTarget.value })}
                placeholder={COPY.addressPlaceholder}
                value={look.browserAddress}
              />
            ) : null}
          </section>

          {/* Trim rim (only when an empty rim exists), Space, Corners, Shadow */}
          <section className="space-y-1.5 border-t border-hairline pt-2">
            {prepared?.analysis.hasEmptyRim ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-primary">{COPY.trimRim}</span>
                <Switch
                  aria-label={COPY.trimRim}
                  checked={look.trimEmptyRim}
                  label=""
                  onChange={(e) => updateLook({ trimEmptyRim: e.currentTarget.checked })}
                />
              </div>
            ) : null}

            <div className="grid grid-cols-[54px_minmax(0,1fr)_42px] items-center gap-x-2 gap-y-2">
              <span className="text-[12px] text-secondary">{COPY.space}</span>
              <Slider
                defaultValue={DEFAULT_SCREENSHOT_LOOK.padding}
                label={COPY.space}
                max={160}
                min={0}
                onChange={(padding) => updateLook({ padding })}
                value={look.padding}
                valueText={`${look.padding} px`}
              />
              <span className="numeric text-right text-[12px] text-primary">{look.padding} px</span>

              <span className="text-[12px] text-secondary">{COPY.corners}</span>
              <Slider
                defaultValue={DEFAULT_SCREENSHOT_LOOK.cornerRadius}
                label={COPY.corners}
                max={40}
                min={0}
                onChange={(cornerRadius) => updateLook({ cornerRadius })}
                value={look.cornerRadius}
                valueText={`${look.cornerRadius} px`}
              />
              <span className="numeric text-right text-[12px] text-primary">{look.cornerRadius} px</span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">{COPY.shadowLabel}</span>
              <ToggleGroup
                items={(['none', 'soft', 'deep'] as const).map((s) => ({ label: COPY.shadows[s], value: s }))}
                label={COPY.shadowLabel}
                onValueChange={(value) => updateLook({ shadow: value as ScreenshotShadowStrength })}
                value={look.shadow}
              />
            </div>
          </section>

          {/* Explain tools: Step, Arrow, Highlight, Magnify, Hide */}
          <section className="space-y-1.5 border-t border-hairline pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">{COPY.sections.explain}</span>
              <div className="flex items-center gap-1">
                {selectedAnnotation ? (
                  <button
                    className={clsx(BUTTON_GHOST, 'h-6 px-1.5 text-[11px]')}
                    data-screenshot-remove-selected="true"
                    onClick={() => {
                      setCommitError('');
                      setAnnotations((cur) => renumberSteps(cur.filter((a) => a.id !== selectedAnnotation.id)));
                      setSelectedId(null);
                    }}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" className="mr-1 inline h-3 w-3" />
                    {COPY.removeSelected}
                  </button>
                ) : null}
                {annotations.length > 0 ? (
                  <button
                    className={clsx(BUTTON_GHOST, 'h-6 px-1.5 text-[11px] text-secondary')}
                    data-screenshot-clear-annotations="true"
                    onClick={() => { setCommitError(''); setAnnotations([]); setSelectedId(null); }}
                    type="button"
                  >
                    {COPY.clearAnnotations} ({annotations.length})
                  </button>
                ) : null}
              </div>
            </div>

            <div aria-label={COPY.sections.explain} className="grid grid-cols-5 gap-1" role="toolbar">
              {EXPLAIN_TOOLS.map(({ icon: Icon, id, label }) => {
                const active = activeTool === id;
                return (
                  <Tooltip content={COPY.toolHints[id]} key={id} side="top">
                    <button
                      aria-pressed={active}
                      className={clsx(
                        'focus-ring mo-press flex h-11 flex-col items-center justify-center gap-0.5 rounded-inner text-[11px] font-medium transition-colors duration-150',
                        active
                          ? 'bg-[var(--segment-thumb)] text-primary shadow-thumb ring-1 ring-inset ring-control'
                          : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary',
                      )}
                      data-screenshot-tool={id}
                      onClick={() => {
                        const next = active ? 'move' : id;
                        setActiveTool(next);
                        if (next !== 'move' && selectedAnnotation && selectedAnnotation.kind !== next) {
                          setSelectedId(null);
                        }
                      }}
                      type="button"
                    >
                      <Icon aria-hidden="true" className="h-4 w-4" strokeWidth={1.8} />
                      <span>{label}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>

            {/* Single steady contextual row: active creation tool options, or selected callout options in Select mode */}
            <div className="flex h-7 items-center justify-between gap-2">
              {optionsKind === 'hide' ? (
                <>
                  <span className="text-[12px] text-secondary">{COPY.hideStyleLabel}</span>
                  <ToggleGroup
                    items={(['blur', 'solid'] as const).map((style) => ({ label: COPY.hideStyles[style], value: style }))}
                    label={COPY.hideStyleLabel}
                    onValueChange={(value) => {
                      const nextStyle = value as ScreenshotHideStyle;
                      updateLook({ hideStyle: nextStyle });
                      if (editingSelected && selectedAnnotation.kind === 'hide') {
                        setAnnotations((cur) => cur.map((a) => (a.id === selectedAnnotation.id && a.kind === 'hide' ? { ...a, style: nextStyle } : a)));
                      }
                    }}
                    value={editingSelected && selectedAnnotation.kind === 'hide' ? selectedAnnotation.style : look.hideStyle}
                  />
                </>
              ) : optionsKind === 'magnify' ? (
                <>
                  <span className="text-[12px] text-secondary">{COPY.magnifyZoomLabel}</span>
                  <ToggleGroup
                    items={SCREENSHOT_MAGNIFY_ZOOMS.map((z) => ({ label: `${z}×`, value: String(z) }))}
                    label={COPY.magnifyZoomLabel}
                    onValueChange={(value) => {
                      const z = Number(value);
                      updateLook({ magnifyZoom: z });
                      if (editingSelected && selectedAnnotation.kind === 'magnify') {
                        setAnnotations((cur) => cur.map((a) => (a.id === selectedAnnotation.id && a.kind === 'magnify' ? { ...a, zoom: z } : a)));
                      }
                    }}
                    value={String(editingSelected && selectedAnnotation.kind === 'magnify' ? selectedAnnotation.zoom : look.magnifyZoom)}
                  />
                </>
              ) : optionsKind === 'step' || optionsKind === 'arrow' || optionsKind === 'highlight' ? (
                <>
                  <span className="text-[12px] text-secondary">{COPY.accentLabel}</span>
                  <div className="flex items-center gap-1.5">
                    {SCREENSHOT_ACCENT_SWATCHES.map((swatch) => {
                      const active = activeColor === swatch.color;
                      return (
                        <Tooltip content={swatch.name} key={swatch.color} side="top">
                          <button
                            aria-label={swatch.name}
                            aria-pressed={active}
                            className={clsx(
                              'focus-ring mo-press h-6 w-6 rounded-full border',
                              active ? 'border-primary ring-2 ring-action' : 'border-control',
                            )}
                            onClick={() => {
                              updateLook({ accentColor: swatch.color });
                              if (editingSelected && (selectedAnnotation.kind === 'step' || selectedAnnotation.kind === 'arrow' || selectedAnnotation.kind === 'highlight')) {
                                setAnnotations((cur) => cur.map((a) => (a.id === selectedAnnotation.id ? { ...a, color: swatch.color } : a)));
                              }
                            }}
                            style={{ backgroundColor: swatch.color }}
                            type="button"
                          />
                        </Tooltip>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="truncate text-[11px] leading-4 text-secondary">
                  {annotations.length > 0 ? COPY.toolHints.move : COPY.toolHints.empty}
                </p>
              )}
            </div>
          </section>

          {statusDisplay ? (
            <div
              className={clsx(
                'flex flex-wrap items-center justify-between gap-2 rounded-floating px-3 py-2 text-[12px] leading-4',
                isWarnStatus ? 'bg-warn-surface text-primary' : 'text-secondary',
              )}
            >
              <p aria-live="polite" role="status">{statusDisplay}</p>
              {status === COPY.occupied ? (
                <button
                  className={BUTTON_SECONDARY}
                  onClick={() => {
                    useEditorStore.getState().setCompareEffectsEnabled(false);
                    setStatus('');
                    setPreviewRetry((n) => n + 1);
                  }}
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

export function ScreenshotDialog() {
  const open = useScreenshotStudio((state) => state.open);
  return open ? <ScreenshotSheet /> : null;
}
