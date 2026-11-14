import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';

export interface GeneralImageCanvasResultProps {
  readonly candidateId: string;
  readonly pixels: GeneralImagePixels;
  /** The document the result was made from; the layer shows only over that document. */
  readonly documentId: string;
  readonly headline: string | null;
  /** The action bar's own Keep label, or null when its conditions do not allow keeping. */
  readonly keepLabel: string | null;
  readonly keepDescriptionId?: string;
  readonly busy: boolean;
  readonly onKeep: () => void;
  readonly onTryAgain: (reason: string) => void;
  readonly onDiscard: () => void;
  /** Told which result is drawn over the photo, and null once none is; the panel stops repeating what is mounted. */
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
 * Reports whether a layer is mounted over the photo. The value is what the layer itself rendered (a host, a
 * matching document, a decoded image), so a panel reading it never hides its own copy while nothing is on the photo.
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

export type GeneralImageCanvasProgressStep = 'planning' | 'editing' | 'checking';

export interface GeneralImageCanvasProgressProps {
  readonly step: GeneralImageCanvasProgressStep;
  readonly showControls?: boolean;
  /** When the task's own time limit ends, or null when it has none. */
  readonly deadlineAt: number | null;
  /** The newest attempt, shown over the photo while work continues. */
  readonly latest: Readonly<{ id: string; number: number; pixels: GeneralImagePixels }> | null;
  readonly documentId: string;
  readonly onStop: () => void;
  /** Told whether the progress layer is mounted over the photo. */
  readonly onPresentedChange?: (presented: boolean) => void;
  /**
   * MAGIC1 E2: the regions the worker has reported for this request, in the captured source's pixels, with the size of
   * that source. Each is outlined over the photo where it is; nothing is drawn that the worker did not report.
   */
  readonly regions?: readonly Readonly<{ id: string; bounds: Readonly<{ x: number; y: number; width: number; height: number }> }>[];
  readonly sourceSize?: Readonly<{ width: number; height: number }> | null;
  /** What the worker is doing now, in plain words (its active request), or null between requests. */
  readonly activity?: string | null;
  /** When this request started, for the elapsed time; null hides it. */
  readonly startedAt?: number | null;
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
 * ASK4: the work shown where the person is looking. A status pill names the step in plain words with the time left,
 * and the newest attempt is drawn over the photo as it arrives. Like the result layer it is a view only.
 */
export function GeneralImageCanvasProgress({ step, deadlineAt, latest, documentId, onStop, onPresentedChange, regions = [], sourceSize = null, activity = null, startedAt = null, showControls = true }: GeneralImageCanvasProgressProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const interval = window.setInterval(() => setNow(Date.now()), 1_000); return () => window.clearInterval(interval); }, []);
  const remainingMs = deadlineAt === null ? null : Math.max(0, deadlineAt - now);
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [showAttempt, setShowAttempt] = useState(true);
  const url = useResultUrl(latest?.pixels ?? null);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  usePresentedReport(host !== null && openDocument !== null && openDocument.id === documentId, false, onPresentedChange);
  const presented = host !== null && openDocument !== null && openDocument.id === documentId;
  useEffect(() => {
    publishCanvasDraftPresence(presented);
    return () => publishCanvasDraftPresence(false);
  }, [presented]);
  if (!host || openDocument === null || openDocument.id !== documentId) return null;
  const drawn = latest !== null && url !== null && showAttempt && resultMatchesDocument(openDocument, documentId, latest.pixels);
  // Regions are placed by proportion of the source they were found in, so they need a source of the photo's shape.
  const outlined = sourceSize !== null && resultMatchesDocument(openDocument, documentId, sourceSize) ? regions.flatMap((region, index) => {
    const frame = generalImageRegionFrame(region.bounds, sourceSize);
    return frame ? [{ id: region.id, number: index + 1, frame }] : [];
  }) : [];
  const elapsedMs = startedAt === null ? null : Math.max(0, now - startedAt);
  const steps: readonly GeneralImageCanvasProgressStep[] = ['planning', 'editing', 'checking'];
  return createPortal(<section aria-label={COPY.progressRegion} data-general-image-canvas-progress={step} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    {drawn ? <div className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      <img alt={COPY.attemptAlt(latest.number)} src={url} draggable={false} className="absolute inset-0 h-full w-full select-none" />
      <span aria-hidden="true" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.attemptLabel(latest.number)}</span>
    </div> : null}
    {/* Above the attempt, so what was found stays in view while an edit is shown. */}
    {outlined.length ? <div data-general-image-canvas-regions={String(outlined.length)} className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      {outlined.map(region => <div key={region.id} data-general-image-canvas-region={region.id} className="absolute rounded-sm border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] animate-fade-in motion-reduce:animate-none" style={region.frame}>
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-black/70 px-1 text-[10px] font-medium leading-4 text-white">{String(region.number)}</span>
      </div>)}
    </div> : null}
    {showControls ? <div className="pointer-events-auto absolute inset-x-8 top-8 mx-auto flex w-fit max-w-[calc(100%-4rem)] flex-wrap items-center gap-2 rounded-full border border-border bg-panel-raised px-3 py-1 shadow-xl">
      <ol className="flex flex-wrap items-center gap-2 text-[12px]" aria-label={COPY.steps}>
        {steps.map(item => <li key={item} aria-current={item === step ? 'step' : undefined} className={item === step ? 'font-semibold text-primary' : 'text-secondary'}>{COPY.step[item]}</li>)}
      </ol>
      {activity ? <span data-general-image-canvas-activity="true" className="border-l border-border pl-2 text-[12px] text-primary">{activity}</span> : null}
      {outlined.length ? <span className="text-[12px] text-secondary">{COPY.regionsFound(outlined.length)}</span> : null}
      {elapsedMs !== null ? <span className="numeric text-[12px] text-secondary">{COPY.elapsed(elapsedMs)}</span> : null}
      {/* Elapsed is the honest clock while the worker reports a start; the panel keeps the time left. */}
      {remainingMs !== null && elapsedMs === null ? <span className="numeric text-[12px] text-secondary">{COPY.timeLeft(remainingMs)}</span> : null}
      {latest ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} aria-pressed={!showAttempt} onClick={() => setShowAttempt(value => !value)}>{showAttempt ? COPY.showPhoto : COPY.showAttempt}</button> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={onStop}>{COPY.stop}</button>
    </div> : null}
  </section>, host);
}

