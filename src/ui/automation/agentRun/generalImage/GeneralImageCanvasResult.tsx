import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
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
  useEffect(() => {
    latest.current?.(value);
    return () => { latest.current?.(idle); };
  }, [idle, value]);
}

/** A result is shown only over the photo it was made from, at the proportions it was captured. */
function resultMatchesDocument(openDocument: Readonly<{ id: string; width: number; height: number }> | null, documentId: string, pixels: GeneralImagePixels): boolean {
  return openDocument !== null && openDocument.id === documentId
    && Math.abs(openDocument.width * pixels.height - openDocument.height * pixels.width) <= 0.01 * openDocument.width * pixels.height;
}

export type GeneralImageCanvasProgressStep = 'planning' | 'editing' | 'checking';

export interface GeneralImageCanvasProgressProps {
  readonly step: GeneralImageCanvasProgressStep;
  /** When the task's own time limit ends, or null when it has none. */
  readonly deadlineAt: number | null;
  /** The newest attempt, shown over the photo while work continues. */
  readonly latest: Readonly<{ id: string; number: number; pixels: GeneralImagePixels }> | null;
  readonly documentId: string;
  readonly onStop: () => void;
  /** Told whether the progress layer is mounted over the photo. */
  readonly onPresentedChange?: (presented: boolean) => void;
}

/**
 * ASK4: the work shown where the person is looking. A status pill names the step in plain words with the time left,
 * and the newest attempt is drawn over the photo as it arrives. Like the result layer it is a view only.
 */
export function GeneralImageCanvasProgress({ step, deadlineAt, latest, documentId, onStop, onPresentedChange }: GeneralImageCanvasProgressProps) {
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
  if (!host || openDocument === null || openDocument.id !== documentId) return null;
  const drawn = latest !== null && url !== null && showAttempt && resultMatchesDocument(openDocument, documentId, latest.pixels);
  const steps: readonly GeneralImageCanvasProgressStep[] = ['planning', 'editing', 'checking'];
  return createPortal(<section aria-label={COPY.progressRegion} data-general-image-canvas-progress={step} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    {drawn ? <div className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      <img alt={COPY.attemptAlt(latest.number)} src={url} draggable={false} className="absolute inset-0 h-full w-full select-none" />
      <span aria-hidden="true" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.attemptLabel(latest.number)}</span>
    </div> : null}
    <div className="pointer-events-auto absolute inset-x-8 top-8 mx-auto flex w-fit max-w-[calc(100%-4rem)] flex-wrap items-center gap-2 rounded-full border border-border bg-panel-raised px-3 py-1 shadow-xl">
      <ol className="flex flex-wrap items-center gap-2 text-[12px]" aria-label={COPY.steps}>
        {steps.map(item => <li key={item} aria-current={item === step ? 'step' : undefined} className={item === step ? 'font-semibold text-primary' : 'text-secondary'}>{COPY.step[item]}</li>)}
      </ol>
      {remainingMs !== null ? <span className="numeric text-[12px] text-secondary">{COPY.timeLeft(remainingMs)}</span> : null}
      {latest ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} aria-pressed={!showAttempt} onClick={() => setShowAttempt(value => !value)}>{showAttempt ? COPY.showPhoto : COPY.showAttempt}</button> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={onStop}>{COPY.stop}</button>
    </div>
  </section>, host);
}

/**
 * ASK3: the result over the photo. A DOM layer in the canvas area and nothing more: the live document stays
 * underneath as "before", and the result image is clipped by the slider as "after". It writes nothing to the
 * document, the renderer or history; Keep is the panel's own Keep.
 */
export function GeneralImageCanvasResult({ candidateId, pixels, documentId, headline, keepLabel, busy, onKeep, onTryAgain, onDiscard, onPresentedChange }: GeneralImageCanvasResultProps) {
  const id = useId();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const url = useResultUrl(pixels);
  const [split, setSplit] = useState(50);
  const [choosingReason, setChoosingReason] = useState(false);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  useEffect(() => { setSplit(50); setChoosingReason(false); }, [candidateId]);
  const presented = host !== null && url !== null && resultMatchesDocument(openDocument, documentId, pixels);
  usePresentedReport(presented ? candidateId : null, null, onPresentedChange);
  if (!presented) return null;
  const frame = generalImageCanvasResultFrame(viewport, openDocument!);
  // The photo stays in view: the actions are one compact bar at the top of the canvas area and the slider sits on the
  // image's own bottom edge. (A live run showed a card over the lower half of the photo hiding what was being judged.)
  return createPortal(<section aria-label={COPY.region} data-general-image-canvas-result={candidateId} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    <div className="absolute" style={frame}>
      <img alt={COPY.resultAlt} src={url} draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ clipPath: `inset(0 0 0 ${String(split)}%)` }} />
      <div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <span aria-hidden="true" className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.before}</span>
      <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.after}</span>
      <input aria-label={COPY.slider} id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="pointer-events-auto absolute inset-x-0 bottom-0 min-h-11 w-full" onChange={event => setSplit(Number(event.target.value))} />
    </div>
    <div data-general-image-canvas-result-bar="true" className="pointer-events-auto absolute inset-x-8 top-8 mx-auto grid w-fit max-w-[calc(100%-4rem)] gap-2 rounded-lg border border-border bg-panel-raised px-3 py-2 shadow-xl">
      <div className="flex flex-wrap items-center gap-2">
        {headline ? <p className="min-w-0 flex-1 basis-40 text-[12px] font-medium leading-4 text-primary">{headline}</p> : null}
        {keepLabel ? <button type="button" className={ASK_PRIMARY_CLASS} disabled={busy} onClick={onKeep}>{keepLabel}</button> : null}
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
