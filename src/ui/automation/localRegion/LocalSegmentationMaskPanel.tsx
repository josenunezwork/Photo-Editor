import { useEffect, useRef, useState } from 'react';

import { decodeBlobToImageData } from '@/lib/export/encode';
import {
  consumeLocalSegmentationAcceptanceToken,
  localSegmentationBackgroundInversionAllowed,
  mintLocalSegmentationAcceptanceToken,
  readLocalSegmentationCandidateAlpha8,
  type AcceptedLocalSegmentationMask,
  type LocalSegmentationCandidate,
  type LocalSegmentationCandidateKind,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

type SegmentationRunner = Pick<LocalSegmentationRuntime, 'segment'> & Partial<Pick<LocalSegmentationRuntime, 'dispose'>>;

export interface LocalSegmentationMaskPanelProps {
  readonly binding: LocalSegmentationSourceBinding;
  readonly source: Blob;
  readonly treatment: 'content-aware-fill' | 'opaque-cover' | 'regional-gaussian-blur' | null;
  readonly disabled?: boolean;
  /** Test seam only; production always creates the same-origin local runtime. */
  readonly createRuntime?: () => SegmentationRunner;
  /** Test seam that avoids canvas decoding; production decodes the supplied local Blob. */
  readonly rgba?: Uint8Array;
  readonly onAccepted: (mask: AcceptedLocalSegmentationMask) => void;
}

const KINDS: readonly { readonly value: LocalSegmentationCandidateKind; readonly label: string }[] = [
  { value: 'subject', label: 'Subject' },
  { value: 'background', label: 'Background' },
  { value: 'skin', label: 'Skin' },
  { value: 'sky-estimate', label: 'Experimental Sky Estimate' },
];

function candidateLabel(kind: LocalSegmentationCandidateKind): string {
  return KINDS.find((entry) => entry.value === kind)?.label ?? 'Local candidate';
}

/**
 * Local-only candidate generation and explicit acceptance. A candidate is not
 * a selection until this panel's human-only button mints and consumes the
 * opaque acceptance token.
 */
export function LocalSegmentationMaskPanel({ binding, source, treatment, disabled = false, createRuntime, rgba, onAccepted }: LocalSegmentationMaskPanelProps) {
  const runtimeRef = useRef<SegmentationRunner | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const priorBindingRef = useRef<LocalSegmentationSourceBinding | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const [kind, setKind] = useState<LocalSegmentationCandidateKind>('subject');
  const [threshold, setThreshold] = useState(0.55);
  const [candidate, setCandidate] = useState<LocalSegmentationCandidate | null>(null);
  const [previewPixels, setPreviewPixels] = useState<Uint8Array | null>(rgba ? new Uint8Array(rgba) : null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const prior = priorBindingRef.current;
    priorBindingRef.current = binding;
    if (!prior) return;
    controllerRef.current?.abort();
    setCandidate(null);
    setPreviewPixels(rgba ? new Uint8Array(rgba) : null);
    setBusy(false);
    setMessage('The Source changed. Generate a fresh local candidate before using a mask.');
  }, [binding, rgba]);
  useEffect(() => () => {
    controllerRef.current?.abort();
    runtimeRef.current?.dispose?.();
    runtimeRef.current = null;
  }, []);
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !candidate) return;
    const alpha8 = readLocalSegmentationCandidateAlpha8(candidate);
    if (!alpha8) return;
    const scale = Math.min(256 / candidate.descriptor.width, 256 / candidate.descriptor.height);
    const width = Math.max(1, Math.round(candidate.descriptor.width * scale));
    const height = Math.max(1, Math.round(candidate.descriptor.height * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(width, height);
    const pixels = previewPixels ?? rgba;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(candidate.descriptor.width - 1, Math.floor(x * candidate.descriptor.width / width));
      const sourceY = Math.min(candidate.descriptor.height - 1, Math.floor(y * candidate.descriptor.height / height));
      const sourceOffset = (sourceY * candidate.descriptor.width + sourceX) * 4;
      const storedSubject = alpha8[sourceY * candidate.descriptor.width + sourceX] === 255;
      // Background candidates store the small subject mask, but this preview
      // intentionally shows the exact complement that Regional Blur will use.
      const selected = candidate.descriptor.invertStoredSubject ? !storedSubject : storedSubject;
      const index = (y * width + x) * 4;
      const red = pixels?.[sourceOffset] ?? 24, green = pixels?.[sourceOffset + 1] ?? 24, blue = pixels?.[sourceOffset + 2] ?? 24, alpha = pixels?.[sourceOffset + 3] ?? 255;
      image.data[index] = selected ? Math.round(red * .38 + 59 * .62) : red;
      image.data[index + 1] = selected ? Math.round(green * .38 + 130 * .62) : green;
      image.data[index + 2] = selected ? Math.round(blue * .38 + 246 * .62) : blue;
      image.data[index + 3] = alpha;
    }
    context.putImageData(image, 0, 0);
  }, [candidate, previewPixels, rgba]);

  const generate = async () => {
    if (disabled || busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCandidate(null);
    setBusy(true);
    setMessage('Generating local candidate…');
    try {
      const decoded = rgba ? null : await decodeBlobToImageData(source);
      const pixels = rgba
        ? new Uint8Array(rgba)
        : new Uint8Array(decoded!.data.buffer.slice(decoded!.data.byteOffset, decoded!.data.byteOffset + decoded!.data.byteLength));
      if (pixels.length !== binding.width * binding.height * 4) throw new Error('The local source pixels no longer match this review.');
      setPreviewPixels(new Uint8Array(pixels));
      const runtime = runtimeRef.current ?? (createRuntime
        ? createRuntime()
        : new (await import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')).LocalSegmentationRuntime());
      runtimeRef.current = runtime;
      const next = await runtime.segment({ binding, rgba: pixels, kind, threshold, signal: controller.signal });
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      setCandidate(next);
      setMessage(`${candidateLabel(kind)} candidate ready. Review the overlay, then explicitly choose Use This Mask.`);
    } catch (error) {
      if (controllerRef.current !== controller) return;
      if ((error instanceof Error && error.name === 'LocalSegmentationCancelledError') || controller.signal.aborted) {
        setMessage('Local candidate generation was cancelled.');
      } else {
        setMessage('This device could not generate a local segmentation candidate. Keep using manual regions or try again.');
      }
    } finally {
      if (controllerRef.current === controller) setBusy(false);
    }
  };

  const accept = async () => {
    if (!candidate || disabled || busy) return;
    if (candidate.descriptor.candidate === 'background' && !localSegmentationBackgroundInversionAllowed(candidate, treatment ?? '')) {
      setMessage('Background inversion is available only for reviewed Regional Blur. Choose Regional Blur or use manual regions.');
      return;
    }
    const token = mintLocalSegmentationAcceptanceToken(candidate, binding);
    if (!token) {
      setCandidate(null);
      setMessage('The Source changed. Generate and review a fresh local candidate.');
      return;
    }
    const accepted = await consumeLocalSegmentationAcceptanceToken(token, candidate, binding);
    if (!accepted) {
      setCandidate(null);
      setMessage('The Source changed before this mask could be accepted. Generate and review a fresh local candidate.');
      return;
    }
    onAccepted(accepted);
    setCandidate(null);
    setMessage('Local mask accepted for this exact Source. Preview the treatment before approving a result.');
  };

  return (
    <section aria-busy={busy} aria-labelledby="local-segmentation-mask-title" className="mt-3 rounded border border-border bg-input p-3">
      <h3 className="font-medium text-primary" id="local-segmentation-mask-title">Local Segmentation Mask</h3>
      <p className="mt-1 text-[11px] leading-4 text-muted">
        Runs on this device with the bundled same-origin model. It makes a preview candidate only; it cannot select a treatment, approve a result, or send imagery to a provider.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <label className="grid gap-1">
          <span className="text-[11px] text-muted">Candidate</span>
          <select aria-label="Local segmentation candidate" className="focus-ring min-h-11 rounded border border-border bg-panel px-2" disabled={disabled || busy} onChange={(event) => { setKind(event.target.value as LocalSegmentationCandidateKind); setCandidate(null); setMessage('Candidate settings changed. Generate a fresh local candidate.'); }} value={kind}>
            {KINDS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-[11px] text-muted">Threshold {threshold.toFixed(2)}</span>
          <input aria-label="Segmentation threshold" className="focus-ring min-h-11 accent-accent" disabled={disabled || busy} max="0.8" min="0.35" onChange={(event) => { setThreshold(Number(event.target.value)); setCandidate(null); setMessage('Candidate settings changed. Generate a fresh local candidate.'); }} step="0.05" type="range" value={threshold} />
        </label>
        <button className="focus-ring min-h-11 self-end rounded border border-accent px-3 hover:bg-accent-surface-strong disabled:opacity-45" disabled={disabled || busy} onClick={() => void generate()} type="button">
          {busy ? 'Generating Locally…' : 'Generate Candidate'}
        </button>
      </div>
      {kind === 'sky-estimate' ? <p className="mt-2 text-[11px] text-muted">Experimental Sky Estimate is a local top-edge heuristic, not a semantic model class. Review it carefully.</p> : null}
      {candidate ? (
        <div className="mt-3 rounded border border-accent bg-accent-surface p-3">
          <p className="text-[11px] leading-4 text-secondary" id="local-segmentation-preview-description">{candidateLabel(candidate.descriptor.candidate)} at threshold {candidate.descriptor.confidenceThreshold.toFixed(2)} is shown over this exact local Source. Blue marks the proposed treatment mask; inspect its edge against the image before accepting. {candidate.descriptor.candidate === 'background' ? 'Its inversion can be used only with Regional Blur.' : ''}</p>
          <canvas aria-describedby="local-segmentation-preview-description" aria-label="Local Source with segmentation mask overlay" role="img" className="mt-2 max-h-48 w-full rounded border border-border object-contain" ref={previewCanvasRef} />
          <button className="focus-ring mt-2 min-h-11 rounded bg-primary px-3 text-app hover:bg-secondary disabled:opacity-45" disabled={disabled || busy} onClick={() => void accept()} type="button">Use This Mask</button>
        </div>
      ) : null}
      {busy ? <button className="focus-ring mt-2 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => { const controller = controllerRef.current; controller?.abort(); if (controllerRef.current === controller) controllerRef.current = null; setBusy(false); setMessage('Local candidate generation was cancelled.'); }} type="button">Cancel Local Generation</button> : null}
      {message ? <p aria-live="polite" className="mt-2 text-[11px] text-secondary" role="status">{message}</p> : null}
    </section>
  );
}