/**
 * ASK3: the result over the photo. A DOM layer in the canvas area and nothing more: the live document stays
 * underneath as "before", and the result image is clipped by the slider as "after". It writes nothing to the
 * document, the renderer or history; Keep is the panel's own Keep.
 */
export function GeneralImageCanvasResult({ candidateId, pixels, documentId, headline, keepLabel, keepDescriptionId, busy, onKeep, onTryAgain, onDiscard, onPresentedChange }: GeneralImageCanvasResultProps) {
  const id = useId();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const url = useResultUrl(pixels);
  const [split, setSplit] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [before, setBefore] = useState(false);
  const [choosingReason, setChoosingReason] = useState(false);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  useEffect(() => { setSplit(0); setComparing(false); setBefore(false); setChoosingReason(false); }, [candidateId]);
  const presented = host !== null && url !== null && resultMatchesDocument(openDocument, documentId, pixels);
  usePresentedReport(presented ? candidateId : null, null, onPresentedChange);
  useEffect(() => {
    publishCanvasDraftPresence(presented);
    return () => publishCanvasDraftPresence(false);
  }, [presented]);
  if (!presented) return null;
  const frame = generalImageCanvasResultFrame(viewport, openDocument!);
  // The photo stays in view: the actions are one compact bar at the top of the canvas area and the slider sits on the
  // image's own bottom edge. (A live run showed a card over the lower half of the photo hiding what was being judged.)
  return createPortal(<section aria-label={COPY.region} data-general-image-canvas-result={candidateId} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden" onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}>
    <div className="absolute" style={frame}>
      <img alt={COPY.resultAlt} src={url} draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ clipPath: `inset(0 0 0 ${String(before ? 100 : comparing ? split : 0)}%)` }} />
      {comparing ? <><div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <span aria-hidden="true" className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.before}</span>
      <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.after}</span>
      <input aria-label={COPY.slider} id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="pointer-events-auto absolute inset-x-0 bottom-0 min-h-11 w-full" onChange={event => setSplit(Number(event.target.value))} /></> : null}
    </div>
    <div data-general-image-canvas-result-bar="true" className="pointer-events-auto absolute inset-x-8 top-8 mx-auto grid w-fit max-w-[calc(100%-4rem)] gap-2 rounded-lg border border-border bg-panel-raised px-3 py-2 shadow-xl">
      <div className="flex flex-wrap items-center gap-2">
        {headline ? <p className="min-w-0 flex-1 basis-40 text-[12px] font-medium leading-4 text-primary">{headline}</p> : null}
        <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={before} onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture?.(event.pointerId); setBefore(true); }}
          onPointerUp={() => setBefore(false)} onPointerCancel={() => setBefore(false)} onLostPointerCapture={() => setBefore(false)} onBlur={() => setBefore(false)}
          onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setBefore(true); } }}
          onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setBefore(false); } }}>{COPY.before}</button>
        <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={comparing} onClick={() => { setComparing(value => !value); setSplit(0); }}>{COPY.compare}</button>
        {keepLabel ? <button type="button" aria-describedby={keepDescriptionId} className={ASK_PRIMARY_CLASS} disabled={busy || before} onClick={onKeep}>{keepLabel}</button> : null}
        <button type="button" className={ASK_CONTROL_CLASS} aria-expanded={choosingReason} disabled={busy} onClick={() => setChoosingReason(value => !value)}>{COPY.tryAgain}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={busy} onClick={onDiscard}>{COPY.discard}</button>
      </div>
      {choosingReason ? <div role="group" aria-label={COPY.reasons} className="grid gap-1">
        <p className="text-[11px] leading-4 text-secondary">{COPY.reasonsMeaning}</p>
        <div className="flex flex-wrap gap-2">
          {GENERAL_IMAGE_TRY_AGAIN_REASONS.map(reason => <button type="button" key={reason.id} className={`${ASK_CONTROL_CLASS} rounded-full`} disabled={busy}
            onClick={() => { setChoosingReason(false); onTryAgain(reason.text); }}>{reason.label}</button>)}
        </div>
      </div> : null}
    </div>
  </section>, host);
}
