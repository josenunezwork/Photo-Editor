import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FileDown, Printer, RectangleHorizontal, RectangleVertical, RotateCcw } from 'lucide-react';

import { downloadBlob, stripExportExtension } from '@/lib/export/exportFormats';
import {
  defaultPrintOrientation,
  formatPhysicalSize,
  loadLastPrintChoice,
  maxMarginMm,
  saveLastPrintChoice,
  unitToMm,
  type PrintFitMode,
  type PrintOrientation,
  type PrintUnit,
} from '@/lib/export/printLayout';
import {
  computePrintDocumentPlan,
  CONTACT_SHEET_PRESETS,
  defaultExactPresetId,
  defaultFitMarginForSheet,
  defaultPrinterMarginMm,
  formatPrinterMargin,
  isPrintPaperId,
  isPrintSheetId,
  MM_PER_INCH,
  orderedPrintSheets,
  orientedPresetMm,
  PRINT_SIZE_PRESETS,
  printLiveDocExportSize,
  roundedUnitInput,
  sheetSizeMm,
  sheetUnit,
  type PrintArrangement,
  type PrintCopiesChoice,
  type PrintCropOffset,
  type PrintDocumentPlan,
  type PrintPaperStock,
  type PrintPhotoItem,
  type PrintSheetId,
} from '@/lib/export/printPlan';
import {
  buildPrintPdfInWorker,
  buildPrintSheetBlobsInWorker,
  renderPaperProofPreviewsInWorker,
  type PrintRenderProgress,
} from '@/lib/export/printRenderClient';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Select, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PRINT_COPY as COPY } from './printCopy';
import {
  dataUrlToBlob,
  projectRefsToPrintItems,
  resolvePrintableProjectContext,
  resolveProjectPhotoBlob,
  resolveProjectThumbnailBlobs,
  type OpenProjectLinkRef,
} from './printProjectPhotos';
import { PrintSheetPortal } from './PrintSheetPortal';
import { PrintSheetStage } from './PrintSheetStage';
import { useDialogVisit } from './useDialogVisit';

const WIDTH_CLASS = 'w-[min(920px,calc(100vw-24px))]';
const PREVIEW_MAX_EDGE = 1200;
const PROGRESS_DELAY_MS = 1000;

type PrintSourceChoice = 'current' | 'chosen' | 'project';
type PrintBusyKind = 'idle' | 'print' | 'pdf';

interface PreparedSheets {
  readonly signature: string;
  readonly plan: PrintDocumentPlan;
  readonly cellImageUrls: Readonly<Record<string, string>>;
}

function pdfFileNameFor(name: string, arrangement: PrintArrangement, bleed: boolean): string {
  const base = sanitizeFileName(stripExportExtension(name.trim())) || 'print';
  const suffix = arrangement === 'contact' ? '-contact-sheet' : bleed ? '-print-bleed' : '-print';
  return `${base}${suffix}.pdf`;
}

function planSignature(plan: PrintDocumentPlan, shadowLift: boolean, paperStock: PrintPaperStock, docRev: number): string {
  const cells = plan.pages.flatMap((page) => page.cells).map((cell) => [
    cell.cellId,
    cell.photoId,
    cell.rotationDeg,
    cell.trimRect.x.toFixed(2),
    cell.trimRect.y.toFixed(2),
    cell.trimRect.w.toFixed(2),
    cell.trimRect.h.toFixed(2),
    cell.bleedRect.w.toFixed(2),
    cell.cropOffset.x.toFixed(3),
    cell.cropOffset.y.toFixed(3),
  ].join(','));
  return `${docRev.toString()}|${plan.sheetWidthMm.toFixed(2)}_${plan.sheetHeightMm.toFixed(2)}|${plan.bleedMm}|${shadowLift ? paperStock : 'off'}|${cells.join(';')}`;
}

interface PrintBodyProps {
  readonly formId: string;
  readonly openProjectLink?: OpenProjectLinkRef | null;
  readonly onBusyChange: (kind: PrintBusyKind, showProgress: boolean, progress?: PrintRenderProgress | null) => void;
  readonly onSubtitle: (text: string) => void;
  readonly cancelPrepareRef: { current: (() => void) | null };
  readonly triggerPdfRef: { current: (() => void) | null };
}

