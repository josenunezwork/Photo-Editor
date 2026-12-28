import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Printer, RotateCw, UserRound } from 'lucide-react';

import { encodePassportInWorker } from '@/lib/export/encoderWorker';
import { decodeBlobToImageData } from '@/lib/export/exportEncoders';
import { downloadBlob, exportExtension, stripExportExtension, type PixelBuffer } from '@/lib/export/exportFormats';
import { evaluatePassportChecks, type PassportCheckSample } from '@/lib/export/passportChecks';
import {
  detectPassportHeadFromSubject,
  FALLBACK_PASSPORT_HEAD,
  landmarksForHeadMeasure,
  rotateFaceGridQuarterTurns,
  type DetectedPassportHead,
  type PassportFaceGridLike,
} from '@/lib/export/passportDetect';
import {
  rotateBufferQuarterTurns,
  rotatePixelBufferQuarterTurns,
  type PassportRenderJob,
} from '@/lib/export/passportRender';
import {
  clampCropOriginInsideRotatedPhoto,
  clampCustomPassportSpec,
  computePassportFraming,
  computePassportSheetLayout,
  DEFAULT_CUSTOM_PASSPORT,
  defaultPassportCountry,
  defaultPassportSheetPaper,
  orderedPassportSheetPapers,
  orientedDimensions,
  PASSPORT_PPI,
  PASSPORT_RULE_ORDER,
  PASSPORT_RULES,
  passportExportFileName,
  passportOutputPixels,
  resolvePassportRule,
  sourceReadbackRect,
  unrotatedCenterXFromCrop,
  uprightNormalizedYFromCropFrac,
  type CustomPassportSpec,
  type PassportCountryId,
  type PassportHeadLandmarks,
  type PassportSheetLayout,
  type PassportSheetPaperId,
} from '@/lib/export/passportRules';
import { EXPORT_PAPERS } from '@/lib/export/quickPresets';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, Select, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PASSPORT_COPY as COPY } from './passportCopy';
import { PassportPhotoStage, type PassportStageMode } from './PassportPhotoStage';
import { PrintSheetPortal, type PrintablePage } from './PrintSheetPortal';
import { useDialogVisit } from './useDialogVisit';

const WIDTH_CLASS = 'w-[min(840px,calc(100vw-24px))]';
const PREVIEW_MAX_EDGE = 1200;
const DETECT_MAX_EDGE = 512;
const PROGRESS_DELAY_MS = 1000;

type PassportExportFormat = 'jpeg' | 'png';

/** What was chosen last, so that the next person's photo starts with the same document, paper and format. */
let lastChoices: {
  readonly countryId?: PassportCountryId;
  readonly customSpec?: CustomPassportSpec;
  readonly mode?: PassportStageMode;
  readonly paper?: PassportSheetPaperId;
  readonly cutLines?: boolean;
  readonly format?: PassportExportFormat;
} = {};

interface PreparedBrowserPrint {
  readonly signature: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly page: PrintablePage;
}

function passportSheetPage(sheet: PassportSheetLayout): PrintablePage {
  return {
    pageIndex: 0, mediaWidthMm: sheet.sheetWidthMm, mediaHeightMm: sheet.sheetHeightMm, cutMarks: sheet.cutMarks,
    cells: sheet.cells.map((cell, index) => ({ cellId: index.toString(), bleedRect: { x: cell.xMm, y: cell.yMm, w: cell.widthMm, h: cell.heightMm } })),
  };
}

function readWorkingPixelsFromUrl(url: string, maxEdge: number): Promise<PixelBuffer | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      if (nw < 1 || nh < 1) { resolve(null); return; }
      const scale = Math.min(1, maxEdge / Math.max(nw, nh));
      const width = Math.max(1, Math.round(nw * scale));
      const height = Math.max(1, Math.round(nh * scale));
      const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      if (!ctx) { resolve(null); return; }
      // Flatten transparency over white so checks and on-device outline detection match exported output.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      resolve({
        width,
        height,
        data: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength),
      });
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

interface RawWorkingSample {
  readonly pixels: PixelBuffer;
  readonly alpha: Uint8Array | null;
  readonly faceGrid: PassportFaceGridLike | null;
}

interface PassportFooterState {
  readonly mode: PassportStageMode;
  readonly sheetUnavailableReason: string | null;
}

interface PassportBodyProps {
  readonly formId: string;
  readonly cancelExportRef: { current: (() => void) | null };
  readonly printSheetRef: { current: (() => void) | null };
  readonly onBusyChange: (busy: boolean, showProgress: boolean) => void;
  readonly onSubtitle: (text: string) => void;
  readonly onFooterStateChange: (state: PassportFooterState) => void;
}

