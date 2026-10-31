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
  const [background, setBackground] = useState<readonly Sam2Point[]>([]); const [mode, setMode] = useState<'foreground' | 'background' | 'box'>('foreground'); const [boxStart, setBoxStart] = useState<Sam2Point | null>(null); const [box, setBox] = useState<readonly [Sam2Point, Sam2Point] | null>(null); const [alternatives, setAlternatives] = useState<readonly Uint8Array[]>([]); const [selected, setSelected] = useState(0);
  const [boxFields, setBoxFields] = useState<readonly [string, string, string, string]>(['0.2', '0.2', '0.8', '0.8']);
  const prepared = useRef<{ binding: LocalSegmentationSourceBinding; rgba: Uint8Array } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const source = prepared.current; const canvas = preview.current; if (!source || !canvas) return; const scale = Math.min(640 / source.binding.width, 420 / source.binding.height, 1); canvas.width = Math.max(1, Math.round(source.binding.width * scale)); canvas.height = Math.max(1, Math.round(source.binding.height * scale)); const context = canvas.getContext('2d'); if (!context) return; const image = context.createImageData(canvas.width, canvas.height); for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) { const sourceIndex = (Math.floor(y * source.binding.height / canvas.height) * source.binding.width + Math.floor(x * source.binding.width / canvas.width)); const from = sourceIndex * 4; const to = (y * canvas.width + x) * 4; image.data.set(source.rgba.subarray(from, from + 4), to); if (candidate?.[sourceIndex] === 255) { image.data[to] = 59; image.data[to + 1] = 130; image.data[to + 2] = 246; } } context.putImageData(image, 0, 0); }, [candidate]);
  const check = async () => { try { const status = await createSam2Client(pairing).status(AbortSignal.timeout(5_000)); if (status.state !== 'ready') throw new Error(); const source = captureSource(); if (!source) { onPreparationFailure(); close(); return; } const digest = await sha256Bytes(source.rgba); prepared.current = { binding: Object.freeze({ source: Object.freeze({}), document: source.document, documentId: source.documentId, revision: source.revision, generation: source.generation, sourceDigest: digest, width: source.width, height: source.height }), rgba: new Uint8Array(source.rgba) }; setReady(true); setCandidate(null); setAlternatives([]); setMessage('Click the source preview to add a prompt, then generate candidates.'); } catch { setMessage('SAM 2.1 is unavailable. Start the paired local worker and use its current pairing address.'); } };
  const generate = async () => {
    const foreground = point(foregroundX, foregroundY); if (!foreground) { setMessage('Enter foreground coordinates from 0 to 1.'); return; }
    controller.current?.abort(); const signal = new AbortController(); controller.current = signal;
    try {
      const source = prepared.current; if (!source) { setMessage('Check Local SAM before generating a candidate.'); return; }
      const digest = source.binding.sourceDigest;
      const binding = source.binding;
      setCandidate(null);
      const result = await createSam2Client(pairing).segment({ version: SAM2_VERSION, requestId: crypto.randomUUID().replaceAll('-', ''), source: { width: binding.width, height: binding.height, rgbaBase64: bytesBase64(source.rgba), sha256: digest }, prompts: { foreground: [foreground], background, box } }, signal.signal);
      if (signal.signal.aborted) return; const choices = result.masks.map(mask => decoded(mask.alpha8Base64)); if (choices.some(alpha => alpha.length !== binding.width * binding.height)) throw new Error(); setAlternatives(choices); setSelected(0); setCandidate(choices[0]!); setMessage('Choose a candidate and inspect the blue overlay before using it. Model confidence is not measured accuracy.');
    } catch { if (!signal.signal.aborted) setMessage('SAM could not generate a candidate. The source may have changed or the local worker stopped.'); }
  };
  const mark = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const next: Sam2Point = [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))];
    if (mode === 'background') setBackground(values => [...values, next].slice(-16));
    else if (mode === 'box') {
      if (!boxStart) setBoxStart(next);
      else { const first: Sam2Point = [Math.min(boxStart[0], next[0]), Math.min(boxStart[1], next[1])]; const second: Sam2Point = [Math.max(boxStart[0], next[0]), Math.max(boxStart[1], next[1])]; setBox(first[0] === second[0] || first[1] === second[1] ? null : [first, second]); setBoxStart(null); }
    } else { setForegroundX(next[0].toFixed(3)); setForegroundY(next[1].toFixed(3)); }
    setCandidate(null); setAlternatives([]);
  };
  const setNumericBox = () => { const first = point(boxFields[0], boxFields[1]); const second = point(boxFields[2], boxFields[3]); if (!first || !second || first[0] >= second[0] || first[1] >= second[1]) { setMessage('Enter ordered box corners from 0 to 1.'); return; } setBox([first, second]); setBoxStart(null); setCandidate(null); setAlternatives([]); };
  const close = () => { controller.current?.abort(); controller.current = null; setCandidate(null); prepared.current = null; onClose(); };
  const accept = () => { const current = prepared.current; if (!current || !candidate) return; if (publishAcceptedSelection(current.binding, Float32Array.from(candidate, value => value / 255), 'Select SAM 2.1 Object', 'selection')) close(); else { setCandidate(null); prepared.current = null; setMessage('The document changed. Generate a fresh candidate.'); } };
  return <Dialog description="Uses a paired local SAM 2.1 service on this Mac. Pixels are never uploaded; review is required before an ordinary selection is applied." onOpenChange={(open) => { if (!open) close(); }} open title="Select Object with SAM 2.1">
    <div className="grid gap-3"><label className="grid gap-1 text-[11px] text-muted">Local worker pairing address<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => { setPairing(event.target.value); setReady(false); setCandidate(null); prepared.current = null; }} value={pairing} /></label>
      <div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-[11px] text-muted">Foreground X (0–1)<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => setForegroundX(event.target.value)} value={foregroundX} /></label><label className="grid gap-1 text-[11px] text-muted">Foreground Y (0–1)<input className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" onChange={event => setForegroundY(event.target.value)} value={foregroundY} /></label></div>
      {prepared.current ? <><div className="flex gap-2" role="group" aria-label="SAM prompt mode">{(['foreground', 'background', 'box'] as const).map(value => <button aria-pressed={mode === value} className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" key={value} onClick={() => setMode(value)} type="button">{value === 'box' ? 'Draw Box' : `Add ${value}`}</button>)}</div>{mode === 'box' ? <div className="grid grid-cols-4 gap-1"><input aria-label="Box left" className="focus-ring rounded border border-border bg-input px-2" onChange={event => setBoxFields(values => [event.target.value, values[1], values[2], values[3]])} value={boxFields[0]} /><input aria-label="Box top" className="focus-ring rounded border border-border bg-input px-2" onChange={event => setBoxFields(values => [values[0], event.target.value, values[2], values[3]])} value={boxFields[1]} /><input aria-label="Box right" className="focus-ring rounded border border-border bg-input px-2" onChange={event => setBoxFields(values => [values[0], values[1], event.target.value, values[3]])} value={boxFields[2]} /><input aria-label="Box bottom" className="focus-ring rounded border border-border bg-input px-2" onChange={event => setBoxFields(values => [values[0], values[1], values[2], event.target.value])} value={boxFields[3]} /><button className="focus-ring rounded border border-border px-2 hover:bg-hover" onClick={setNumericBox} type="button">Set Box</button></div> : null}<canvas aria-label="SAM source and candidate preview" className="max-h-[55vh] w-full rounded border border-border bg-canvas object-contain" onClick={mark} ref={preview} role="img" /><p className="text-[11px] text-muted">Background points: {background.length}. Box: {box ? 'set' : boxStart ? 'choose the opposite corner' : 'none'}.</p>{alternatives.length ? <div role="group" aria-label="SAM mask alternatives">{alternatives.map((_, index) => <button aria-pressed={selected === index} className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" key={index} onClick={() => { setSelected(index); setCandidate(alternatives[index]!); }} type="button">Candidate {index + 1}</button>)}</div> : null}</> : null}<p className="text-[12px] leading-5 text-secondary">Click the source preview or enter normalized X and Y to mark foreground. This first release keeps the full-resolution mask private until you choose Use Selection.</p>{message ? <p aria-live="polite" className="text-[12px] text-secondary" role="status">{message}</p> : null}
    </div><div className={DIALOG_FOOTER_CLASS}><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={close} type="button">Cancel</button><button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong" onClick={() => void check()} type="button">Check Local SAM</button><button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong disabled:opacity-45" disabled={!ready} onClick={() => void generate()} type="button">Generate Preview</button><button className="focus-ring min-h-11 rounded bg-action px-3 text-white hover:bg-action-hover disabled:opacity-45" disabled={!candidate} onClick={accept} type="button">Use Selection</button></div>
  </Dialog>;
}
