import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, FileDown, Printer, RectangleHorizontal, RectangleVertical, RotateCcw } from 'lucide-react';

import { downloadBlob, stripExportExtension } from '@/lib/export/exportFormats';
import {
  defaultPrintOrientation, formatPhysicalSize, loadLastPrintChoice, maxMarginMm, paperMadeFor, saveLastPrintChoice, unitToMm,
  type PrintFitMode, type PrintLastUsed, type PrintOrientation, type PrintUnit,
} from '@/lib/export/printLayout';
import {
  computePrintDocumentPlan, CONTACT_SHEET_PRESETS, defaultExactPresetId, defaultFitMarginForSheet, defaultPrinterMarginMm,
  formatPrinterMargin, isPrintPaperId, isPrintSheetId, MM_PER_INCH, orderedPrintSheets, orientedPresetMm,
  PRINT_SIZE_PRESETS, printLiveDocExportSize, roundedUnitInput, sheetSizeMm, sheetUnit,
  type PrintArrangement, type PrintCopiesChoice, type PrintCropOffset, type PrintDocumentPlan, type PrintPaperStock, type PrintSheetId,
} from '@/lib/export/printPlan';
import { runPrintWorker, type PrintRenderProgress } from '@/lib/export/printRenderClient';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Select, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PRINT_COPY as COPY } from './printCopy';
import { dataUrlToBlob, loadProjectPreviewBlobs, openTabPrintEntries, projectRefsToPrintItems, resolveOpenTabPhotoBlob, resolvePrintableProjectContext, resolveProjectPhotoBlob, type OpenProjectLinkRef } from './printProjectPhotos';
import { PrintSheetPortal } from './PrintSheetPortal';
import { PrintSheetStage } from './PrintSheetStage';
import { useDialogVisit } from './useDialogVisit';

const PREVIEW_MAX_EDGE = 1200;
const PROGRESS_DELAY_MS = 1000;
/** Exact size that keeps the photo's own shape: typing one side sets the other, so nothing is cropped. */
const PHOTO_SHAPE = 'photo-shape';
type PrintSourceChoice = 'current' | 'open' | 'chosen' | 'project';
type PrintBusyKind = 'idle' | 'print' | 'pdf';

function replaceUrls(store: Set<string>, blobs: Readonly<Record<string, Blob>>): Record<string, string> {
  const next: Record<string, string> = {}, owned = new Set<string>();
  for (const [id, blob] of Object.entries(blobs)) { const u = URL.createObjectURL(blob); owned.add(u); next[id] = u; }
  for (const u of store) URL.revokeObjectURL(u);
  store.clear();
  for (const u of owned) store.add(u);
  return next;
}

function MarginRow({ defaultValue, label, max, onChange, step, value, valueLabel, valueUnit }: {
  readonly label: string; readonly value: number; readonly defaultValue: number; readonly max: number; readonly step: number;
  readonly valueLabel: string; readonly valueUnit?: string; readonly onChange: (next: number) => void;
}) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 pt-0.5">
      <span className="text-[12px] text-secondary">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <Slider defaultValue={defaultValue} label={label} max={max} min={0} onChange={onChange} step={step} value={Math.min(value, max)} valueText={valueUnit ? `${valueLabel} ${valueUnit}` : valueLabel} />
        </div>
        <span aria-hidden="true" className="numeric w-14 shrink-0 text-right text-[11px] text-primary">
          {valueLabel}{valueUnit ? <> <span className="text-muted">{valueUnit}</span></> : null}
        </span>
      </div>
    </div>
  );
}

function UnitToggle({ onChange, value }: { readonly value: PrintUnit; readonly onChange: (next: PrintUnit) => void }) {
  return <ToggleGroup items={[{ label: 'cm', value: 'cm' }, { label: 'in', value: 'in' }]} label={COPY.units} onValueChange={(v) => { if (v === 'cm' || v === 'in') onChange(v); }} value={value} />;
}

function SizePairInputs({ height, max, min, notice, onClamp, onCommitH, onCommitW, onDraftH, onDraftW, unit, width }: {
  readonly width: number; readonly height: number; readonly min: number; readonly max: number; readonly unit: PrintUnit; readonly notice: string | null;
  readonly onClamp: (text: string) => void; readonly onCommitW: (v: number) => void; readonly onCommitH: (v: number) => void;
  readonly onDraftW?: (v: number | null) => void; readonly onDraftH?: (v: number | null) => void;
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <DraftNumberInput label={COPY.width} max={max} min={min} onClamp={(t, c) => onClamp(clampNoticeText(COPY.width, t, c, unit))} onCommit={onCommitW} onDraftValue={onDraftW} step={0.1} unit={unit} value={width} />
        <DraftNumberInput label={COPY.height} max={max} min={min} onClamp={(t, c) => onClamp(clampNoticeText(COPY.height, t, c, unit))} onCommit={onCommitH} onDraftValue={onDraftH} step={0.1} unit={unit} value={height} />
      </div>
      <ClampNotice text={notice} />
    </>
  );
}

