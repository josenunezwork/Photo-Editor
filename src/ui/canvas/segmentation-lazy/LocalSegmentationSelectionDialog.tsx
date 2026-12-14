import { useEffect, useRef, useState } from 'react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import {
  consumeLocalSegmentationSelectionAcceptanceToken,
  mintLocalSegmentationSelectionAcceptanceToken,
  readAcceptedLocalSegmentationSelectionAlpha8,
  readLocalSegmentationSelectionCandidateAlpha8,
  type LocalSegmentationSelectionCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import {
  LocalSegmentationCancelledError,
  LocalSegmentationRuntime,
} from './localSegmentationRuntime';

export interface LocalSegmentationSelectionDialogProps {
  readonly open: boolean;
  readonly binding: LocalSegmentationSourceBinding;
  readonly rgba: Uint8Array;
  readonly initialKind: 'subject' | 'background' | 'sky-estimate';
  readonly onOpenChange: (open: boolean) => void;
  readonly onAccept: (mask: Float32Array, label: string, next: 'selection' | 'remove-background') => boolean;
  /** A ready host-owned runtime is reused so model/WASM readiness precedes capture. */
  readonly runtime?: LocalSegmentationRuntime;
}

type SelectionKind = 'subject' | 'background' | 'sky-estimate';
const CANDIDATES: readonly { readonly value: SelectionKind; readonly label: string }[] = [
  { value: 'subject', label: 'Subject' },
  { value: 'background', label: 'Background' },
  { value: 'sky-estimate', label: 'Sky (Experimental)' },
];

function labelFor(kind: SelectionKind): string {
  return CANDIDATES.find((candidate) => candidate.value === kind)?.label ?? 'Local selection';
}

function findTargetLabel(kind: SelectionKind): string {
  if (kind === 'subject') return 'Subject';
  if (kind === 'background') return 'Background';
  return 'Sky';
}

export function localSegmentationSelectionCoverage(candidate: LocalSegmentationSelectionCandidate): Uint8Array | null {
  const alpha = readLocalSegmentationSelectionCandidateAlpha8(candidate);
  if (!alpha) return null;
  return alpha;
}

/** Opaque checkerboard review backing plus an independent selection tint. */
export function localSegmentationPreviewPixel(rgba: Uint8Array, sourceOffset: number, selected: boolean, previewX: number, previewY: number): readonly [number, number, number, number] {
  // Checker cells are in preview (destination) pixels, so an 8 px cell stays
  // visually stable when a large source is downscaled for review.
  const checker = (Math.floor(previewX / 8) + Math.floor(previewY / 8)) % 2 === 0 ? 70 : 44;
  const alpha = (rgba[sourceOffset + 3] ?? 255) / 255;
  const red = Math.round((rgba[sourceOffset] ?? 24) * alpha + checker * (1 - alpha));
  const green = Math.round((rgba[sourceOffset + 1] ?? 24) * alpha + checker * (1 - alpha));
  const blue = Math.round((rgba[sourceOffset + 2] ?? 24) * alpha + checker * (1 - alpha));
  return selected
    ? [Math.round(red * 0.38 + 59 * 0.62), Math.round(green * 0.38 + 130 * 0.62), Math.round(blue * 0.38 + 246 * 0.62), 255]
    : [red, green, blue, 255];
}

/**
 * Human-only bridge from the bundled local segmenter to an ordinary document
 * selection. Candidate bytes are never exposed to an agent or provider: the
 * exact review button mints the one-use local acceptance token before this
 * component converts the accepted local mask to editor coverage.
 */