function PrintBody({ cancelPrepareRef, formId, onBusyChange, onSubtitle, openProjectLink, triggerPdfRef }: PrintBodyProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const projectCtx = useMemo(() => resolvePrintableProjectContext(openProjectLink), [openProjectLink]);
  const linkedRefId = actions && doc ? (projectCtx?.openDocRefId ?? null) : null;

  const initialSource: PrintSourceChoice = useMemo(() => {
    if (!doc || hubOpen) {
      if (projectCtx && projectCtx.chosenRefs.length > 0) return 'chosen';
      if (projectCtx && projectCtx.allRefs.length > 0) return 'project';
    }
    return 'current';
  }, [doc, hubOpen, projectCtx]);

  const [sourceChoice, setSourceChoice] = useState<PrintSourceChoice>(initialSource);

  const activePhotos: readonly PrintPhotoItem[] = useMemo(() => {
    const withLiveOpenDoc = (items: readonly PrintPhotoItem[]): readonly PrintPhotoItem[] => {
      if (!doc || !linkedRefId) return items;
      return items.map((item) => (
        item.id === linkedRefId
          ? { id: item.id, name: doc.name, widthPx: doc.width, heightPx: doc.height }
          : item
      ));
    };
    if (sourceChoice === 'chosen' && projectCtx && projectCtx.chosenRefs.length > 0) {
      return withLiveOpenDoc(projectRefsToPrintItems(projectCtx.chosenRefs));
    }
    if (sourceChoice === 'project' && projectCtx && projectCtx.allRefs.length > 0) {
      return withLiveOpenDoc(projectRefsToPrintItems(projectCtx.allRefs));
    }
    if (doc) {
      return [{ id: doc.id, name: doc.name, widthPx: doc.width, heightPx: doc.height }];
    }
    if (projectCtx && projectCtx.allRefs.length > 0) {
      return withLiveOpenDoc(projectRefsToPrintItems(projectCtx.allRefs));
    }
    return [{ id: 'empty', name: 'Photo', widthPx: 1, heightPx: 1 }];
  }, [doc, linkedRefId, projectCtx, sourceChoice]);

  const primaryPhoto = activePhotos[0]!;
  const photoAspect = Math.max(0.05, primaryPhoto.widthPx / Math.max(1, primaryPhoto.heightPx));
  const isMultiPhoto = activePhotos.length > 1;

  const initial = useMemo(() => loadLastPrintChoice(), []);
  const initialUnit: PrintUnit = initial.unit ?? sheetUnit(initial.paper);
  const initialOrientation = defaultPrintOrientation(primaryPhoto.widthPx, primaryPhoto.heightPx, initial.copies);
  const initialSheetDim = sheetSizeMm(initial.paper, initialOrientation);
  const sheetDescriptors = useMemo(() => orderedPrintSheets(), []);
  const paperOptions = useMemo(
    () => sheetDescriptors.map((sheet) => ({ value: sheet.id, label: sheet.name })),
    [sheetDescriptors],
  );
  const sizePresetOptions = useMemo(() => [
    ...PRINT_SIZE_PRESETS.map((preset) => ({ value: preset.id, label: preset.label })),
    { value: 'custom', label: COPY.customSize },
  ], []);
  const contactPresetOptions = useMemo(
    () => CONTACT_SHEET_PRESETS.map((preset) => ({ value: preset.id, label: preset.label })),
    [],
  );

  const [arrangement, setArrangement] = useState<PrintArrangement>(() => {
    if (initialSource !== 'current') return 'pack';
    return initial.copies !== 1 ? 'copies' : 'single';
  });
  const [sheet, setSheet] = useState<PrintSheetId>(initial.paper);
  const [customSheetMm, setCustomSheetMm] = useState<{ readonly widthMm: number; readonly heightMm: number }>(() => initialSheetDim);
  const [copies, setCopies] = useState<PrintCopiesChoice>(() => {
    if (initial.copies === 1) return 4;
    if (initial.copies === 'fill-sheet' && (initial.mode !== 'exact' || isMultiPhoto)) return 4;
    return initial.copies;
  });
  const [orientation, setOrientation] = useState<PrintOrientation>(() => initialOrientation);
  const [orientationPinned, setOrientationPinned] = useState(false);
  const [mode, setMode] = useState<PrintFitMode>(initial.mode);
  const [unit, setUnit] = useState<PrintUnit>(() => initialUnit);
  const [printerMarginMm, setPrinterMarginMm] = useState<number>(() => defaultPrinterMarginMm(initial.paper, initialUnit));
  const [fitMarginMm, setFitMarginMm] = useState<number>(() => {
    if (initial.marginMm !== undefined) {
      return Math.min(initial.marginMm, maxMarginMm(initialSheetDim.widthMm, initialSheetDim.heightMm));
    }
    return defaultFitMarginForSheet(initial.paper, initialUnit);
  });
  const [exactPresetId, setExactPresetId] = useState<string>(() => {
    if (initial.exactPresetId) return initial.exactPresetId;
    if (initial.exactWidthMm !== undefined) return 'custom';
    return defaultExactPresetId(initialUnit);
  });
  const [exactWidthMm, setExactWidthMm] = useState<number>(() => {
    if (initial.exactWidthMm !== undefined) return initial.exactWidthMm;
    const presetId = initial.exactPresetId ?? defaultExactPresetId(initialUnit);
    const preset = PRINT_SIZE_PRESETS.find((p) => p.id === presetId) ?? PRINT_SIZE_PRESETS[0]!;
    return orientedPresetMm(preset, primaryPhoto.widthPx, primaryPhoto.heightPx).widthMm;
  });
  const [exactHeightMm, setExactHeightMm] = useState<number>(() => {
    if (initial.exactHeightMm !== undefined) return initial.exactHeightMm;
    if (initial.exactWidthMm !== undefined) return initial.exactWidthMm / photoAspect;
    const presetId = initial.exactPresetId ?? defaultExactPresetId(initialUnit);
    const preset = PRINT_SIZE_PRESETS.find((p) => p.id === presetId) ?? PRINT_SIZE_PRESETS[0]!;
    return orientedPresetMm(preset, primaryPhoto.widthPx, primaryPhoto.heightPx).heightMm;
  });
  const [draftWidthMm, setDraftWidthMm] = useState<number | null>(null);
  const [draftHeightMm, setDraftHeightMm] = useState<number | null>(null);
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);
  const [customSheetNotice, setCustomSheetNotice] = useState<string | null>(null);

  const [contactPresetId, setContactPresetId] = useState<string>('grid-4-5');
  const [contactShowNames, setContactShowNames] = useState<boolean>(true);
  const [bleed, setBleed] = useState<boolean>(false);
  const [cutMarks, setCutMarks] = useState<boolean>(initial.cutMarks);

  const [paperProof, setPaperProof] = useState<boolean>(false);
  const [paperStock, setPaperStock] = useState<PrintPaperStock>('matt');
  const [shadowLift, setShadowLift] = useState<boolean>(false);

  const [cropOffsets, setCropOffsets] = useState<Readonly<Record<string, PrintCropOffset>>>({});
  const [pageIndex, setPageIndex] = useState<number>(0);

  const hasUserEditedChoiceRef = useRef(false);

  // Persist compatible last-used fields to existing localStorage key without disturbing existing schema.
  useEffect(() => {
    if (!hasUserEditedChoiceRef.current || !isPrintPaperId(sheet)) return;
    const savedCopies: PrintCopiesChoice = arrangement === 'single' ? 1 : copies;
    saveLastPrintChoice({
      paper: sheet,
      mode,
      copies: savedCopies,
      cutMarks,
      marginMm: fitMarginMm,
      exactWidthMm,
      exactHeightMm,
      exactPresetId,
      unit,
    });
  }, [arrangement, copies, cutMarks, exactHeightMm, exactPresetId, exactWidthMm, fitMarginMm, mode, sheet, unit]);

  // Preview URLs (base unproofed URLs and paper-proofed / shadow-lifted URLs).
  const [basePreviewBlobs, setBasePreviewBlobs] = useState<Readonly<Record<string, Blob>>>({});
  const [basePreviewUrls, setBasePreviewUrls] = useState<Readonly<Record<string, string>>>({});
  const [unavailablePreviewIds, setUnavailablePreviewIds] = useState<ReadonlySet<string>>(() => new Set());
  const [proofedPreviewUrls, setProofedPreviewUrls] = useState<Readonly<Record<string, string>>>({});
  const [preparedSheets, setPreparedSheets] = useState<PreparedSheets | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const jobAbortRef = useRef<AbortController | null>(null);
  const unmountAbortRef = useRef<AbortController | null>(null);
  const busyKindRef = useRef<PrintBusyKind>('idle');
  const resolvedProjectPreviewIdsRef = useRef<Set<string>>(new Set());
  const inFlightPreviewIdsRef = useRef<Set<string>>(new Set());
  const managedUrlsRef = useRef<Set<string>>(new Set());
  const proofUrlsRef = useRef<Set<string>>(new Set());
  const sheetUrlsRef = useRef<Set<string>>(new Set());

  const revokeUrlSet = (set: Set<string>) => {
    for (const url of set) URL.revokeObjectURL(url);
    set.clear();
  };

  useEffect(() => {
    const controller = new AbortController();
    unmountAbortRef.current = controller;
    const managedUrls = managedUrlsRef.current;
    return () => {
      controller.abort();
      jobAbortRef.current?.abort();
      revokeUrlSet(managedUrls);
      revokeUrlSet(proofUrlsRef.current);
      revokeUrlSet(sheetUrlsRef.current);
    };
  }, []);

  // Load bounded preview of the open document once on mount / doc change.
  useEffect(() => {
    if (!actions || !doc) return undefined;
    let active = true;
    void actions.snapshotComposite({ maxEdge: PREVIEW_MAX_EDGE, scope: 'document' }).then(async (snapshot) => {
      if (!snapshot || !active) {
        if (snapshot?.objectUrl) URL.revokeObjectURL(snapshot.objectUrl);
        return;
      }
      let blob: Blob | null = snapshot.blob ?? null;
      const url = snapshot.objectUrl ?? snapshot.dataUrl;
      if (snapshot.objectUrl) managedUrlsRef.current.add(snapshot.objectUrl);
      if (!blob && snapshot.dataUrl) {
        blob = dataUrlToBlob(snapshot.dataUrl);
      }
      if (!active) return;
      if (url) {
        setBasePreviewUrls((prev) => ({
          ...prev,
          [doc.id]: url,
          ...(linkedRefId ? { [linkedRefId]: url } : {}),
        }));
      }
      if (blob) {
        setBasePreviewBlobs((prev) => ({
          ...prev,
          [doc.id]: blob!,
          ...(linkedRefId ? { [linkedRefId]: blob! } : {}),
        }));
      }
    }, () => undefined);
    return () => { active = false; };
  }, [actions, doc, linkedRefId]);

  const contactGrid = useMemo(
    () => CONTACT_SHEET_PRESETS.find((p) => p.id === contactPresetId) ?? CONTACT_SHEET_PRESETS[3]!,
    [contactPresetId],
  );

  const effectiveArrangement: PrintArrangement = arrangement === 'copies' && isMultiPhoto
    ? 'pack'
    : arrangement === 'pack' && !isMultiPhoto
      ? 'copies'
      : arrangement;
  const effectiveBleed = bleed && effectiveArrangement !== 'contact' && mode !== 'fit';

  const plan = useMemo(() => computePrintDocumentPlan({
    photos: activePhotos,
    sheet,
    customSheetMm,
    orientation,
    autoSheetOrientation: (effectiveArrangement === 'pack' || effectiveArrangement === 'contact') && !orientationPinned,
    arrangement: effectiveArrangement,
    mode,
    printerMarginMm,
    fitMarginMm,
    exactWidthMm: draftWidthMm ?? exactWidthMm,
    exactHeightMm: draftHeightMm ?? exactHeightMm,
    copies,
    contactCols: contactGrid.cols,
    contactRows: contactGrid.rows,
    contactShowNames,
    projectTitle: sourceChoice !== 'current' ? projectCtx?.project.name : undefined,
    bleed: effectiveBleed,
    cutMarks,
    displayUnit: mode === 'exact' ? unit : sheetUnit(sheet, unit),
    cropOffsets,
  }), [
    activePhotos,
    contactGrid.cols,
    contactGrid.rows,
    contactShowNames,
    copies,
    cropOffsets,
    customSheetMm,
    cutMarks,
    draftHeightMm,
    draftWidthMm,
    effectiveArrangement,
    effectiveBleed,
    exactHeightMm,
    exactWidthMm,
    fitMarginMm,
    mode,
    orientation,
    orientationPinned,
    printerMarginMm,
    projectCtx?.project.name,
    sheet,
    sourceChoice,
    unit,
  ]);

  const safePageIndex = Math.max(0, Math.min(plan.pages.length - 1, pageIndex));
  const currentPage = plan.pages[safePageIndex];
  const visibleProjectPhotoKey = useMemo(() => {
    if (!currentPage) return '';
    return [...new Set(currentPage.cells.map((c) => c.photoId))].join('\0');
  }, [currentPage]);

  // Resolve previews for project photos on the current sheet: stored IndexedDB / inline thumbnails
  // first (in one batched transaction), falling back off-thread to bounded photo decodes when null.
  useEffect(() => {
    if (!visibleProjectPhotoKey || !projectCtx) return;
    const signal = unmountAbortRef.current?.signal;
    if (!signal || signal.aborted) return;
    const visibleIds = visibleProjectPhotoKey.split('\0').filter(Boolean);
    const neededRefs = visibleIds
      .filter((id) => (
        id !== doc?.id
        && id !== linkedRefId
        && !resolvedProjectPreviewIdsRef.current.has(id)
        && !inFlightPreviewIdsRef.current.has(id)
      ))
      .map((id) => projectCtx.allRefs.find((r) => r.id === id))
      .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref));
    if (neededRefs.length === 0) return;

    for (const ref of neededRefs) inFlightPreviewIdsRef.current.add(ref.id);

    void (async () => {
      try {
        const nextUrls: Record<string, string> = {};
        const nextBlobs: Record<string, Blob> = {};
        const thumbBlobs = await resolveProjectThumbnailBlobs(neededRefs);
        if (signal.aborted) return;

        const missingThumbRefs: typeof neededRefs = [];
        for (const ref of neededRefs) {
          const blob = thumbBlobs[ref.id];
          if (blob) {
            const url = URL.createObjectURL(blob);
            managedUrlsRef.current.add(url);
            nextUrls[ref.id] = url;
            nextBlobs[ref.id] = blob;
            resolvedProjectPreviewIdsRef.current.add(ref.id);
          } else {
            missingThumbRefs.push(ref);
          }
        }

        if (Object.keys(nextUrls).length > 0) {
          setBasePreviewUrls((prev) => ({ ...prev, ...nextUrls }));
          setBasePreviewBlobs((prev) => ({ ...prev, ...nextBlobs }));
        }

        if (missingThumbRefs.length === 0) return;

        const loadedItems: { readonly photoId: string; readonly blob: Blob }[] = [];
        const failedIds: string[] = [];
        for (const ref of missingThumbRefs) {
          if (signal.aborted) return;
          const blob = await resolveProjectPhotoBlob(ref, { signal, prompt: false }).catch(() => null);
          if (signal.aborted) return;
          if (blob) {
            loadedItems.push({ photoId: ref.id, blob });
          } else {
            failedIds.push(ref.id);
          }
        }
        if (signal.aborted) return;

        if (loadedItems.length > 0) {
          const resized = await renderPaperProofPreviewsInWorker({
            items: loadedItems,
            maxEdge: visibleIds.length > 4 ? 480 : PREVIEW_MAX_EDGE,
            paperProof: false,
            shadowLift: false,
            paperStock: 'matt',
            signal,
          }).catch(() => null);
          if (signal.aborted) return;
          if (resized) {
            const fallbackUrls: Record<string, string> = {};
            const fallbackBlobs: Record<string, Blob> = {};
            for (const [photoId, blob] of Object.entries(resized)) {
              const url = URL.createObjectURL(blob);
              managedUrlsRef.current.add(url);
              fallbackUrls[photoId] = url;
              fallbackBlobs[photoId] = blob;
              resolvedProjectPreviewIdsRef.current.add(photoId);
            }
            if (Object.keys(fallbackUrls).length > 0) {
              setBasePreviewUrls((prev) => ({ ...prev, ...fallbackUrls }));
              setBasePreviewBlobs((prev) => ({ ...prev, ...fallbackBlobs }));
            }
          } else {
            for (const item of loadedItems) failedIds.push(item.photoId);
          }
        }

        if (failedIds.length > 0 && !signal.aborted) {
          for (const id of failedIds) resolvedProjectPreviewIdsRef.current.add(id);
          setUnavailablePreviewIds((prev) => {
            const next = new Set(prev);
            for (const id of failedIds) next.add(id);
            return next;
          });
        }
      } finally {
        for (const ref of neededRefs) inFlightPreviewIdsRef.current.delete(ref.id);
      }
    })();
  }, [doc?.id, linkedRefId, projectCtx, visibleProjectPhotoKey]);

  // Apply paper soft-proof and/or shadow lift to the currently visible page's preview thumbnails in one worker call.
  useEffect(() => {
    if (!paperProof && !shadowLift) {
      revokeUrlSet(proofUrlsRef.current);
      setProofedPreviewUrls({});
      return undefined;
    }
    if (!currentPage) return undefined;
    const controller = new AbortController();
    const visiblePhotoIds = [...new Set(currentPage.cells.map((c) => c.photoId))];

    const items: { readonly photoId: string; readonly blob: Blob }[] = [];
    for (const photoId of visiblePhotoIds) {
      let blob: Blob | null = basePreviewBlobs[photoId] ?? null;
      if (!blob) {
        const url = basePreviewUrls[photoId];
        if (url && url.startsWith('data:')) {
          blob = dataUrlToBlob(url);
        }
      }
      if (blob) items.push({ photoId, blob });
    }
    if (items.length === 0) return undefined;

    void (async () => {
      const processedMap = await renderPaperProofPreviewsInWorker({
        items,
        maxEdge: visiblePhotoIds.length > 4 ? 480 : PREVIEW_MAX_EDGE,
        paperProof,
        shadowLift,
        paperStock,
        signal: controller.signal,
      }).catch(() => null);
      if (controller.signal.aborted || !processedMap) return;

      const nextMap: Record<string, string> = {};
      const nextUrls = new Set<string>();
      for (const [photoId, blob] of Object.entries(processedMap)) {
        const nextUrl = URL.createObjectURL(blob);
        nextUrls.add(nextUrl);
        nextMap[photoId] = nextUrl;
      }
      revokeUrlSet(proofUrlsRef.current);
      proofUrlsRef.current = nextUrls;
      setProofedPreviewUrls(nextMap);
    })();

    return () => { controller.abort(); };
  }, [basePreviewBlobs, basePreviewUrls, currentPage, paperProof, paperStock, shadowLift]);

  const activePreviewUrls = (paperProof || shadowLift)
    ? { ...basePreviewUrls, ...proofedPreviewUrls }
    : basePreviewUrls;

  // Subtitle: Paper name · Orientation · Sheet count when > 1
  useEffect(() => {
    const sheetDesc = sheetDescriptors.find((s) => s.id === sheet);
    const sheetLabel = sheet === 'custom'
      ? formatPhysicalSize(plan.sheetWidthMm, plan.sheetHeightMm, unit)
      : (sheetDesc?.name ?? 'Paper');
    const orientLabel = plan.sheetOrientation === 'landscape' ? COPY.landscape : COPY.portrait;
    const suffix = plan.pages.length > 1 ? ` · ${plan.pages.length.toString()} sheets` : '';
    onSubtitle(`${sheetLabel} · ${orientLabel}${suffix}`);
  }, [onSubtitle, plan.pages.length, plan.sheetHeightMm, plan.sheetOrientation, plan.sheetWidthMm, sheet, sheetDescriptors, unit]);

  const handleSheetChange = (next: string) => {
    if (!isPrintSheetId(next)) return;
    hasUserEditedChoiceRef.current = true;
    const prevDefaultPm = defaultPrinterMarginMm(sheet, unit);
    const prevDefaultFit = defaultFitMarginForSheet(sheet, unit);
    const nextUnit = sheetUnit(next, unit);
    const nextCustomMm = next === 'custom' && sheet !== 'custom'
      ? { widthMm: plan.sheetWidthMm, heightMm: plan.sheetHeightMm }
      : customSheetMm;
    if (next === 'custom' && sheet !== 'custom') {
      setCustomSheetMm(nextCustomMm);
      setCustomSheetNotice(null);
    }
    setSheet(next);
    setUnit(nextUnit);
    const nextDim = sheetSizeMm(next, orientation, nextCustomMm);
    setPrinterMarginMm((prev) => (Math.abs(prev - prevDefaultPm) < 0.05 ? defaultPrinterMarginMm(next, nextUnit) : prev));
    setFitMarginMm((prev) => (
      Math.abs(prev - prevDefaultFit) < 0.05
        ? defaultFitMarginForSheet(next, nextUnit)
        : Math.min(prev, maxMarginMm(nextDim.widthMm, nextDim.heightMm))
    ));
  };

  const handleSizePresetChange = (presetId: string) => {
    hasUserEditedChoiceRef.current = true;
    setExactPresetId(presetId);
    setDraftWidthMm(null);
    setDraftHeightMm(null);
    setSizeNotice(null);
    const preset = PRINT_SIZE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const { widthMm, heightMm } = orientedPresetMm(preset, primaryPhoto.widthPx, primaryPhoto.heightPx);
    setExactWidthMm(widthMm);
    setExactHeightMm(heightMm);
    setUnit(preset.unit);
  };

  const handleMatchPaperToPrint = () => {
    hasUserEditedChoiceRef.current = true;
    const preset = PRINT_SIZE_PRESETS.find((p) => p.id === exactPresetId);
    if (preset?.matchingSheet) {
      setSheet(preset.matchingSheet);
      setOrientation(exactWidthMm >= exactHeightMm ? 'landscape' : 'portrait');
      setOrientationPinned(true);
      setPrinterMarginMm(0);
    } else {
      setSheet('custom');
      setCustomSheetMm({ widthMm: exactWidthMm, heightMm: exactHeightMm });
      setOrientation(exactWidthMm >= exactHeightMm ? 'landscape' : 'portrait');
      setOrientationPinned(true);
      setPrinterMarginMm(0);
    }
  };

  const handleCropOffsetChange = useCallback((photoId: string, next: PrintCropOffset) => {
    setCropOffsets((prev) => ({ ...prev, [photoId]: next }));
  }, []);

  const hasAnyCropShift = useMemo(
    () => Object.values(cropOffsets).some((o) => Math.abs(o.x) > 0.005 || Math.abs(o.y) > 0.005),
    [cropOffsets],
  );

  // Collect full-resolution source blobs for every distinct photo used in `plan`.
  const gatherSourceBlobs = useCallback(async (signal: AbortSignal): Promise<readonly { readonly photoId: string; readonly blob: Blob }[]> => {
    const neededIds = [...new Set(plan.pages.flatMap((page) => page.cells.map((c) => c.photoId)))];
    const results: { readonly photoId: string; readonly blob: Blob }[] = [];

    for (const photoId of neededIds) {
      if (signal.aborted) return [];
      const isLiveDoc = doc !== null && (photoId === doc.id || (linkedRefId !== null && photoId === linkedRefId));
      if (isLiveDoc && doc && actions) {
        // Request only the resolution the largest cell for this photo needs (honouring 90° rotation, at most native pixels).
        const photoCells = plan.pages.flatMap((page) => page.cells).filter((cell) => cell.photoId === photoId);
        const { width: targetW, height: targetH } = printLiveDocExportSize(doc.width, doc.height, photoCells);
        let captured: { readonly blob: Blob } | null = null;
        const outcome = await actions.exportCompositeWithMetadata({
          format: 'jpeg',
          quality: 0.98,
          background: 'white',
          metadataPolicy: 'strip-all',
          resize: { mode: 'pixels', width: targetW, height: targetH },
          signal,
          takeFile: (file) => { captured = file; },
        });
        if (signal.aborted) return [];
        if (!captured) {
          throw new Error(outcome.reason?.trim() || COPY.prepareFailed);
        }
        results.push({ photoId, blob: (captured as { readonly blob: Blob }).blob });
      } else {
        const ref = projectCtx?.allRefs.find((r) => r.id === photoId);
        if (!ref) throw new Error(COPY.prepareFailed);
        const blob = await resolveProjectPhotoBlob(ref, { signal, prompt: true });
        if (signal.aborted) return [];
        if (!blob) throw new Error(`Could not read ${ref.title} from this device.`);
        results.push({ photoId, blob });
      }
    }
    return results;
  }, [actions, doc, linkedRefId, plan.pages, projectCtx?.allRefs]);

  const currentSignature = useMemo(
    () => planSignature(plan, shadowLift, paperStock, doc?.revision ?? 0),
    [doc?.revision, paperStock, plan, shadowLift],
  );

  const printReady = preparedSheets !== null && preparedSheets.signature === currentSignature;

  const triggerBrowserPrint = useCallback(async (urls: readonly string[], signal: AbortSignal) => {
    await Promise.all(urls.map(async (url) => {
      const probe = new Image();
      probe.src = url;
      try {
        await probe.decode();
      } catch {
        // Fall through to frame wait.
      }
    }));
    if (signal.aborted) return;
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    if (signal.aborted) return;
    window.print();
  }, []);

  const runWorkerJob = useCallback(async (kind: 'print' | 'pdf') => {
    if (busyKindRef.current !== 'idle') return;
    setErrorText(null);
    setStatusMessage(null);

    jobAbortRef.current?.abort();
    const controller = new AbortController();
    jobAbortRef.current = controller;
    busyKindRef.current = kind;
    let progressTimer: number | null = null;
    let showProgressElapsed = false;
    let latestProgress: PrintRenderProgress | null = null;

    const stopBusy = () => {
      if (progressTimer !== null) {
        window.clearTimeout(progressTimer);
        progressTimer = null;
      }
      if (jobAbortRef.current === controller) {
        busyKindRef.current = 'idle';
        cancelPrepareRef.current = null;
        onBusyChange('idle', false, null);
      }
    };

    cancelPrepareRef.current = () => {
      controller.abort();
      stopBusy();
    };
    onBusyChange(kind, false, null);
    progressTimer = window.setTimeout(() => {
      showProgressElapsed = true;
      if (!controller.signal.aborted) onBusyChange(kind, true, latestProgress);
    }, PROGRESS_DELAY_MS);

    const handleProgress = (progress: PrintRenderProgress) => {
      if (controller.signal.aborted) return;
      latestProgress = progress;
      if (showProgressElapsed || progress.total > 1) {
        onBusyChange(kind, true, progress);
      }
    };

    try {
      if (kind === 'print' && printReady && preparedSheets) {
        await triggerBrowserPrint(Object.values(preparedSheets.cellImageUrls), controller.signal);
        return;
      }

      const sources = await gatherSourceBlobs(controller.signal);
      if (controller.signal.aborted || sources.length === 0) return;

      if (kind === 'pdf') {
        const pdfBytes = await buildPrintPdfInWorker({
          plan,
          sources,
          shadowLift,
          paperStock,
          signal: controller.signal,
          onProgress: handleProgress,
        });
        if (controller.signal.aborted || !pdfBytes) return;
        const baseName = sourceChoice !== 'current' && projectCtx ? projectCtx.project.name : primaryPhoto.name;
        const fileName = pdfFileNameFor(baseName, effectiveArrangement, effectiveBleed);
        const copyBytes = new Uint8Array(pdfBytes.byteLength);
        copyBytes.set(pdfBytes);
        downloadBlob(new Blob([copyBytes], { type: 'application/pdf' }), fileName);
        setStatusMessage(COPY.pdfSaved(fileName));
        return;
      }

      const cellBlobs = await buildPrintSheetBlobsInWorker({
        plan,
        sources,
        shadowLift,
        paperStock,
        signal: controller.signal,
        onProgress: handleProgress,
      });
      if (controller.signal.aborted || !cellBlobs) return;

      const nextUrls: Record<string, string> = {};
      const owned = new Set<string>();
      for (const [cellId, blob] of Object.entries(cellBlobs)) {
        const url = URL.createObjectURL(blob);
        owned.add(url);
        nextUrls[cellId] = url;
      }
      revokeUrlSet(sheetUrlsRef.current);
      sheetUrlsRef.current = owned;
      setPreparedSheets({ signature: currentSignature, plan, cellImageUrls: nextUrls });
      await triggerBrowserPrint(Object.values(nextUrls), controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        const reason = error instanceof Error && error.message.trim() ? error.message.trim() : COPY.prepareFailed;
        setErrorText(reason);
      }
    } finally {
      stopBusy();
    }
  }, [
    cancelPrepareRef,
    currentSignature,
    effectiveArrangement,
    effectiveBleed,
    gatherSourceBlobs,
    onBusyChange,
    paperStock,
    plan,
    preparedSheets,
    primaryPhoto.name,
    printReady,
    projectCtx,
    shadowLift,
    sourceChoice,
    triggerBrowserPrint,
  ]);

  useEffect(() => {
    triggerPdfRef.current = () => { void runWorkerJob('pdf'); };
    return () => { triggerPdfRef.current = null; };
  }, [runWorkerJob, triggerPdfRef]);

  const paperDisplayUnit: PrintUnit = sheetUnit(sheet, unit);
  const displayUnit: PrintUnit = mode === 'exact' ? unit : paperDisplayUnit;
  const printSizeLabel = formatPhysicalSize(plan.printWidthMm, plan.printHeightMm, displayUnit);
  const maxFitMargin = maxMarginMm(plan.sheetWidthMm, plan.sheetHeightMm);
  const fitMarginDisplay = roundedUnitInput(Math.min(fitMarginMm, maxFitMargin), paperDisplayUnit);
  const printerMarginStep = paperDisplayUnit === 'in' ? Math.round(0.05 * MM_PER_INCH * 100) / 100 : 0.5;
  const printerMarginMax = paperDisplayUnit === 'in' ? Math.round(0.6 * MM_PER_INCH * 100) / 100 : 15;
  const printerMarginLabel = formatPrinterMargin(printerMarginMm, paperDisplayUnit, COPY.borderless);
  const maxExactDisplay = unit === 'cm' ? 120 : 47.2;
  const minExactDisplay = unit === 'cm' ? 1 : 0.4;
  const minCustomSheetDisplay = unit === 'cm' ? 3 : 1.2;
  const exactWDisplay = roundedUnitInput(exactWidthMm, unit);
  const exactHDisplay = roundedUnitInput(exactHeightMm, unit);
  const customSheetWDisplay = roundedUnitInput(customSheetMm.widthMm, unit);
  const customSheetHDisplay = roundedUnitInput(customSheetMm.heightMm, unit);

  const summaryLine = effectiveArrangement === 'contact'
    ? COPY.contactSummary(activePhotos.length, contactGrid.cols, contactGrid.rows, plan.pages.length)
    : plan.totalPlacedPhotos === 1
      ? COPY.singlePrint(printSizeLabel)
      : COPY.multiPrint(plan.totalPlacedPhotos, printSizeLabel, plan.pages.length);

  const sourceOptions = useMemo(() => {
    const items: { readonly label: string; readonly value: PrintSourceChoice }[] = [];
    if (doc) items.push({ label: COPY.thisPhoto, value: 'current' });
    if (projectCtx && projectCtx.chosenRefs.length > 0) {
      items.push({ label: COPY.chosenPhotos(projectCtx.chosenRefs.length), value: 'chosen' });
    }
    if (projectCtx && projectCtx.allRefs.length > 0 && projectCtx.allRefs.length !== projectCtx.chosenRefs.length) {
      items.push({ label: COPY.projectPhotos(projectCtx.allRefs.length), value: 'project' });
    }
    return items;
  }, [doc, projectCtx]);

  const bleedSupported = effectiveArrangement !== 'contact' && mode !== 'fit';

  return (
    <>
      {printReady && preparedSheets ? (
        <PrintSheetPortal cellImageUrls={preparedSheets.cellImageUrls} plan={preparedSheets.plan} />
      ) : null}
      <form
        className="grid grid-cols-[minmax(0,1fr)_304px] gap-5"
        id={formId}
        onSubmit={(event) => { event.preventDefault(); void runWorkerJob('print'); }}
      >
        {/* Left column: true-proportion sheet stage, size & sharpness readout, and paper proof bar */}
        <div className="flex min-w-0 flex-col gap-3">
          <PrintSheetStage
            onCropOffsetChange={handleCropOffsetChange}
            onPageIndexChange={setPageIndex}
            pageIndex={safePageIndex}
            paperProof={paperProof}
            paperStock={paperStock}
            plan={plan}
            previewUrls={activePreviewUrls}
            unavailablePreviewIds={unavailablePreviewIds}
          />

          {/* Size summary + drag-crop reset + sharpness verdict */}
          <div className="space-y-2 px-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
              <span className="numeric font-medium text-primary" data-print-size-summary="">
                {summaryLine}
              </span>
              <div className="flex items-center gap-2">
                {plan.overflowsPaper ? (
                  <span className="text-[11px] text-ask">{COPY.overflowHint}</span>
                ) : plan.isCropped ? (
                  <span className="text-[11px] text-secondary">{COPY.dragCropHint}</span>
                ) : null}
                {hasAnyCropShift && plan.isCropped ? (
                  <button
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-primary hover:bg-hover"
                    onClick={() => setCropOffsets({})}
                    type="button"
                  >
                    <RotateCcw size={11} />
                    {COPY.centerCrop}
                  </button>
                ) : null}
              </div>
            </div>

            {/* Sharpness verdict right beside the size */}
            {plan.sharpness.tier === 'too-small' ? (
              <div
                className="rounded border-l-2 border-ask bg-control-fill px-2.5 py-1.5 text-[12px] leading-4 text-primary"
                data-print-sharpness="too-small"
                role="status"
              >
                <span className="font-medium">{plan.sharpness.headline}</span>
                <span className="text-secondary">
                  {' · '}{plan.sharpness.detail}
                  {plan.sharpness.worstPhotoName ? ` (${plan.sharpness.worstPhotoName})` : ''}
                </span>
              </div>
            ) : plan.sharpness.tier === 'arms-length' ? (
              <div
                className="rounded border-l-2 border-strong bg-control-fill px-2.5 py-1.5 text-[12px] leading-4 text-primary"
                data-print-sharpness="arms-length"
                role="status"
              >
                <span className="font-medium">{plan.sharpness.headline}</span>
                <span className="numeric text-secondary">{' · '}{plan.sharpness.detail}</span>
              </div>
            ) : (
              <p className="numeric text-[12px] leading-4 text-secondary" data-print-sharpness="sharp" role="status">
                <span className="font-medium text-primary">{plan.sharpness.headline}</span>
                {' · '}{plan.sharpness.detail}
              </p>
            )}

            {/* Look on paper (soft proof) & print-only shadow lift */}
            <div
              className="space-y-2 rounded-floating border border-hairline bg-control-fill px-3 py-2.5"
              data-print-paper-proof-box=""
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Switch
                  checked={paperProof}
                  label={COPY.lookOnPaper}
                  onChange={(event) => setPaperProof(event.target.checked)}
                />
                {paperProof || shadowLift ? (
                  <ToggleGroup
                    items={[
                      { label: 'Glossy', value: 'glossy' },
                      { label: 'Matt', value: 'matt' },
                      { label: 'Plain', value: 'plain' },
                    ]}
                    label={COPY.paperStock}
                    onValueChange={(next) => {
                      if (next === 'glossy' || next === 'matt' || next === 'plain') {
                        setPaperStock(next);
                      }
                    }}
                    value={paperStock}
                  />
                ) : null}
              </div>
              {paperProof || shadowLift ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="min-w-0 flex-1 text-[11px] leading-4 text-secondary">
                    {COPY.paperProofHint}
                  </p>
                  <button
                    aria-pressed={shadowLift}
                    className={shadowLift
                      ? 'shrink-0 rounded-[var(--radius-inner)] bg-action px-2.5 py-1 text-[11px] font-medium text-on-action hover:bg-action-hover transition-colors duration-[var(--motion-fast)]'
                      : 'shrink-0 rounded-[var(--radius-inner)] border border-strong bg-panel-raised px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-hover transition-colors duration-[var(--motion-fast)]'}
                    data-print-shadow-lift=""
                    onClick={() => setShadowLift((prev) => !prev)}
                    type="button"
                  >
                    {shadowLift ? COPY.liftShadowsActive : COPY.liftShadows}
                  </button>
                </div>
              ) : null}
            </div>

            {statusMessage ? (
              <p className="text-[12px] leading-4 text-primary" data-print-status="" role="status">{statusMessage}</p>
            ) : null}
            {errorText ? (
              <p className="text-[12px] leading-4 text-ask" role="alert">{errorText}</p>
            ) : null}
          </div>
        </div>

        {/* Right column: calm, scrollable print settings */}
        <div className="flex max-h-[580px] min-w-0 flex-col gap-3 overflow-y-auto pr-1">
          {sourceOptions.length > 1 ? (
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.photos}</div>
              <ToggleGroup
                coarse="floor"
                items={sourceOptions}
                label={COPY.photos}
                onValueChange={(next) => {
                  if (next === 'current' || next === 'chosen' || next === 'project') {
                    setSourceChoice(next);
                    setPageIndex(0);
                    if (next !== 'current' && arrangement === 'single') {
                      setArrangement('pack');
                    }
                    if (next !== 'current' && copies === 'fill-sheet') {
                      setCopies(4);
                    }
                  }
                }}
                value={sourceChoice}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.layout}</div>
            <ToggleGroup
              coarse="floor"
              items={[
                { label: COPY.single, value: 'single' },
                { label: COPY.several, value: isMultiPhoto ? 'pack' : 'copies' },
                { label: COPY.contactSheet, value: 'contact' },
              ]}
              label={COPY.layout}
              onValueChange={(next) => {
                if (next === 'single' || next === 'copies' || next === 'pack' || next === 'contact') {
                  hasUserEditedChoiceRef.current = true;
                  setArrangement(next);
                  setPageIndex(0);
                }
              }}
              value={effectiveArrangement}
            />
          </div>

          <div className="space-y-2 border-t border-hairline pt-2.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.paper}</div>
            <div className="flex items-center gap-2">
              <Select
                className="min-w-0 flex-1"
                label={COPY.paper}
                onChange={handleSheetChange}
                options={paperOptions}
                value={sheet}
              />
              <ToggleGroup
                coarse="floor"
                items={[
                  { icon: <RectangleVertical aria-hidden size={14} />, iconOnly: true, label: COPY.portrait, value: 'portrait' },
                  { icon: <RectangleHorizontal aria-hidden size={14} />, iconOnly: true, label: COPY.landscape, value: 'landscape' },
                ]}
                label={COPY.orientation}
                onValueChange={(value) => {
                  if (value === 'portrait' || value === 'landscape') {
                    setOrientation(value);
                    setOrientationPinned(true);
                    if (sheet === 'custom') {
                      setCustomSheetMm((prev) => {
                        const isCurrentlyLandscape = prev.widthMm > prev.heightMm;
                        if ((value === 'landscape' && !isCurrentlyLandscape) || (value === 'portrait' && isCurrentlyLandscape)) {
                          return { widthMm: prev.heightMm, heightMm: prev.widthMm };
                        }
                        return prev;
                      });
                    }
                  }
                }}
                value={plan.sheetOrientation}
              />
            </div>

            {sheet === 'custom' ? (
              <div className="space-y-1.5 pt-0.5">
                <div className="grid grid-cols-2 gap-2">
                  <DraftNumberInput
                    label={COPY.width}
                    max={maxExactDisplay}
                    min={minCustomSheetDisplay}
                    onClamp={(typed, committed) => setCustomSheetNotice(clampNoticeText(COPY.width, typed, committed, unit))}
                    onCommit={(val) => {
                      setCustomSheetNotice(null);
                      const mm = Math.max(30, Math.min(1200, unitToMm(val, unit)));
                      setCustomSheetMm((prev) => ({ ...prev, widthMm: mm }));
                      setOrientation(mm > customSheetMm.heightMm ? 'landscape' : 'portrait');
                      setOrientationPinned(true);
                    }}
                    step={0.1}
                    unit={unit}
                    value={customSheetWDisplay}
                  />
                  <DraftNumberInput
                    label={COPY.height}
                    max={maxExactDisplay}
                    min={minCustomSheetDisplay}
                    onClamp={(typed, committed) => setCustomSheetNotice(clampNoticeText(COPY.height, typed, committed, unit))}
                    onCommit={(val) => {
                      setCustomSheetNotice(null);
                      const mm = Math.max(30, Math.min(1200, unitToMm(val, unit)));
                      setCustomSheetMm((prev) => ({ ...prev, heightMm: mm }));
                      setOrientation(customSheetMm.widthMm > mm ? 'landscape' : 'portrait');
                      setOrientationPinned(true);
                    }}
                    step={0.1}
                    unit={unit}
                    value={customSheetHDisplay}
                  />
                </div>
                <ClampNotice text={customSheetNotice} />
                {mode !== 'exact' || effectiveArrangement === 'contact' ? (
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
                          setCustomSheetNotice(null);
                          setUnit(next);
                        }
                      }}
                      value={unit}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            {!plan.isEdgeToEdgeBleedSheet ? (
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 pt-0.5">
                <span className="text-[12px] text-secondary">{COPY.printerMargin}</span>
                <div className="flex min-w-0 items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Slider
                      defaultValue={defaultPrinterMarginMm(sheet, unit)}
                      label={COPY.printerMargin}
                      max={printerMarginMax}
                      min={0}
                      onChange={(next) => {
                        const snapped = Math.round(next / printerMarginStep) * printerMarginStep;
                        setPrinterMarginMm(Math.max(0, Math.round(snapped * 100) / 100));
                      }}
                      step={printerMarginStep}
                      value={Math.min(printerMarginMm, printerMarginMax)}
                      valueText={printerMarginLabel}
                    />
                  </div>
                  <span aria-hidden="true" className="numeric w-14 shrink-0 text-right text-[11px] text-primary">
                    {printerMarginLabel}
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {effectiveArrangement !== 'contact' ? (
            <div className="space-y-2 border-t border-hairline pt-2.5">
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
                    if (value !== 'exact' && copies === 'fill-sheet') {
                      setCopies(4);
                    }
                  }
                }}
                value={mode}
              />

              {mode === 'fit' ? (
                <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2 pt-0.5">
                  <span className="text-[12px] text-secondary">{COPY.margin}</span>
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Slider
                        defaultValue={defaultFitMarginForSheet(sheet, unit)}
                        label={COPY.margin}
                        max={maxFitMargin}
                        min={0}
                        onChange={(next) => {
                          hasUserEditedChoiceRef.current = true;
                          setFitMarginMm(Math.round(next * 2) / 2);
                        }}
                        step={0.5}
                        value={Math.min(fitMarginMm, maxFitMargin)}
                        valueText={`${fitMarginDisplay.toString()} ${sheetUnit(sheet, unit)}`}
                      />
                    </div>
                    <span aria-hidden="true" className="numeric w-12 shrink-0 text-right text-[11px] text-primary">
                      {fitMarginDisplay} <span className="text-muted">{sheetUnit(sheet, unit)}</span>
                    </span>
                  </div>
                </div>
              ) : null}

              {mode === 'exact' ? (
                <div className="space-y-2 pt-0.5">
                  <Select
                    label={COPY.presetSize}
                    onChange={handleSizePresetChange}
                    options={sizePresetOptions}
                    value={exactPresetId}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <DraftNumberInput
                      label={COPY.width}
                      max={maxExactDisplay}
                      min={minExactDisplay}
                      onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.width, typed, committed, unit))}
                      onCommit={(val) => {
                        hasUserEditedChoiceRef.current = true;
                        setExactPresetId('custom');
                        setDraftWidthMm(null);
                        setSizeNotice(null);
                        setExactWidthMm(Math.max(10, unitToMm(val, unit)));
                      }}
                      onDraftValue={(val) => setDraftWidthMm(val === null ? null : Math.max(10, unitToMm(val, unit)))}
                      step={0.1}
                      unit={unit}
                      value={exactWDisplay}
                    />
                    <DraftNumberInput
                      label={COPY.height}
                      max={maxExactDisplay}
                      min={minExactDisplay}
                      onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.height, typed, committed, unit))}
                      onCommit={(val) => {
                        hasUserEditedChoiceRef.current = true;
                        setExactPresetId('custom');
                        setDraftHeightMm(null);
                        setSizeNotice(null);
                        setExactHeightMm(Math.max(10, unitToMm(val, unit)));
                      }}
                      onDraftValue={(val) => setDraftHeightMm(val === null ? null : Math.max(10, unitToMm(val, unit)))}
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
                          setDraftHeightMm(null);
                          setSizeNotice(null);
                          setUnit(next);
                        }
                      }}
                      value={unit}
                    />
                  </div>
                  {plan.overflowsPaper ? (
                    <button
                      className="text-left text-[11px] font-medium text-primary underline underline-offset-2 hover:text-ask"
                      onClick={handleMatchPaperToPrint}
                      type="button"
                    >
                      {COPY.matchPaperToPrint}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {effectiveArrangement === 'copies' || effectiveArrangement === 'pack' ? (
            <div className="space-y-1.5 border-t border-hairline pt-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>
                {isMultiPhoto ? COPY.perSheet : COPY.copies}
              </div>
              {effectiveArrangement === 'pack' && mode === 'exact' ? (
                <p className="text-[12px] text-secondary" data-print-pack-summary="">
                  {COPY.fewestSheetsSummary(activePhotos.length, plan.pages.length)}
                </p>
              ) : (
                <ToggleGroup
                  coarse="floor"
                  items={[
                    { label: '2', value: '2' },
                    { label: '4', value: '4' },
                    { label: '6', value: '6' },
                    { label: '9', value: '9' },
                    ...(mode === 'exact' && !isMultiPhoto ? [{ label: COPY.fillSheet, value: 'fill-sheet' }] : []),
                  ]}
                  label={isMultiPhoto ? COPY.perSheet : COPY.copies}
                  onValueChange={(value) => {
                    hasUserEditedChoiceRef.current = true;
                    if (value === 'fill-sheet') {
                      setCopies('fill-sheet');
                    } else {
                      const n = Number(value);
                      if (n === 2 || n === 4 || n === 6 || n === 9) setCopies(n);
                    }
                  }}
                  value={copies === 'fill-sheet' && (mode !== 'exact' || isMultiPhoto) ? '4' : copies.toString()}
                />
              )}
            </div>
          ) : null}

          {effectiveArrangement === 'contact' ? (
            <div className="flex flex-col gap-2.5 border-t border-hairline pt-3">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.contactSheet}</div>
              <Select
                label={COPY.grid}
                onChange={(next) => {
                  setContactPresetId(next);
                  setPageIndex(0);
                }}
                options={contactPresetOptions}
                value={contactPresetId}
              />
              <Switch
                checked={contactShowNames}
                label={COPY.showNames}
                onChange={(event) => setContactShowNames(event.target.checked)}
              />
              <ToggleGroup
                coarse="floor"
                items={[
                  { label: COPY.fit, value: 'fit' },
                  { label: COPY.fill, value: 'fill' },
                ]}
                label={COPY.sizeOnPaper}
                onValueChange={(next) => {
                  if (next === 'fit' || next === 'fill') setMode(next);
                }}
                value={mode === 'fill' ? 'fill' : 'fit'}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-hairline pt-2.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.printShop}</div>
            <div>
              <Switch
                checked={effectiveBleed}
                disabled={!bleedSupported}
                disabledReason={COPY.bleedUnavailable}
                label={COPY.bleed}
                onChange={(event) => {
                  const next = event.target.checked;
                  setBleed(next);
                  // Print-shop bleed normally goes out with crop marks so the shop sees where to trim.
                  if (next && !cutMarks) setCutMarks(true);
                }}
              />
            </div>
            {effectiveBleed ? (
              <p className="text-[11px] leading-4 text-secondary">{COPY.bleedHint}</p>
            ) : null}
            <div>
              <Switch
                checked={cutMarks && plan.canShowCutMarks}
                disabled={!plan.canShowCutMarks}
                disabledReason={COPY.cutMarksNoRoom}
                label={COPY.cutMarks}
                onChange={(event) => {
                  hasUserEditedChoiceRef.current = true;
                  setCutMarks(event.target.checked);
                }}
              />
            </div>
          </div>

          <p className="mt-auto pt-1 text-[11px] leading-4 text-secondary">
            {COPY.browserHint}
          </p>
        </div>
      </form>
    </>
  );
}

