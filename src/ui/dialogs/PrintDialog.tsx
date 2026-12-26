import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Printer, RectangleHorizontal, RectangleVertical } from 'lucide-react';

import { EXPORT_PAPERS, orderedExportPapers } from '@/lib/export/quickPresets';
import {
  computePrintLayout,
  defaultMarginMm,
  defaultPrintOrientation,
  formatPhysicalSize,
  loadLastPrintChoice,
  maxMarginMm,
  mmToUnit,
  paperSizeMm,
  paperUnit,
  PRINT_COPIES_OPTIONS,
  printSharpnessCopy,
  saveLastPrintChoice,
  unitToMm,
  type PrintCopies,
  type PrintFitMode,
  type PrintLayout,
  type PrintOrientation,
  type PrintPaperId,
  type PrintUnit,
} from '@/lib/export/printLayout';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Select, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PRINT_COPY as COPY } from './printCopy';
import { PrintSheetPortal } from './PrintSheetPortal';
import { useDialogVisit } from './useDialogVisit';

const WIDTH_CLASS = 'w-[min(820px,calc(100vw-24px))]';
const STAGE_W = 432;
const STAGE_H = 384;
const STAGE_PAD = 34;
const PREVIEW_MAX_EDGE = 1200;
const PROGRESS_DELAY_MS = 1000;

