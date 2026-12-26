import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, PenTool } from 'lucide-react';

import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { commitColoringPageGroup } from '@/lib/coloringPage/coloringPageLayerPlan';
import { buildColoringPageSvg, computeColoringPagePdfLayout, encodeColoringPagePdf } from '@/lib/coloringPage/coloringPagePdf';
import { ColoringPageCancelledError, DEFAULT_COLORING_PAGE_OPTIONS, PAINT_COLORS_MAX, PAINT_COLORS_MIN, type ColoringPageKind, type ColoringPageOptions, type ColoringPagePaperSize, type ColoringPageResult, type ColoringPageScope, type ColoringPageSubjectGuide } from '@/lib/coloringPage/coloringPageTypes';
import { createColoringPageSession, type ColoringPageSession } from '@/lib/coloringPage/coloringPageWorkerClient';
import { downloadBlob, stripExportExtension, type PixelBuffer } from '@/lib/export/exportFormats';
import { defaultExportPaper } from '@/lib/export/quickPresets';
import { closeColoringPage, useColoringPageDialog } from '@/lib/shell/coloringPageState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { readSmall } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

const READ_COPY = {
  busy: 'Finish the current edit first, then open Coloring Page.',
  noPhoto: 'Could not read the photo. Try again.',
  unread: 'Could not read the photo. Try again.',
} as const;

function rgbaUrl(w: number, h: number, data: Uint8Array): string | null {
  if (w <= 0 || h <= 0 || typeof document === 'undefined' || typeof ImageData === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { colorSpace: 'srgb' }); if (!ctx) return null;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
  try { return c.toDataURL('image/png'); } catch { return null; }
}

function extractFaceBoxes(fg: FaceConfidenceGridV1 | null) {
  if (!fg || fg.portraitEvidence !== true || fg.grid.length !== 256 * 256) return [];
  const { padLeft, padTop, resizedWidth: rw, resizedHeight: rh } = fg.preprocess;
  if (rw <= 0 || rh <= 0) return [];
  let x0 = 256; let x1 = -1; let y0 = 256; let y1 = -1;
  for (let y = Math.max(0, Math.floor(padTop)); y < Math.min(256, Math.ceil(padTop + rh)); y += 1) for (let x = Math.max(0, Math.floor(padLeft)); x < Math.min(256, Math.ceil(padLeft + rw)); x += 1) if (fg.grid[y * 256 + x]! >= 0.45) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return x1 >= x0 ? [{ x: Math.max(0, (x0 - padLeft) / rw), y: Math.max(0, (y0 - padTop) / rh), width: Math.min(1, (x1 - x0 + 1) / rw), height: Math.min(1, (y1 - y0 + 1) / rh) }] : [];
}

