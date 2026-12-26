import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, MousePointerClick, PenTool } from 'lucide-react';

import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { commitColoringPageGroup } from '@/lib/coloringPage/coloringPageLayerPlan';
import { encodeColoringPagePdf } from '@/lib/coloringPage/coloringPagePdf';
import {
  ColoringPageCancelledError,
  DEFAULT_COLORING_PAGE_OPTIONS,
  PAINT_COLORS_MAX,
  PAINT_COLORS_MIN,
  type ColoringPageKind,
  type ColoringPageOptions,
  type ColoringPagePaperSize,
  type ColoringPageResult,
  type ColoringPageScope,
  type ColoringPageSubjectGuide,
} from '@/lib/coloringPage/coloringPageTypes';
import { createColoringPageSession, type ColoringPageSession } from '@/lib/coloringPage/coloringPageWorkerClient';
import { downloadBlob, stripExportExtension, type PixelBuffer } from '@/lib/export/exportFormats';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { closeColoringPage, useColoringPageDialog } from '@/lib/shell/coloringPageState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { COLORING_PAGE_COPY as COPY } from './coloringPageCopy';
import { ColoringPagePreview } from './ColoringPagePreview';

const DIALOG_WIDTH_CLASS = 'w-[min(880px,calc(100vw-24px))]';
const READBACK_MAX_EDGE = 1280;
const SLIDER_DEBOUNCE_MS = 65;
const PROGRESS_DELAY_MS = 950;

/**
 * When a person runs Coloring Page a second time on top of an already-kept Coloring Page group,
 * hide the prior Coloring Page vector group(s) during source capture so the real underlying photo
 * is read cleanly instead of double-outlining existing black lines.
 */
function documentWithoutPriorColoringGroups(doc: Document): Document {
  const coloringGroupIds = new Set<string>();
  for (const layer of doc.layers) {
    if (layer.type !== 'group' || !layer.visible) continue;
    const children = doc.layers.filter((c) => c.parentId === layer.id);
    if (children.length < 2 || !children.every((c) => c.vector !== undefined)) continue;
    const hasPaper = children.some((c) => c.name === 'Paper');
    const hasLines = children.some((c) => c.name === 'Outlines' || c.name === 'Field lines');
    if (hasPaper && hasLines) coloringGroupIds.add(layer.id);
  }
  if (coloringGroupIds.size === 0) return doc;
  const hasVisibleUnderneath = doc.layers.some(
    (l) => l.visible && l.type !== 'group' && !coloringGroupIds.has(l.id) && (!l.parentId || !coloringGroupIds.has(l.parentId)),
  );
  if (!hasVisibleUnderneath) return doc;
  return {
    ...doc,
    layers: doc.layers.map((l) => (
      coloringGroupIds.has(l.id) || (l.parentId && coloringGroupIds.has(l.parentId))
        ? { ...l, visible: false }
        : l
    )),
  };
}

interface CapturedPhoto {
  readonly document: Document;
  readonly pixels: PixelBuffer;
}

function optionsAreDefault(o: ColoringPageOptions): boolean {
  return (
    o.kind === DEFAULT_COLORING_PAGE_OPTIONS.kind
    && o.detail === DEFAULT_COLORING_PAGE_OPTIONS.detail
    && o.colorCount === DEFAULT_COLORING_PAGE_OPTIONS.colorCount
    && o.scope === DEFAULT_COLORING_PAGE_OPTIONS.scope
    && o.paperSize === DEFAULT_COLORING_PAGE_OPTIONS.paperSize
  );
}

/**
 * Extracts normalized face bounding boxes from a FaceConfidenceGridV1 (256x256 letterboxed grid)
 * ONLY when `portraitEvidence === true` (hair/body corroborated), avoiding false positives on landscapes or products.
 */
