import { useEffect, useRef, useState } from 'react';

import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { SAM2_VERSION, type Sam2Point } from '@/lib/segmentation/sam2Protocol';
import { Dialog } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import type { LocalSegmentationSourceCapture } from './LocalSegmentationSelectionHost';
import { createSam2Client } from './sam2Client';

export interface Sam2SelectionHostProps {
  readonly onClose: () => void;
  readonly captureSource: () => LocalSegmentationSourceCapture | null;
  readonly publishAcceptedSelection: (binding: LocalSegmentationSourceBinding, coverage: Float32Array, label: string, next: 'selection' | 'remove-background') => boolean;
  readonly onPreparationFailure: () => void;
}

function bytesBase64(bytes: Uint8Array): string { let value = ''; for (const byte of bytes) value += String.fromCharCode(byte); return btoa(value); }
function decoded(value: string): Uint8Array { const text = atob(value); return Uint8Array.from(text, char => char.charCodeAt(0)); }
function point(x: string, y: string): Sam2Point | null { const px = Number(x); const py = Number(y); return Number.isFinite(px) && Number.isFinite(py) && px >= 0 && px <= 1 && py >= 0 && py <= 1 ? [px, py] : null; }

/** A paired, human-reviewed native SAM result becomes only an ordinary selection. */
export function Sam2SelectionHost({ onClose, captureSource, publishAcceptedSelection, onPreparationFailure }: Sam2SelectionHostProps) {
  const [pairing, setPairing] = useState(''); const [ready, setReady] = useState(false); const [message, setMessage] = useState<string | null>(null);
  const [foregroundX, setForegroundX] = useState('0.5'); const [foregroundY, setForegroundY] = useState('0.5'); const [candidate, setCandidate] = useState<Uint8Array | null>(null);
  const prepared = useRef<{ binding: LocalSegmentationSourceBinding; rgba: Uint8Array } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const source = prepared.current; const canvas = preview.current; if (!source || !canvas) return; const scale = Math.min(640 / source.binding.width, 420 / source.binding.height, 1); canvas.width = Math.max(1, Math.round(source.binding.width * scale)); canvas.height = Math.max(1, Math.round(source.binding.height * scale)); const context = canvas.getContext('2d'); if (!context) return; const image = context.createImageData(canvas.width, canvas.height); for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) { const sourceIndex = (Math.floor(y * source.binding.height / canvas.height) * source.binding.width + Math.floor(x * source.binding.width / canvas.width)); const from = sourceIndex * 4; const to = (y * canvas.width + x) * 4; image.data.set(source.rgba.subarray(from, from + 4), to); if (candidate?.[sourceIndex] === 255) { image.data[to] = 59; image.data[to + 1] = 130; image.data[to + 2] = 246; } } context.putImageData(image, 0, 0); }, [candidate]);
  const check = async () => { try { const status = await createSam2Client(pairing).status(AbortSignal.timeout(5_000)); if (status.state !== 'ready') throw new Error(); setReady(true); setMessage('SAM 2.1 is ready on this Mac. Source pixels will be read only when you generate a preview.'); } catch { setMessage('SAM 2.1 is unavailable. Start the paired local worker and use its current pairing address.'); } };
  const generate = async () => {
    const foreground = point(foregroundX, foregroundY); if (!foreground) { setMessage('Enter foreground coordinates from 0 to 1.'); return; }
    controller.current?.abort(); const signal = new AbortController(); controller.current = signal;
    try {
      const source = captureSource(); if (!source) { onPreparationFailure(); onClose(); return; }
      const digest = await sha256Bytes(source.rgba);
      const binding: LocalSegmentationSourceBinding = Object.freeze({ source: Object.freeze({}), document: source.document, documentId: source.documentId, revision: source.revision, generation: source.generation, sourceDigest: digest, width: source.width, height: source.height });
      prepared.current = { binding, rgba: source.rgba };
      setCandidate(null);
      const result = await createSam2Client(pairing).segment({ version: SAM2_VERSION, requestId: crypto.randomUUID().replaceAll('-', ''), source: { width: source.width, height: source.height, rgbaBase64: bytesBase64(source.rgba), sha256: digest }, prompts: { foreground: [foreground], background: [], box: null } }, signal.signal);
      if (signal.signal.aborted) return; const alpha = decoded(result.masks[0]!.alpha8Base64); if (alpha.length !== source.width * source.height) throw new Error(); setCandidate(alpha); setMessage(`Candidate ready (${Math.round(result.masks[0]!.confidence * 100)}% model confidence). Review before applying.`);
    } catch { if (!signal.signal.aborted) setMessage('SAM could not generate a candidate. The source may have changed or the local worker stopped.'); }
  };
  const close = () => { controller.current?.abort(); controller.current = null; setCandidate(null); prepared.current = null; onClose(); };
  const accept = () => { const current = prepared.current; if (!current || !candidate) return; if (publishAcceptedSelection(current.binding, Float32Array.from(candidate, value => value / 255), 'Select SAM 2.1 Object', 'selection')) close(); else { setCandidate(null); prepared.current = null; setMessage('The document changed. Generate a fresh candidate.'); } };
  return <Dialog description="Uses a paired local SAM 2.1 service on this Mac. Pixels are never uploaded; review is required before an ordinary selection is applied." onOpenChange={(open) => { if (!open) close(); }} open title="Select Object with SAM 2.1">
    <div className="grid gap-3"><label className="grid gap-1 text-[11px] text-muted">Local worker pairing address<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => { setPairing(event.target.value); setReady(false); setCandidate(null); prepared.current = null; }} value={pairing} /></label>
      <div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-[11px] text-muted">Foreground X (0–1)<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => setForegroundX(event.target.value)} value={foregroundX} /></label><label className="grid gap-1 text-[11px] text-muted">Foreground Y (0–1)<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => setForegroundY(event.target.value)} value={foregroundY} /></label></div>
      {prepared.current ? <canvas aria-label="SAM source and candidate preview" className="max-h-[55vh] w-full rounded border border-border bg-canvas object-contain" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setForegroundX(((event.clientX - rect.left) / rect.width).toFixed(3)); setForegroundY(((event.clientY - rect.top) / rect.height).toFixed(3)); setCandidate(null); }} ref={preview} role="img" /> : null}<p className="text-[12px] leading-5 text-secondary">Click the source preview or enter normalized X and Y to mark foreground. This first release keeps the full-resolution mask private until you choose Use Selection.</p>{message ? <p aria-live="polite" className="text-[12px] text-secondary" role="status">{message}</p> : null}
    </div><div className={DIALOG_FOOTER_CLASS}><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={close} type="button">Cancel</button><button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong" onClick={() => void check()} type="button">Check Local SAM</button><button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong disabled:opacity-45" disabled={!ready} onClick={() => void generate()} type="button">Generate Preview</button><button className="focus-ring min-h-11 rounded bg-action px-3 text-white hover:bg-action-hover disabled:opacity-45" disabled={!candidate} onClick={accept} type="button">Use Selection</button></div>
  </Dialog>;
}