function PrintBody({ cancelPrepareRef, formId, onBusyChange, onStatusMessage, onSubtitle, openProjectLink, triggerPdfRef }: {
  readonly formId: string; readonly openProjectLink?: OpenProjectLinkRef | null;
  readonly onBusyChange: (kind: PrintBusyKind, showProgress: boolean, progress?: PrintRenderProgress | null) => void;
  readonly onStatusMessage: (text: string | null) => void; readonly onSubtitle: (text: string) => void;
  readonly cancelPrepareRef: { current: (() => void) | null }; readonly triggerPdfRef: { current: (() => void) | null };
}) {
  const actions = useCanvasActions();
  const doc = useEditorStore((s) => s.document);
  const hubOpen = useEditorStore((s) => s.hubOpen);
  const projectCtx = useMemo(() => resolvePrintableProjectContext(openProjectLink), [openProjectLink]);
  const openTabs = useMemo(() => openTabPrintEntries(), []);
  const linkedRefId = actions && doc ? (projectCtx?.openDocRefId ?? null) : null;

  const initialSource: PrintSourceChoice = !doc || hubOpen
    ? (projectCtx?.chosenRefs.length ? 'chosen' : projectCtx?.allRefs.length ? 'project' : 'current')
    : 'current';
  const [sourceChoice, setSourceChoice] = useState<PrintSourceChoice>(initialSource);

  const activePhotos = useMemo(() => {
    const withLive = (items: ReturnType<typeof projectRefsToPrintItems>) =>
      doc && linkedRefId ? items.map((i) => (i.id === linkedRefId ? { id: i.id, name: doc.name, widthPx: doc.width, heightPx: doc.height } : i)) : items;
    if (sourceChoice === 'open' && openTabs.length > 1) return openTabs.map((entry) => entry.item);
    if (sourceChoice === 'chosen' && projectCtx?.chosenRefs.length) return withLive(projectRefsToPrintItems(projectCtx.chosenRefs));
    if (sourceChoice === 'project' && projectCtx?.allRefs.length) return withLive(projectRefsToPrintItems(projectCtx.allRefs));
    if (doc) return [{ id: doc.id, name: doc.name, widthPx: doc.width, heightPx: doc.height }];
    return projectCtx?.allRefs.length ? withLive(projectRefsToPrintItems(projectCtx.allRefs)) : [{ id: 'empty', name: 'Photo', widthPx: 1, heightPx: 1 }];
  }, [doc, linkedRefId, openTabs, projectCtx, sourceChoice]);

  const primary = activePhotos[0]!, isMulti = activePhotos.length > 1;
  const photoShape = Math.max(0.05, primary.widthPx / Math.max(1, primary.heightPx));
  const [initial] = useState<PrintLastUsed>(() => {
    const last = loadLastPrintChoice(), paper = doc && initialSource === 'current' ? paperMadeFor(doc) : null;
    // Its own paper at its own size: no border that would shrink it.
    return paper ? { copies: 1, cutMarks: last.cutMarks, mode: 'fill', paper } : last;
  });
  const initialUnit: PrintUnit = initial.unit ?? sheetUnit(initial.paper);
  const initOrient = defaultPrintOrientation(primary.widthPx, primary.heightPx, initial.copies);
  const initDim = sheetSizeMm(initial.paper, initOrient);
  const initPreset = PRINT_SIZE_PRESETS.find((p) => p.id === (initial.exactPresetId ?? defaultExactPresetId(initialUnit))) ?? PRINT_SIZE_PRESETS[0]!;
  const initPresetDim = orientedPresetMm(initPreset, primary.widthPx, primary.heightPx);
  const sheets = useMemo(() => orderedPrintSheets(), []);

  const [arrangement, setArrangement] = useState<PrintArrangement>(() => (initialSource !== 'current' ? 'pack' : initial.copies !== 1 ? 'copies' : 'single'));
  const [sheet, setSheet] = useState<PrintSheetId>(initial.paper);
  const [customSheetMm, setCustomSheetMm] = useState(initDim);
  const [copies, setCopies] = useState<PrintCopiesChoice>(() => (initial.copies === 1 || (initial.copies === 'fill-sheet' && (initial.mode !== 'exact' || isMulti)) ? 4 : initial.copies));
  const [orientation, setOrientation] = useState<PrintOrientation>(initOrient);
  const [orientationPinned, setOrientationPinned] = useState(false);
  const [mode, setMode] = useState<PrintFitMode>(initial.mode);
  const [unit, setUnit] = useState<PrintUnit>(initialUnit);
  const [printerMarginMm, setPrinterMarginMm] = useState(() => defaultPrinterMarginMm(initial.paper, initialUnit));
  const [fitMarginMm, setFitMarginMm] = useState(() => initial.marginMm !== undefined ? Math.min(initial.marginMm, maxMarginMm(initDim.widthMm, initDim.heightMm)) : defaultFitMarginForSheet(initial.paper, initialUnit));
  const [exactPresetId, setExactPresetId] = useState(() => initial.exactPresetId ?? (initial.exactWidthMm !== undefined ? PHOTO_SHAPE : defaultExactPresetId(initialUnit)));
  const [exactWidthMm, setExactWidthMm] = useState(() => initial.exactWidthMm ?? initPresetDim.widthMm);
  const [exactHeightMm, setExactHeightMm] = useState(() => initial.exactHeightMm ?? (initial.exactWidthMm !== undefined ? initial.exactWidthMm / photoShape : initPresetDim.heightMm));
  const keepsShape = exactPresetId === PHOTO_SHAPE && !isMulti;
  const exactH = keepsShape ? exactWidthMm / photoShape : exactHeightMm;
  const [draftW, setDraftW] = useState<number | null>(null);
  const [draftH, setDraftH] = useState<number | null>(null);
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);
  const [customNotice, setCustomNotice] = useState<string | null>(null);
  const [contactPresetId, setContactPresetId] = useState('grid-4-5');
  const [contactShowNames, setContactShowNames] = useState(true);
  const [bleed, setBleed] = useState(false);
  const [cutMarks, setCutMarks] = useState(initial.cutMarks);
  const [paperProof, setPaperProof] = useState(false);
  const [paperStock, setPaperStock] = useState<PrintPaperStock>('matt');
  const [shadowLift, setShadowLift] = useState(false);
  const [cropOffsets, setCropOffsets] = useState<Readonly<Record<string, PrintCropOffset>>>({});
  const [pageIndex, setPageIndex] = useState(0);

  const [baseBlobs, setBaseBlobs] = useState<Readonly<Record<string, Blob>>>({});
  const [baseUrls, setBaseUrls] = useState<Readonly<Record<string, string>>>({});
  const [unavailableIds, setUnavailableIds] = useState<ReadonlySet<string>>(() => new Set());
  const [proofUrls, setProofUrls] = useState<Readonly<Record<string, string>>>({});
  const [prepared, setPrepared] = useState<{ readonly sig: string; readonly plan: PrintDocumentPlan; readonly urls: Readonly<Record<string, string>> } | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const editedRef = useRef(false), jobAbortRef = useRef<AbortController | null>(null), busyRef = useRef<PrintBusyKind>('idle');
  const resolvedRef = useRef(new Set<string>()), sharpRef = useRef(new Set<string>()), inFlightRef = useRef(new Set<string>());
  const managedUrlsRef = useRef(new Set<string>()), proofUrlsRef = useRef(new Set<string>()), sheetUrlsRef = useRef(new Set<string>());

  useEffect(() => {
    if (!editedRef.current || !isPrintPaperId(sheet)) return;
    saveLastPrintChoice({ paper: sheet, mode, copies: arrangement === 'single' ? 1 : copies, cutMarks, marginMm: fitMarginMm, exactWidthMm, exactHeightMm, exactPresetId, unit });
  }, [arrangement, copies, cutMarks, exactHeightMm, exactPresetId, exactWidthMm, fitMarginMm, mode, sheet, unit]);

  useEffect(() => {
    const managed = managedUrlsRef.current, proof = proofUrlsRef.current, sheetUrls = sheetUrlsRef.current;
    return () => {
      jobAbortRef.current?.abort();
      for (const set of [managed, proof, sheetUrls]) { for (const u of set) URL.revokeObjectURL(u); set.clear(); }
    };
  }, []);

  const resourceBridge = useEditorStore((state) => state.resourceBridge);
  const seenBridgeRef = useRef(resourceBridge !== null);
  if (resourceBridge !== null) seenBridgeRef.current = true;
  const capturedDocRef = useRef<typeof doc>(null);

  useEffect(() => {
    const nextTabUrls: Record<string, string> = {}, nextTabBlobs: Record<string, Blob> = {};
    for (const tab of openTabs) {
      if (tab.documentId === doc?.id || !tab.preview) continue;
      nextTabUrls[tab.documentId] = tab.preview;
      const blob = tab.preview.startsWith('data:') ? dataUrlToBlob(tab.preview) : null;
      if (blob) nextTabBlobs[tab.documentId] = blob;
    }
    if (Object.keys(nextTabUrls).length > 0) setBaseUrls((p) => ({ ...nextTabUrls, ...p }));
    if (Object.keys(nextTabBlobs).length > 0) setBaseBlobs((p) => ({ ...nextTabBlobs, ...p }));
    if (capturedDocRef.current !== doc) capturedDocRef.current = null;
    if (!actions || !doc || capturedDocRef.current === doc || (seenBridgeRef.current && !resourceBridge)) return undefined;
    let active = true;
    void actions.snapshotComposite({ maxEdge: PREVIEW_MAX_EDGE, scope: 'document' }).then((snap) => {
      if (!snap || !active) { if (snap?.objectUrl) URL.revokeObjectURL(snap.objectUrl); return; }
      capturedDocRef.current = doc;
      const url = snap.objectUrl ?? snap.dataUrl, blob = snap.blob ?? (snap.dataUrl ? dataUrlToBlob(snap.dataUrl) : null);
      if (snap.objectUrl) managedUrlsRef.current.add(snap.objectUrl);
      if (url) setBaseUrls((p) => ({ ...p, [doc.id]: url, ...(linkedRefId ? { [linkedRefId]: url } : {}) }));
      if (blob) setBaseBlobs((p) => ({ ...p, [doc.id]: blob, ...(linkedRefId ? { [linkedRefId]: blob } : {}) }));
    }, () => undefined);
    return () => { active = false; };
  }, [actions, doc, linkedRefId, openTabs, resourceBridge]);

  const contactGrid = CONTACT_SHEET_PRESETS.find((p) => p.id === contactPresetId) ?? CONTACT_SHEET_PRESETS[3]!;
  const effectiveArr: PrintArrangement = arrangement === 'copies' && isMulti ? 'pack' : arrangement === 'pack' && !isMulti ? 'copies' : arrangement;
  const effectiveBleed = bleed && effectiveArr !== 'contact' && mode !== 'fit';

  const plan = useMemo(() => computePrintDocumentPlan({
    photos: activePhotos, sheet, customSheetMm, orientation,
    autoSheetOrientation: (effectiveArr === 'pack' || effectiveArr === 'contact') && !orientationPinned,
    arrangement: effectiveArr, mode, printerMarginMm, fitMarginMm,
    exactWidthMm: draftW ?? (keepsShape && draftH !== null ? draftH * photoShape : exactWidthMm),
    exactHeightMm: draftH ?? (keepsShape && draftW !== null ? draftW / photoShape : exactH), copies,
    contactCols: contactGrid.cols, contactRows: contactGrid.rows, contactShowNames,
    projectTitle: sourceChoice !== 'current' && sourceChoice !== 'open' ? projectCtx?.project.name : undefined,
    bleed: effectiveBleed, cutMarks: cutMarks && effectiveArr !== 'contact',
    displayUnit: mode === 'exact' ? unit : sheetUnit(sheet, unit), cropOffsets,
  }), [activePhotos, contactGrid.cols, contactGrid.rows, contactShowNames, copies, cropOffsets, customSheetMm, cutMarks, draftH, draftW, effectiveArr, effectiveBleed, exactH, exactWidthMm, fitMarginMm, keepsShape, mode, orientation, orientationPinned, photoShape, printerMarginMm, projectCtx?.project.name, sheet, sourceChoice, unit]);

  const safePage = Math.max(0, Math.min(plan.pages.length - 1, pageIndex));
  const currentPage = plan.pages[safePage];
  const visiblePhotoKey = currentPage ? [...new Set(currentPage.cells.map((c) => c.photoId))].join('\0') : '';

  useEffect(() => {
    if (sourceChoice !== 'open' || !visiblePhotoKey || !actions) return undefined;
    const ids = visiblePhotoKey.split('\0').filter(Boolean);
    const missing = ids
      .filter((id) => id !== doc?.id && !resolvedRef.current.has(id) && !inFlightRef.current.has(id))
      .map((id) => openTabs.find((tab) => tab.documentId === id && !tab.preview))
      .filter((tab): tab is NonNullable<typeof tab> => Boolean(tab));
    if (missing.length === 0) return undefined;
    const controller = new AbortController(), inFlight = inFlightRef.current;
    for (const tab of missing) inFlight.add(tab.documentId);
    void (async () => {
      for (const tab of missing) {
        if (controller.signal.aborted) break;
        const blob = await resolveOpenTabPhotoBlob(tab.tabId, actions, { maxEdge: PREVIEW_MAX_EDGE, format: 'jpeg', quality: 0.88, signal: controller.signal }).catch(() => null);
        if (controller.signal.aborted) break;
        resolvedRef.current.add(tab.documentId);
        if (blob) {
          const url = URL.createObjectURL(blob);
          managedUrlsRef.current.add(url);
          setBaseUrls((p) => ({ ...p, [tab.documentId]: url }));
          setBaseBlobs((p) => ({ ...p, [tab.documentId]: blob }));
        } else {
          setUnavailableIds((p) => new Set([...p, tab.documentId]));
        }
      }
    })().finally(() => { for (const tab of missing) inFlight.delete(tab.documentId); });
    return () => { controller.abort(); for (const tab of missing) inFlight.delete(tab.documentId); };
  }, [actions, doc?.id, openTabs, sourceChoice, visiblePhotoKey]);

  useEffect(() => {
    if (!visiblePhotoKey || !projectCtx) return undefined;
    const controller = new AbortController(), inFlight = inFlightRef.current;
    const ids = visiblePhotoKey.split('\0').filter(Boolean);
    // A stored thumbnail is enough for a small cell; a few large prints show the photo itself.
    const sharp = ids.length <= 4, done = sharp ? sharpRef.current : resolvedRef.current;
    const needed = ids.filter((id) => id !== doc?.id && id !== linkedRefId && !done.has(id) && !inFlight.has(id))
      .map((id) => projectCtx.allRefs.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
    if (needed.length === 0) return undefined;
    for (const r of needed) inFlight.add(r.id);
    void loadProjectPreviewBlobs(needed, {
      maxEdge: sharp ? PREVIEW_MAX_EDGE : 480, sharp, signal: controller.signal,
      onBatch: (batch, from) => {
        if (controller.signal.aborted) return;
        const nextUrls: Record<string, string> = {};
        for (const [id, blob] of Object.entries(batch)) {
          const u = URL.createObjectURL(blob); managedUrlsRef.current.add(u); nextUrls[id] = u; resolvedRef.current.add(id);
          if (sharp && from === 'photo') sharpRef.current.add(id);
        }
        setBaseUrls((p) => ({ ...p, ...nextUrls })); setBaseBlobs((p) => ({ ...p, ...batch }));
      },
    }).then(({ failedIds }) => {
      if (controller.signal.aborted || failedIds.length === 0) return;
      for (const id of failedIds) { resolvedRef.current.add(id); sharpRef.current.add(id); }
      setUnavailableIds((p) => new Set([...p, ...failedIds]));
    }).finally(() => { for (const r of needed) inFlight.delete(r.id); });
    return () => { controller.abort(); for (const r of needed) inFlight.delete(r.id); };
  }, [doc?.id, linkedRefId, projectCtx, visiblePhotoKey]);

  useEffect(() => {
    if (!paperProof && !shadowLift) { replaceUrls(proofUrlsRef.current, {}); setProofUrls({}); return undefined; }
    if (!visiblePhotoKey) return undefined;
    const controller = new AbortController();
    const ids = visiblePhotoKey.split('\0');
    const items = ids.map((id) => ({ photoId: id, blob: baseBlobs[id] ?? (baseUrls[id]?.startsWith('data:') ? dataUrlToBlob(baseUrls[id]!) : null) }))
      .filter((e): e is { readonly photoId: string; readonly blob: Blob } => Boolean(e.blob));
    if (items.length === 0) return undefined;
    void runPrintWorker({ kind: 'proof-previews', items, maxEdge: ids.length > 4 ? 480 : PREVIEW_MAX_EDGE, paperProof, shadowLift, paperStock }, 'previews-ready', controller.signal)
      .then((reply) => { if (!controller.signal.aborted && reply) setProofUrls(replaceUrls(proofUrlsRef.current, reply.blobs)); })
      .catch(() => undefined);
    return () => { controller.abort(); };
  }, [baseBlobs, baseUrls, visiblePhotoKey, paperProof, paperStock, shadowLift]);

  const isSquare = sheet === 'square-15' || sheet === 'square-20' || sheet === 'square-8-in';
  useEffect(() => {
    const label = sheet === 'custom' ? formatPhysicalSize(plan.sheetWidthMm, plan.sheetHeightMm, unit) : (sheets.find((s) => s.id === sheet)?.name ?? 'Paper');
    onSubtitle(`${label}${isSquare ? '' : ` · ${plan.sheetOrientation === 'landscape' ? COPY.landscape : COPY.portrait}`}${plan.pages.length > 1 ? ` · ${plan.pages.length.toString()} sheets` : ''}`);
  }, [isSquare, onSubtitle, plan.pages.length, plan.sheetHeightMm, plan.sheetOrientation, plan.sheetWidthMm, sheet, sheets, unit]);

  const currentSig = useMemo(() => JSON.stringify([
    doc?.revision ?? 0, plan.sheetWidthMm.toFixed(2), plan.sheetHeightMm.toFixed(2), plan.bleedMm, shadowLift ? paperStock : '',
    plan.pages.flatMap((p) => p.cells.map((c) => [c.cellId, c.photoId, c.rotationDeg, c.trimRect.x.toFixed(2), c.trimRect.y.toFixed(2), c.trimRect.w.toFixed(2), c.trimRect.h.toFixed(2), c.bleedRect.w.toFixed(2), c.cropOffset.x.toFixed(3), c.cropOffset.y.toFixed(3)])),
  ]), [doc?.revision, paperStock, plan, shadowLift]);
  const printReady = prepared !== null && prepared.sig === currentSig;

  const triggerBrowserPrint = useCallback(async (urls: readonly string[], signal: AbortSignal) => {
    await Promise.all(urls.map(async (u) => { const img = new Image(); img.src = u; try { await img.decode(); } catch { /* fall through */ } }));
    if (signal.aborted) return;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (!signal.aborted) window.print();
  }, []);

  const runJob = useCallback(async (kind: 'print' | 'pdf') => {
    if (busyRef.current !== 'idle') return;
    setErrorText(null); onStatusMessage(null);
    jobAbortRef.current?.abort();
    const controller = new AbortController();
    jobAbortRef.current = controller; busyRef.current = kind;
    let timer: number | null = null, elapsed = false, latest: PrintRenderProgress | null = null;
    const stop = () => {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (jobAbortRef.current === controller) { busyRef.current = 'idle'; cancelPrepareRef.current = null; onBusyChange('idle', false, null); }
    };
    cancelPrepareRef.current = () => { controller.abort(); stop(); };
    onBusyChange(kind, false, null);
    timer = window.setTimeout(() => { elapsed = true; if (!controller.signal.aborted) onBusyChange(kind, true, latest); }, PROGRESS_DELAY_MS);
    const onProgress = (p: PrintRenderProgress) => { latest = p; if (!controller.signal.aborted && (elapsed || p.total > 1)) onBusyChange(kind, true, p); };

    try {
      if (kind === 'print' && printReady && prepared) { await triggerBrowserPrint(Object.values(prepared.urls), controller.signal); return; }
      const neededIds = [...new Set(plan.pages.flatMap((p) => p.cells.map((c) => c.photoId)))];
      const sources: { readonly photoId: string; readonly blob: Blob }[] = [];
      for (const photoId of neededIds) {
        if (controller.signal.aborted) return;
        if (doc && actions && (photoId === doc.id || (linkedRefId !== null && photoId === linkedRefId))) {
          const { width, height } = printLiveDocExportSize(doc.width, doc.height, plan.pages.flatMap((p) => p.cells).filter((c) => c.photoId === photoId));
          let captured: { readonly blob: Blob } | null = null;
          const out = await actions.exportCompositeWithMetadata({ format: 'jpeg', quality: 0.98, background: 'white', metadataPolicy: 'strip-all', resize: { mode: 'pixels', width, height }, signal: controller.signal, takeFile: (f) => { captured = f; } });
          if (controller.signal.aborted) return;
          if (!captured) throw new Error(out.reason?.trim() || COPY.prepareFailed);
          sources.push({ photoId, blob: (captured as { readonly blob: Blob }).blob });
        } else if (sourceChoice === 'open') {
          const tab = openTabs.find((entry) => entry.documentId === photoId);
          if (!tab) throw new Error(COPY.prepareFailed);
          const { width, height } = printLiveDocExportSize(tab.item.widthPx, tab.item.heightPx, plan.pages.flatMap((p) => p.cells).filter((c) => c.photoId === photoId));
          const blob = await resolveOpenTabPhotoBlob(tab.tabId, actions, { maxEdge: Math.max(width, height), format: 'jpeg', quality: 0.98, signal: controller.signal });
          if (controller.signal.aborted) return;
          if (!blob) throw new Error(`Could not read ${tab.item.name} from this tab.`);
          sources.push({ photoId, blob });
        } else {
          const ref = projectCtx?.allRefs.find((r) => r.id === photoId);
          if (!ref) throw new Error(COPY.prepareFailed);
          const blob = await resolveProjectPhotoBlob(ref, { signal: controller.signal, prompt: true });
          if (controller.signal.aborted) return;
          if (!blob) throw new Error(`Could not read ${ref.title} from this device.`);
          sources.push({ photoId, blob });
        }
      }
      if (kind === 'pdf') {
        const reply = await runPrintWorker({ kind: 'build-pdf', plan, sources, shadowLift, paperStock, jpegQuality: 0.95 }, 'pdf-ready', controller.signal, onProgress);
        if (controller.signal.aborted || !reply) return;
        const base = sanitizeFileName(stripExportExtension((sourceChoice !== 'current' && sourceChoice !== 'open' && projectCtx ? projectCtx.project.name : primary.name).trim())) || 'print';
        const fileName = `${base}${effectiveArr === 'contact' ? '-contact-sheet' : effectiveBleed ? '-print-bleed' : '-print'}.pdf`;
        downloadBlob(new Blob([new Uint8Array(reply.bytes)], { type: 'application/pdf' }), fileName);
        onStatusMessage(COPY.pdfSaved(fileName));
      } else {
        const reply = await runPrintWorker({ kind: 'build-sheets', plan, sources, shadowLift, paperStock, jpegQuality: 0.95 }, 'sheets-ready', controller.signal, onProgress);
        if (controller.signal.aborted || !reply) return;
        const nextUrls = replaceUrls(sheetUrlsRef.current, reply.cellBlobs);
        setPrepared({ sig: currentSig, plan, urls: nextUrls });
        await triggerBrowserPrint(Object.values(nextUrls), controller.signal);
      }
    } catch (err) {
      if (!controller.signal.aborted) setErrorText(err instanceof Error && err.message.trim() ? err.message.trim() : COPY.prepareFailed);
    } finally {
      stop();
    }
  }, [actions, cancelPrepareRef, currentSig, doc, effectiveArr, effectiveBleed, linkedRefId, onBusyChange, onStatusMessage, openTabs, paperStock, plan, prepared, primary.name, printReady, projectCtx, shadowLift, sourceChoice, triggerBrowserPrint]);

  useEffect(() => { triggerPdfRef.current = () => { void runJob('pdf'); }; return () => { triggerPdfRef.current = null; }; }, [runJob, triggerPdfRef]);

  const paperUnitNow = sheetUnit(sheet, unit), maxFit = maxMarginMm(plan.sheetWidthMm, plan.sheetHeightMm);
  const pmStep = paperUnitNow === 'in' ? Math.round(0.05 * MM_PER_INCH * 100) / 100 : 0.5;
  const pmMax = paperUnitNow === 'in' ? Math.round(0.6 * MM_PER_INCH * 100) / 100 : 15;
  const maxDim = unit === 'cm' ? 120 : 47.2;
  const printSizeLabel = formatPhysicalSize(plan.printWidthMm, plan.printHeightMm, mode === 'exact' ? unit : paperUnitNow);
  const summaryLine = effectiveArr === 'contact'
    ? COPY.contactSummary(activePhotos.length, contactGrid.cols, contactGrid.rows, plan.pages.length)
    : plan.totalPlacedPhotos === 1 ? COPY.singlePrint(printSizeLabel) : COPY.multiPrint(plan.totalPlacedPhotos, printSizeLabel, plan.pages.length);
  const hasCropShift = Object.values(cropOffsets).some((o) => Math.abs(o.x) > 0.005 || Math.abs(o.y) > 0.005);
  const sourceOptions = [
    ...(doc ? [{ label: COPY.thisPhoto, value: 'current' as const }] : []),
    ...(openTabs.length > 1 ? [{ label: COPY.openTabs(openTabs.length), value: 'open' as const }] : []),
    ...(projectCtx?.chosenRefs.length ? [{ label: COPY.chosenPhotos(projectCtx.chosenRefs.length), value: 'chosen' as const }] : []),
    ...(projectCtx?.allRefs.length && projectCtx.allRefs.length !== projectCtx.chosenRefs.length ? [{ label: COPY.projectPhotos(projectCtx.allRefs.length), value: 'project' as const }] : []),
  ];

  const handleSourceChange = useCallback((v: string) => {
    if (v !== 'current' && v !== 'open' && v !== 'chosen' && v !== 'project') return;
    const nextArr = v !== 'current' && v !== 'open' && arrangement === 'single' ? 'pack' : arrangement;
    const nextCopies = v !== 'current' && copies === 'fill-sheet' ? 4 : copies;
    setSourceChoice(v); setPageIndex(0);
    if (nextArr !== arrangement) setArrangement(nextArr);
    if (nextCopies !== copies) setCopies(nextCopies);
    if (!orientationPinned) {
      const nextPrimary = v === 'open' && openTabs.length > 1 ? openTabs[0]?.item
        : v === 'chosen' && projectCtx?.chosenRefs[0] ? projectRefsToPrintItems([projectCtx.chosenRefs[0]])[0]
        : v === 'project' && projectCtx?.allRefs[0] ? projectRefsToPrintItems([projectCtx.allRefs[0]])[0]
        : doc ? { widthPx: doc.width, heightPx: doc.height } : null;
      if (nextPrimary) setOrientation(defaultPrintOrientation(nextPrimary.widthPx, nextPrimary.heightPx, nextArr === 'single' ? 1 : nextCopies));
    }
  }, [arrangement, copies, doc, openTabs, orientationPinned, projectCtx]);
  const handleCropOffsetChange = useCallback((id: string, next: PrintCropOffset) => setCropOffsets((p) => ({ ...p, [id]: next })), []);

  return (
    <>
      {printReady && prepared ? <PrintSheetPortal cellImageUrls={prepared.urls} pages={prepared.plan.pages} /> : null}
      <form className="grid grid-cols-[minmax(0,1fr)_316px] gap-5" id={formId} onSubmit={(e) => { e.preventDefault(); void runJob('print'); }}>
        <div className="flex min-w-0 flex-col gap-3">
          <PrintSheetStage
            onCropOffsetChange={handleCropOffsetChange}
            onPageIndexChange={setPageIndex}
            pageIndex={safePage}
            paperProof={paperProof}
            paperStock={paperStock}
            plan={plan}
            previewUrls={paperProof || shadowLift ? { ...baseUrls, ...proofUrls } : baseUrls}
            unavailablePreviewIds={unavailableIds}
          />
          <div className="space-y-2 px-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
              <span className="numeric font-medium text-primary" data-print-size-summary="">{summaryLine}</span>
              <div className="flex items-center gap-2">
                {plan.overflowsPaper ? <span className="text-[11px] text-ask">{COPY.overflowHint}</span> : plan.reachesPrinterMargin ? <span className="text-[11px] text-secondary">{COPY.marginHint}</span> : plan.isCropped ? <span className="text-[11px] text-secondary">{COPY.dragCropHint}</span> : null}
                {hasCropShift && plan.isCropped ? (
                  <button className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-primary hover:bg-hover" onClick={() => setCropOffsets({})} type="button"><RotateCcw size={11} />{COPY.centerCrop}</button>
                ) : null}
              </div>
            </div>

            <div
              className={plan.sharpness.tier === 'too-small' ? 'rounded border-l-2 border-ask bg-control-fill px-2.5 py-1.5 text-[12px] leading-4 text-primary' : plan.sharpness.tier === 'arms-length' ? 'rounded border-l-2 border-strong bg-control-fill px-2.5 py-1.5 text-[12px] leading-4 text-primary' : 'py-1.5 text-[12px] leading-4 text-primary'}
              data-print-sharpness={plan.sharpness.tier}
              role="status"
            >
              <span className="font-medium">{plan.sharpness.headline}</span>
              <span className="numeric text-secondary">{' · '}{plan.sharpness.detail}{plan.sharpness.tier === 'too-small' && plan.sharpness.worstPhotoName ? ` (${plan.sharpness.worstPhotoName})` : ''}</span>
            </div>

            <div className="space-y-2 rounded-floating border border-hairline bg-control-fill px-3 py-2.5" data-print-paper-proof-box="">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Switch checked={paperProof} label={COPY.lookOnPaper} onChange={(e) => setPaperProof(e.target.checked)} />
                {paperProof || shadowLift ? (
                  <ToggleGroup items={[{ label: 'Glossy', value: 'glossy' }, { label: 'Matte', value: 'matt' }, { label: 'Plain', value: 'plain' }]} label={COPY.paperStock} onValueChange={(v) => { if (v === 'glossy' || v === 'matt' || v === 'plain') setPaperStock(v); }} value={paperStock} />
                ) : null}
              </div>
              {paperProof || shadowLift ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="min-w-0 flex-1 text-[11px] leading-4 text-secondary">{COPY.paperProofHint}</p>
                  <button aria-pressed={shadowLift} className={`${BUTTON_SECONDARY} aria-pressed:border-strong aria-pressed:bg-accent-surface-strong aria-pressed:text-primary`} data-print-shadow-lift="" onClick={() => setShadowLift((p) => !p)} type="button">
                    {shadowLift ? <Check aria-hidden size={13} /> : null}
                    <span>{shadowLift ? COPY.liftShadowsActive : COPY.liftShadows}</span>
                  </button>
                </div>
              ) : null}
            </div>
            {errorText ? <p className="text-[12px] leading-4 text-ask" role="alert">{errorText}</p> : null}
          </div>
        </div>

        <div className="flex max-h-[580px] min-w-0 flex-col gap-3 overflow-y-auto pr-1">
          {sourceOptions.length > 1 ? (
            <div className="flex flex-col gap-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.photos}</div>
              {sourceOptions.length > 2 ? (
                <Select label={COPY.photos} onChange={handleSourceChange} options={sourceOptions} value={sourceChoice} />
              ) : (
                <ToggleGroup coarse="floor" items={sourceOptions} label={COPY.photos} onValueChange={handleSourceChange} value={sourceChoice} />
              )}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.layout}</div>
            <ToggleGroup coarse="floor" items={[{ label: COPY.single, value: 'single' }, { label: COPY.several, value: isMulti ? 'pack' : 'copies' }, { label: COPY.contactSheet, value: 'contact' }]} label={COPY.layout} onValueChange={(v) => {
              if (v === 'single' || v === 'copies' || v === 'pack' || v === 'contact') {
                editedRef.current = true; setArrangement(v); setPageIndex(0);
                if (!orientationPinned) setOrientation(defaultPrintOrientation(primary.widthPx, primary.heightPx, v === 'single' ? 1 : copies));
              }
            }} value={effectiveArr} />
          </div>

          <div className="flex flex-col gap-2 border-t border-hairline pt-2.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.paper}</div>
            <div className="flex items-center gap-2">
              <Select className="min-w-0 flex-1" label={COPY.paper} onChange={(next) => {
                if (!isPrintSheetId(next)) return;
                editedRef.current = true;
                const prevPm = defaultPrinterMarginMm(sheet, unit), prevFit = defaultFitMarginForSheet(sheet, unit), nextUnit = sheetUnit(next, unit);
                const nextCustom = next === 'custom' && sheet !== 'custom' ? { widthMm: plan.sheetWidthMm, heightMm: plan.sheetHeightMm } : customSheetMm;
                if (next === 'custom' && sheet !== 'custom') { setCustomSheetMm(nextCustom); setCustomNotice(null); }
                setSheet(next); setUnit(nextUnit);
                const dim = sheetSizeMm(next, orientation, nextCustom);
                setPrinterMarginMm((p) => (Math.abs(p - prevPm) < 0.05 ? defaultPrinterMarginMm(next, nextUnit) : p));
                setFitMarginMm((p) => (Math.abs(p - prevFit) < 0.05 ? defaultFitMarginForSheet(next, nextUnit) : Math.min(p, maxMarginMm(dim.widthMm, dim.heightMm))));
              }} options={sheets.map((s) => ({ value: s.id, label: s.name }))} value={sheet} />
              <ToggleGroup coarse="floor" items={[
                { disabled: isSquare, disabledReason: isSquare ? COPY.squareOrientationFixed : undefined, icon: <RectangleVertical aria-hidden size={14} />, iconOnly: true, label: COPY.portrait, value: 'portrait' },
                { disabled: isSquare, disabledReason: isSquare ? COPY.squareOrientationFixed : undefined, icon: <RectangleHorizontal aria-hidden size={14} />, iconOnly: true, label: COPY.landscape, value: 'landscape' },
              ]} label={COPY.orientation} onValueChange={(v) => {
                if (v === 'portrait' || v === 'landscape') {
                  setOrientation(v); setOrientationPinned(true);
                  if (sheet === 'custom') setCustomSheetMm((p) => ((v === 'landscape') !== (p.widthMm > p.heightMm) ? { widthMm: p.heightMm, heightMm: p.widthMm } : p));
                }
              }} value={plan.sheetOrientation} />
            </div>

            {sheet === 'custom' ? (
              <div className="space-y-1.5 pt-0.5">
                <SizePairInputs
                  height={roundedUnitInput(customSheetMm.heightMm, unit)} max={maxDim} min={unit === 'cm' ? 3 : 1.2} notice={customNotice} onClamp={setCustomNotice} unit={unit} width={roundedUnitInput(customSheetMm.widthMm, unit)}
                  onCommitW={(v) => { setCustomNotice(null); const mm = Math.max(30, Math.min(1200, unitToMm(v, unit))); setCustomSheetMm((p) => ({ ...p, widthMm: mm })); setOrientation(mm > customSheetMm.heightMm ? 'landscape' : 'portrait'); setOrientationPinned(true); }}
                  onCommitH={(v) => { setCustomNotice(null); const mm = Math.max(30, Math.min(1200, unitToMm(v, unit))); setCustomSheetMm((p) => ({ ...p, heightMm: mm })); setOrientation(customSheetMm.widthMm > mm ? 'landscape' : 'portrait'); setOrientationPinned(true); }}
                />
                {mode !== 'exact' || effectiveArr === 'contact' ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] text-secondary">{COPY.units}</span>
                    <UnitToggle onChange={(next) => { editedRef.current = true; setCustomNotice(null); setUnit(next); }} value={unit} />
                  </div>
                ) : null}
              </div>
            ) : null}

            {!plan.isEdgeToEdgeBleedSheet && (mode !== 'fit' || effectiveArr === 'contact') ? (
              <MarginRow defaultValue={defaultPrinterMarginMm(sheet, unit)} label={COPY.printerMargin} max={pmMax} onChange={(v) => setPrinterMarginMm(Math.max(0, Math.round(Math.round(v / pmStep) * pmStep * 100) / 100))} step={pmStep} value={printerMarginMm} valueLabel={formatPrinterMargin(printerMarginMm, paperUnitNow, COPY.borderless)} />
            ) : null}
          </div>

          {effectiveArr !== 'contact' ? (
            <div className="flex flex-col gap-2 border-t border-hairline pt-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sizeOnPaper}</div>
              <ToggleGroup coarse="floor" items={[{ label: COPY.fill, value: 'fill' }, { label: COPY.fit, value: 'fit' }, { label: COPY.exact, value: 'exact' }]} label={COPY.sizeOnPaper} onValueChange={(v) => {
                if (v === 'fill' || v === 'fit' || v === 'exact') { editedRef.current = true; setMode(v); if (v !== 'exact' && copies === 'fill-sheet') setCopies(4); }
              }} value={mode} />

              {mode === 'fit' ? (
                <MarginRow defaultValue={defaultFitMarginForSheet(sheet, unit)} label={COPY.margin} max={maxFit} onChange={(v) => { editedRef.current = true; setFitMarginMm(Math.round(v * 2) / 2); }} step={0.5} value={fitMarginMm} valueLabel={roundedUnitInput(Math.min(fitMarginMm, maxFit), paperUnitNow).toString()} valueUnit={paperUnitNow} />
              ) : null}

              {mode === 'exact' ? (
                <div className="space-y-2 pt-0.5">
                  <div className="flex items-center gap-2">
                    <Select className="min-w-0 flex-1" label={COPY.presetSize} onChange={(id) => {
                      editedRef.current = true; setExactPresetId(id); setDraftW(null); setDraftH(null); setSizeNotice(null);
                      const p = PRINT_SIZE_PRESETS.find((x) => x.id === id);
                      if (!p) { setExactHeightMm(exactH); return; }
                      const d = orientedPresetMm(p, primary.widthPx, primary.heightPx);
                      setExactWidthMm(d.widthMm); setExactHeightMm(d.heightMm); setUnit(p.unit);
                    }} options={[...PRINT_SIZE_PRESETS.map((p) => ({ value: p.id, label: p.label })), ...(isMulti ? [] : [{ value: PHOTO_SHAPE, label: COPY.photoShape }]), { value: 'custom', label: COPY.customSize }]} value={isMulti && exactPresetId === PHOTO_SHAPE ? 'custom' : exactPresetId} />
                    <UnitToggle onChange={(next) => { editedRef.current = true; setDraftW(null); setDraftH(null); setSizeNotice(null); setUnit(next); }} value={unit} />
                  </div>
                  <SizePairInputs
                    height={roundedUnitInput(exactH, unit)} max={maxDim} min={unit === 'cm' ? 1 : 0.4} notice={sizeNotice} onClamp={setSizeNotice} unit={unit} width={roundedUnitInput(exactWidthMm, unit)}
                    onCommitW={(v) => { editedRef.current = true; if (!keepsShape) setExactPresetId('custom'); setDraftW(null); setSizeNotice(null); setExactWidthMm(Math.max(10, unitToMm(v, unit))); }}
                    onCommitH={(v) => {
                      editedRef.current = true; setDraftH(null); setSizeNotice(null);
                      const mm = Math.max(10, unitToMm(v, unit));
                      if (keepsShape) setExactWidthMm(mm * photoShape); else { setExactPresetId('custom'); setExactHeightMm(mm); }
                    }}
                    onDraftW={(v) => setDraftW(v === null ? null : Math.max(10, unitToMm(v, unit)))}
                    onDraftH={(v) => setDraftH(v === null ? null : Math.max(10, unitToMm(v, unit)))}
                  />
                  {plan.overflowsPaper ? (
                    <button className="text-left text-[11px] font-medium text-primary underline underline-offset-2 hover:text-ask" onClick={() => {
                      editedRef.current = true;
                      const p = PRINT_SIZE_PRESETS.find((x) => x.id === exactPresetId);
                      setSheet(p?.matchingSheet ?? 'custom');
                      if (!p?.matchingSheet) setCustomSheetMm({ widthMm: exactWidthMm, heightMm: exactH });
                      setOrientation(exactWidthMm >= exactH ? 'landscape' : 'portrait'); setOrientationPinned(true); setPrinterMarginMm(0);
                    }} type="button">{COPY.matchPaperToPrint}</button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {effectiveArr === 'copies' || (effectiveArr === 'pack' && mode !== 'exact') ? (
            <div className="flex flex-col gap-1.5 border-t border-hairline pt-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{isMulti ? COPY.perSheet : COPY.copies}</div>
              <ToggleGroup coarse="floor" items={[
                { label: '2', value: '2' }, { label: '4', value: '4' }, { label: '6', value: '6' }, { label: '9', value: '9' },
                ...(mode === 'exact' && !isMulti ? [{ label: COPY.fillSheet, value: 'fill-sheet' }] : []),
              ]} label={isMulti ? COPY.perSheet : COPY.copies} onValueChange={(v) => {
                editedRef.current = true;
                const next: PrintCopiesChoice | null = v === 'fill-sheet' ? 'fill-sheet' : ([2, 4, 6, 9].includes(Number(v)) ? Number(v) as PrintCopiesChoice : null);
                if (!next) return;
                setCopies(next);
                if (!orientationPinned) setOrientation(defaultPrintOrientation(primary.widthPx, primary.heightPx, next));
              }} value={copies === 'fill-sheet' && (mode !== 'exact' || isMulti) ? '4' : copies.toString()} />
            </div>
          ) : null}

          {effectiveArr === 'contact' ? (
            <div className="flex flex-col gap-2.5 border-t border-hairline pt-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.contactSheet}</div>
              <Select label={COPY.grid} onChange={(v) => { setContactPresetId(v); setPageIndex(0); }} options={CONTACT_SHEET_PRESETS.map((p) => ({ value: p.id, label: p.label }))} value={contactPresetId} />
              <Switch checked={contactShowNames} label={COPY.showNames} onChange={(e) => setContactShowNames(e.target.checked)} />
              <ToggleGroup coarse="floor" items={[{ label: COPY.fit, value: 'fit' }, { label: COPY.fill, value: 'fill' }]} label={COPY.sizeOnPaper} onValueChange={(v) => { if (v === 'fit' || v === 'fill') setMode(v); }} value={mode === 'fill' ? 'fill' : 'fit'} />
            </div>
          ) : (
            <div className="flex flex-col gap-2 border-t border-hairline pt-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.printShop}</div>
              <div>
                <Switch checked={effectiveBleed} disabled={mode === 'fit'} disabledReason={COPY.bleedUnavailable} label={COPY.bleed} onChange={(e) => { setBleed(e.target.checked); if (e.target.checked && !cutMarks) setCutMarks(true); }} />
              </div>
              {effectiveBleed ? <p className="text-[11px] leading-4 text-secondary">{COPY.bleedHint}</p> : null}
              <div>
                <Switch checked={cutMarks && plan.canShowCutMarks} disabled={!plan.canShowCutMarks} disabledReason={COPY.cutMarksNoRoom} label={COPY.cutMarks} onChange={(e) => { editedRef.current = true; setCutMarks(e.target.checked); }} />
              </div>
            </div>
          )}
        </div>
      </form>
    </>
  );
}

/** File ▸ Print…: exact sizing, draggable crop, multi-up/contact sheets, 3 mm mirrored-bleed PDFs, and paper preview. */
export function PrintDialog({ onOpenChange, open, openProjectLink }: {
  readonly onOpenChange: (open: boolean) => void; readonly open: boolean; readonly openProjectLink?: OpenProjectLinkRef | null;
}) {
  const formId = useId(), visit = useDialogVisit(open), submitRef = useRef<HTMLButtonElement>(null);
  const cancelPrepareRef = useRef<(() => void) | null>(null), triggerPdfRef = useRef<(() => void) | null>(null), busyRef = useRef(false);
  const [subtitle, setSubtitle] = useState(''), [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ readonly kind: PrintBusyKind; readonly show: boolean; readonly progress: PrintRenderProgress | null }>({ kind: 'idle', show: false, progress: null });

  const onBusyChange = useCallback((kind: PrintBusyKind, show: boolean, progress?: PrintRenderProgress | null) => {
    busyRef.current = kind !== 'idle';
    setBusy({ kind, show, progress: progress ?? null });
  }, []);

  useEffect(() => { if (!open) setStatusMessage(null); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (e.repeat || busyRef.current) return;
        const form = document.getElementById(formId);
        if (form instanceof HTMLFormElement) form.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [formId, open]);

  const isBusy = busy.kind !== 'idle';
  return (
    <Dialog
      footer={(
        <div className="flex w-full items-center gap-3">
          <p className={statusMessage ? 'mr-auto min-w-0 truncate text-[12px] font-medium text-primary' : 'mr-auto min-w-0 truncate text-[12px] text-secondary'} data-print-status={statusMessage ? '' : undefined} role={statusMessage ? 'status' : undefined} title={statusMessage ?? COPY.browserHint}>
            {statusMessage ?? COPY.browserHint}
          </p>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { if (cancelPrepareRef.current) cancelPrepareRef.current(); else onOpenChange(false); }} type="button">{COPY.cancel}</button>
          <button className={BUTTON_SECONDARY_LARGE} data-print-save-pdf="" type="button" {...busyRefusal(isBusy, () => triggerPdfRef.current?.())}>
            <FileDown aria-hidden size={14} />
            <SteadyLabel busy={busy.kind === 'pdf' && busy.show} rest={COPY.savePdf} working={busy.progress && busy.progress.total > 1 ? COPY.savingPdfProgress(busy.progress.done, busy.progress.total) : COPY.savingPdf} />
          </button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} ref={submitRef} type="submit" {...busyRefusal(isBusy)}>
            <SteadyLabel busy={busy.kind === 'print' && busy.show} rest={COPY.print} working={busy.progress && busy.progress.total > 1 ? COPY.preparingProgress(busy.progress.done, busy.progress.total) : COPY.preparing} />
          </button>
        </div>
      )}
      icon={Printer}
      initialFocusRef={submitRef}
      onOpenChange={(next) => { if (!next) cancelPrepareRef.current?.(); onOpenChange(next); }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
      tone="tool"
    >
      {open ? <PrintBody cancelPrepareRef={cancelPrepareRef} formId={formId} key={visit} onBusyChange={onBusyChange} onStatusMessage={setStatusMessage} onSubtitle={setSubtitle} openProjectLink={openProjectLink} triggerPdfRef={triggerPdfRef} /> : null}
    </Dialog>
  );
}