function extractFaceBoxes(faceGrid: FaceConfidenceGridV1 | null): { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] {
  if (!faceGrid || faceGrid.portraitEvidence !== true || faceGrid.grid.length !== 256 * 256) return [];
  const { padLeft, padTop, resizedWidth, resizedHeight } = faceGrid.preprocess;
  if (resizedWidth <= 0 || resizedHeight <= 0) return [];
  const xStart = Math.max(0, Math.floor(padLeft));
  const yStart = Math.max(0, Math.floor(padTop));
  const xEnd = Math.min(256, Math.ceil(padLeft + resizedWidth));
  const yEnd = Math.min(256, Math.ceil(padTop + resizedHeight));
  let minX = xEnd;
  let maxX = -1;
  let minY = yEnd;
  let maxY = -1;
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      if (faceGrid.grid[y * 256 + x]! >= 0.45) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return [];
  return [{
    x: Math.max(0, (minX - padLeft) / resizedWidth),
    y: Math.max(0, (minY - padTop) / resizedHeight),
    width: Math.min(1, (maxX - minX + 1) / resizedWidth),
    height: Math.min(1, (maxY - minY + 1) / resizedHeight),
  }];
}

function ColoringPageSheet() {
  const document = useEditorStore((state) => state.document);
  const [source, setSource] = useState<CapturedPhoto | null>(null);
  const [options, setOptions] = useState<ColoringPageOptions>(DEFAULT_COLORING_PAGE_OPTIONS);
  const [hasSubject, setHasSubject] = useState(false);
  const [result, setResult] = useState<ColoringPageResult | null>(null);
  const [status, setStatus] = useState<string>(COPY.preparing);
  const [progress, setProgress] = useState<number | null>(null);
  const [working, setWorking] = useState(true);
  const [keeping, setKeeping] = useState(false);
  const [comparingBefore, setComparingBefore] = useState(false);
  const [printZoom, setPrintZoom] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [hasCustomPick, setHasCustomPick] = useState(false);
  const [guideVersion, setGuideVersion] = useState(0);

  const sessionRef = useRef<ColoringPageSession | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const autoGuideAbortRef = useRef<AbortController | null>(null);
  const generateAbortRef = useRef<AbortController | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const pickAbortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const baseGuideRef = useRef<ColoringPageSubjectGuide | null>(null);
  const userPickedGuideRef = useRef(false);
  const hasResultRef = useRef(false);
  hasResultRef.current = result !== null;
  const lastDiscreteKeyRef = useRef('');
  const initialFocusRef = useRef<HTMLButtonElement | null>(null);
  const attachKindFocus = useCallback((node: HTMLDivElement | null) => {
    initialFocusRef.current = node?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]') ?? null;
  }, []);

  // First Escape exits "Click a thing" pick mode cleanly without closing the dialog.
  useEffect(() => {
    if (!pickMode) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setPickMode(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pickMode]);

  const clearTimers = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    clearTimers();
    prepareAbortRef.current?.abort();
    autoGuideAbortRef.current?.abort();
    generateAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    pickAbortRef.current?.abort();
    sessionRef.current?.dispose();
    sessionRef.current = null;
    closeColoringPage();
  }, [clearTimers]);

  // 1. Capture the open photo off-screen (bounded to 1280 px on long edge for 24 MP safety),
  // prepare the coloring worker, and run bundled on-device subject/thing detection with zero downloads.
  useEffect(() => {
    clearTimers();
    prepareAbortRef.current?.abort();
    autoGuideAbortRef.current?.abort();
    generateAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    pickAbortRef.current?.abort();
    sessionRef.current?.dispose();
    sessionRef.current = null;
    baseGuideRef.current = null;
    userPickedGuideRef.current = false;

    setSource(null);
    setResult(null);
    setHasSubject(false);
    setHasCustomPick(false);
    setStatus(COPY.preparing);
    setProgress(null);
    setWorking(true);
    setPickMode(false);
    setComparingBefore(false);

    const port = shopReadyPort();
    try { flushPendingRasterCommit(); } catch { /* Checked below. */ }
    const opened = useEditorStore.getState().document;
    if (!port || !opened) {
      setWorking(false);
      setStatus(COPY.unavailable);
      return undefined;
    }
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine)) {
      setWorking(false);
      setStatus(COPY.busy);
      return undefined;
    }

    const abort = new AbortController();
    prepareAbortRef.current = abort;
    const session = createColoringPageSession();
    sessionRef.current = session;

    const slowTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) setProgress((cur) => cur ?? 0.08);
    }, PROGRESS_DELAY_MS);

    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const currentDoc = useEditorStore.getState().document;
        const renderer = port.renderer();
        if (!currentDoc || currentDoc.id !== opened.id || !renderer || renderer.isContextLost()) {
          setWorking(false);
          setStatus(COPY.unavailable);
          return;
        }

        const captureDoc = documentWithoutPriorColoringGroups(currentDoc);
        const sample = await renderer.captureCompositeSampleAsync(captureDoc, READBACK_MAX_EDGE, abort.signal);
        if (abort.signal.aborted) return;
        if (!sample || sample.width <= 0 || sample.height <= 0) {
          setWorking(false);
          setStatus(COPY.unavailable);
          return;
        }

        const pixels: PixelBuffer = {
          width: sample.width,
          height: sample.height,
          data: new Uint8Array(sample.data),
        };
        const workerCopy = new Uint8Array(pixels.data);

        await session.prepare(workerCopy, pixels.width, pixels.height, null, {
          signal: abort.signal,
          transfer: true,
        });
        if (abort.signal.aborted) return;

        setSource({ document: currentDoc, pixels });
        setGuideVersion((v) => v + 1);

        // Run bundled on-device subject + face detection (zero network downloads!) in the background
        // so outlines of things become strong and "Subject only" becomes ready seamlessly.
        // Aborted or ignored immediately if the person explicitly clicks a thing.
        const autoAbort = new AbortController();
        autoGuideAbortRef.current = autoAbort;
        void (async () => {
          try {
            const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
            if (abort.signal.aborted || autoAbort.signal.aborted || userPickedGuideRef.current) return;
            let faceGrid: FaceConfidenceGridV1 | null = null;
            const cutout = await runSubjectCutoutWorker(
              {
                width: pixels.width,
                height: pixels.height,
                rgba: new Uint8Array(pixels.data),
                documentId: currentDoc.id,
              },
              autoAbort.signal,
              (fg) => { faceGrid = fg; },
            );
            if (abort.signal.aborted || autoAbort.signal.aborted || userPickedGuideRef.current) return;

            let subjectAlpha: Uint8Array | null = null;
            if (cutout?.alpha && cutout.alpha.length === pixels.width * pixels.height) {
              subjectAlpha = cutout.alpha;
            }
            const faceBoxes = extractFaceBoxes(faceGrid);

            // Also ask the cached on-device object finder (`photoThings.ts`) ONLY if already cached on device (never downloads).
            let thingMasks: Uint8Array[] | undefined;
            try {
              const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
              const promptClient = promptSegmentationClient();
              if (!abort.signal.aborted && !autoAbort.signal.aborted && !userPickedGuideRef.current && await promptClient.isCached()) {
                const sampleKey = `coloring-${currentDoc.id}-${currentDoc.revision.toString()}`;
                const encoded = await promptClient.encode({
                  sampleKey,
                  frame: { width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data) },
                  signal: autoAbort.signal,
                });
                if (!abort.signal.aborted && !autoAbort.signal.aborted && !userPickedGuideRef.current && encoded.ok) {
                  const found = await promptClient.things({ sampleKey, words: [], signal: autoAbort.signal });
                  if (!abort.signal.aborted && !autoAbort.signal.aborted && !userPickedGuideRef.current && found.ok && found.value.things.length > 0) {
                    thingMasks = found.value.things.map((thing) => thing.alpha);
                    if (!subjectAlpha && found.value.things[0]) {
                      subjectAlpha = found.value.things[0].alpha;
                    }
                  }
                }
              }
            } catch {
              // Cached multi-object finder is strictly optional.
            }

            if (abort.signal.aborted || autoAbort.signal.aborted) return;
            if (subjectAlpha || (thingMasks && thingMasks.length > 0) || faceBoxes.length > 0) {
              const guide: ColoringPageSubjectGuide = {
                subjectAlpha,
                ...(thingMasks ? { thingMasks } : {}),
                ...(faceBoxes.length > 0 ? { faceBoxes } : {}),
                width: pixels.width,
                height: pixels.height,
              };
              baseGuideRef.current = guide;
              if (userPickedGuideRef.current) return;
              const prepared = await session.updateGuide(guide, { signal: autoAbort.signal });
              if (abort.signal.aborted || autoAbort.signal.aborted || userPickedGuideRef.current) return;
              setHasSubject(prepared.hasSubject);
              setGuideVersion((v) => v + 1);
            }
          } catch {
            // Bundled segmentation is optional; classical segmentation already renders a clean page.
          }
        })();
      } catch (error) {
        if (abort.signal.aborted || error instanceof ColoringPageCancelledError) return;
        setWorking(false);
        setStatus(COPY.unavailable);
      } finally {
        window.clearTimeout(slowTimer);
      }
    })();

    return () => {
      window.clearTimeout(slowTimer);
      clearTimers();
      abort.abort();
      autoGuideAbortRef.current?.abort();
      generateAbortRef.current?.abort();
      keepAbortRef.current?.abort();
      pickAbortRef.current?.abort();
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [document?.id, clearTimers]);

  // Plain Coloring Page geometry does not depend on A4 vs Letter; skip worker re-runs when toggling paper size there.
  const workerPaperSize: ColoringPagePaperSize = options.kind === 'paint-by-numbers' ? options.paperSize : 'a4';

  // 2. Re-generate vector coloring page whenever effective options or on-device segmentation guide updates.
  useEffect(() => {
    if (!source || !sessionRef.current || guideVersion === 0) return;
    clearTimers();
    generateAbortRef.current?.abort();

    const session = sessionRef.current;
    const abort = new AbortController();
    generateAbortRef.current = abort;
    const runOptions: ColoringPageOptions = {
      kind: options.kind,
      detail: options.detail,
      colorCount: options.colorCount,
      scope: options.scope,
      paperSize: workerPaperSize,
    };

    const discreteKey = `${options.kind}|${options.scope}|${workerPaperSize}|${guideVersion.toString()}`;
    const isDiscreteChange = !hasResultRef.current || discreteKey !== lastDiscreteKeyRef.current;
    lastDiscreteKeyRef.current = discreteKey;

    // Mark working immediately (before any debounce timer) so Keep / Save PDF can never commit a stale result.
    setWorking(true);
    setProgress(null);

    const run = () => {
      if (abort.signal.aborted) return;
      const startedAt = Date.now();
      progressTimerRef.current = window.setTimeout(() => {
        if (!abort.signal.aborted) {
          setStatus(COPY.drawing);
          setProgress((cur) => cur ?? 0.15);
        }
      }, PROGRESS_DELAY_MS);

      void session.generate(runOptions, {
        signal: abort.signal,
        onProgress: (p) => {
          if (abort.signal.aborted) return;
          if (Date.now() - startedAt >= PROGRESS_DELAY_MS) {
            setStatus(COPY.drawing);
            setProgress(p);
          }
        },
      }).then(
        (next) => {
          if (abort.signal.aborted) return;
          if (progressTimerRef.current !== null) {
            window.clearTimeout(progressTimerRef.current);
            progressTimerRef.current = null;
          }
          setResult(next);
          setWorking(false);
          setProgress(null);
          setStatus('');
        },
        (error) => {
          if (abort.signal.aborted || error instanceof ColoringPageCancelledError) return;
          if (progressTimerRef.current !== null) {
            window.clearTimeout(progressTimerRef.current);
            progressTimerRef.current = null;
          }
          setWorking(false);
          setProgress(null);
          setStatus(COPY.unavailable);
        },
      );
    };

    if (isDiscreteChange) {
      run();
    } else {
      debounceRef.current = window.setTimeout(run, SLIDER_DEBOUNCE_MS);
    }

    return () => {
      clearTimers();
      abort.abort();
    };
  }, [source, options.kind, options.detail, options.colorCount, options.scope, workerPaperSize, guideVersion, clearTimers]);

  // Thing-under-a-touch picker: clicks on the photo call the app's own on-device thing finder.
  const handlePickPoint = useCallback((nx: number, ny: number) => {
    if (!source || !sessionRef.current) return;
    userPickedGuideRef.current = true;
    autoGuideAbortRef.current?.abort();
    pickAbortRef.current?.abort();
    const abort = new AbortController();
    pickAbortRef.current = abort;
    setPickMode(false);
    setWorking(true);
    setStatus(COPY.preparing);

    void (async () => {
      try {
        const { runThingUnderClickWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
        const { pixels } = source;
        const thing = await runThingUnderClickWorker(
          nx,
          ny,
          false,
          pixels.width,
          pixels.height,
          {
            preview: async () => ({ width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) }),
            full: async () => ({ width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) }),
            refine: async () => null,
          },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        const pickedAlpha = thing?.thing ?? null;
        if (!pickedAlpha || pickedAlpha.length !== pixels.width * pixels.height) {
          setWorking(false);
          setStatus(COPY.pickThingNotFound);
          return;
        }
        const nextGuide: ColoringPageSubjectGuide = {
          subjectAlpha: pickedAlpha,
          ...(baseGuideRef.current?.faceBoxes ? { faceBoxes: baseGuideRef.current.faceBoxes } : {}),
          userPicked: true,
          width: pixels.width,
          height: pixels.height,
        };
        const prepared = await sessionRef.current!.updateGuide(nextGuide, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setHasCustomPick(true);
        setHasSubject(prepared.hasSubject);
        setOptions((cur) => ({ ...cur, scope: prepared.hasSubject ? 'subject' : cur.scope }));
        setGuideVersion((v) => v + 1);
      } catch (error) {
        if (abort.signal.aborted || error instanceof ColoringPageCancelledError) return;
        setWorking(false);
        setStatus(COPY.pickThingNotFound);
      }
    })();
  }, [source]);

  const handleSavePdf = useCallback((paper: ColoringPagePaperSize) => {
    if (!result || !source) return;
    try {
      const pdfBytes = encodeColoringPagePdf(result, paper);
      const baseName = stripExportExtension(source.document.name || 'photo');
      const kindSlug = result.kind === 'paint-by-numbers' ? 'paint-by-numbers' : 'coloring-page';
      const fileName = `${baseName}-${kindSlug}-${paper}.pdf`;
      const buffer = pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer;
      downloadBlob(new Blob([buffer], { type: 'application/pdf' }), fileName);
      shopReadyPort()?.notify(COPY.savedPdf(paper === 'a4' ? COPY.paperA4 : COPY.paperLetter), 'info');
    } catch {
      setStatus(COPY.unavailable);
    }
  }, [result, source]);

  const handleKeep = useCallback(async () => {
    if (!source || !result || keeping || working) return;
    const currentDoc = useEditorStore.getState().document;
    if (currentDoc !== source.document) {
      setStatus(COPY.changed);
      return;
    }

    const abort = new AbortController();
    keepAbortRef.current = abort;
    setKeeping(true);
    setStatus(COPY.keeping);

    try {
      const maxTextureSize = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 4096;
      const outcome = await commitColoringPageGroup(source.document, result, maxTextureSize, abort.signal);
      if (abort.signal.aborted) return;
      if (!outcome.ok) {
        setStatus(outcome.reason);
        setKeeping(false);
        return;
      }
      shopReadyPort()?.markDirty();
      shopReadyPort()?.notify(COPY.keptToast(result.kind), 'info');
      handleClose();
    } catch (error) {
      if (abort.signal.aborted || error instanceof ColoringPageCancelledError) return;
      setStatus(COPY.unavailable);
      setKeeping(false);
    } finally {
      if (keepAbortRef.current === abort) keepAbortRef.current = null;
    }
  }, [source, result, keeping, working, handleClose]);

  const handleReset = () => {
    if (keeping) return;
    pickAbortRef.current?.abort();
    const hadCustomPick = userPickedGuideRef.current || hasCustomPick;
    userPickedGuideRef.current = false;
    setHasCustomPick(false);
    setPickMode(false);
    setComparingBefore(false);
    setOptions(DEFAULT_COLORING_PAGE_OPTIONS);
    if (sessionRef.current && (hadCustomPick || baseGuideRef.current !== null)) {
      void sessionRef.current.updateGuide(baseGuideRef.current).then((p) => {
        setHasSubject(p.hasSubject);
        setGuideVersion((v) => v + 1);
      }, () => undefined);
    }
  };

  const beforePress = useBeforePress({
    showing: comparingBefore,
    onChange: (showing) => setComparingBefore(showing),
  });

  const isDefault = optionsAreDefault(options) && !hasCustomPick;
  const actualPaintColors = result?.kind === 'paint-by-numbers' ? result.palette.length : null;
  const colorCountReadout = actualPaintColors !== null && actualPaintColors !== options.colorCount
    ? `${actualPaintColors.toString()} of ${options.colorCount.toString()}`
    : options.colorCount.toString();
  const paperLabel = options.paperSize === 'a4' ? COPY.paperA4 : COPY.paperLetter;
  const isLandscape = source ? source.pixels.width > source.pixels.height : (document ? document.width > document.height : true);
  const subtitle = COPY.subtitle(paperLabel, isLandscape);
  const canKeep = Boolean(source && result && !working && !keeping);
  const statusLine = progress !== null
    ? `${status || COPY.drawing} ${Math.round(progress * 100).toString()}%`
    : status;

  return (
    <Dialog
      escapeDismissable={!pickMode}
      icon={PenTool}
      initialFocusRef={initialFocusRef}
      onOpenChange={(open) => { if (!open) handleClose(); }}
      open
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
      footer={
        <>
          <button
            aria-disabled={isDefault || keeping || undefined}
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
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`}
            data-coloring-keep=""
            type="button"
            {...busyRefusal(!canKeep, () => { void handleKeep(); })}
          >
            {COPY.keep}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_272px]" data-coloring-dialog-body="">
        {/* Left: live A4 / Letter print-page sheet preview */}
        <div className="flex h-[440px] flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup
              items={[
                { label: COPY.viewFit, value: 'fit' },
                { label: COPY.viewPrint, value: '100' },
              ]}
              label="Preview scale"
              onValueChange={(v) => setPrintZoom(v === '100')}
              value={printZoom ? '100' : 'fit'}
            />
            <div className="flex items-center gap-1.5">
              <button
                aria-disabled={!source || keeping || undefined}
                aria-pressed={pickMode}
                className={pickMode ? `${BUTTON_SECONDARY} border-accent text-primary` : BUTTON_GHOST}
                data-coloring-pick-thing=""
                onClick={() => { if (source && !keeping) { setComparingBefore(false); setPickMode((v) => !v); } }}
                type="button"
              >
                <MousePointerClick aria-hidden="true" className="h-3.5 w-3.5" />
                {pickMode ? COPY.pickThingCancel : COPY.pickThing}
              </button>
              <button
                aria-disabled={!source || keeping || undefined}
                aria-pressed={comparingBefore}
                className={
                  'focus-ring mo-press inline-flex h-7 shrink-0 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim '
                  + (comparingBefore ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')
                }
                data-coloring-before=""
                type="button"
                {...(source && !keeping ? beforePress : {})}
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                {COPY.before}
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1">
            <ColoringPagePreview
              onPickPoint={handlePickPoint}
              paperSize={options.paperSize}
              pickMode={pickMode}
              printZoom={printZoom}
              result={result}
              showBefore={comparingBefore}
              sourcePixels={source?.pixels ?? null}
            />
          </div>
        </div>

        {/* Right: calm, plain-language controls */}
        <div className="flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-4">
            {/* Kind: Coloring page vs Paint by numbers */}
            <div className="flex flex-col gap-1.5" ref={attachKindFocus}>
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.kindLabel}</span>
              <ToggleGroup
                items={[
                  { disabled: keeping, label: COPY.kindColoring, value: 'coloring' },
                  { disabled: keeping, label: COPY.kindPaintByNumbers, value: 'paint-by-numbers' },
                ]}
                label={COPY.kindLabel}
                onValueChange={(value) => setOptions((cur) => ({ ...cur, kind: value as ColoringPageKind }))}
                value={options.kind}
              />
            </div>

            {/* Detail slider: Small children <-> Grown-ups */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="text-secondary">{COPY.detailLabel}</span>
                {result ? (
                  <span className="numeric text-muted">
                    {result.quality.regionCount.toString()} {result.quality.regionCount === 1 ? 'field' : 'fields'}
                  </span>
                ) : null}
              </div>
              <Slider
                defaultValue={DEFAULT_COLORING_PAGE_OPTIONS.detail}
                disabled={keeping}
                label={COPY.detailLabel}
                max={100}
                min={0}
                onChange={(next) => setOptions((cur) => ({ ...cur, detail: Math.round(next) }))}
                step={1}
                value={options.detail}
                valueText={options.detail <= 25 ? COPY.detailKids : options.detail >= 75 ? COPY.detailAdults : `${options.detail.toString()}%`}
              />
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>{COPY.detailKids}</span>
                <span>{COPY.detailAdults}</span>
              </div>
            </div>

            {/* Colors slider (8..24) for Paint by Numbers */}
            {options.kind === 'paint-by-numbers' ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="text-secondary">{COPY.colorsLabel}</span>
                  <span className="numeric text-primary" data-coloring-color-readout="">{colorCountReadout}</span>
                </div>
                <Slider
                  defaultValue={DEFAULT_COLORING_PAGE_OPTIONS.colorCount}
                  disabled={keeping}
                  label={COPY.colorsLabel}
                  max={PAINT_COLORS_MAX}
                  min={PAINT_COLORS_MIN}
                  onChange={(next) => setOptions((cur) => ({ ...cur, colorCount: Math.round(next) }))}
                  step={1}
                  value={options.colorCount}
                  valueText={`${colorCountReadout} colors`}
                />
              </div>
            ) : null}

            {/* Area: Whole photo vs Subject only (shown whenever a subject or picked thing is ready) */}
            {hasSubject ? (
              <div className="flex flex-col gap-1.5">
                <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.areaLabel}</span>
                <ToggleGroup
                  items={[
                    { disabled: keeping, label: COPY.areaWhole, value: 'whole' },
                    { disabled: keeping, label: COPY.areaSubject, value: 'subject' },
                  ]}
                  label={COPY.areaLabel}
                  onValueChange={(value) => setOptions((cur) => ({ ...cur, scope: value as ColoringPageScope }))}
                  value={options.scope}
                />
              </div>
            ) : null}

            {/* Honest photo-quality notice + one-click Subject Alone offer */}
            {result && !result.quality.good && result.quality.message ? (
              <div
                className="flex flex-col gap-2 rounded-floating border border-hairline bg-panel-raised p-3 text-[12px] leading-4 text-primary"
                data-coloring-quality-notice=""
                role="status"
              >
                <p>{result.quality.message}</p>
                {result.quality.offerSubjectAlone && options.scope !== 'subject' ? (
                  <button
                    className={`${BUTTON_SECONDARY} self-start`}
                    data-coloring-use-subject=""
                    onClick={() => setOptions((cur) => ({ ...cur, scope: 'subject' }))}
                    type="button"
                  >
                    {COPY.useSubjectAlone}
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Status / progress line (shown after ~1s on heavy work or on error) */}
            {statusLine ? (
              <div className="flex flex-col gap-1.5 text-[12px] leading-4 text-secondary" role="status">
                <span>{statusLine}</span>
                {progress !== null ? (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-control-track">
                    <div
                      className="h-full bg-accent transition-[width] duration-150"
                      style={{ width: `${Math.max(8, Math.min(100, Math.round(progress * 100))).toString()}%` }}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Print page size & direct A4 / Letter PDF export */}
          <div className="flex flex-col gap-2.5 border-t border-hairline pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.paperLabel}</span>
              <ToggleGroup
                items={[
                  { disabled: keeping, label: COPY.paperA4, value: 'a4' },
                  { disabled: keeping, label: COPY.paperLetter, value: 'letter' },
                ]}
                label={COPY.paperLabel}
                onValueChange={(value) => setOptions((cur) => ({ ...cur, paperSize: value as ColoringPagePaperSize }))}
                value={options.paperSize}
              />
            </div>
            <button
              aria-disabled={!canKeep || undefined}
              className={`${BUTTON_SECONDARY} w-full justify-center`}
              data-coloring-save-pdf={options.paperSize}
              onClick={() => { if (canKeep) handleSavePdf(options.paperSize); }}
              type="button"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              {COPY.savePdf(paperLabel)}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function ColoringPageDialog() {
  const open = useColoringPageDialog((state) => state.open);
  return open ? <ColoringPageSheet /> : null;
}
