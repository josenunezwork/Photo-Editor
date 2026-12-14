import { useEffect, useId, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';

import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { SAM_SELECTION_MAX_DIMENSION, SAM_SELECTION_MAX_PIXELS, SAM_SELECTION_MAX_PROMPTS, SAM_SELECTION_VERSION, type SamSelectionBox, type SamSelectionPoint, type SamSelectionScoreKind } from '@/lib/segmentation/samSelectionProtocol';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SPLIT_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { createDesktopSamSelectionClient, desktopSamAvailable } from './desktopSamSelectionClient';
import type { LocalSegmentationSourceCapture } from './LocalSegmentationSelectionHost';
import { createSamSelectionClient, type SamSelectionClient } from './samSelectionClient';
import { samSelectionCopy as copy } from './samSelectionCopy';

export interface SamSelectionHostProps {
  readonly onClose: () => void;
  readonly captureSource: () => LocalSegmentationSourceCapture | null;
  readonly publishAcceptedSelection: (binding: LocalSegmentationSourceBinding, coverage: Float32Array, label: string, next: 'selection' | 'remove-background') => boolean;
  readonly onPreparationFailure: () => void;
  readonly sourceVersion?: string;
}
interface Source { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly client: SamSelectionClient }
interface Result { readonly source: Source; readonly masks: readonly { readonly alpha: Uint8Array; readonly score: number; readonly scoreKind: SamSelectionScoreKind }[] }
type Mode = 'foreground' | 'background' | 'box';
/** `web`: the paired worker over HTTP (every browser). `probing`/`desktop`: the shell offers `models`; SAM 3.1 runs there when it lists it. */
type Route = 'web' | 'probing' | 'desktop';
const button = 'focus-ring min-h-10 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:opacity-45 aria-pressed:border-accent aria-pressed:bg-accent-surface';
const input = 'focus-ring min-h-10 w-full rounded border border-border bg-input px-2 text-[12px] text-primary disabled:opacity-45';

function bytesBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 32_768) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32_768)));
  return btoa(chunks.join(''));
}
/** The coordinate fields take percentages of the photo's width and height; the protocol keeps 0–1. */
function point(x: string, y: string): SamSelectionPoint | null {
  if (!x.trim() || !y.trim()) return null;
  const px = Number(x); const py = Number(y);
  return Number.isFinite(px) && Number.isFinite(py) && px >= 0 && px <= 100 && py >= 0 && py <= 100 ? [px / 100, py / 100] : null;
}
/** A 0–1 coordinate as field text: a percentage to one decimal place. */
function percentText(value: number): string {
  return String(Math.round(value * 1000) / 10);
}
function containDialogGesture(event: SyntheticEvent): void {
  if (event.target instanceof Element && event.target.closest('[role="dialog"]')) event.stopPropagation();
}