function PassportPhotoBody({
  cancelExportRef,
  formId,
  onBusyChange,
  onFooterStateChange,
  onSubtitle,
  printSheetRef,
}: PassportBodyProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const sourceW = doc?.width ?? 1;
  const sourceH = doc?.height ?? 1;

  const [countryId, setCountryId] = useState<PassportCountryId>(() => lastChoices.countryId ?? defaultPassportCountry());
  const [customSpec, setCustomSpec] = useState<CustomPassportSpec>(() => lastChoices.customSpec ?? DEFAULT_CUSTOM_PASSPORT);
  const [mode, setMode] = useState<PassportStageMode>(() => lastChoices.mode ?? 'single');
  const [paper, setPaper] = useState<PassportSheetPaperId>(() => lastChoices.paper ?? defaultPassportSheetPaper());
  const [cutLines, setCutLines] = useState(() => lastChoices.cutLines ?? true);
  const [format, setFormat] = useState<PassportExportFormat>(() => lastChoices.format ?? 'jpeg');

  useEffect(() => {
    lastChoices = { countryId, customSpec, mode, paper, cutLines, format };
  }, [countryId, customSpec, cutLines, format, mode, paper]);
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [straightenDeg, setStraightenDeg] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({ x: 0, y: 0 });

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(true);
  const [rawSample, setRawSample] = useState<RawWorkingSample | null>(null);
  const [manualLandmarks, setManualLandmarks] = useState<PassportHeadLandmarks | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [customClampNotice, setCustomClampNotice] = useState<string | null>(null);
  const [browserPrint, setBrowserPrint] = useState<PreparedBrowserPrint | null>(null);

  const exportAbortRef = useRef<AbortController | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const printUrlRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  const rule = useMemo(() => resolvePassportRule(countryId, customSpec), [countryId, customSpec]);
  const uprightDims = useMemo(() => orientedDimensions(sourceW, sourceH, quarterTurns), [quarterTurns, sourceH, sourceW]);

  const orientedCheckSample = useMemo<PassportCheckSample | null>(() => {
    if (!rawSample) return null;
    const rotated = rotatePixelBufferQuarterTurns(rawSample.pixels, quarterTurns);
    const alpha = rawSample.alpha
      ? rotateBufferQuarterTurns(rawSample.alpha, rawSample.pixels.width, rawSample.pixels.height, 1, quarterTurns).data
      : null;
    return {
      width: rotated.width,
      height: rotated.height,
      rgba: rotated.data,
      subjectAlpha: alpha,
    };
  }, [quarterTurns, rawSample]);

  // Re-run head detection on the rotated subject outline and face grid whenever quarterTurns changes so
  // Turn 90° and 180° keep accurate upright landmarks instead of collapsing or discarding them.
  const detectedOriented = useMemo<DetectedPassportHead>(() => {
    if (!orientedCheckSample?.subjectAlpha) return FALLBACK_PASSPORT_HEAD;
    const orientedFace = rawSample?.faceGrid
      ? rotateFaceGridQuarterTurns(rawSample.faceGrid, quarterTurns)
      : null;
    return detectPassportHeadFromSubject(
      orientedCheckSample.subjectAlpha,
      orientedCheckSample.width,
      orientedCheckSample.height,
      orientedFace,
    );
  }, [orientedCheckSample, quarterTurns, rawSample?.faceGrid]);

  const landmarks = useMemo<PassportHeadLandmarks>(
    () => manualLandmarks ?? landmarksForHeadMeasure(detectedOriented, rule.headMeasure),
    [detectedOriented, manualLandmarks, rule.headMeasure],
  );

  // On hairline / no-hair countries, pass the detected full-head crown so auto-fit never slices off the hair.
  const subjectTopY = detectedOriented.foundSubject && rule.headMeasure !== 'full-head'
    ? detectedOriented.crownWithHairY
    : undefined;

  const framing = useMemo(() => computePassportFraming({
    photoWidth: uprightDims.width,
    photoHeight: uprightDims.height,
    rule,
    landmarks,
    subjectTopY,
    zoom,
    panX: pan.x,
    panY: pan.y,
    straightenDeg,
  }), [landmarks, pan.x, pan.y, rule, straightenDeg, subjectTopY, uprightDims.height, uprightDims.width, zoom]);

  const sheetLayout = useMemo(
    () => computePassportSheetLayout(rule, paper, cutLines, PASSPORT_PPI),
    [cutLines, paper, rule],
  );
  const singleOutputPx = useMemo(() => passportOutputPixels(rule, PASSPORT_PPI), [rule]);
  const sheetUnavailableReason = mode === 'sheet' && sheetLayout.count === 0
    ? COPY.sheetTooLarge(sheetLayout.paperName)
    : null;

  const printSignature = [
    doc?.id ?? '',
    doc?.revision ?? 0,
    mode,
    countryId,
    rule.widthMm,
    rule.heightMm,
    quarterTurns,
    straightenDeg,
    Math.round(framing.crop.x * 100),
    Math.round(framing.crop.y * 100),
    Math.round(framing.crop.width * 100),
    Math.round(framing.crop.height * 100),
    paper,
    cutLines ? 1 : 0,
  ].join('|');

  // The lines stand on a head only when one was found, or when the person has put them there.
  const headKnown = detectedOriented.foundSubject || manualLandmarks !== null;
  const checks = useMemo(() => evaluatePassportChecks({
    rule,
    framing,
    headKnown,
    fullPhotoWidth: uprightDims.width,
    fullPhotoHeight: uprightDims.height,
    straightenDeg,
    sample: orientedCheckSample,
  }), [framing, headKnown, orientedCheckSample, rule, straightenDeg, uprightDims.height, uprightDims.width]);

  const countryOptions = useMemo(() => PASSPORT_RULE_ORDER.map((id) => ({
    value: id,
    label: id === 'custom' ? 'Own size' : `${PASSPORT_RULES[id].name} · ${PASSPORT_RULES[id].displaySize}`,
  })), []);

  const paperOptions = useMemo(
    () => orderedPassportSheetPapers().map((id) => ({ value: id, label: EXPORT_PAPERS[id].name })),
    [],
  );

  useEffect(() => {
    onSubtitle(`${rule.name} · ${rule.displaySize}`);
  }, [onSubtitle, rule.displaySize, rule.name]);

  useEffect(() => {
    onFooterStateChange({ mode, sheetUnavailableReason });
  }, [mode, onFooterStateChange, sheetUnavailableReason]);

  // Invalidate any mounted print portal immediately when framing, country, paper, cut lines, or mode changes.
  useEffect(() => {
    setBrowserPrint((prev) => {
      if (!prev || prev.signature === printSignature) return prev;
      if (printUrlRef.current === prev.url) {
        URL.revokeObjectURL(prev.url);
        printUrlRef.current = null;
      }
      return null;
    });
  }, [printSignature]);

  // Also clear the print portal once the browser print dialog finishes.
  useEffect(() => {
    if (!browserPrint) return undefined;
    const onAfterPrint = () => {
      setBrowserPrint((prev) => {
        if (!prev) return null;
        if (printUrlRef.current === prev.url) {
          URL.revokeObjectURL(prev.url);
          printUrlRef.current = null;
        }
        return null;
      });
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, [browserPrint]);

  // Clean up object URLs and any active worker job on unmount.
  useEffect(() => () => {
    exportAbortRef.current?.abort();
    cancelExportRef.current = null;
    printSheetRef.current = null;
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    if (printUrlRef.current) {
      URL.revokeObjectURL(printUrlRef.current);
      printUrlRef.current = null;
    }
  }, [cancelExportRef, printSheetRef]);

  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const docId = doc?.id ?? null;
  const docRevision = doc?.revision ?? 0;
  const hasActions = actions !== null;

  const resourceBridge = useEditorStore((state) => state.resourceBridge);
  const seenBridgeRef = useRef(resourceBridge !== null);
  if (resourceBridge !== null) seenBridgeRef.current = true;
  const completedKeyRef = useRef<string | null>(null);

  // Load bounded preview + run on-device Select Subject outline detection in its worker.
  useEffect(() => {
    const currentActions = actionsRef.current;
    const key = docId ? `${docId}:${docRevision}` : null;
    if (completedKeyRef.current !== key) completedKeyRef.current = null;
    if (!hasActions || !currentActions || !docId || !key || completedKeyRef.current === key || (seenBridgeRef.current && !resourceBridge)) return undefined;
    const controller = new AbortController();
    let active = true;
    setDetecting(true);

    void (async () => {
      try {
        const snapshot = await currentActions.snapshotComposite({ maxEdge: PREVIEW_MAX_EDGE, scope: 'document' });
        if (!active || controller.signal.aborted || !snapshot) {
          if (snapshot?.objectUrl) URL.revokeObjectURL(snapshot.objectUrl);
          if (active && !controller.signal.aborted) setDetecting(false);
          return;
        }
        if (previewObjectUrlRef.current) {
          URL.revokeObjectURL(previewObjectUrlRef.current);
          previewObjectUrlRef.current = null;
        }
        if (snapshot.objectUrl) previewObjectUrlRef.current = snapshot.objectUrl;
        const url = snapshot.objectUrl ?? snapshot.dataUrl;
        if (url) setPreviewUrl(url);

        const working = url ? await readWorkingPixelsFromUrl(url, DETECT_MAX_EDGE) : null;
        if (!active || controller.signal.aborted || !working) {
          if (active && !controller.signal.aborted) setDetecting(false);
          return;
        }
        setRawSample({ pixels: working, alpha: null, faceGrid: null });

        try {
          const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
          if (!active || controller.signal.aborted) return;
          let faceGrid: PassportFaceGridLike | null = null;
          let personMatte: Uint8Array | null = null;
          const result = await runSubjectCutoutWorker(
            {
              width: working.width,
              height: working.height,
              rgba: working.data,
              documentId: docId,
            },
            controller.signal,
            (face) => { faceGrid = face; },
            undefined,
            undefined,
            (matte) => { personMatte = matte; },
          );
          if (!active || controller.signal.aborted) return;
          const subjectAlpha = personMatte ?? result?.alpha ?? null;
          setRawSample({ pixels: working, alpha: subjectAlpha, faceGrid });
          completedKeyRef.current = key;
        } catch {
          // On-device segmentation unavailable or cancelled: keep the clean manual fallback.
          if (active && !controller.signal.aborted) completedKeyRef.current = key;
        } finally {
          if (active && !controller.signal.aborted) setDetecting(false);
        }
      } catch {
        if (active && !controller.signal.aborted) setDetecting(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [docId, docRevision, hasActions, resourceBridge]);

  const handleCountryChange = (next: string) => {
    if (!PASSPORT_RULE_ORDER.includes(next as PassportCountryId)) return;
    const nextMeasure = resolvePassportRule(next as PassportCountryId, customSpec).headMeasure;
    setCountryId(next as PassportCountryId);
    setStatusNotice(null);
    setErrorText(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    // One country measures to the top of the hair, another to the hairline: the upper line then starts at its new place.
    if (manualLandmarks && nextMeasure !== rule.headMeasure && detectedOriented.foundSubject) {
      const { topY } = landmarksForHeadMeasure(detectedOriented, nextMeasure);
      setManualLandmarks({ ...manualLandmarks, topY: Math.min(topY, manualLandmarks.chinY - 0.05) });
    }
  };

  const handleCommitLine = useCallback((line: 'top' | 'chin', cropFrac: number) => {
    const currentTop = landmarks.topY;
    const currentChin = landmarks.chinY;
    // Preserve manual horizontal panning without rotating centerX a second time under straightenDeg.
    const nextCenterX = Math.abs(pan.x) >= 0.5
      ? unrotatedCenterXFromCrop(
          framing.crop,
          (currentTop + currentChin) / 2,
          uprightDims.width,
          uprightDims.height,
          straightenDeg,
        )
      : landmarks.centerX;
    const nextY = uprightNormalizedYFromCropFrac(
      cropFrac,
      framing.crop,
      nextCenterX,
      uprightDims.width,
      uprightDims.height,
      straightenDeg,
    );
    const updated: PassportHeadLandmarks = line === 'top'
      ? { topY: Math.min(currentChin - 0.05, nextY), chinY: currentChin, centerX: nextCenterX }
      : { topY: currentTop, chinY: Math.max(currentTop + 0.05, nextY), centerX: nextCenterX };
    setManualLandmarks(updated);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [
    framing.crop,
    landmarks.centerX,
    landmarks.chinY,
    landmarks.topY,
    pan.x,
    straightenDeg,
    uprightDims.height,
    uprightDims.width,
  ]);

  const handleNudgeLine = useCallback((line: 'top' | 'chin', deltaCropFrac: number) => {
    const currentFrac = line === 'top' ? framing.topLineFrac : framing.chinLineFrac;
    const clamped = line === 'top'
      ? Math.max(0.02, Math.min(framing.chinLineFrac - 0.08, currentFrac + deltaCropFrac))
      : Math.max(framing.topLineFrac + 0.08, Math.min(0.98, currentFrac + deltaCropFrac));
    handleCommitLine(line, clamped);
  }, [framing.chinLineFrac, framing.topLineFrac, handleCommitLine]);

  const handlePanDelta = useCallback((dx: number, dy: number) => {
    setPan((prev) => {
      const clamped = clampCropOriginInsideRotatedPhoto(
        framing.baseCropOrigin.x + prev.x + dx,
        framing.baseCropOrigin.y + prev.y + dy,
        framing.crop.width,
        framing.crop.height,
        uprightDims.width,
        uprightDims.height,
        straightenDeg,
      );
      return {
        x: clamped.x - framing.baseCropOrigin.x,
        y: clamped.y - framing.baseCropOrigin.y,
      };
    });
  }, [
    framing.baseCropOrigin.x,
    framing.baseCropOrigin.y,
    framing.crop.height,
    framing.crop.width,
    straightenDeg,
    uprightDims.height,
    uprightDims.width,
  ]);

  const handleTurn90 = () => {
    setQuarterTurns((prev) => (prev + 1) % 4);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setManualLandmarks(null);
  };

  const effectiveZoom = Math.max(framing.minZoom, Math.min(framing.maxZoom, zoom));
  const canZoom = framing.maxZoom > framing.minZoom + 0.01;
  const isFramingChanged = quarterTurns !== 0
    || Math.abs(straightenDeg) > 1e-4
    || Math.abs(effectiveZoom - 1) > 1e-4
    || Math.abs(pan.x) > 0.5
    || Math.abs(pan.y) > 0.5
    || manualLandmarks !== null;

  const handleResetFraming = () => {
    setQuarterTurns(0);
    setStraightenDeg(0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setManualLandmarks(null);
  };

  const renderExportBlob = useCallback(async (
    kind: 'single' | 'sheet',
    exportFormat: PassportExportFormat,
    signal: AbortSignal,
  ): Promise<Blob> => {
    if (!doc || !actions) throw new Error(COPY.prepareFailed);

    const readRect = sourceReadbackRect(sourceW, sourceH, quarterTurns, straightenDeg, framing.crop);
    let sourcePixels: PixelBuffer | null = null;
    let offsetX = readRect.x;
    let offsetY = readRect.y;

    if (actions.readExportPreviewPixels) {
      sourcePixels = await actions.readExportPreviewPixels({
        document: doc,
        revision: doc.revision,
        signal,
        scope: 'document',
        rect: readRect,
      });
    }

    if (!sourcePixels) {
      let captured: { readonly blob: Blob } | null = null;
      await actions.exportCompositeWithMetadata({
        format: 'png',
        quality: 1,
        background: 'white',
        metadataPolicy: 'strip-all',
        signal,
        takeFile: (file) => { captured = file; },
      });
      signal.throwIfAborted();
      if (!captured) throw new Error(COPY.prepareFailed);
      const fullDecoded = await decodeBlobToImageData((captured as { readonly blob: Blob }).blob, { colorSpaceConversion: 'none' });
      sourcePixels = {
        width: fullDecoded.width,
        height: fullDecoded.height,
        data: new Uint8Array(fullDecoded.data.buffer, fullDecoded.data.byteOffset, fullDecoded.data.byteLength),
      };
      offsetX = 0;
      offsetY = 0;
    }

    signal.throwIfAborted();
    const job: PassportRenderJob = {
      sourceOffsetX: offsetX,
      sourceOffsetY: offsetY,
      fullSourceWidth: sourceW,
      fullSourceHeight: sourceH,
      quarterTurns,
      straightenDeg,
      crop: framing.crop,
      widthMm: rule.widthMm,
      heightMm: rule.heightMm,
      ppi: PASSPORT_PPI,
      ...(kind === 'sheet' ? { sheet: { paper, cutLines } } : {}),
    };

    return encodePassportInWorker(
      sourcePixels,
      job,
      {
        format: exportFormat,
        quality: exportFormat === 'jpeg' ? 0.95 : 1,
        flattenAlpha: true,
        matte: [255, 255, 255],
        resolution: PASSPORT_PPI,
      },
      signal,
      true,
    );
  }, [actions, cutLines, doc, framing.crop, paper, quarterTurns, rule.heightMm, rule.widthMm, sourceH, sourceW, straightenDeg]);

  const runBusyWork = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    if (!doc || !actions || busyRef.current) return;
    setErrorText(null);
    setStatusNotice(null);

    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    busyRef.current = true;
    let progressTimer: number | null = null;

    const finish = () => {
      if (progressTimer !== null) {
        window.clearTimeout(progressTimer);
        progressTimer = null;
      }
      busyRef.current = false;
      cancelExportRef.current = null;
      onBusyChange(false, false);
    };

    cancelExportRef.current = () => {
      controller.abort();
      finish();
    };
    onBusyChange(true, false);
    progressTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) onBusyChange(true, true);
    }, PROGRESS_DELAY_MS);

    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error && error.message.trim() ? error.message.trim() : COPY.prepareFailed;
        setErrorText(message);
      }
    } finally {
      finish();
    }
  }, [actions, cancelExportRef, doc, onBusyChange]);

  const handleSave = useCallback(async () => {
    if (!doc || (mode === 'sheet' && sheetLayout.count === 0)) return;
    await runBusyWork(async (signal) => {
      const blob = await renderExportBlob(mode, format, signal);
      if (signal.aborted) return;
      const base = stripExportExtension(doc.name || 'photo');
      const ext = exportExtension(format);
      const fileName = passportExportFileName(base, rule, mode, paper, ext);
      downloadBlob(blob, fileName);
      setStatusNotice(COPY.saved(fileName));
    });
  }, [doc, format, mode, paper, renderExportBlob, rule, runBusyWork, sheetLayout.count]);

  const handleBrowserPrint = useCallback(async () => {
    if (sheetLayout.count === 0) return;
    await runBusyWork(async (signal) => {
      const blob = await renderExportBlob('single', 'jpeg', signal);
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (printUrlRef.current) URL.revokeObjectURL(printUrlRef.current);
      printUrlRef.current = url;
      setBrowserPrint({
        signature: printSignature,
        url,
        width: singleOutputPx.width,
        height: singleOutputPx.height,
        page: passportSheetPage(sheetLayout),
      });
      const probe = new Image();
      probe.src = url;
      try {
        await probe.decode();
      } catch {
        // Proceed after two animation frames when decode is unavailable.
      }
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
      if (!signal.aborted) window.print();
    });
  }, [printSignature, renderExportBlob, runBusyWork, sheetLayout, singleOutputPx.height, singleOutputPx.width]);

  useEffect(() => {
    printSheetRef.current = mode === 'sheet' && sheetLayout.count > 0
      ? () => { void handleBrowserPrint(); }
      : null;
  }, [handleBrowserPrint, mode, printSheetRef, sheetLayout.count]);

  const stageSummary = sheetUnavailableReason !== null ? null : mode === 'sheet'
    ? COPY.sheetSummary(sheetLayout.count, sheetLayout.paperName, PASSPORT_PPI)
    : COPY.singleSummary(singleOutputPx.width, singleOutputPx.height, PASSPORT_PPI);

  const stageHint = detecting ? COPY.detectingHead : headKnown ? COPY.dragLinesHint : COPY.noSubjectHint;

  const ruleLines = rule.id === 'application'
    ? [COPY.applicationNoRules]
    : rule.sourceName === null
      ? [COPY.customCheckBeforePrint]
      : [`${rule.backgroundSummary} ${COPY.noRetouching}`, COPY.rulesOf(rule.sourceName)];

  const activeBrowserPrint = browserPrint !== null
    && browserPrint.signature === printSignature
    && mode === 'sheet'
    && sheetLayout.count > 0
    ? browserPrint
    : null;

  return (
    <>
      {activeBrowserPrint ? (
        <PrintSheetPortal
          cellImageUrls={Object.fromEntries(activeBrowserPrint.page.cells.map((cell) => [cell.cellId, activeBrowserPrint.url]))}
          imagePixels={{ width: activeBrowserPrint.width, height: activeBrowserPrint.height }}
          pages={[activeBrowserPrint.page]}
        />
      ) : null}
      <form
        className="grid grid-cols-[minmax(0,1fr)_292px] gap-5"
        id={formId}
        onSubmit={(event) => { event.preventDefault(); void handleSave(); }}
      >
        {/* Left: one photo or a sheet, the stage, and one quiet line. */}
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <ToggleGroup
              coarse="floor"
              items={[
                { label: COPY.singleTab, value: 'single' },
                { label: COPY.sheetTab, value: 'sheet' },
              ]}
              label={COPY.modeLabel}
              onValueChange={(value) => {
                if (value === 'single' || value === 'sheet') {
                  setMode(value);
                  setStatusNotice(null);
                }
              }}
              value={mode}
            />
            <span className="numeric text-[12px] text-secondary" data-passport-output-summary="">
              {stageSummary}
            </span>
          </div>

          <PassportPhotoStage
            detecting={detecting && !headKnown}
            framing={framing}
            mode={mode}
            onCommitLine={handleCommitLine}
            onNudgeLine={handleNudgeLine}
            onPanDelta={handlePanDelta}
            previewUrl={previewUrl}
            quarterTurns={quarterTurns}
            rule={rule}
            sheetLayout={sheetLayout}
            sourceHeight={sourceH}
            sourceWidth={sourceW}
            straightenDeg={straightenDeg}
          />

          <div className="px-0.5 text-[12px] leading-4 text-secondary">
            {errorText ? (
              <p className="text-danger" role="alert">{errorText}</p>
            ) : statusNotice ? (
              <p className="truncate text-primary" data-passport-saved="" role="status">{statusNotice}</p>
            ) : (
              <p data-passport-stage-hint="">{mode === 'sheet' ? COPY.sheetPrintHint : stageHint}</p>
            )}
          </div>
        </div>

        {/* Right: the document and its rules, the framing or the paper, the format, and the checks. */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.documentSection}</div>
            <Select
              className="w-full"
              label={COPY.documentSection}
              onChange={handleCountryChange}
              options={countryOptions}
              value={countryId}
            />

            {countryId === 'custom' ? (
              <div className="space-y-2 pt-0.5">
                <div className="grid grid-cols-2 gap-2">
                  <DraftNumberInput
                    label={COPY.widthMm}
                    max={150}
                    min={15}
                    onClamp={(typed, committed) => setCustomClampNotice(clampNoticeText(COPY.widthMm, typed, committed, 'mm'))}
                    onCommit={(widthMm) => {
                      setCustomClampNotice(null);
                      setStatusNotice(null);
                      setCustomSpec((prev) => clampCustomPassportSpec({ ...prev, widthMm }));
                    }}
                    step={1}
                    unit="mm"
                    value={customSpec.widthMm}
                  />
                  <DraftNumberInput
                    label={COPY.heightMm}
                    max={180}
                    min={15}
                    onClamp={(typed, committed) => setCustomClampNotice(clampNoticeText(COPY.heightMm, typed, committed, 'mm'))}
                    onCommit={(heightMm) => {
                      setCustomClampNotice(null);
                      setStatusNotice(null);
                      setCustomSpec((prev) => clampCustomPassportSpec({ ...prev, heightMm }));
                    }}
                    step={1}
                    unit="mm"
                    value={customSpec.heightMm}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <DraftNumberInput
                    label={COPY.headMm}
                    max={Math.max(5, customSpec.heightMm - 2)}
                    min={5}
                    onClamp={(typed, committed) => setCustomClampNotice(clampNoticeText(COPY.headMm, typed, committed, 'mm'))}
                    onCommit={(headHeightMm) => {
                      setCustomClampNotice(null);
                      setStatusNotice(null);
                      setCustomSpec((prev) => clampCustomPassportSpec({ ...prev, headHeightMm }));
                    }}
                    step={1}
                    unit="mm"
                    value={customSpec.headHeightMm}
                  />
                </div>
                <ClampNotice text={customClampNotice} />
              </div>
            ) : null}

            <div className="space-y-1 text-[12px] leading-4 text-secondary" data-passport-rules="">
              {ruleLines.map((line) => <p key={line}>{line}</p>)}
            </div>
          </div>

          {mode === 'single' ? (
            <div className="space-y-2">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.framingSection}</div>
              <div className="grid grid-cols-[64px_minmax(0,1fr)_40px] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.straighten}</span>
                <Slider
                  defaultValue={0}
                  label={COPY.straighten}
                  max={10}
                  min={-10}
                  onChange={(value) => setStraightenDeg(Math.round(value * 2) / 2)}
                  step={0.5}
                  value={straightenDeg}
                  valueText={`${straightenDeg.toFixed(1)}°`}
                />
                <span aria-hidden="true" className="numeric text-right text-[12px] text-primary">
                  {straightenDeg.toFixed(1)}°
                </span>
              </div>
              <div className="grid grid-cols-[64px_minmax(0,1fr)_40px] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.zoom}</span>
                <Slider
                  defaultValue={1}
                  disabled={!canZoom}
                  label={COPY.zoom}
                  max={framing.maxZoom}
                  min={framing.minZoom}
                  onChange={(value) => setZoom(Math.round(value * 100) / 100)}
                  step={0.01}
                  value={effectiveZoom}
                  valueText={`${Math.round(effectiveZoom * 100)}%`}
                />
                <span aria-hidden="true" className="numeric text-right text-[12px] text-primary">
                  {Math.round(effectiveZoom * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  className="mo-press inline-flex h-7 items-center gap-1.5 rounded-inner bg-control-fill px-2.5 text-[12px] text-primary hover:bg-control-fill-hover"
                  onClick={handleTurn90}
                  type="button"
                >
                  <RotateCw aria-hidden size={12} />
                  <span>{COPY.turn90}</span>
                </button>
                <button
                  className="mo-press inline-flex h-7 items-center rounded-inner bg-control-fill px-2.5 text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary disabled:pointer-events-none disabled:opacity-45"
                  disabled={!isFramingChanged}
                  onClick={handleResetFraming}
                  type="button"
                >
                  {COPY.resetFraming}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sheetSection}</div>
              <Select
                className="w-full"
                label={COPY.sheetSection}
                onChange={(next) => {
                  if (next === 'photo-10-15' || next === 'photo-4-6' || next === 'a4' || next === 'letter') {
                    setPaper(next);
                  }
                }}
                options={paperOptions}
                value={paper}
              />
              <Switch
                checked={cutLines}
                disabled={sheetLayout.count === 0}
                disabledReason={sheetUnavailableReason ?? undefined}
                label={COPY.cutLines}
                onChange={(event) => setCutLines(event.target.checked)}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-secondary">{COPY.formatSection}</span>
            <ToggleGroup
              items={[
                { label: 'JPEG', value: 'jpeg' },
                { label: 'PNG', value: 'png' },
              ]}
              label={COPY.formatSection}
              onValueChange={(value) => {
                if (value === 'jpeg' || value === 'png') setFormat(value);
              }}
              value={format}
            />
          </div>

          {/* What to look at: a tick, or a hint in full ink. */}
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.checksSection}</div>
            <ul className="space-y-1.5" data-passport-checks="">
              {checks.map((item) => (
                <li
                  className={`flex items-start gap-2 text-[12px] leading-4 ${item.status === 'warn' ? 'text-primary' : 'text-secondary'}`}
                  data-passport-check={item.id}
                  data-passport-check-status={item.status}
                  key={item.id}
                >
                  {item.status === 'warn'
                    ? <AlertCircle aria-hidden className="mt-0.5 shrink-0" size={13} />
                    : <Check aria-hidden className="mt-0.5 shrink-0 text-muted" size={13} />}
                  <span>{item.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </form>
    </>
  );
}

/** File ▸ Passport or ID Photo…: exact-millimetre framing, on-device outline guides, plain checks, and 300-ppi export or sheet. */
export function PassportPhotoDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelExportRef = useRef<(() => void) | null>(null);
  const printSheetRef = useRef<(() => void) | null>(null);
  const busyRef = useRef(false);
  const [subtitle, setSubtitle] = useState('');
  const [footerState, setFooterState] = useState<PassportFooterState>({ mode: 'single', sheetUnavailableReason: null });
  const [busyState, setBusyState] = useState({ busy: false, showProgress: false });

  const handleBusyChange = useCallback((busy: boolean, showProgress: boolean) => {
    busyRef.current = busy;
    setBusyState({ busy, showProgress });
  }, []);

  // Intercept Cmd/Ctrl+P while the dialog is open so the browser prints the prepared sheet rather than modal chrome.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (event.repeat || busyRef.current) return;
        printSheetRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const handleCancel = useCallback(() => {
    if (cancelExportRef.current) {
      cancelExportRef.current();
      return;
    }
    onOpenChange(false);
  }, [onOpenChange]);

  const { mode, sheetUnavailableReason } = footerState;
  const sheetUnavailable = sheetUnavailableReason !== null;

  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleCancel} type="button">
            {COPY.cancel}
          </button>
          {mode === 'sheet' ? (
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
              disabled={sheetUnavailable}
              type="button"
              {...busyRefusal(busyState.busy, () => {
                if (!sheetUnavailable) printSheetRef.current?.();
              })}
              title={sheetUnavailableReason ?? undefined}
            >
              <Printer aria-hidden size={13} />
              <span>{COPY.printSheet}</span>
            </button>
          ) : null}
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={sheetUnavailable}
            form={formId}
            ref={submitRef}
            type="submit"
            {...busyRefusal(busyState.busy)}
            title={sheetUnavailableReason ?? undefined}
          >
            <SteadyLabel
              busy={busyState.showProgress}
              rest={mode === 'sheet' ? COPY.saveSheet : COPY.savePhoto}
              working={COPY.preparing}
            />
          </button>
        </>
      )}
      icon={UserRound}
      initialFocusRef={submitRef}
      onOpenChange={(next) => {
        if (!next) cancelExportRef.current?.();
        onOpenChange(next);
      }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      {open ? (
        <PassportPhotoBody
          cancelExportRef={cancelExportRef}
          formId={formId}
          key={visit}
          onBusyChange={handleBusyChange}
          onFooterStateChange={setFooterState}
          onSubtitle={setSubtitle}
          printSheetRef={printSheetRef}
        />
      ) : null}
    </Dialog>
  );
}