function ColoringPageSheet() {
  const doc = useEditorStore((s) => s.document);
  const docId = doc?.id ?? null;
  const [source, setSource] = useState<{ document: Document; pixels: PixelBuffer; key: string; url: string | null } | null>(null);
  const [guide, setGuide] = useState<ColoringPageSubjectGuide | null>(null);
  const [options, setOptions] = useState<ColoringPageOptions>(() => ({ ...DEFAULT_COLORING_PAGE_OPTIONS, paperSize: defaultExportPaper() === 'letter' ? 'letter' : 'a4' }));
  const [resultEntry, setResultEntry] = useState<{ readonly key: string; readonly value: ColoringPageResult } | null>(null);
  const [status, setStatus] = useState('Reading the photo…'); const [progress, setProgress] = useState<number | null>(null);
  const [working, setWorking] = useState(true); const [keeping, setKeeping] = useState(false);
  const [before, setBefore] = useState(false); const [printZoom, setPrintZoom] = useState(false);

  const sessionRef = useRef<ColoringPageSession | null>(null); const keepAbortRef = useRef<AbortController | null>(null); const focusRef = useRef<HTMLButtonElement | null>(null);
  const attachKindFocus = useCallback((el: HTMLDivElement | null) => { focusRef.current = el?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]') ?? null; }, []);
  const handleClose = useCallback(() => { keepAbortRef.current?.abort(); sessionRef.current?.dispose(); sessionRef.current = null; closeColoringPage(); }, []);

  useEffect(() => { if (!doc) handleClose(); }, [doc, handleClose]);

  const result = resultEntry?.value ?? null;
  const thumbUrl = useMemo(() => (result?.referenceImage ? rgbaUrl(result.referenceImage.width, result.referenceImage.height, result.referenceImage.rgba) : null), [result?.referenceImage]);
  const layout = useMemo(() => (result ? computeColoringPagePdfLayout(result, options.paperSize) : null), [result, options.paperSize]);
  const svgUrl = useMemo(() => (result ? URL.createObjectURL(new Blob([buildColoringPageSvg(result, options.paperSize, thumbUrl)], { type: 'image/svg+xml;charset=utf-8' })) : null), [result, options.paperSize, thumbUrl]);
  useEffect(() => () => { if (svgUrl) URL.revokeObjectURL(svgUrl); }, [svgUrl]);

  useEffect(() => {
    if (!docId) return undefined;
    const abort = new AbortController(); const session = createColoringPageSession(); sessionRef.current = session;
    setSource(null); setGuide(null); setResultEntry(null); setWorking(true); setProgress(null); setBefore(false); setStatus('Reading the photo…');
    void (async () => {
      try {
        const read = await readOpenPhoto(READ_COPY, abort.signal, async (compositor, photo) => {
          const sample = await readSmall(compositor, photo, 1280, abort.signal);
          return sample && sample.width > 0 && sample.height > 0 ? { document: photo.document, sample } : null;
        });
        if (abort.signal.aborted) return;
        if (typeof read === 'string') { setWorking(false); setStatus(read); return; }
        const pixels: PixelBuffer = { width: read.sample.width, height: read.sample.height, data: new Uint8Array(read.sample.data) };
        setSource({ document: read.document, pixels, key: `${read.document.id}-${read.document.revision.toString()}`, url: rgbaUrl(pixels.width, pixels.height, pixels.data) });
        const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
        if (abort.signal.aborted) return;
        let fg: FaceConfidenceGridV1 | null = null;
        const cutout = await runSubjectCutoutWorker({ width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data), documentId: read.document.id }, abort.signal, (g) => { fg = g; });
        if (abort.signal.aborted) return;
        const subjectAlpha = cutout?.alpha?.length === pixels.width * pixels.height ? cutout.alpha : null;
        const faceBoxes = extractFaceBoxes(fg);
        if (subjectAlpha || faceBoxes.length) setGuide({ subjectAlpha, ...(faceBoxes.length ? { faceBoxes } : {}), width: pixels.width, height: pixels.height });
      } catch { if (!abort.signal.aborted) { setWorking(false); setStatus('Could not read the photo. Try again.'); } }
    })();
    return () => { abort.abort(); keepAbortRef.current?.abort(); session.dispose(); if (sessionRef.current === session) sessionRef.current = null; };
  }, [docId]);

  const { kind, detail, colorCount, scope, paperSize } = options;
  const workerPaper: ColoringPagePaperSize = kind === 'paint-by-numbers' ? paperSize : 'a4';
  const requestKey = source ? `${source.key}|${guide ? 'g' : 'n'}|${kind}|${detail.toString()}|${colorCount.toString()}|${scope}|${workerPaper}` : '';

  useEffect(() => {
    if (!source || !sessionRef.current) return undefined;
    const abort = new AbortController(); setWorking(true); setProgress(null); let pTimer: number | null = null;
    const delay = window.setTimeout(() => {
      const started = Date.now();
      pTimer = window.setTimeout(() => { if (!abort.signal.aborted) { setStatus('Drawing outlines…'); setProgress((p) => p ?? 0.15); } }, 950);
      void sessionRef.current?.run({ photoKey: source.key, rgba: source.pixels.data, width: source.pixels.width, height: source.pixels.height, guide, options: { kind, detail, colorCount, scope, paperSize: workerPaper }, signal: abort.signal, onProgress: (p) => { if (!abort.signal.aborted && Date.now() - started >= 950) { setStatus('Drawing outlines…'); setProgress(p); } } }).then(
        (next) => { if (!abort.signal.aborted) { if (pTimer) window.clearTimeout(pTimer); setResultEntry({ key: requestKey, value: next }); setWorking(false); setProgress(null); setStatus(''); } },
        (err) => { if (!abort.signal.aborted && !(err instanceof ColoringPageCancelledError)) { if (pTimer) window.clearTimeout(pTimer); setWorking(false); setProgress(null); setStatus('Could not read the photo. Try again.'); } },
      );
    }, 55);
    return () => { window.clearTimeout(delay); if (pTimer) window.clearTimeout(pTimer); abort.abort(); };
  }, [source, guide, kind, detail, colorCount, scope, workerPaper, requestKey]);

  const isCurrent = Boolean(source && resultEntry && resultEntry.key === requestKey);
  const canKeep = Boolean(isCurrent && !working && !keeping);

  const handleSavePdf = async (paper: ColoringPagePaperSize) => {
    if (!canKeep || !result || !source) return;
    try {
      const pdf = await encodeColoringPagePdf(result, paper, thumbUrl);
      downloadBlob(new Blob([pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer], { type: 'application/pdf' }), `${stripExportExtension(source.document.name || 'photo')}-${result.kind === 'paint-by-numbers' ? 'paint-by-numbers' : 'coloring-page'}-${paper}.pdf`);
      shopReadyPort()?.notify(`Saved ${paper === 'a4' ? 'A4' : 'Letter'} PDF.`, 'info');
    } catch { setStatus('Could not save the PDF. Try again.'); }
  };

  const handleKeep = async () => {
    if (!canKeep || !source || !result) return;
    if (useEditorStore.getState().document !== source.document) { setStatus('The photo changed. Open Coloring Page again.'); return; }
    const ac = new AbortController(); keepAbortRef.current = ac; setKeeping(true); setStatus('Adding vector layers…');
    try {
      const out = await commitColoringPageGroup(source.document, result, useEditorStore.getState().resourceBridge?.maxTextureSize ?? 4096, ac.signal);
      if (ac.signal.aborted) return;
      if (!out.ok) { setStatus(out.reason); setKeeping(false); return; }
      shopReadyPort()?.markDirty();
      shopReadyPort()?.notify(result.kind === 'paint-by-numbers' ? 'Added Paint by Numbers as editable vector layers.' : 'Added Coloring Page as editable vector layers.', 'info');
      handleClose();
    } catch (e) { if (!ac.signal.aborted && !(e instanceof ColoringPageCancelledError)) { setStatus('Could not keep the coloring page. Try again.'); setKeeping(false); } }
  };

  const beforePress = useBeforePress({ showing: before, onChange: setBefore });
  const colorReadout = result?.kind === 'paint-by-numbers' && result.palette.length !== colorCount ? `${result.palette.length.toString()} of ${colorCount.toString()}` : colorCount.toString();
  const paperLabel = paperSize === 'a4' ? 'A4' : 'Letter';
  const isLandscape = source ? source.pixels.width > source.pixels.height : (doc ? doc.width > doc.height : true);

  return (
    <Dialog icon={PenTool} initialFocusRef={focusRef} onOpenChange={(o) => { if (!o) handleClose(); }} open subtitle={`${paperLabel} · ${isLandscape ? 'Landscape' : 'Portrait'}`} surfaceWidthClass="w-[min(880px,calc(100vw-24px))]" title="Coloring Page" tone="tool" footer={
      <><button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">Cancel</button><button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} data-coloring-keep="" type="button" {...busyRefusal(!canKeep, () => { void handleKeep(); })}>Keep</button></>
    }>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_272px]" data-coloring-dialog-body="">
        <div className="flex h-[440px] flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup items={[{ label: 'Fit page', value: 'fit' }, { label: '100% print', value: '100' }]} label="Preview scale" onValueChange={(v) => setPrintZoom(v === '100')} value={printZoom ? '100' : 'fit'} />
            <button aria-disabled={!source || keeping || undefined} aria-pressed={before} className={`focus-ring mo-press inline-flex h-7 shrink-0 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim ${before ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill'}`} data-coloring-before="" type="button" {...(source && !keeping ? beforePress : {})}><Eye aria-hidden="true" className="h-3.5 w-3.5" />Before</button>
          </div>
          <div className="min-h-0 flex-1">
            {before && source?.url ? (
              <div className="flex h-full w-full items-center justify-center overflow-auto rounded-floating bg-canvas p-4"><img alt="Original photo" className="max-h-[410px] max-w-full rounded object-contain shadow-floating" data-coloring-preview-photo="" src={source.url} /></div>
            ) : !result || !layout || !svgUrl ? (
              <div className="flex h-full w-full items-center justify-center rounded-floating bg-canvas p-6 text-[12px] text-secondary">Reading the photo…</div>
            ) : (
              <div className={`flex h-full w-full rounded-floating bg-canvas p-4 ${printZoom ? 'items-start justify-start overflow-auto' : 'items-center justify-center overflow-hidden'}`} data-coloring-paper-stage={paperSize}>
                <div className="relative shrink-0 overflow-hidden rounded-[2px] bg-[#ffffff] shadow-floating" data-coloring-paper-sheet="" style={printZoom ? { width: `${Math.round((layout.pageWidthPt * 96) / 72).toString()}px`, height: `${Math.round((layout.pageHeightPt * 96) / 72).toString()}px` } : { aspectRatio: `${layout.pageWidthPt.toFixed(2)} / ${layout.pageHeightPt.toFixed(2)}`, height: layout.landscape ? 'auto' : '100%', maxHeight: '100%', maxWidth: '100%', width: layout.landscape ? '100%' : 'auto' }}>
                  <img alt={result.kind === 'paint-by-numbers' ? 'Paint by numbers' : 'Coloring page'} className="block h-full w-full" data-coloring-preview-svg="" draggable={false} src={svgUrl} />
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5" ref={attachKindFocus}><span className={DIALOG_SECTION_LABEL_CLASS}>Kind</span><ToggleGroup items={[{ disabled: keeping, label: 'Coloring page', value: 'coloring' }, { disabled: keeping, label: 'Paint by numbers', value: 'paint-by-numbers' }]} label="Kind" onValueChange={(v) => setOptions((c) => ({ ...c, kind: v as ColoringPageKind }))} value={kind} /></div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[12px]"><span className="text-secondary">Detail</span>{result ? <span className="numeric text-muted">{result.quality.regionCount.toString()} {result.quality.regionCount === 1 ? 'field' : 'fields'}</span> : null}</div>
              <Slider defaultValue={DEFAULT_COLORING_PAGE_OPTIONS.detail} disabled={keeping} label="Detail" max={100} min={0} onChange={(v) => setOptions((c) => ({ ...c, detail: Math.round(v) }))} step={1} value={detail} valueText={detail <= 25 ? 'Small children' : detail >= 75 ? 'Grown-ups' : `${detail.toString()}%`} />
              <div className="flex items-center justify-between text-[11px] text-muted"><span>Small children</span><span>Grown-ups</span></div>
            </div>
            {kind === 'paint-by-numbers' ? <div className="flex flex-col gap-1.5"><div className="flex items-baseline justify-between gap-2 text-[12px]"><span className="text-secondary">Colors</span><span className="numeric text-primary" data-coloring-color-readout="">{colorReadout}</span></div><Slider defaultValue={DEFAULT_COLORING_PAGE_OPTIONS.colorCount} disabled={keeping} label="Colors" max={PAINT_COLORS_MAX} min={PAINT_COLORS_MIN} onChange={(v) => setOptions((c) => ({ ...c, colorCount: Math.round(v) }))} step={1} value={colorCount} valueText={`${colorReadout} colors`} /></div> : null}
            {result?.hasSubject ? <div className="flex flex-col gap-1.5"><span className={DIALOG_SECTION_LABEL_CLASS}>What to draw</span><ToggleGroup items={[{ disabled: keeping, label: 'Whole photo', value: 'whole' }, { disabled: keeping, label: 'Subject only', value: 'subject' }]} label="What to draw" onValueChange={(v) => setOptions((c) => ({ ...c, scope: v as ColoringPageScope }))} value={scope} /></div> : null}
            {result && !result.quality.good && result.quality.message ? <div className="flex flex-col gap-2 rounded-floating border border-hairline bg-panel-raised p-3 text-[12px] leading-4 text-primary" data-coloring-quality-notice="" role="status"><p>{result.quality.message}</p>{result.quality.offerSubjectAlone && scope !== 'subject' ? <button className={`${BUTTON_SECONDARY} self-start`} data-coloring-use-subject="" onClick={() => setOptions((c) => ({ ...c, scope: 'subject' }))} type="button">Use subject alone</button> : null}</div> : null}
            {status || progress !== null ? <div className="flex flex-col gap-1.5 text-[12px] leading-4 text-secondary" role="status"><span>{progress !== null ? `${status || 'Drawing outlines…'} ${Math.round(progress * 100).toString()}%` : status}</span>{progress !== null ? <div className="h-1 w-full overflow-hidden rounded-full bg-control-track"><div className="h-full bg-action transition-all duration-150" style={{ width: `${Math.round(progress * 100).toString()}%` }} /></div> : null}</div> : null}
          </div>
          <div className="flex flex-col gap-2 border-t border-hairline pt-3">
            <div className="flex items-center justify-between gap-2"><span className={DIALOG_SECTION_LABEL_CLASS}>Print page</span><ToggleGroup items={[{ disabled: keeping, label: 'A4', value: 'a4' }, { disabled: keeping, label: 'Letter', value: 'letter' }]} label="Print page" onValueChange={(v) => setOptions((c) => ({ ...c, paperSize: v as ColoringPagePaperSize }))} value={paperSize} /></div>
            <button aria-disabled={!canKeep || undefined} className={`${BUTTON_SECONDARY} w-full justify-center`} data-coloring-save-pdf={paperSize} onClick={() => { if (canKeep) void handleSavePdf(paperSize); }} type="button"><Download aria-hidden="true" className="h-3.5 w-3.5" />Save {paperLabel} PDF</button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function ColoringPageDialog() { return useColoringPageDialog((s) => s.open) ? <ColoringPageSheet /> : null; }
