import { useEffect, useId, useState } from 'react';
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
}

/** Where a document rectangle sits in the canvas area: the editor viewport's own projection. */
export function generalImageCanvasResultFrame(viewport: Readonly<{ zoom: number; panX: number; panY: number }>, size: Readonly<{ width: number; height: number }>) {
  return { left: viewport.panX, top: viewport.panY, width: size.width * viewport.zoom, height: size.height * viewport.zoom };
}

/**
 * ASK3: the result over the photo. A DOM layer in the canvas area and nothing more: the live document stays
 * underneath as "before", and the result image is clipped by the slider as "after". It writes nothing to the
 * document, the renderer or history; Keep is the panel's own Keep.
 */
export function GeneralImageCanvasResult({ candidateId, pixels, documentId, headline, keepLabel, busy, onKeep, onTryAgain, onDiscard }: GeneralImageCanvasResultProps) {
  const id = useId();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [split, setSplit] = useState(50);
  const [choosingReason, setChoosingReason] = useState(false);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  useEffect(() => { setSplit(50); setChoosingReason(false); }, [candidateId]);
  useEffect(() => {
    const data = decodeGeneralImagePixels(pixels);
    if (!data) { setUrl(null); return undefined; }
    const next = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' }));
    setUrl(next);
    return () => { URL.revokeObjectURL(next); };
  }, [pixels]);
  // A result is shown only over the photo it was made from, at the proportions it was captured.
  const matches = openDocument !== null && openDocument.id === documentId
    && Math.abs(openDocument.width * pixels.height - openDocument.height * pixels.width) <= 0.01 * openDocument.width * pixels.height;
  if (!host || !url || !matches) return null;
  const frame = generalImageCanvasResultFrame(viewport, openDocument);
  return createPortal(<section aria-label={COPY.region} data-general-image-canvas-result={candidateId} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    <div className="absolute" style={frame}>
      <img alt={COPY.resultAlt} src={url} draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ clipPath: `inset(0 0 0 ${String(split)}%)` }} />
      <div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <span aria-hidden="true" className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.before}</span>
      <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.after}</span>
    </div>
    <div className="pointer-events-auto absolute inset-x-3 bottom-28 mx-auto grid max-w-xl gap-2 rounded-lg border border-border bg-panel-raised p-3 shadow-xl">
      {headline ? <p className="text-[13px] font-medium leading-5 text-primary">{headline}</p> : null}
      <label className="grid gap-1 text-[11px] text-secondary" htmlFor={`${id}-split`}>{COPY.slider}
        <input id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="min-h-11 w-full" onChange={event => setSplit(Number(event.target.value))} />
      </label>
      <div className="flex flex-wrap gap-2">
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