function roundInput(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Draws the paper sheet to scale inside the stage, with cut-off overhang gently dimmed outside each frame. */
function PrintSheetPreview({ layout, previewUrl }: { readonly layout: PrintLayout; readonly previewUrl: string | null }) {
  // Fit the paper sheet cleanly inside the stage while reserving room around it so any cut-off overhang is visible.
  const availW = STAGE_W - STAGE_PAD * 2;
  const availH = STAGE_H - STAGE_PAD * 2;
  const scale = Math.min(availW / layout.sheetWidthMm, availH / layout.sheetHeightMm);
  const sheetW = layout.sheetWidthMm * scale;
  const sheetH = layout.sheetHeightMm * scale;
  const showGhost = layout.isCropped && previewUrl !== null;

  return (
    <div
      aria-label={COPY.previewLabel}
      className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
      data-print-preview=""
      role="img"
      style={{ height: STAGE_H }}
    >
      <div className="relative" style={{ width: sheetW, height: sheetH }}>
        <div className="absolute inset-0 bg-white shadow-floating" />
        {showGhost ? layout.cells.map((cell, index) => {
          // Clip each ghost at the midpoint to any neighbouring cell so dimmed overhang never covers another photo,
          // while outer cells show their full trimmed edge past the paper boundary.
          const row = Math.floor(index / layout.cols);
          const col = index % layout.cols;
          const leftNeighbor = col > 0 ? layout.cells[row * layout.cols + (col - 1)] : undefined;
          const rightNeighbor = col < layout.cols - 1 ? layout.cells[row * layout.cols + (col + 1)] : undefined;
          const topNeighbor = row > 0 ? layout.cells[(row - 1) * layout.cols + col] : undefined;
          const bottomNeighbor = row < layout.rows - 1 ? layout.cells[(row + 1) * layout.cols + col] : undefined;

          const boundLeft = leftNeighbor ? (leftNeighbor.clipX + leftNeighbor.clipW + cell.clipX) / 2 : Math.min(cell.clipX, cell.imgX);
          const boundRight = rightNeighbor ? (cell.clipX + cell.clipW + rightNeighbor.clipX) / 2 : Math.max(cell.clipX + cell.clipW, cell.imgX + cell.imgW);
          const boundTop = topNeighbor ? (topNeighbor.clipY + topNeighbor.clipH + cell.clipY) / 2 : Math.min(cell.clipY, cell.imgY);
          const boundBottom = bottomNeighbor ? (cell.clipY + cell.clipH + bottomNeighbor.clipY) / 2 : Math.max(cell.clipY + cell.clipH, cell.imgY + cell.imgH);
          const hasVisibleOverhang = boundLeft < cell.clipX - 0.05
            || boundRight > cell.clipX + cell.clipW + 0.05
            || boundTop < cell.clipY - 0.05
            || boundBottom > cell.clipY + cell.clipH + 0.05;
          if (!hasVisibleOverhang) return null;

          return (
            <div
              aria-hidden="true"
              className="pointer-events-none select-none overflow-hidden"
              data-print-cutoff-ghost=""
              key={`ghost-${index.toString()}`}
              style={{
                position: 'absolute',
                left: boundLeft * scale,
                top: boundTop * scale,
                width: (boundRight - boundLeft) * scale,
                height: (boundBottom - boundTop) * scale,
              }}
            >
              <img
                alt=""
                className="pointer-events-none block select-none opacity-30"
                draggable={false}
                src={previewUrl}
                style={{
                  position: 'absolute',
                  left: (cell.imgX - boundLeft) * scale,
                  top: (cell.imgY - boundTop) * scale,
                  width: cell.imgW * scale,
                  height: cell.imgH * scale,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }}
              />
            </div>
          );
        }) : null}
        <div
          className="relative overflow-hidden"
          data-print-paper-preview=""
          style={{ width: sheetW, height: sheetH }}
        >
          {previewUrl ? layout.cells.map((cell, index) => (
            <div
              key={index}
              style={{
                position: 'absolute',
                left: cell.clipX * scale,
                top: cell.clipY * scale,
                width: cell.clipW * scale,
                height: cell.clipH * scale,
                overflow: 'hidden',
              }}
            >
              <img
                alt=""
                className="pointer-events-none block select-none"
                draggable={false}
                src={previewUrl}
                style={{
                  position: 'absolute',
                  left: (cell.imgX - cell.clipX) * scale,
                  top: (cell.imgY - cell.clipY) * scale,
                  width: cell.imgW * scale,
                  height: cell.imgH * scale,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }}
              />
            </div>
          )) : (
            <div className="grid h-full w-full place-items-center bg-elevated text-[11px] text-muted">
              {COPY.preparing}
            </div>
          )}
          {layout.cutMarks.length > 0 ? (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 block"
              height={sheetH}
              viewBox={`0 0 ${layout.sheetWidthMm.toFixed(4)} ${layout.sheetHeightMm.toFixed(4)}`}
              width={sheetW}
            >
              {layout.cutMarks.map((mark, index) => (
                <line
                  key={index}
                  stroke="#555555"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  x1={mark.x1}
                  x2={mark.x2}
                  y1={mark.y1}
                  y2={mark.y2}
                />
              ))}
            </svg>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface PreparedPrintImage {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly documentId: string;
}

interface PrintBodyProps {
  readonly formId: string;
  readonly onBusyChange: (busy: boolean, showProgress: boolean) => void;
  readonly onSubtitle: (text: string) => void;
  readonly cancelPrepareRef: { current: (() => void) | null };
}

function PrintBody({ cancelPrepareRef, formId, onBusyChange, onSubtitle }: PrintBodyProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const photoW = doc?.width ?? 1;
  const photoH = doc?.height ?? 1;
  const photoAspect = photoW / photoH;

  const initial = useMemo(() => loadLastPrintChoice(), []);
  const paperOptions = useMemo(
    () => orderedExportPapers().map((value) => ({ value, label: EXPORT_PAPERS[value].name })),
    [],
  );

  const [paper, setPaper] = useState<PrintPaperId>(initial.paper);
  const [copies, setCopies] = useState<PrintCopies>(initial.copies);
  const [orientation, setOrientation] = useState<PrintOrientation>(() => defaultPrintOrientation(photoW, photoH, initial.copies));
  const [orientationPinned, setOrientationPinned] = useState(false);
  const [mode, setMode] = useState<PrintFitMode>(initial.mode);
  const [unit, setUnit] = useState<PrintUnit>(() => initial.unit ?? paperUnit(initial.paper));
  const [marginMm, setMarginMm] = useState<number>(() => {
    const initialSheet = paperSizeMm(initial.paper, defaultPrintOrientation(photoW, photoH, initial.copies));
    if (initial.marginMm !== undefined) {
      return Math.min(initial.marginMm, maxMarginMm(initialSheet.widthMm, initialSheet.heightMm));
    }
    return defaultMarginMm(initial.paper);
  });
  const [exactWidthMm, setExactWidthMm] = useState<number>(() => {
    if (initial.exactWidthMm !== undefined) return initial.exactWidthMm;
    const initialSheet = paperSizeMm(initial.paper, defaultPrintOrientation(photoW, photoH, initial.copies));
    const margin = defaultMarginMm(initial.paper);
    const availW = Math.max(20, initialSheet.widthMm - margin * 2);
    const availH = Math.max(20, initialSheet.heightMm - margin * 2);
    return Math.min(availW, availH * photoAspect);
  });
  const [draftWidthMm, setDraftWidthMm] = useState<number | null>(null);
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);
  const [cutMarks, setCutMarks] = useState(initial.cutMarks);
  const hasUserEditedChoiceRef = useRef(false);

  useEffect(() => {
    if (!hasUserEditedChoiceRef.current) return;
    saveLastPrintChoice({ paper, mode, copies, cutMarks, marginMm, exactWidthMm, unit });
  }, [copies, cutMarks, exactWidthMm, marginMm, mode, paper, unit]);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<PreparedPrintImage | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const preparingRef = useRef(false);
  const preparedUrlRef = useRef<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);

  // Revoke any object URL we created when replaced or on unmount.
  useEffect(() => () => {
    abortRef.current?.abort();
    if (preparedUrlRef.current) {
      URL.revokeObjectURL(preparedUrlRef.current);
      preparedUrlRef.current = null;
    }
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
  }, []);

  // Load one fast bounded preview for the dialog stage on open.
  useEffect(() => {
    if (!actions || !doc) return undefined;
    let active = true;
    void actions.snapshotComposite({ maxEdge: PREVIEW_MAX_EDGE, scope: 'document' }).then((snapshot) => {
      if (!snapshot) return;
      if (!active) {
        if (snapshot.objectUrl) URL.revokeObjectURL(snapshot.objectUrl);
        return;
      }
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
      if (snapshot.objectUrl) previewObjectUrlRef.current = snapshot.objectUrl;
      const url = snapshot.objectUrl ?? snapshot.dataUrl;
      if (url) setPreviewUrl(url);
    }, () => undefined);
    return () => {
      active = false;
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, [actions, doc]);

  const effectiveExactWidthMm = draftWidthMm ?? exactWidthMm;

  const layout = useMemo(() => computePrintLayout({
    photoWidthPx: photoW,
    photoHeightPx: photoH,
    paper,
    orientation,
    mode,
    marginMm,
    exactWidthMm: effectiveExactWidthMm,
    copies,
    cutMarks,
  }), [copies, cutMarks, effectiveExactWidthMm, marginMm, mode, orientation, paper, photoH, photoW]);

  const sharpness = useMemo(() => printSharpnessCopy(layout.effectiveDpi), [layout.effectiveDpi]);
  const maxMargin = maxMarginMm(layout.sheetWidthMm, layout.sheetHeightMm);
  const displayUnit: PrintUnit = mode === 'exact' ? unit : paperUnit(paper);

  useEffect(() => {
    const orientLabel = orientation === 'landscape' ? COPY.landscape : COPY.portrait;
    onSubtitle(`${EXPORT_PAPERS[paper].name} · ${orientLabel}`);
  }, [onSubtitle, orientation, paper]);

  const handlePaperChange = (next: string) => {
    if (!(next in EXPORT_PAPERS)) return;
    hasUserEditedChoiceRef.current = true;
    const nextPaper = next as PrintPaperId;
    const prevDefaultMargin = defaultMarginMm(paper);
    setPaper(nextPaper);
    const nextUnit = paperUnit(nextPaper);
    setUnit(nextUnit);
    const nextSheet = paperSizeMm(nextPaper, orientation);
    setMarginMm((prev) => (
      Math.abs(prev - prevDefaultMargin) < 0.05
        ? defaultMarginMm(nextPaper)
        : Math.min(prev, maxMarginMm(nextSheet.widthMm, nextSheet.heightMm))
    ));
  };

  const handleCopiesChange = (value: string) => {
    const next = Number(value) as PrintCopies;
    if (!PRINT_COPIES_OPTIONS.includes(next)) return;
    hasUserEditedChoiceRef.current = true;
    setCopies(next);
    if (!orientationPinned) {
      setOrientation(defaultPrintOrientation(photoW, photoH, next));
    }
  };

  const handleOrientationChange = (value: string) => {
    if (value !== 'portrait' && value !== 'landscape') return;
    setOrientation(value);
    setOrientationPinned(true);
  };

  const commitWidthInUnit = (valueInUnit: number) => {
    hasUserEditedChoiceRef.current = true;
    setDraftWidthMm(null);
    setSizeNotice(null);
    setExactWidthMm(Math.max(5, unitToMm(valueInUnit, unit)));
  };

  const commitHeightInUnit = (valueInUnit: number) => {
    hasUserEditedChoiceRef.current = true;
    setDraftWidthMm(null);
    setSizeNotice(null);
    setExactWidthMm(Math.max(5, unitToMm(valueInUnit, unit) * photoAspect));
  };

  const printReadyForLayout = prepared !== null
    && doc !== null
    && prepared.documentId === doc.id
    && prepared.revision === doc.revision
    && prepared.width === layout.targetPixels.width
    && prepared.height === layout.targetPixels.height;

  const triggerBrowserPrint = useCallback(async (url: string) => {
    // Ensure the browser has decoded the exact print bitmap before opening the print dialog.
    const probe = new Image();
    probe.src = url;
    try {
      await probe.decode();
    } catch {
      // Fall back to waiting two animation frames if decode rejects.
    }
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    window.print();
  }, []);

  const handlePrint = useCallback(async () => {
    if (!doc || !actions || preparingRef.current) return;
    setErrorText(null);
    saveLastPrintChoice({ paper, mode, copies, cutMarks, marginMm, exactWidthMm, unit });

    if (printReadyForLayout && prepared) {
      await triggerBrowserPrint(prepared.url);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    preparingRef.current = true;
    let progressTimer: number | null = null;
    const stopBusy = () => {
      if (progressTimer !== null) {
        window.clearTimeout(progressTimer);
        progressTimer = null;
      }
      preparingRef.current = false;
      cancelPrepareRef.current = null;
      onBusyChange(false, false);
    };

    cancelPrepareRef.current = () => {
      controller.abort();
      stopBusy();
    };
    onBusyChange(true, false);
    progressTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) onBusyChange(true, true);
    }, PROGRESS_DELAY_MS);

    try {
      let captured: { readonly blob: Blob; readonly width: number; readonly height: number } | null = null;
      const outcome = await actions.exportCompositeWithMetadata({
        format: 'jpeg',
        quality: 0.95,
        background: 'white',
        metadataPolicy: 'strip-all',
        resize: { mode: 'pixels', width: layout.targetPixels.width, height: layout.targetPixels.height },
        ppi: Math.min(300, Math.max(1, Math.round(layout.effectiveDpi))),
        signal: controller.signal,
        takeFile: (file) => { captured = file; },
      });
      if (controller.signal.aborted) return;
      if (!captured) {
        setErrorText(outcome.reason?.trim() || COPY.prepareFailed);
        return;
      }
      const nextFile = captured as { readonly blob: Blob; readonly width: number; readonly height: number };
      const nextUrl = URL.createObjectURL(nextFile.blob);
      if (preparedUrlRef.current) URL.revokeObjectURL(preparedUrlRef.current);
      preparedUrlRef.current = nextUrl;
      setPrepared({
        url: nextUrl,
        width: nextFile.width,
        height: nextFile.height,
        revision: doc.revision,
        documentId: doc.id,
      });
      stopBusy();
      await triggerBrowserPrint(nextUrl);
    } catch (error) {
      if (!controller.signal.aborted) {
        const reason = error instanceof Error && error.message.trim() ? error.message.trim() : COPY.prepareFailed;
        setErrorText(reason);
      }
    } finally {
      stopBusy();
    }
  }, [actions, cancelPrepareRef, copies, cutMarks, doc, exactWidthMm, layout.effectiveDpi, layout.targetPixels.height, layout.targetPixels.width, marginMm, mode, onBusyChange, paper, prepared, printReadyForLayout, triggerBrowserPrint, unit]);

  const exactWDisplay = roundInput(mmToUnit(exactWidthMm, unit));
  const exactHDisplay = roundInput(mmToUnit(exactWidthMm / photoAspect, unit));
  const maxExactDisplay = unit === 'cm' ? 200 : 80;
  const minExactDisplay = unit === 'cm' ? 1 : 0.5;
  const marginDisplayVal = roundInput(mmToUnit(Math.min(marginMm, maxMargin), paperUnit(paper)));
  const marginUnit = paperUnit(paper);
  const printSizeLabel = formatPhysicalSize(layout.printWidthMm, layout.printHeightMm, displayUnit);

  const cropOrOverflowNote = layout.overflowsPaper
    ? COPY.overflowHint
    : layout.isCropped
      ? (copies > 1 ? COPY.croppedMultiHint : COPY.croppedHint)
      : null;

  return (
    <>
      {printReadyForLayout && prepared ? (
        <PrintSheetPortal
          imagePixels={{ width: prepared.width, height: prepared.height }}
          imageUrl={prepared.url}
          layout={layout}
        />
      ) : null}
      <form
        className="grid grid-cols-[minmax(0,1fr)_280px] gap-5"
        id={formId}
        onSubmit={(event) => { event.preventDefault(); void handlePrint(); }}
      >
        <div className="flex min-w-0 flex-col gap-2.5">
          <PrintSheetPreview layout={layout} previewUrl={previewUrl} />
          <div className="space-y-1.5 px-0.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[12px]">
              <span className="numeric font-medium text-primary" data-print-size-summary="">
                {copies === 1 ? COPY.singlePrint(printSizeLabel) : COPY.multiPrint(copies, printSizeLabel)}
              </span>
              {cropOrOverflowNote ? (
                <span className="text-[11px] text-secondary">{cropOrOverflowNote}</span>
              ) : null}
            </div>
            {sharpness.isSoft ? (
              <p
                className="rounded border-l-2 border-ask bg-control-fill px-2.5 py-1.5 text-[12px] leading-4 text-primary"
                data-print-sharpness="soft"
                role="status"
              >
                {sharpness.text}
              </p>
            ) : (
              <p className="numeric text-[12px] leading-4 text-secondary" data-print-sharpness="good" role="status">
                {sharpness.text}
              </p>
            )}
            {errorText ? (
              <p className="text-[12px] leading-4 text-ask" role="alert">{errorText}</p>
            ) : null}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.paper}</div>
            <div className="flex items-center gap-2">
              <Select
                className="min-w-0 flex-1"
                label={COPY.paper}
                onChange={handlePaperChange}
                options={paperOptions}
                value={paper}
              />
              <ToggleGroup
                coarse="floor"
                items={[
                  { icon: <RectangleVertical aria-hidden size={14} />, iconOnly: true, label: COPY.portrait, value: 'portrait' },
                  { icon: <RectangleHorizontal aria-hidden size={14} />, iconOnly: true, label: COPY.landscape, value: 'landscape' },
                ]}
                label={COPY.orientation}
                onValueChange={handleOrientationChange}
                value={orientation}
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sizeOnPaper}</div>
            <ToggleGroup
              coarse="floor"
              items={[
                { label: COPY.fill, value: 'fill' },
                { label: COPY.fit, value: 'fit' },
                { label: COPY.exact, value: 'exact' },
              ]}
              label={COPY.sizeOnPaper}
              onValueChange={(value) => {
                if (value === 'fill' || value === 'fit' || value === 'exact') {
                  hasUserEditedChoiceRef.current = true;
                  setMode(value);
                }
              }}
              value={mode}
            />

            {mode === 'fit' ? (
              <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-2 pt-0.5">
                <span className="text-[12px] text-secondary">{COPY.margin}</span>
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="min-w-0 flex-1">
                    <Slider
                      defaultValue={defaultMarginMm(paper)}
                      label={COPY.margin}
                      max={maxMargin}
                      min={0}
                      onChange={(next) => {
                        hasUserEditedChoiceRef.current = true;
                        setMarginMm(Math.round(next * 2) / 2);
                      }}
                      step={0.5}
                      value={Math.min(marginMm, maxMargin)}
                      valueText={`${marginDisplayVal.toString()} ${marginUnit}`}
                    />
                  </div>
                  <span aria-hidden="true" className="numeric w-12 shrink-0 text-right text-[12px] text-primary">
                    {marginDisplayVal} <span className="text-muted">{marginUnit}</span>
                  </span>
                </div>
              </div>
            ) : null}

            {mode === 'exact' ? (
              <div className="space-y-2 pt-0.5">
                <div className="grid grid-cols-2 gap-2">
                  <DraftNumberInput
                    label={COPY.width}
                    max={maxExactDisplay}
                    min={minExactDisplay}
                    onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.width, typed, committed, unit))}
                    onCommit={commitWidthInUnit}
                    onDraftValue={(val) => setDraftWidthMm(val === null ? null : Math.max(5, unitToMm(val, unit)))}
                    step={0.1}
                    unit={unit}
                    value={exactWDisplay}
                  />
                  <DraftNumberInput
                    label={COPY.height}
                    max={maxExactDisplay}
                    min={minExactDisplay}
                    onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.height, typed, committed, unit))}
                    onCommit={commitHeightInUnit}
                    onDraftValue={(val) => setDraftWidthMm(val === null ? null : Math.max(5, unitToMm(val, unit) * photoAspect))}
                    step={0.1}
                    unit={unit}
                    value={exactHDisplay}
                  />
                </div>
                <ClampNotice text={sizeNotice} />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-secondary">{COPY.units}</span>
                  <ToggleGroup
                    items={[
                      { label: 'cm', value: 'cm' },
                      { label: 'in', value: 'in' },
                    ]}
                    label={COPY.units}
                    onValueChange={(next) => {
                      if (next === 'cm' || next === 'in') {
                        hasUserEditedChoiceRef.current = true;
                        setDraftWidthMm(null);
                        setSizeNotice(null);
                        setUnit(next);
                      }
                    }}
                    value={unit}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-2.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.copies}</div>
            <ToggleGroup
              coarse="floor"
              items={PRINT_COPIES_OPTIONS.map((count) => ({ label: count.toString(), value: count.toString() }))}
              label={COPY.copies}
              onValueChange={handleCopiesChange}
              value={copies.toString()}
            />
            <div className="pt-0.5">
              <Switch
                checked={cutMarks && layout.canShowCutMarks}
                disabled={!layout.canShowCutMarks}
                disabledReason={COPY.cutMarksNoRoom}
                label={COPY.cutMarks}
                onChange={(event) => {
                  hasUserEditedChoiceRef.current = true;
                  setCutMarks(event.target.checked);
                }}
              />
            </div>
          </div>

          <p className="mt-auto text-[11px] leading-4 text-secondary">
            {COPY.browserHint}
          </p>
        </div>
      </form>
    </>
  );
}

