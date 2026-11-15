import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { GeneralImageRetry } from './GeneralImageRetry';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCapture, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import {
  generalImageAreaClipPath,
  generalImageAreaRegionFrame,
  generalImageResultMatchesAreaDocument,
  useGeneralImageAreaPreview,
} from './generalImageAreaPreview';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

const draftPresenters = new Set<object>();

// Progress and the result overlap while checking; either one keeps ordinary canvas suggestions out of the way.
function useDraftPresence(presented: boolean): void {
  useLayoutEffect(() => {
    if (!presented) return undefined;
    const owner = {};
    draftPresenters.add(owner);
    publishCanvasDraftPresence(true);
    return () => {
      draftPresenters.delete(owner);
      publishCanvasDraftPresence(draftPresenters.size > 0);
    };
  }, [presented]);
}

export interface GeneralImageCanvasResultProps {
  readonly candidateId: string;
  readonly pixels: GeneralImagePixels;
  /** The document the result was made from; the layer shows only over that document. */
  readonly documentId: string;
  readonly sourceCapture?: GeneralImageCapture | null;
  readonly areaScoped?: boolean;
  /** The action bar's own Keep label, or null when its conditions do not allow keeping. */
  readonly keepLabel: string | null;
  readonly keepDescriptionId?: string;
  readonly busy: boolean;
  readonly advice?: string;
  readonly keepBlockedReason?: string | null;
  readonly onKeep: () => void;
  readonly onTryAgain: (reason: string) => void;
  readonly onRequestRetry?: () => void;
  readonly onDiscard: () => void;
  /** Reports the result owning canvas controls; narrow sheets leave those controls in the panel. */
  readonly onPresentedChange?: (candidateId: string | null) => void;
}

/** Where a document rectangle sits in the canvas area: the editor viewport's own projection. */
export function generalImageCanvasResultFrame(viewport: Readonly<{ zoom: number; panX: number; panY: number }>, size: Readonly<{ width: number; height: number }>) {
  return { left: viewport.panX, top: viewport.panY, width: size.width * viewport.zoom, height: size.height * viewport.zoom };
}

function useResultUrl(pixels: GeneralImagePixels | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const data = pixels ? decodeGeneralImagePixels(pixels) : null;
    if (!pixels || !data) { setUrl(null); return undefined; }
    const next = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' }));
    setUrl(next);
    return () => { URL.revokeObjectURL(next); };
  }, [pixels]);
  return url;
}

/**
 * Reports a view’s presentation boundary and clears it on unmount. The host decides whether its controls can
 * appear over the current document, so the panel retains a fallback when the canvas cannot own them.
 */
function usePresentedReport<T>(value: T, idle: T, report: ((value: T) => void) | undefined): void {
  const latest = useRef(report);
  latest.current = report;
  useLayoutEffect(() => {
    latest.current?.(value);
    return () => { latest.current?.(idle); };
  }, [idle, value]);
}

/** A result is shown only over the photo it was made from, at the proportions it was captured. */
function resultMatchesDocument(openDocument: Readonly<{ id: string; width: number; height: number }> | null, documentId: string, pixels: Readonly<{ width: number; height: number }>): boolean {
  return openDocument !== null && openDocument.id === documentId
    && Math.abs(openDocument.width * pixels.height - openDocument.height * pixels.width) <= 0.01 * openDocument.width * pixels.height;
}

export type GeneralImageCanvasProgressStep = 'planning' | 'editing' | 'checking' | 'working';

export interface GeneralImageCanvasProgressProps {
  readonly step: GeneralImageCanvasProgressStep;
  /** The newest attempt, shown over the photo while work continues. */
  readonly latest: Readonly<{ id: string; number: number; pixels: GeneralImagePixels }> | null;
  readonly documentId: string;
  readonly sourceCapture?: GeneralImageCapture | null;
  /** Told whether the progress layer is mounted over the photo. */
  readonly onPresentedChange?: (presented: boolean) => void;
  /**
   * MAGIC1 E2: the regions the worker has reported for this request, in the captured source's pixels, with the size of
   * that source. Each is outlined over the photo where it is; nothing is drawn that the worker did not report.
   */
  readonly regions?: readonly Readonly<{ id: string; bounds: Readonly<{ x: number; y: number; width: number; height: number }> }>[];
  readonly sourceSize?: Readonly<{ width: number; height: number }> | null;

}