export function LocalSegmentationSelectionDialog({
  open,
  binding,
  initialKind,
  rgba,
  onOpenChange,
  onAccept,
  runtime: suppliedRuntime,
}: LocalSegmentationSelectionDialogProps) {
  const runtimeRef = useRef<LocalSegmentationRuntime | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const generateButtonRef = useRef<HTMLButtonElement>(null);
  const stopButtonRef = useRef<HTMLButtonElement>(null);
  const useSelectionButtonRef = useRef<HTMLButtonElement>(null);
  const [kind, setKind] = useState<SelectionKind>(initialKind);
  const [threshold, setThreshold] = useState(0.55);
  const [candidate, setCandidate] = useState<LocalSegmentationSelectionCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => () => {
    controllerRef.current?.abort();
    if (!suppliedRuntime) runtimeRef.current?.dispose();
  }, [suppliedRuntime]);

  useEffect(() => {
    controllerRef.current?.abort();
    setCandidate(null);
    setBusy(false);
    setMessage(null);
  }, [binding]);

  useEffect(() => setKind(initialKind), [initialKind]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => generateButtonRef.current?.focus());
  }, [open]);

  // Generate is about to be replaced by Stop in the tab order: hand focus to Stop once it is mounted.
  useEffect(() => {
    if (busy) requestAnimationFrame(() => stopButtonRef.current?.focus());
  }, [busy]);

  useEffect(() => {
    if (candidate) requestAnimationFrame(() => useSelectionButtonRef.current?.focus());
  }, [candidate]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const coverage = candidate ? localSegmentationSelectionCoverage(candidate) : null;
    if (!canvas || !coverage) return;
    const scale = Math.min(768 / binding.width, 512 / binding.height, 1);
    const width = Math.max(1, Math.round(binding.width * scale));
    const height = Math.max(1, Math.round(binding.height * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(binding.width - 1, Math.floor(x * binding.width / width));
      const sourceY = Math.min(binding.height - 1, Math.floor(y * binding.height / height));
      const sourceIndex = sourceY * binding.width + sourceX;
      const offset = sourceIndex * 4;
      const destination = (y * width + x) * 4;
      const selected = coverage[sourceIndex] === 255;
      const pixel = localSegmentationPreviewPixel(rgba, offset, selected, x, y);
      image.data[destination] = pixel[0];
      image.data[destination + 1] = pixel[1];
      image.data[destination + 2] = pixel[2];
      image.data[destination + 3] = pixel[3];
    }
    context.putImageData(image, 0, 0);
  }, [binding.height, binding.width, candidate, rgba]);

  const targetLabel = findTargetLabel(kind);
  const strictnessPercent = Math.round(threshold * 100);
  const findButtonLabel = candidate ? 'Find Again' : `Find ${targetLabel}`;

  const generate = async () => {
    if (busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCandidate(null);
    setBusy(true);
    setMessage(`Finding ${targetLabel.toLowerCase()}…`);
    try {
      const runtime = suppliedRuntime ?? runtimeRef.current ?? new LocalSegmentationRuntime();
      runtimeRef.current = runtime;
      const next = await runtime.segmentSelection({ binding, rgba, kind, threshold, signal: controller.signal });
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      setCandidate(next);
      setMessage(`${targetLabel} preview ready. Check the blue area before using it.`);
    } catch (error) {
      if (controller.signal.aborted || error instanceof LocalSegmentationCancelledError) {
        setMessage('Selection search stopped.');
      } else {
        setMessage("This device couldn't find that selection. Try another option or use the manual selection tools.");
      }
    } finally {
      if (controllerRef.current === controller) setBusy(false);
    }
  };

  const cancelGeneration = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setMessage('Selection search stopped.');
    requestAnimationFrame(() => generateButtonRef.current?.focus());
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) cancelGeneration();
    onOpenChange(nextOpen);
  };

  const accept = async (next: 'selection' | 'remove-background') => {
    if (!candidate || busy) return;
    const token = mintLocalSegmentationSelectionAcceptanceToken(candidate, binding);
    if (!token) {
      setCandidate(null);
      setMessage('The photo changed. Find the selection again before using it.');
      return;
    }
    const accepted = await consumeLocalSegmentationSelectionAcceptanceToken(token, candidate, binding);
    const alpha = accepted ? readAcceptedLocalSegmentationSelectionAlpha8(accepted) : null;
    if (!accepted || !alpha) {
      setCandidate(null);
      setMessage('The photo changed before the selection could be applied. Find it again first.');
      return;
    }
    const coverage = Float32Array.from(alpha, (value) => value / 255);
    if (onAccept(coverage, `Select ${labelFor(candidate.selectionDescriptor.candidate as SelectionKind)}`, next)) onOpenChange(false);
  };

  return (
    <Dialog
      description="Runs only on this device. Check the preview before turning it into a selection."
      onOpenChange={handleOpenChange}
      open={open}
      title="Select Subject, Background, or Sky"
    >
      <div aria-busy={busy} className="grid gap-3">
        <p className="text-[12px] leading-5 text-secondary">Nothing leaves this device. This only makes a selection. It doesn&apos;t change any pixels. You can refine, feather, invert, or turn it into a mask.</p>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,1fr)]">
          <label className="grid gap-1 text-[11px] text-muted">
            What to select
            <select aria-label="What to select" className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-primary" disabled={busy} onChange={(event) => { setKind(event.target.value as SelectionKind); setCandidate(null); setMessage('Settings changed. Find the selection again to update the preview.'); }} value={kind}>
              {CANDIDATES.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] text-muted">
            Strictness {strictnessPercent}% · higher selects less
            <input aria-label="Selection strictness" aria-valuetext={`${strictnessPercent}%`} className="focus-ring min-h-11 accent-accent" disabled={busy} max="0.8" min="0.35" onChange={(event) => { setThreshold(Number(event.target.value)); setCandidate(null); setMessage('Settings changed. Find the selection again to update the preview.'); }} step="0.05" type="range" value={threshold} />
          </label>
        </div>
        {kind === 'sky-estimate' ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">Sky is an experimental estimate along the top edge. Check its boundary carefully.</p> : null}
        {candidate ? <canvas aria-label="Selection preview overlay" className="max-h-[55vh] w-full rounded border border-border bg-canvas object-contain" ref={canvasRef} role="img" /> : <div className="rounded border border-border bg-input p-4 text-[12px] text-muted">Choose Find {targetLabel} to preview the selection.</div>}
        {message ? <p aria-live="polite" className="text-[12px] text-secondary" role="status">{message}</p> : null}
      </div>
      <div className={DIALOG_FOOTER_CLASS}>
        {busy ? <button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={cancelGeneration} ref={stopButtonRef} type="button">Stop</button> : null}
        <button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => handleOpenChange(false)} type="button">Cancel</button>
        <button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong aria-disabled:cursor-not-allowed aria-disabled:opacity-45" aria-disabled={busy || undefined} onClick={() => { if (!busy) void generate(); }} ref={generateButtonRef} type="button">{findButtonLabel}</button>
        <button className="focus-ring min-h-11 rounded bg-action px-3 text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-45" aria-disabled={!candidate || busy || undefined} onClick={() => { if (candidate && !busy) void accept('selection'); }} ref={useSelectionButtonRef} type="button">Use Selection</button>
        <button className="focus-ring min-h-11 rounded border border-accent px-3 hover:bg-accent-surface-strong aria-disabled:cursor-not-allowed aria-disabled:opacity-45" aria-disabled={!candidate || busy || candidate?.selectionDescriptor.candidate !== 'subject' || undefined} onClick={() => { if (candidate && !busy && candidate.selectionDescriptor.candidate === 'subject') void accept('remove-background'); }} type="button">Remove Background…</button>
      </div>
    </Dialog>
  );
}