/** File ▸ Print…: quiet scaled paper preview and millimetre-accurate browser printing, completely on-device. */
export function PrintDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelPrepareRef = useRef<(() => void) | null>(null);
  const busyRef = useRef(false);
  const [subtitle, setSubtitle] = useState('');
  const [busyState, setBusyState] = useState({ busy: false, showProgress: false });

  const handleBusyChange = useCallback((busy: boolean, showProgress: boolean) => {
    busyRef.current = busy;
    setBusyState({ busy, showProgress });
  }, []);

  // Pressing Cmd/Ctrl+P while Print is open prepares and prints the full-size sheet instead of letting the browser
  // open its print dialog on the dialog screen.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (event.repeat || busyRef.current) return;
        const form = document.getElementById(formId);
        if (form instanceof HTMLFormElement) form.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [formId, open]);

  const handleCancel = useCallback(() => {
    if (cancelPrepareRef.current) {
      cancelPrepareRef.current();
      return;
    }
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleCancel} type="button">
            {COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            form={formId}
            ref={submitRef}
            type="submit"
            {...busyRefusal(busyState.busy)}
          >
            <SteadyLabel busy={busyState.showProgress} rest={COPY.print} working={COPY.preparing} />
          </button>
        </>
      )}
      icon={Printer}
      initialFocusRef={submitRef}
      onOpenChange={(next) => {
        if (!next) cancelPrepareRef.current?.();
        onOpenChange(next);
      }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title="Print"
      tone="tool"
    >
      {open ? (
        <PrintBody
          cancelPrepareRef={cancelPrepareRef}
          formId={formId}
          key={visit}
          onBusyChange={handleBusyChange}
          onSubtitle={setSubtitle}
        />
      ) : null}
    </Dialog>
  );
}