/** File ▸ Print…: exact physical sizing, crop panning, multi-up & contact sheets, 3 mm bleed PDF, and paper preview. */
export function PrintDialog({
  onOpenChange,
  open,
  openProjectLink,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly openProjectLink?: OpenProjectLinkRef | null;
}) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelPrepareRef = useRef<(() => void) | null>(null);
  const triggerPdfRef = useRef<(() => void) | null>(null);
  const busyRef = useRef(false);
  const [subtitle, setSubtitle] = useState('');
  const [busyState, setBusyState] = useState<{
    readonly kind: PrintBusyKind;
    readonly showProgress: boolean;
    readonly progress: PrintRenderProgress | null;
  }>({
    kind: 'idle',
    showProgress: false,
    progress: null,
  });

  const handleBusyChange = useCallback((kind: PrintBusyKind, showProgress: boolean, progress?: PrintRenderProgress | null) => {
    busyRef.current = kind !== 'idle';
    setBusyState({ kind, showProgress, progress: progress ?? null });
  }, []);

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

  const isBusy = busyState.kind !== 'idle';

  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleCancel} type="button">
            {COPY.cancel}
          </button>
          <div className="flex items-center gap-2">
            <button
              className={`${BUTTON_SECONDARY} inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-inner)] px-3 text-[12px] font-medium`}
              data-print-save-pdf=""
              type="button"
              {...busyRefusal(isBusy, () => triggerPdfRef.current?.())}
            >
              <FileDown aria-hidden size={14} />
              <SteadyLabel
                busy={busyState.kind === 'pdf' && busyState.showProgress}
                rest={COPY.savePdf}
                working={busyState.progress && busyState.progress.total > 1
                  ? COPY.savingPdfProgress(busyState.progress.done, busyState.progress.total)
                  : COPY.savingPdf}
              />
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              form={formId}
              ref={submitRef}
              type="submit"
              {...busyRefusal(isBusy)}
            >
              <SteadyLabel
                busy={busyState.kind === 'print' && busyState.showProgress}
                rest={COPY.print}
                working={busyState.progress && busyState.progress.total > 1
                  ? COPY.preparingProgress(busyState.progress.done, busyState.progress.total)
                  : COPY.preparing}
              />
            </button>
          </div>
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
      title={COPY.title}
      tone="tool"
    >
      {open ? (
        <PrintBody
          cancelPrepareRef={cancelPrepareRef}
          formId={formId}
          key={visit}
          onBusyChange={handleBusyChange}
          onSubtitle={setSubtitle}
          openProjectLink={openProjectLink}
          triggerPdfRef={triggerPdfRef}
        />
      ) : null}
    </Dialog>
  );
}
