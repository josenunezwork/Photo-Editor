import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileImage, Plus } from 'lucide-react';

import type { PdfImage, PdfSheet } from '@/lib/export/pdf';
import { afterImagePaint } from '@/lib/image/afterImagePaint';
import { CleanPageWorkerClient, type RenderedCleanCrop } from '@/lib/pixelOps/cleanPageWorkerClient';
import type { CleanPageMode } from '@/lib/pixelOps/pageClean';
import { fullFrameCorners, type PageCorners, type PageShapeEstimate } from '@/lib/pixelOps/pageGeometry';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { closeCleanPage, useCleanPageDialog } from '@/lib/shell/cleanPageState';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_ACCEPT, preparePhotoFile } from '@/ui/dialogs/multiPhotoDocument';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { isCleanPageCommitBlocked, keepCleanedPage, readOpenDocumentPreview, readOpenDocumentRgba, savePagesAsPdf } from './cleanPageCommit';
import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';
import { CleanPageCornerStage } from './CleanPageCornerStage';
import { CleanPagePreviewPane, type ActualCropViewport } from './CleanPagePreviewPane';
import { CleanPageStrip, type CleanPageStripItem } from './CleanPageStrip';
import { thumbnailOf } from './previewStage';

const WIDTH_CLASS = 'w-[min(1040px,calc(100vw-24px))]';
const PROGRESS_DELAY_MS = 500;
const FIRST_LOOK_EDGE = 1280;

/** The paper most printers hold where this browser's language is spoken. */
const usualSheet = (): PdfSheet => /-(US|CA|MX|PH|CL|CO)$/i.test(navigator.language) ? 'letter' : 'a4';
let chosenPdfPaper: PdfSheet | null = null;

interface PageSessionEntry {
  readonly id: string;
  readonly label: string;
  readonly isOpenPhoto: boolean;
  readonly previewSrc: RgbaImage;
  readonly detectedCorners: PageCorners;
  readonly corners: PageCorners;
  readonly found: boolean;
  readonly shape: PageShapeEstimate;
  readonly mode: CleanPageMode;
  readonly previewOut: RgbaImage;
  readonly thumbUrl: string;
}

interface PreviewJob {
  readonly pageId: string;
  readonly corners: PageCorners;
  readonly mode: CleanPageMode;
}

interface CropJob extends PreviewJob {
  readonly viewport: ActualCropViewport;
}

interface BusyState {
  readonly kind: 'load' | 'add' | 'keep' | 'pdf' | null;
  readonly showProgress: boolean;
  readonly fraction: number;
  readonly step: string;
}

interface DialogBridgeState {
  readonly busy: BusyState;
  readonly ready: boolean;
  readonly subtitle: string;
  readonly isDragging: boolean;
  readonly keepLabel: string;
  readonly paper: PdfSheet;
  readonly onPaperChange: (paper: PdfSheet) => void;
  readonly onAddPage: () => void;
  readonly onSavePdf: () => void;
  readonly onCancel: () => void;
}

interface CleanPageBodyProps {
  readonly formId: string;
  readonly onStateChange: (state: DialogBridgeState) => void;
}