/** A region's place inside the photo's frame, as fractions of the source it was found in; null when it cannot be placed. */
export function generalImageRegionFrame(bounds: Readonly<{ x: number; y: number; width: number; height: number }>, source: Readonly<{ width: number; height: number }>) {
  if (!(source.width > 0 && source.height > 0 && bounds.width > 0 && bounds.height > 0)) return null;
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp(bounds.x / source.width * 100), top = clamp(bounds.y / source.height * 100);
  const right = clamp((bounds.x + bounds.width) / source.width * 100), bottom = clamp((bounds.y + bounds.height) / source.height * 100);
  return right > left && bottom > top ? { left: `${String(left)}%`, top: `${String(top)}%`, width: `${String(right - left)}%`, height: `${String(bottom - top)}%` } : null;
}

/**
 * The latest draft and reported regions stay over the source photo while the panel owns the working controls.
 * This layer changes no document pixels or History.
 */
export function GeneralImageCanvasProgress({ step, latest, documentId, sourceCapture = null, onPresentedChange, regions = [], sourceSize = null }: GeneralImageCanvasProgressProps) {
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const areaPreview = useGeneralImageAreaPreview(sourceCapture, latest?.pixels ?? null);
  const fullUrl = useResultUrl(areaPreview.areaEdit ? null : latest?.pixels ?? null);
  const fallbackAreaUrl = useResultUrl(areaPreview.areaEdit && !areaPreview.patchUrl ? latest?.pixels ?? null : null);
  const url = areaPreview.areaEdit ? (areaPreview.patchUrl ?? fallbackAreaUrl) : fullUrl;
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  usePresentedReport(host !== null && openDocument !== null && openDocument.id === documentId, false, onPresentedChange);
  const presented = host !== null && openDocument !== null && openDocument.id === documentId;
  useDraftPresence(presented);
  if (!host || openDocument === null || openDocument.id !== documentId) return null;
  const matches = latest !== null && (areaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaPreview.areaEdit, latest.pixels) && areaPreview.frameStyle !== null
    : resultMatchesDocument(openDocument, documentId, latest.pixels));
  const drawn = latest !== null && url !== null && matches;
  // Regions are placed by proportion of the source they were found in, or projected from the area crop into the full photo.
  const outlined = areaPreview.areaEdit
    ? regions.flatMap((region, index) => {
        const frame = generalImageAreaRegionFrame(region.bounds, areaPreview.areaEdit!);
        return frame ? [{ id: region.id, number: index + 1, frame }] : [];
      })
    : sourceSize !== null && resultMatchesDocument(openDocument, documentId, sourceSize) ? regions.flatMap((region, index) => {
        const frame = generalImageRegionFrame(region.bounds, sourceSize);
        return frame ? [{ id: region.id, number: index + 1, frame }] : [];
      }) : [];
  return createPortal(<section aria-label={COPY.progressRegion} data-general-image-canvas-progress={step} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    {drawn ? <div className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      <img alt={COPY.attemptAlt(latest!.number)} src={url} draggable={false} className={areaPreview.areaEdit ? 'absolute select-none' : 'absolute inset-0 h-full w-full select-none checkerboard'} style={areaPreview.areaEdit ? areaPreview.frameStyle ?? undefined : undefined} />
      <span aria-hidden="true" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{step === 'checking' ? COPY.checkingDraft : COPY.attemptLabel(latest!.number)}</span>
    </div> : null}
    {/* Above the attempt, so what was found stays in view while an edit is shown. */}
    {outlined.length ? <div data-general-image-canvas-regions={String(outlined.length)} className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      {outlined.map(region => <div key={region.id} data-general-image-canvas-region={region.id} className="absolute rounded-sm border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] animate-fade-in motion-reduce:animate-none" style={region.frame}>
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-black/70 px-1 text-[10px] font-medium leading-4 text-white">{String(region.number)}</span>
      </div>)}
    </div> : null}

  </section>, host);
}

function containComparisonKeys(event: KeyboardEvent<HTMLElement>): void {
  if (!event.ctrlKey && !event.metaKey && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) event.stopPropagation();
}

/**
 * The result covers the source photo until Before is held or Compare clips it. The layer changes no document
 * pixels or History; Keep delegates to the same checked publication used by the panel.
 */