/** A candidate retains its captured source; newer requests cannot rebind an earlier mask. */
export function SamSelectionHost({ onClose, captureSource, publishAcceptedSelection, onPreparationFailure, sourceVersion }: SamSelectionHostProps) {
  const [platform] = useState(getPlatformHost);
  const [route, setRoute] = useState<Route>(() => platform.models === null ? 'web' : 'probing');
  const [pairing, setPairing] = useState('');
  const [source, setSource] = useState<Source | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState<'check' | 'generate' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('foreground');
  const [foreground, setForeground] = useState<readonly SamSelectionPoint[]>([]);
  const [background, setBackground] = useState<readonly SamSelectionPoint[]>([]);
  const [coordinates, setCoordinates] = useState<readonly [string, string]>(['50', '50']);
  const [boxStart, setBoxStart] = useState<SamSelectionPoint | null>(null);
  const [box, setBox] = useState<SamSelectionBox | null>(null);
  const [boxFields, setBoxFields] = useState<readonly string[]>(['20', '20', '80', '80']);
  const operation = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const preview = useRef<HTMLCanvasElement>(null);
  const version = useRef(sourceVersion);
  const reasonId = useId();
  // The desktop model has no image engine address, so its lines must not ask for one. A probing shell keeps the
  // web lines: the probe falls back to the web route whenever the shell lacks SAM 3.1, and Check stays disabled until it answers.
  const routeCopy = route === 'desktop' ? copy.desktop : copy;

  const revoke = () => { operation.current?.abort(); operation.current = null; };
  const invalidate = () => { revoke(); setBusy(null); setResult(null); };
  const current = (controller: AbortController) => alive.current && operation.current === controller && !controller.signal.aborted;
  useEffect(() => { alive.current = true; return () => { alive.current = false; operation.current?.abort(); operation.current = null; }; }, []);
  useEffect(() => {
    if (platform.models === null) return;
    let live = true;
    void desktopSamAvailable(platform.models).then(ready => { if (live) setRoute(ready ? 'desktop' : 'web'); });
    return () => { live = false; };
  }, [platform]);
  useEffect(() => {
    if (version.current === sourceVersion) return;
    version.current = sourceVersion; revoke(); setBusy(null); setResult(null); setSource(null); setMessage(copy.changed);
  }, [sourceVersion]);

  useEffect(() => {
    const canvas = preview.current;
    if (!source || !canvas) return;
    const { width, height } = source.binding;
    const scale = Math.min(640 / width, 360 / height, 1);
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d'); if (!context) return;
    const image = context.createImageData(canvas.width, canvas.height);
    const alpha = result?.source === source ? result.masks[selected]?.alpha : undefined;
    for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) {
      const index = Math.floor(y * height / canvas.height) * width + Math.floor(x * width / canvas.width);
      const to = (y * canvas.width + x) * 4;
      image.data.set(source.rgba.subarray(index * 4, index * 4 + 4), to);
      if (alpha?.[index] === 255) { image.data[to] = image.data[to]! * .55 + 59 * .45; image.data[to + 1] = image.data[to + 1]! * .55 + 130 * .45; image.data[to + 2] = image.data[to + 2]! * .55 + 246 * .45; }
    }
    context.putImageData(image, 0, 0);
    for (const [points, color] of [[foreground, '#34d399'], [background, '#ef4444']] as const) for (const [x, y] of points) {
      context.beginPath(); context.arc(x * canvas.width, y * canvas.height, 5, 0, Math.PI * 2); context.fillStyle = color; context.fill(); context.strokeStyle = '#181818'; context.lineWidth = 2; context.stroke();
    }
    if (box) { context.strokeStyle = '#fbbf24'; context.lineWidth = 2; context.strokeRect(box[0][0] * canvas.width, box[0][1] * canvas.height, (box[1][0] - box[0][0]) * canvas.width, (box[1][1] - box[0][1]) * canvas.height); }
    if (boxStart) { context.fillStyle = '#fbbf24'; context.fillRect(boxStart[0] * canvas.width - 4, boxStart[1] * canvas.height - 4, 8, 8); }
  }, [source, result, selected, foreground, background, box, boxStart]);

  const check = async () => {
    invalidate(); setSource(null); setMessage(copy.checking);
    const controller = new AbortController(); operation.current = controller; setBusy('check');
    try {
      const client = route === 'desktop' ? createDesktopSamSelectionClient(platform) : createSamSelectionClient(pairing);
      const status = await client.status(controller.signal);
      if (!current(controller)) return;
      if (status.state !== 'ready') throw new Error('unavailable');
      const captured = captureSource();
      if (!captured) { onPreparationFailure(); throw new Error('source'); }
      if (captured.width * captured.height > SAM_SELECTION_MAX_PIXELS || captured.width > SAM_SELECTION_MAX_DIMENSION || captured.height > SAM_SELECTION_MAX_DIMENSION) { setMessage(copy.tooLarge); return; }
      const rgba = new Uint8Array(captured.rgba);
      const digest = await sha256Bytes(rgba);
      if (!current(controller)) return;
      const binding: LocalSegmentationSourceBinding = Object.freeze({ source: Object.freeze({}), document: captured.document, documentId: captured.documentId, revision: captured.revision, generation: captured.generation, sourceDigest: digest, width: captured.width, height: captured.height });
      setSource(Object.freeze({ binding, rgba, client })); setForeground([]); setBackground([]); setBox(null); setBoxStart(null); setMessage(copy.promptHelp);
    } catch { if (current(controller)) setMessage(routeCopy.unavailable); }
    finally { if (current(controller)) { operation.current = null; setBusy(null); } }
  };
  const generate = async () => {
    if (!source) return;
    if (!foreground.length && !box) { setMessage(copy.promptRequired); return; }
    invalidate(); const controller = new AbortController(); operation.current = controller; setBusy('generate'); setMessage(copy.generating);
    const captured = source;
    try {
      const response = await captured.client.segment({ version: SAM_SELECTION_VERSION, requestId: crypto.randomUUID().replaceAll('-', ''), source: { width: captured.binding.width, height: captured.binding.height, rgbaBase64: bytesBase64(captured.rgba), sha256: captured.binding.sourceDigest }, prompts: { foreground, background, box } }, controller.signal);
      if (!current(controller)) return;
      const masks = response.masks.map(mask => ({ score: mask.score, scoreKind: mask.scoreKind, alpha: Uint8Array.from(atob(mask.alpha8Base64), char => char.charCodeAt(0)) }));
      setResult(Object.freeze({ source: captured, masks })); setSelected(0); setMessage(copy.review);
    } catch { if (current(controller)) setMessage(copy.failed); }
    finally { if (current(controller)) { operation.current = null; setBusy(null); } }
  };
  const addPoint = (next: SamSelectionPoint) => {
    invalidate();
    if (mode === 'box') {
      if (!boxStart) { setBoxStart(next); setMessage(copy.boxNext); return; }
      const first: SamSelectionPoint = [Math.min(boxStart[0], next[0]), Math.min(boxStart[1], next[1])];
      const second: SamSelectionPoint = [Math.max(boxStart[0], next[0]), Math.max(boxStart[1], next[1])];
      if (first[0] === second[0] || first[1] === second[1]) { setMessage(copy.invalidBox); return; }
      setBox([first, second]); setBoxStart(null); setBoxFields([...first, ...second].map(percentText)); return;
    }
    if (foreground.length + background.length >= SAM_SELECTION_MAX_PROMPTS) { setMessage(copy.promptLimit); return; }
    if (mode === 'foreground') setForeground(values => [...values, next]); else setBackground(values => [...values, next]);
  };
  const mark = (event: MouseEvent<HTMLCanvasElement>) => {
    if (busy) return;
    const rect = event.currentTarget.getBoundingClientRect(); if (!rect.width || !rect.height) return;
    addPoint([Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))]);
  };
  const setNumericBox = () => {
    const first = point(boxFields[0]!, boxFields[1]!); const second = point(boxFields[2]!, boxFields[3]!);
    if (!first || !second || first[0] >= second[0] || first[1] >= second[1]) { setMessage(copy.invalidBox); return; }
    invalidate(); setBox([first, second]); setBoxStart(null);
  };
  const close = () => { alive.current = false; revoke(); setResult(null); setSource(null); onClose(); };
  const accept = () => {
    if (!result || result.source !== source || busy) return;
    const mask = result.masks[selected]; if (!mask) return;
    setResult(null);
    if (publishAcceptedSelection(result.source.binding, Float32Array.from(mask.alpha, value => value / 255), copy.selectionLabel, 'selection')) close();
    else { setSource(null); setMessage(copy.changed); }
  };

  const step: 'check' | 'generate' | 'use' = result && result.source === source ? 'use' : source ? 'generate' : 'check';
  // The only state with no action to take is an unpaired dialog; say what is missing instead of greying three buttons.
  const reason = step === 'check' && busy === null && route === 'web' && !pairing.trim() ? copy.needsPairing : null;
  // The desktop shell needs no address; the web path needs one, and a probing shell has not answered yet.
  const unpaired = route === 'desktop' ? false : !pairing.trim();

  // Portaled events retain CanvasView's React ancestry; dialog gestures must not reach its tools.
  return <div onPointerDown={containDialogGesture} onPointerMove={containDialogGesture}
    onPointerUp={containDialogGesture} onDoubleClick={containDialogGesture}
    onWheel={containDialogGesture} onContextMenu={containDialogGesture}>
    <Dialog description={routeCopy.description} onOpenChange={open => { if (!open) close(); }} open title={copy.title}>
    <div className="mt-3 grid gap-3">
      {route === 'web' ? <label className="grid gap-1 text-[12px] text-secondary">{copy.pairing}<input autoComplete="off" className={input} onChange={event => { invalidate(); setSource(null); setPairing(event.target.value); }} spellCheck={false} type="password" value={pairing} /></label> : null}
      {source ? <>
        <div aria-label={copy.modes} className="flex flex-wrap gap-2" role="group">{(['foreground', 'background', 'box'] as const).map(value => <button aria-pressed={mode === value} className={button} disabled={busy !== null} key={value} onClick={() => { setMode(value); setBoxStart(null); setMessage(value === 'box' ? copy.boxHelp : copy.promptHelp); }} type="button">{copy[value]}</button>)}<button className={button} disabled={busy !== null} onClick={() => { invalidate(); setForeground([]); setBackground([]); setBox(null); setBoxStart(null); }} type="button">{copy.clear}</button></div>
        <canvas aria-label={copy.source} className="mx-auto h-auto max-w-full rounded border border-border bg-canvas" onClick={mark} ref={preview} role="img" />
        <details><summary className="focus-ring cursor-pointer text-[12px] text-secondary">{copy.coordinates}</summary>
          {mode === 'box' ? <div className="mt-2 grid grid-cols-2 gap-2">{copy.boxFields.map((label, index) => <label className="text-[11px] text-secondary" key={label}>{label}<input className={input} disabled={busy !== null} inputMode="decimal" onChange={event => { invalidate(); setBoxFields(values => values.map((value, offset) => offset === index ? event.target.value : value)); }} value={boxFields[index]} /></label>)}<button className={button} disabled={busy !== null} onClick={setNumericBox} type="button">{copy.setBox}</button></div>
            : <div className="mt-2 grid grid-cols-2 gap-2">{([copy.pointX, copy.pointY] as const).map((label, index) => <label className="text-[11px] text-secondary" key={label}>{label}<input className={input} disabled={busy !== null} inputMode="decimal" onChange={event => { invalidate(); setCoordinates(values => index === 0 ? [event.target.value, values[1]] : [values[0], event.target.value]); }} value={coordinates[index]} /></label>)}<button className={button} disabled={busy !== null} onClick={() => { const next = point(...coordinates); if (next) addPoint(next); else setMessage(copy.invalidPoint); }} type="button">{copy.addPoint}</button></div>}
        </details>
      </> : null}
      {result ? <div aria-label={copy.alternatives} className="flex flex-wrap gap-2" role="group">{result.masks.map((mask, index) => <button aria-pressed={selected === index} className={button} key={index} onClick={() => setSelected(index)} title={copy.score[mask.scoreKind](mask.score) || undefined} type="button">{copy.candidate(index)}</button>)}</div> : null}
      {message ? <p aria-live="polite" className="text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
    </div>
    {/* `mt-4` pays back the body padding the sticky row is pinned inside, so
        the row sits below the pairing field instead of 16 px over it. One
        primary at a time, in the order the work happens: check the worker,
        then generate, then use. Check stays reachable once it has run, because
        reconnecting after a restarted worker is how a failure is repaired. */}
    <div className={`${DIALOG_SPLIT_FOOTER_CLASS} mt-4 flex-wrap items-center`}>
      <p className="min-w-0 flex-1 basis-40 text-[12px] leading-5 text-secondary" id={reasonId}>{reason}</p>
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{copy.cancel}</button>
        {step === 'check' ? null : <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy !== null || unpaired} onClick={() => void check()} type="button">{copy.check}</button>}
        {step === 'check' ? <button aria-describedby={reason ? reasonId : undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null || unpaired} onClick={() => void check()} type="button">{copy.check}</button>
          : step === 'generate' ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null} onClick={() => void generate()} type="button">{copy.generate}</button>
            : <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null} onClick={accept} type="button">{copy.use}</button>}
      </div>
    </div>
  </Dialog></div>;
}