function CleanPageBody({ formId, onStateChange }: CleanPageBodyProps) {
  const actions = useCanvasActions();
  const [initialDocId] = useState<string | null>(() => useEditorStore.getState().document?.id ?? null);
  const loadedDocRef = useRef<EditorDocument | null>(null);
  const clientRef = useRef<CleanPageWorkerClient | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextPageNumRef = useRef(1);
  const mountedRef = useRef(true);

  const [pages, setPages] = useState<readonly PageSessionEntry[]>([]);
  const [initialPreviewSrc, setInitialPreviewSrc] = useState<RgbaImage | null>(null);
  const [activePageId, setActivePageId] = useState<string>('');
  const activePageIdRef = useRef<string>('');
  activePageIdRef.current = activePageId;

  const [paper, setPaper] = useState<PdfSheet>(() => chosenPdfPaper ?? usualSheet());
  const handlePaperChange = useCallback((next: PdfSheet) => {
    chosenPdfPaper = next;
    setPaper(next);
  }, []);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [isDraggingCorner, setIsDraggingCorner] = useState(false);
  const [actualViewport, setActualViewport] = useState<ActualCropViewport | null>(null);
  const [actualCrop, setActualCrop] = useState<RenderedCleanCrop | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyState>({
    kind: 'load',
    showProgress: false,
    fraction: 0,
    step: COPY.loadingOpen,
  });

  // Per-page preview queue so switching pages never drops another page's pending render while rapid drags still coalesce.
  const previewBusyRef = useRef(false);
  const queuedPreviewsRef = useRef(new Map<string, PreviewJob>());

  // Coalesced 100% native-resolution viewport crop queue.
  const cropBusyRef = useRef(false);
  const queuedCropRef = useRef<CropJob | null>(null);

  const clearProgressTimer = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  const startBusy = useCallback((kind: BusyState['kind'], step: string) => {
    clearProgressTimer();
    setBusy({ kind, showProgress: false, fraction: 0, step });
    progressTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setBusy((prev) => (prev.kind === kind ? { ...prev, showProgress: true } : prev));
    }, PROGRESS_DELAY_MS);
  }, [clearProgressTimer]);

  const updateBusyProgress = useCallback((fraction: number, step?: string) => {
    if (!mountedRef.current) return;
    setBusy((prev) => (prev.kind ? { ...prev, fraction, ...(step ? { step } : {}) } : prev));
  }, []);

  const stopBusy = useCallback(() => {
    clearProgressTimer();
    if (!mountedRef.current) return;
    setBusy({ kind: null, showProgress: false, fraction: 0, step: '' });
  }, [clearProgressTimer]);

  const maxEdge = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192;

  const ensureClient = useCallback((): CleanPageWorkerClient => {
    if (!clientRef.current) clientRef.current = new CleanPageWorkerClient();
    return clientRef.current;
  }, []);

  // Load the open photo into the worker on mount, storing the upgraded post-full-res document snapshot for Keep.
  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    activeAbortRef.current = controller;

    void (async () => {
      if (!initialDocId) {
        setErrorText(COPY.noPhoto);
        stopBusy();
        return;
      }
      startBusy('load', COPY.loadingOpen);
      try {
        // The window is there first, with a quick small copy of the photo while full-size pixels read in strips.
        await afterImagePaint();
        const firstLook = await readOpenDocumentPreview(initialDocId, FIRST_LOOK_EDGE, controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        if (firstLook) setInitialPreviewSrc(firstLook);
        const read = await readOpenDocumentRgba(initialDocId, controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        if (!read) {
          setErrorText(COPY.noPhoto);
          stopBusy();
          return;
        }
        loadedDocRef.current = read.document;
        const pageId = `page-${(nextPageNumRef.current++).toString()}`;
        const loaded = await ensureClient().loadRgba(
          pageId,
          read.image,
          maxEdge,
          controller.signal,
          (p) => updateBusyProgress(p.fraction, p.step),
          true,
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        const entry: PageSessionEntry = {
          id: loaded.pageId,
          label: read.document.name || COPY.openPageBadge,
          isOpenPhoto: true,
          previewSrc: loaded.previewSrc,
          detectedCorners: loaded.corners,
          corners: loaded.corners,
          found: loaded.found,
          shape: loaded.shape,
          mode: loaded.suggestedMode,
          previewOut: loaded.previewOut,
          thumbUrl: thumbnailOf(loaded.previewOut),
        };
        setInitialPreviewSrc(null);
        setPages([entry]);
        setActivePageId(entry.id);
        if (!chosenPdfPaper && (loaded.shape.matched === 'letter' || loaded.shape.matched === 'a4')) setPaper(loaded.shape.matched);
        stopBusy();
      } catch (error) {
        if (controller.signal.aborted || !mountedRef.current) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setErrorText(error instanceof Error && error.message ? error.message : COPY.noPhoto);
        stopBusy();
      }
    })();

    return () => {
      mountedRef.current = false;
      clearProgressTimer();
      controller.abort();
      activeAbortRef.current?.abort();
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, [clearProgressTimer, ensureClient, initialDocId, maxEdge, startBusy, stopBusy, updateBusyProgress]);

  const flushPreviewQueue = useCallback(() => {
    if (previewBusyRef.current || !clientRef.current) return;
    const map = queuedPreviewsRef.current;
    if (map.size === 0) return;
    const nextKey = map.has(activePageIdRef.current) ? activePageIdRef.current : map.keys().next().value;
    if (!nextKey) return;
    const job = map.get(nextKey);
    map.delete(nextKey);
    if (!job) return;

    previewBusyRef.current = true;
    setRenderingPreview(true);

    void clientRef.current
      .renderPreview(job.pageId, job.corners, job.mode, maxEdge)
      .then((rendered) => {
        if (!mountedRef.current) return;
        const thumbUrl = thumbnailOf(rendered.image);
        setPages((prev) => prev.map((entry) => (
          entry.id === rendered.pageId
            ? { ...entry, shape: rendered.shape, previewOut: rendered.image, thumbUrl }
            : entry
        )));
      }, () => undefined)
      .finally(() => {
        previewBusyRef.current = false;
        if (!mountedRef.current) return;
        if (queuedPreviewsRef.current.size > 0) {
          flushPreviewQueue();
        } else {
          setRenderingPreview(false);
        }
      });
  }, [maxEdge]);

  const schedulePreview = useCallback((job: PreviewJob) => {
    queuedPreviewsRef.current.set(job.pageId, job);
    flushPreviewQueue();
  }, [flushPreviewQueue]);

  const flushCropQueue = useCallback(() => {
    if (cropBusyRef.current || !clientRef.current) return;
    const job = queuedCropRef.current;
    if (!job) return;
    queuedCropRef.current = null;
    cropBusyRef.current = true;

    void clientRef.current
      .renderCrop(job.pageId, job.corners, job.mode, job.viewport, maxEdge)
      .then((crop) => {
        if (!mountedRef.current) return;
        if (crop.pageId === activePageIdRef.current) setActualCrop(crop);
      }, () => undefined)
      .finally(() => {
        cropBusyRef.current = false;
        if (mountedRef.current && queuedCropRef.current) flushCropQueue();
      });
  }, [maxEdge]);

  const activePage = useMemo(
    () => pages.find((entry) => entry.id === activePageId) ?? pages[0] ?? null,
    [activePageId, pages],
  );

  // Fetch a fresh 1:1 full-res viewport tile whenever 100% zoom is active and the active page or viewport changes.
  useEffect(() => {
    if (!actualViewport || !activePage || busy.kind !== null) {
      queuedCropRef.current = null;
      if (!actualViewport) setActualCrop(null);
      return;
    }
    queuedCropRef.current = {
      pageId: activePage.id,
      corners: activePage.corners,
      mode: activePage.mode,
      viewport: actualViewport,
    };
    flushCropQueue();
  }, [actualViewport, activePage, busy.kind, flushCropQueue]);

  const handleActualViewportChange = useCallback((viewport: ActualCropViewport | null) => {
    setActualViewport((prev) => {
      if (prev === null && viewport === null) return prev;
      if (
        prev
        && viewport
        && prev.x === viewport.x
        && prev.y === viewport.y
        && prev.width === viewport.width
        && prev.height === viewport.height
      ) {
        return prev;
      }
      return viewport;
    });
  }, []);

  const updateActivePage = useCallback((change: Partial<Pick<PageSessionEntry, 'corners' | 'mode'>>) => {
    if (!activePage || busy.kind !== null) return;
    setErrorText(null);
    setActualCrop(null);
    setPages((prev) => prev.map((entry) => (entry.id === activePage.id ? { ...entry, ...change } : entry)));
    schedulePreview({ pageId: activePage.id, corners: activePage.corners, mode: activePage.mode, ...change });
  }, [activePage, busy.kind, schedulePreview]);

  const handleAddFiles = useCallback(async (files: readonly File[]) => {
    if (files.length === 0 || busy.kind !== null) return;
    setErrorText(null);
    const controller = new AbortController();
    activeAbortRef.current = controller;
    startBusy('add', COPY.addingPages(1, files.length));

    try {
      const added: PageSessionEntry[] = [];
      for (let i = 0; i < files.length; i += 1) {
        if (controller.signal.aborted) return;
        updateBusyProgress(i / files.length, COPY.addingPages(i + 1, files.length));
        const rawFile = files[i]!;
        const { file: decodable } = await preparePhotoFile(rawFile, controller.signal);
        if (controller.signal.aborted) return;
        const pageId = `page-${(nextPageNumRef.current++).toString()}`;
        const loaded = await ensureClient().loadFile(
          pageId,
          decodable,
          maxEdge,
          controller.signal,
          (p) => updateBusyProgress((i + p.fraction) / files.length, COPY.addingPages(i + 1, files.length)),
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        added.push({
          id: loaded.pageId,
          label: rawFile.name.replace(/\.[a-z0-9]{2,8}$/i, '') || COPY.pageNumber(pages.length + i),
          isOpenPhoto: false,
          previewSrc: loaded.previewSrc,
          detectedCorners: loaded.corners,
          corners: loaded.corners,
          found: loaded.found,
          shape: loaded.shape,
          mode: loaded.suggestedMode,
          previewOut: loaded.previewOut,
          thumbUrl: thumbnailOf(loaded.previewOut),
        });
      }
      if (added.length > 0 && mountedRef.current) {
        setPages((prev) => [...prev, ...added]);
        setActivePageId(added[added.length - 1]!.id);
        setActualCrop(null);
      }
    } catch (error) {
      if (controller.signal.aborted || !mountedRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setErrorText(error instanceof Error && error.message ? error.message : COPY.addFailed);
    } finally {
      stopBusy();
    }
  }, [busy.kind, ensureClient, maxEdge, pages.length, startBusy, stopBusy, updateBusyProgress]);

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (picked.length > 0) void handleAddFiles(picked);
  };

  const handleTriggerAddPage = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleReorder = useCallback((fromIndex: number, toIndex: number) => {
    if (busy.kind !== null) return;
    setPages((prev) => {
      if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      if (!moved) return prev;
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  }, [busy.kind]);

  const handleRemove = useCallback((pageId: string) => {
    if (busy.kind !== null) return;
    const target = pages.find((p) => p.id === pageId);
    if (!target || target.isOpenPhoto) return;
    queuedPreviewsRef.current.delete(pageId);
    void clientRef.current?.dropPage(pageId);
    setPages((prev) => {
      const next = prev.filter((p) => p.id !== pageId);
      if (activePageId === pageId && next.length > 0) {
        setActivePageId(next[0]!.id);
        setActualCrop(null);
      }
      return next;
    });
  }, [activePageId, busy.kind, pages]);

  const handleCancel = useCallback(() => {
    activeAbortRef.current?.abort();
    clientRef.current?.dispose();
    clientRef.current = null;
    closeCleanPage();
  }, []);

  const handleKeep = useCallback(async () => {
    const loadedDoc = loadedDocRef.current;
    if (busy.kind !== null || pages.length === 0 || !loadedDoc) return;
    if (isCleanPageCommitBlocked()) {
      setErrorText(COPY.busyEdit);
      return;
    }
    const openEntry = pages.find((p) => p.isOpenPhoto) ?? activePage;
    if (!openEntry) return;

    setErrorText(null);
    const controller = new AbortController();
    activeAbortRef.current = controller;
    startBusy('keep', COPY.keepingPage);

    try {
      const rendered = await ensureClient().renderFull(
        openEntry.id,
        openEntry.corners,
        openEntry.mode,
        maxEdge,
        controller.signal,
        (p) => updateBusyProgress(p.fraction * 0.88, p.step),
      );
      if (controller.signal.aborted || !mountedRef.current) return;
      updateBusyProgress(0.94, COPY.keepingPage);
      const trouble = await keepCleanedPage(loadedDoc, rendered.image, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      if (trouble) setErrorText(trouble);
      else closeCleanPage();
    } catch (error) {
      if (controller.signal.aborted || !mountedRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setErrorText(error instanceof Error && error.message ? error.message : COPY.installFailed);
    } finally {
      stopBusy();
    }
  }, [activePage, busy.kind, ensureClient, maxEdge, pages, startBusy, stopBusy, updateBusyProgress]);

  const handleSavePdf = useCallback(async () => {
    const loadedDoc = loadedDocRef.current;
    if (busy.kind !== null || pages.length === 0 || !loadedDoc) return;
    setErrorText(null);
    const controller = new AbortController();
    activeAbortRef.current = controller;
    startBusy('pdf', COPY.buildingPdfPage(1, pages.length));

    try {
      // The worker hands each page over as a JPEG, so only one page at a time stands in memory as pixels.
      const encodedPages: PdfImage[] = [];
      for (let i = 0; i < pages.length; i += 1) {
        if (controller.signal.aborted) return;
        const page = pages[i]!;
        const pdfImage = await ensureClient().renderPdfPage(
          page.id,
          page.corners,
          page.mode,
          maxEdge,
          controller.signal,
          (p) => updateBusyProgress(((i + p.fraction) / pages.length) * 0.9, COPY.buildingPdfPage(i + 1, pages.length)),
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        encodedPages.push(pdfImage);
      }

      updateBusyProgress(0.94, COPY.writingPdf);
      await savePagesAsPdf(encodedPages, paper, loadedDoc);
      actions?.showToast(COPY.pdfSaved(pages.length), 'info');
    } catch (error) {
      if (controller.signal.aborted || !mountedRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setErrorText(error instanceof Error && error.message ? error.message : COPY.pdfFailed);
    } finally {
      stopBusy();
    }
  }, [actions, busy.kind, ensureClient, maxEdge, pages, paper, startBusy, stopBusy, updateBusyProgress]);

  // Only the page of the open photo becomes a layer; the others are there for the PDF.
  const keepLabel = pages.length > 1 ? COPY.keepPage(pages.findIndex((page) => page.isOpenPhoto)) : COPY.keep;

  const subtitle = useMemo(() => {
    if (!activePage) return '';
    const parts: string[] = [];
    if (activePage.shape.matched) parts.push(COPY.shapeName(activePage.shape.matched));
    parts.push(dimensionText(activePage.shape.width, activePage.shape.height));
    if (pages.length > 1) parts.push(COPY.pageCount(pages.length));
    return parts.join(' · ');
  }, [activePage, pages.length]);

  useEffect(() => {
    onStateChange({
      busy,
      ready: pages.length > 0 && busy.kind === null,
      subtitle,
      isDragging: isDraggingCorner,
      keepLabel,
      paper,
      onPaperChange: handlePaperChange,
      onAddPage: handleTriggerAddPage,
      onSavePdf: () => { void handleSavePdf(); },
      onCancel: handleCancel,
    });
  }, [busy, handleCancel, handlePaperChange, handleSavePdf, handleTriggerAddPage, isDraggingCorner, keepLabel, onStateChange, pages.length, paper, subtitle]);

  const stripItems: readonly CleanPageStripItem[] = useMemo(() => pages.map((p) => ({
    id: p.id,
    label: p.label,
    isOpenPhoto: p.isOpenPhoto,
    thumbUrl: p.thumbUrl,
  })), [pages]);

  const isDisabled = busy.kind !== null || !activePage;
  const showStrip = pages.length > 1;

  return (
    <form
      className="flex flex-col gap-3.5"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void handleKeep();
      }}
    >
      <div className="self-start">
        <ToggleGroup
          coarse="floor"
          items={COPY.modes.map((m) => ({ label: m.label, value: m.value, disabled: isDisabled }))}
          label={COPY.styleLabel}
          onValueChange={(value) => {
            const mode = COPY.modes.find((one) => one.value === value)?.value;
            if (mode) updateActivePage({ mode });
          }}
          value={activePage?.mode ?? 'color'}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <CleanPageCornerStage
          compact={showStrip}
          corners={activePage?.corners ?? fullFrameCorners()}
          detectedCorners={activePage?.detectedCorners ?? fullFrameCorners()}
          disabled={isDisabled}
          found={activePage?.found ?? false}
          loadingText={busy.kind === 'load' && busy.showProgress ? busy.step : ''}
          onCornersChange={(corners) => updateActivePage({ corners })}
          onDragActiveChange={setIsDraggingCorner}
          onFullFrame={() => updateActivePage({ corners: fullFrameCorners() })}
          onResetAuto={() => updateActivePage({ corners: activePage?.detectedCorners ?? fullFrameCorners() })}
          previewSrc={activePage?.previewSrc ?? initialPreviewSrc}
          showCorners={Boolean(activePage)}
        />

        <CleanPagePreviewPane
          actualCrop={actualCrop}
          compact={showStrip}
          onActualViewportChange={handleActualViewportChange}
          pageId={activePage?.id ?? ''}
          previewOut={activePage?.previewOut ?? null}
          rendering={renderingPreview}
          shape={activePage?.shape ?? null}
        />
      </div>

      {activePage && !activePage.found && activePage.corners === activePage.detectedCorners ? (
        <p className="text-[12px] leading-4 text-secondary" role="status">{COPY.noCornersFound}</p>
      ) : null}
      {errorText ? (
        <p className="text-[12px] leading-4 text-danger" role="alert">{errorText}</p>
      ) : null}

      <input
        accept={PHOTO_ACCEPT}
        aria-label={COPY.addPage}
        className="hidden"
        multiple
        onChange={handleFileInput}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      {showStrip ? (
        <CleanPageStrip
          activePageId={activePage?.id ?? ''}
          disabled={busy.kind !== null}
          onRemove={handleRemove}
          onReorder={handleReorder}
          onSelect={(id) => {
            setErrorText(null);
            setActivePageId(id);
            setActualCrop(null);
          }}
          pages={stripItems}
        />
      ) : null}
    </form>
  );
}

/** Image ▸ Repair & Detail ▸ Clean Up a Page…: straighten, whiten, collect pages into PDF, or keep as a layer. */
export function CleanPageDialog() {
  const open = useCleanPageDialog((state) => state.open);
  const formId = useId();
  const visit = useDialogVisit(open);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [footerState, setFooterState] = useState<DialogBridgeState>({
    busy: { kind: null, showProgress: false, fraction: 0, step: '' },
    ready: false,
    subtitle: '',
    isDragging: false,
    keepLabel: COPY.keep,
    paper: chosenPdfPaper ?? usualSheet(),
    onPaperChange: () => undefined,
    onAddPage: () => undefined,
    onSavePdf: () => undefined,
    onCancel: closeCleanPage,
  });

  const handleStateChange = useCallback((next: DialogBridgeState) => {
    setFooterState(next);
  }, []);

  const showProgressBar = footerState.busy.kind !== null && footerState.busy.showProgress;

  return (
    <Dialog
      escapeDismissable={!footerState.isDragging}
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
              data-clean-page-add=""
              disabled={!footerState.ready}
              onClick={footerState.onAddPage}
              type="button"
            >
              <Plus aria-hidden size={13} />
              <span>{COPY.addPage}</span>
            </button>
            <span aria-hidden className="h-4 w-px bg-hairline" />
            <ToggleGroup
              items={COPY.pdfPapers.map((p) => ({ label: p.label, value: p.value, disabled: !footerState.ready }))}
              label={COPY.pdfPaperLabel}
              onValueChange={(value) => {
                if (value === 'a4' || value === 'letter') footerState.onPaperChange(value);
              }}
              value={footerState.paper}
            />
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
              data-clean-page-save-pdf=""
              disabled={!footerState.ready}
              onClick={footerState.onSavePdf}
              type="button"
            >
              <Download aria-hidden size={13} />
              <SteadyLabel
                busy={footerState.busy.kind === 'pdf' && footerState.busy.showProgress}
                rest={COPY.savePdf}
                working={COPY.savingPdf}
              />
            </button>
          </div>

          {showProgressBar ? (
            <div className="flex min-w-[160px] items-center gap-2" data-clean-page-progress="" role="status">
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-control-track">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-[var(--motion-fast)]"
                  style={{ width: `${Math.max(8, Math.round(footerState.busy.fraction * 100))}%` }}
                />
              </div>
              <span className="truncate text-[11px] text-secondary">{footerState.busy.step}</span>
            </div>
          ) : null}

          <div className="ml-auto flex items-center gap-2">
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              data-clean-page-cancel=""
              onClick={footerState.onCancel}
              type="button"
            >
              {COPY.cancel}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-clean-page-keep=""
              disabled={!footerState.ready}
              form={formId}
              ref={keepRef}
              type="submit"
            >
              <SteadyLabel
                busy={footerState.busy.kind === 'keep' && footerState.busy.showProgress}
                rest={footerState.keepLabel}
                working={COPY.keeping}
              />
            </button>
          </div>
        </div>
      )}
      icon={FileImage}
      initialFocusRef={keepRef}
      onOpenChange={(next) => {
        if (!next) footerState.onCancel();
      }}
      open={open}
      subtitle={footerState.subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      {open ? <CleanPageBody formId={formId} key={visit} onStateChange={handleStateChange} /> : null}
    </Dialog>
  );
}