export function GeneralImageCanvasResult({ candidateId, pixels, documentId, sourceCapture = null, areaScoped = false, keepLabel, keepDescriptionId, busy, advice, keepBlockedReason, onKeep, onTryAgain, onRequestRetry, onDiscard, onPresentedChange }: GeneralImageCanvasResultProps) {
  const id = useId();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const areaPreview = useGeneralImageAreaPreview(sourceCapture, pixels);
  const fullUrl = useResultUrl(areaPreview.areaEdit ? null : pixels);
  const fallbackAreaUrl = useResultUrl(areaPreview.areaEdit && !areaPreview.patchUrl ? pixels : null);
  const url = areaPreview.areaEdit ? (areaPreview.patchUrl ?? fallbackAreaUrl) : fullUrl;
  const [split, setSplit] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [before, setBefore] = useState(false);
  const [choosingReason, setChoosingReason] = useState(false);
  const [controlsOnPhoto, setControlsOnPhoto] = useState(() => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(min-width: 1024px)');
    const changed = () => { setControlsOnPhoto(media.matches); setBefore(false); };
    changed(); media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  useEffect(() => { setSplit(0); setComparing(false); setBefore(false); setChoosingReason(false); }, [candidateId]);
  const matches = areaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaPreview.areaEdit, pixels) && areaPreview.frameStyle !== null
    : resultMatchesDocument(openDocument, documentId, pixels);
  const presented = host !== null && url !== null && matches;
  usePresentedReport(presented && controlsOnPhoto ? candidateId : null, null, onPresentedChange);
  useDraftPresence(presented);
  if (!presented) return null;
  const frame = generalImageCanvasResultFrame(viewport, openDocument!);
  const showAreaLine = areaScoped || areaPreview.areaScoped;
  const activeSplit = comparing && controlsOnPhoto ? split : 0;
  const imageClipPath = areaPreview.areaEdit
    ? generalImageAreaClipPath(areaPreview.areaEdit.cropRect, openDocument!.width, activeSplit, before)
    : `inset(0 0 0 ${String(before ? 100 : activeSplit)}%)`;
  // The photo stays in view: the actions are one compact bar at the top of the canvas area and the slider sits on the
  // image's own bottom edge. (A live run showed a card over the lower half of the photo hiding what was being judged.)
  return createPortal(<section aria-label={COPY.region} data-general-image-canvas-result={candidateId} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden" onPointerDown={event => event.stopPropagation()} onKeyDown={containComparisonKeys} onKeyUp={containComparisonKeys}>
    <div className="absolute" style={frame}>
      <img alt={COPY.resultAlt} src={url} draggable={false} className={areaPreview.areaEdit ? 'absolute select-none' : 'absolute inset-0 h-full w-full select-none checkerboard'} style={{ ...(areaPreview.areaEdit ? areaPreview.frameStyle : {}), clipPath: imageClipPath }} />
      {comparing && controlsOnPhoto ? <><div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <span aria-hidden="true" className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.before}</span>
      <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.after}</span>
      <input aria-label={COPY.slider} id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="pointer-events-auto absolute inset-x-0 bottom-0 min-h-11 w-full" onChange={event => setSplit(Number(event.target.value))} /></> : null}
    </div>
    {controlsOnPhoto ? <div data-general-image-canvas-result-bar="true" className="pointer-events-auto absolute inset-x-8 top-8 mx-auto grid w-fit max-w-[calc(100%-4rem)] gap-2 rounded-lg border border-border bg-panel-raised px-3 py-2 shadow-xl">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={before} onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture?.(event.pointerId); setBefore(true); }}
          onPointerUp={() => setBefore(false)} onPointerCancel={() => setBefore(false)} onLostPointerCapture={() => setBefore(false)} onBlur={() => setBefore(false)}
          onKeyDown={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); setBefore(true); } }}
          onKeyUp={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); setBefore(false); } }}>{COPY.before}</button>
        <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={comparing} onClick={() => { setComparing(value => !value); setSplit(0); }}>{COPY.compare}</button>
        {keepLabel ? <button type="button" aria-describedby={keepDescriptionId} className={ASK_PRIMARY_CLASS} disabled={busy || before || !!keepBlockedReason} onClick={onKeep}>{busy ? COPY.keeping : keepLabel}</button> : null}
        <button type="button" className={ASK_CONTROL_CLASS} aria-expanded={onRequestRetry ? undefined : choosingReason} disabled={busy} onClick={() => onRequestRetry ? onRequestRetry() : setChoosingReason(value => !value)}>{COPY.tryAgain}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={busy} onClick={onDiscard}>{COPY.discard}</button>
      </div>
      {showAreaLine ? <p data-general-image-area-preserved="true" className="max-w-xl text-[12px] leading-4 text-secondary">{COPY.onlyMarkedAreaChanged}</p> : null}
      {advice ? <p data-general-image-review-advice="true" role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{advice}</p> : null}
      {keepBlockedReason ? <p role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{keepBlockedReason}</p> : null}
      {choosingReason ? <GeneralImageRetry busy={busy} onCorrection={text => { setChoosingReason(false); onTryAgain(text); }} /> : null}
    </div> : null}
  </section>, host);
}
