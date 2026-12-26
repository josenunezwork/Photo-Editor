import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject, type SyntheticEvent } from 'react';

import { Check } from 'lucide-react';
import { Sparkles } from '@/ui/icons/startupIcons';

import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { SAM_SELECTION_MAX_DIMENSION, SAM_SELECTION_MAX_PIXELS, SAM_SELECTION_MAX_PROMPTS, SAM_SELECTION_VERSION, type SamSelectionBox, type SamSelectionPoint, type SamSelectionScoreKind } from '@/lib/segmentation/samSelectionProtocol';
import { AREA_TINT, HANDLE_ACTIVE_FILL, HANDLE_EDGE, HANDLE_FILL, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { drawHandle, strokeCased } from '@/ui/canvas/overlay/markPainters';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { createDesktopSamSelectionClient, desktopSamAvailable } from './desktopSamSelectionClient';
import type { CaptureLocalSegmentationSource } from './LocalSegmentationSelectionHost';
import { createSamSelectionClient, type SamSelectionClient } from './samSelectionClient';
import { samSelectionCopy as copy } from './samSelectionCopy';

export interface SamSelectionHostProps {
  readonly onClose: () => void;
  readonly captureSource: CaptureLocalSegmentationSource;
  readonly publishAcceptedSelection: (binding: LocalSegmentationSourceBinding, coverage: Float32Array, label: string, next: 'selection' | 'remove-background') => boolean;
  readonly onPreparationFailure: () => void;
  readonly sourceVersion?: string;
}
interface Source { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly client: SamSelectionClient }
interface SamCandidateMaskThumb {
  readonly width: number;
  readonly height: number;
  readonly maskPath: string;
}
interface CandidateMask {
  readonly alpha: Uint8Array;
  readonly score: number;
  readonly scoreKind: SamSelectionScoreKind;
  readonly thumb: SamCandidateMaskThumb | null;
}
interface Result { readonly source: Source; readonly masks: readonly CandidateMask[] }
type Mode = 'foreground' | 'background' | 'box';
/** `web`: the paired worker over HTTP (every browser). `probing`/`desktop`: the shell offers `models`; SAM 3.1 runs there when it lists it. */
type Route = 'web' | 'probing' | 'desktop';

const MASK_THUMB_MAX_SIDE = 32;

const FIELD_CLASS =
  TEXT_FIELD_CLASS.dialog;
const NUMERIC_FIELD_CLASS = `${FIELD_CLASS} text-right tabular-nums`;
const INLINE_ACTION_CLASS =
  `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;
const MODE_ITEMS: readonly { readonly value: Mode; readonly label: string }[] = [
  { value: 'foreground', label: 'Keep' },
  { value: 'background', label: 'Exclude' },
  { value: 'box', label: 'Box' },
];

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

/** Compact card quality label (distinct from `samSelectionCopy.score`, which protocol tests pin). */
function formatCandidateQuality(score: number, scoreKind: SamSelectionScoreKind): string {
  return scoreKind === 'predicted-iou' ? `${Math.round(score * 100)}% predicted quality` : '';
}

/**
 * Downsamples a candidate alpha plane once into a run-length-encoded SVG path
 * (<= 32x32 grid) so candidate card thumbnails stay O(1) on large photos,
 * track theme tokens directly, and never trigger a second worker call.
 */
function buildSamCandidateMaskThumb(
  alpha8: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
): SamCandidateMaskThumb | null {
  if (sourceWidth <= 0 || sourceHeight <= 0 || alpha8.length !== sourceWidth * sourceHeight) return null;
  const scale = Math.min(MASK_THUMB_MAX_SIDE / sourceWidth, MASK_THUMB_MAX_SIDE / sourceHeight, 1);
  const thumbWidth = Math.max(1, Math.min(MASK_THUMB_MAX_SIDE, Math.round(sourceWidth * scale)));
  const thumbHeight = Math.max(1, Math.min(MASK_THUMB_MAX_SIDE, Math.round(sourceHeight * scale)));
  const parts: string[] = [];
  const covered = (tx: number, rowOffset: number): boolean => {
    const sx = Math.min(sourceWidth - 1, Math.floor(((tx + 0.5) * sourceWidth) / thumbWidth));
    return (alpha8[rowOffset + sx] ?? 0) >= 128;
  };
  for (let ty = 0; ty < thumbHeight; ty += 1) {
    const sy = Math.min(sourceHeight - 1, Math.floor(((ty + 0.5) * sourceHeight) / thumbHeight));
    const rowOffset = sy * sourceWidth;
    let tx = 0;
    while (tx < thumbWidth) {
      if (!covered(tx, rowOffset)) {
        tx += 1;
        continue;
      }
      let end = tx + 1;
      while (end < thumbWidth && covered(end, rowOffset)) end += 1;
      parts.push(`M${tx.toString()} ${ty.toString()}h${(end - tx).toString()}v1h-${(end - tx).toString()}Z`);
      tx = end;
    }
  }
  return { width: thumbWidth, height: thumbHeight, maskPath: parts.join('') };
}

function SamCandidateMaskPreview({
  selected,
  thumb,
}: {
  readonly selected: boolean;
  readonly thumb: SamCandidateMaskThumb;
}) {
  return (
    <span
      aria-hidden="true"
      className={
        'checkerboard flex h-12 w-full items-center justify-center overflow-hidden rounded bg-inset p-1 ' +
        (selected
          ? 'shadow-[inset_0_0_0_1px_var(--accent)]'
          : 'shadow-[inset_0_0_0_1px_var(--hairline)]')
      }
      data-sam-mask-thumb=""
    >
      <svg
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="crispEdges"
        viewBox={`0 0 ${thumb.width.toString()} ${thumb.height.toString()}`}
      >
        <rect fill="var(--text-muted)" fillOpacity={0.12} height={thumb.height} width={thumb.width} x={0} y={0} />
        {thumb.maskPath ? (
          <path d={thumb.maskPath} fill="var(--accent)" fillOpacity={selected ? 0.92 : 0.72} />
        ) : null}
      </svg>
    </span>
  );
}

function SamCandidateCards({
  disabled,
  label,
  masks,
  onChange,
  selected,
}: {
  readonly disabled: boolean;
  readonly label: string;
  readonly masks: readonly CandidateMask[];
  readonly onChange: (index: number) => void;
  readonly selected: number;
}) {
  const labelId = useId();
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const tabIndexOwner = selected >= 0 && selected < masks.length ? selected : 0;

  const move = (from: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || masks.length === 0) return;
    let target: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') target = (from + 1) % masks.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') target = (from - 1 + masks.length) % masks.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = masks.length - 1;
    if (target === null) return;
    event.preventDefault();
    cards.current[target]?.focus();
    if (target !== selected) onChange(target);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className={DIALOG_SECTION_LABEL_CLASS} id={labelId}>{label}</div>
      <div
        aria-labelledby={labelId}
        className="grid gap-2"
        role="radiogroup"
        style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(masks.length, 1), 4).toString()}, minmax(0, 1fr))` }}
      >
        {masks.map((mask, index) => {
          const isSelected = index === selected;
          const qualityText = formatCandidateQuality(mask.score, mask.scoreKind);
          return (
            <button
              aria-checked={isSelected}
              aria-disabled={disabled || undefined}
              className={
                'flex min-w-0 flex-col items-start gap-1.5 rounded-floating p-2.5 text-left ' + choiceCard(isSelected) +
                (disabled ? ' cursor-default bg-[var(--button-disabled-fill)] text-[var(--button-disabled-text)] hover:bg-[var(--button-disabled-fill)] active:scale-100' : '')
              }
              key={index}
              onClick={() => {
                if (!disabled && index !== selected) onChange(index);
              }}
              onKeyDown={(event) => move(index, event)}
              ref={(node) => {
                cards.current[index] = node;
              }}
              role="radio"
              tabIndex={index === tabIndexOwner ? 0 : -1}
              type="button"
            >
              {mask.thumb ? <SamCandidateMaskPreview selected={isSelected} thumb={mask.thumb} /> : null}
              <span className="flex w-full min-w-0 items-center justify-between gap-1.5">
                <span className="min-w-0 text-[13px] font-medium leading-4 text-primary">
                  {copy.candidate(index)}
                </span>
                {isSelected ? (
                  <span
                    aria-hidden="true"
                    className="flex h-4 w-4 shrink-0 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                  >
                    <Check className="h-2.5 w-2.5" strokeWidth={3} />
                  </span>
                ) : null}
              </span>
              {qualityText ? (
                <span className="max-w-full text-[11px] leading-4 tabular-nums text-muted">{qualityText}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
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
  const pairingInputRef = useRef<HTMLInputElement | null>(null);
  const version = useRef(sourceVersion);
  const pairingId = useId();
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
      if (alpha?.[index] === 255) for (let channel = 0; channel < 3; channel += 1) image.data[to + channel] = (image.data[to + channel]! + AREA_TINT[channel]!) / 2;
    }
    context.putImageData(image, 0, 0);
    const ink = readCanvasInk();
    if (box) {
      context.beginPath();
      context.rect(box[0][0] * canvas.width, box[0][1] * canvas.height, (box[1][0] - box[0][0]) * canvas.width, (box[1][1] - box[0][1]) * canvas.height);
      strokeCased(context, ink);
    }
    if (boxStart) drawHandle(context, 'corner', { x: boxStart[0] * canvas.width, y: boxStart[1] * canvas.height }, ink);
    // Told apart by sign and fill, not by color: a light plus keeps, a dark minus leaves out.
    for (const [points, keeps] of [[foreground, true], [background, false]] as const) for (const [px, py] of points) {
      const x = px * canvas.width, y = py * canvas.height;
      context.beginPath(); context.arc(x, y, 7, 0, Math.PI * 2);
      context.fillStyle = keeps ? HANDLE_FILL : HANDLE_ACTIVE_FILL; context.fill();
      context.lineWidth = 1.5; context.strokeStyle = keeps ? HANDLE_EDGE : HANDLE_FILL; context.stroke();
      context.beginPath(); context.moveTo(x - 3, y); context.lineTo(x + 3, y);
      if (keeps) { context.moveTo(x, y - 3); context.lineTo(x, y + 3); }
      context.strokeStyle = keeps ? HANDLE_ACTIVE_FILL : HANDLE_FILL; context.stroke();
    }
  }, [source, result, selected, foreground, background, box, boxStart]);

  const check = async () => {
    invalidate(); setSource(null); setMessage(copy.checking);
    const controller = new AbortController(); operation.current = controller; setBusy('check');
    try {
      const client = route === 'desktop' ? createDesktopSamSelectionClient(platform) : createSamSelectionClient(pairing);
      const status = await client.status(controller.signal);
      if (!current(controller)) return;
      if (status.state !== 'ready') throw new Error('unavailable');
      const captured = await captureSource();
      if (!current(controller)) return;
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
      const masks: CandidateMask[] = response.masks.map(mask => {
        const alpha = Uint8Array.from(atob(mask.alpha8Base64), char => char.charCodeAt(0));
        return {
          score: mask.score,
          scoreKind: mask.scoreKind,
          alpha,
          thumb: buildSamCandidateMaskThumb(alpha, captured.binding.width, captured.binding.height),
        };
      });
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
  const subtitle = source
    ? `On this Mac · ${source.binding.width} × ${source.binding.height} px`
    : route === 'web'
      ? 'On this Mac · local image engine'
      : 'On this Mac · makes an editable selection';
  const promptParts: string[] = [];
  if (foreground.length) promptParts.push(`${foreground.length} keep`);
  if (background.length) promptParts.push(`${background.length} exclude`);
  if (box) promptParts.push('1 box');

  // One primary at a time, in the order the work happens: check the worker,
  // then generate, then use. Check stays reachable once it has run, because
  // reconnecting after a restarted worker is how a failure is repaired.
  const footer = (
    <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{copy.cancel}</button>
      {step === 'check' ? null : (
        <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy !== null || unpaired} onClick={() => void check()} type="button">{copy.check}</button>
      )}
      {step === 'check' ? (
        <button aria-describedby={reason ? reasonId : undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null || unpaired} onClick={() => void check()} type="button">{copy.check}</button>
      ) : step === 'generate' ? (
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null} onClick={() => void generate()} type="button">{copy.generate}</button>
      ) : (
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy !== null} onClick={accept} type="button">{copy.use}</button>
      )}
    </>
  );

  // Portaled events retain CanvasView's React ancestry; dialog gestures must not reach its tools.
  return (
    <div
      onContextMenu={containDialogGesture}
      onDoubleClick={containDialogGesture}
      onPointerDown={containDialogGesture}
      onPointerMove={containDialogGesture}
      onPointerUp={containDialogGesture}
      onWheel={containDialogGesture}
    >
      <Dialog
        footer={footer}
        icon={Sparkles}
        initialFocusRef={pairingInputRef as RefObject<HTMLElement>}
        onOpenChange={open => { if (!open) close(); }}
        open
        scrollHint
        subtitle={subtitle}
        surfaceWidthClass={source ? 'w-[min(520px,calc(100vw-24px))]' : undefined}
        title={copy.title}
        tone="ask"
      >
        <div className="grid gap-4">
          {route === 'web' ? (
            <div className="grid gap-1.5">
              <label className={DIALOG_SECTION_LABEL_CLASS} htmlFor={pairingId}>{copy.pairing}</label>
              <input
                aria-describedby={reason ? reasonId : undefined}
                autoComplete="off"
                className={FIELD_CLASS}
                id={pairingId}
                onChange={event => { invalidate(); setSource(null); setPairing(event.target.value); }}
                placeholder="Paste pairing address from the image engine"
                ref={pairingInputRef}
                spellCheck={false}
                type="password"
                value={pairing}
              />
              {reason ? <p className="text-[11px] leading-4 text-muted" id={reasonId}>{reason}</p> : null}
            </div>
          ) : null}
          {source ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleGroup
                  coarse="floor"
                  items={MODE_ITEMS.map(item => ({
                    disabled: busy !== null,
                    label: item.label,
                    value: item.value,
                  }))}
                  label={copy.modes}
                  onValueChange={next => {
                    if (busy !== null) return;
                    const nextMode = next as Mode;
                    setMode(nextMode);
                    setBoxStart(null);
                    setMessage(nextMode === 'box' ? copy.boxHelp : copy.promptHelp);
                  }}
                  value={mode}
                />
                <div className="flex items-center gap-2">
                  {promptParts.length ? (
                    <span className="text-[11px] tabular-nums text-muted">{promptParts.join(' · ')}</span>
                  ) : null}
                  <button
                    className={DIALOG_CANCEL_BUTTON_CLASS}
                    disabled={busy !== null}
                    onClick={() => { invalidate(); setForeground([]); setBackground([]); setBox(null); setBoxStart(null); }}
                    type="button"
                  >
                    {copy.clear}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-center overflow-hidden rounded-floating bg-control-fill p-1.5">
                <canvas
                  aria-label={copy.source}
                  className="checkerboard mx-auto block h-auto max-h-[260px] w-auto max-w-full cursor-crosshair rounded"
                  onClick={mark}
                  ref={preview}
                  role="img"
                />
              </div>
              <DialogDetails summary={copy.coordinates}>
                {mode === 'box' ? (
                  <div className="grid gap-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      {copy.boxFields.map((label, index) => (
                        <label className="grid gap-1 text-[11px] font-medium text-secondary" key={label}>
                          <span>{label}</span>
                          <input
                            className={NUMERIC_FIELD_CLASS}
                            disabled={busy !== null}
                            inputMode="decimal"
                            onChange={event => { invalidate(); setBoxFields(values => values.map((value, offset) => offset === index ? event.target.value : value)); }}
                            value={boxFields[index]}
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex justify-end">
                      <button className={INLINE_ACTION_CLASS} disabled={busy !== null} onClick={setNumericBox} type="button">{copy.setBox}</button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      {([copy.pointX, copy.pointY] as const).map((label, index) => (
                        <label className="grid gap-1 text-[11px] font-medium text-secondary" key={label}>
                          <span>{label}</span>
                          <input
                            className={NUMERIC_FIELD_CLASS}
                            disabled={busy !== null}
                            inputMode="decimal"
                            onChange={event => { invalidate(); setCoordinates(values => index === 0 ? [event.target.value, values[1]] : [values[0], event.target.value]); }}
                            value={coordinates[index]}
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex justify-end">
                      <button
                        className={INLINE_ACTION_CLASS}
                        disabled={busy !== null}
                        onClick={() => { const next = point(...coordinates); if (next) addPoint(next); else setMessage(copy.invalidPoint); }}
                        type="button"
                      >
                        {copy.addPoint}
                      </button>
                    </div>
                  </div>
                )}
              </DialogDetails>
            </>
          ) : null}
          {result ? (
            <SamCandidateCards
              disabled={busy !== null}
              label={copy.alternatives}
              masks={result.masks}
              onChange={setSelected}
              selected={selected}
            />
          ) : null}
          {message ? <p aria-live="polite" className="text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
          <DialogDetails summary={route === 'desktop' ? 'How SAM 3.1 works' : 'How local SAM 3.1 works'}>
            <p className="text-[12px] leading-5 text-secondary">{routeCopy.description}</p>
          </DialogDetails>
        </div>
      </Dialog>
    </div>
  );
}
