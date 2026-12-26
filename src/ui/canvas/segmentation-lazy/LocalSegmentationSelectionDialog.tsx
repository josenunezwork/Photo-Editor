import { useEffect, useRef, useState } from 'react';

import { Cloud, Image as ImageIcon, PersonStanding, SquareDashedMousePointer } from 'lucide-react';

import { Dialog, Slider } from '@/ui/primitives';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import {
  LocalSegmentationNoSkyError,
  consumeLocalSegmentationSelectionAcceptanceToken,
  mintLocalSegmentationSelectionAcceptanceToken,
  readAcceptedLocalSegmentationSelectionAlpha8,
  readLocalSegmentationSelectionCandidateAlpha8,
  type LocalSegmentationSelectionCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { AREA_TINT } from '@/ui/canvas/overlay/canvasInk';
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
  { value: 'sky-estimate', label: 'Sky' },
];

/** What the person picks, as cards: the glyph says it before the word does. */
const CHOICE_CARDS: readonly DialogChoice<SelectionKind>[] = [
  { value: 'subject', label: 'Subject', hint: 'The main thing in the photo', icon: PersonStanding },
  { value: 'background', label: 'Background', hint: 'Everything but the subject', icon: ImageIcon },
  { value: 'sky-estimate', label: 'Sky', hint: 'Clean edge along trees, hair and roofs', icon: Cloud },
];

/** The one visible line that says where this runs and what it makes; it describes the dialog. */
export const LOCAL_SEGMENTATION_SUBTITLE = 'On this device · makes a selection only';

/** A third action is a text link on the far left (dialog-language.md "Footer"). */
const FOOTER_LINK_CLASS = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded px-1 text-[12px] font-medium text-primary underline underline-offset-2 hover:decoration-2 aria-disabled:cursor-default aria-disabled:no-underline aria-disabled:text-[var(--button-disabled-text)]`;

/** While a search runs the primary stays focusable but reads as unavailable. */
const PRIMARY_BUSY_CLASS = 'aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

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

/** Opaque checkerboard review backing plus a coverage-proportional selection tint. */
export function localSegmentationPreviewPixel(rgba: Uint8Array, sourceOffset: number, selected: boolean | number, previewX: number, previewY: number): readonly [number, number, number, number] {
  // Checker cells are in preview (destination) pixels, so an 8 px cell stays
  // visually stable when a large source is downscaled for review.
  const checker = (Math.floor(previewX / 8) + Math.floor(previewY / 8)) % 2 === 0 ? 70 : 44;
  const alpha = (rgba[sourceOffset + 3] ?? 255) / 255;
  const red = Math.round((rgba[sourceOffset] ?? 24) * alpha + checker * (1 - alpha));
  const green = Math.round((rgba[sourceOffset + 1] ?? 24) * alpha + checker * (1 - alpha));
  const blue = Math.round((rgba[sourceOffset + 2] ?? 24) * alpha + checker * (1 - alpha));
  // Half tint where the area is fully taken, less where an edge takes only part of a pixel.
  const mix = Math.max(0, Math.min(1, Number(selected))) / 2;
  const tinted = (channel: number, tint: number) => Math.round(channel * (1 - mix) + tint * mix);
  return [tinted(red, AREA_TINT[0]), tinted(green, AREA_TINT[1]), tinted(blue, AREA_TINT[2]), 255];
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
  // The one primary: Find before a preview exists, Use Selection after.
  const primaryButtonRef = useRef<HTMLButtonElement>(null);
  const stopButtonRef = useRef<HTMLButtonElement>(null);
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
    if (open) requestAnimationFrame(() => primaryButtonRef.current?.focus());
  }, [open]);

  // Generate is about to be replaced by Stop in the tab order: hand focus to Stop once it is mounted.
  useEffect(() => {
    if (busy) requestAnimationFrame(() => stopButtonRef.current?.focus());
  }, [busy]);

  useEffect(() => {
    if (candidate) requestAnimationFrame(() => primaryButtonRef.current?.focus());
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
      const selected = (coverage[sourceIndex] ?? 0) / 255;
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

  const generate = async () => {
    if (busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCandidate(null);
    setBusy(true);
    setMessage(`Finding ${targetLabel.toLowerCase()}…`);
    const startedAt = Date.now();
    try {
      const runtime = suppliedRuntime ?? runtimeRef.current ?? new LocalSegmentationRuntime();
      runtimeRef.current = runtime;
      const next = await runtime.segmentSelection({
        binding,
        rgba,
        kind,
        threshold,
        signal: controller.signal,
        onProgress: (progress) => {
          if (controller.signal.aborted || controllerRef.current !== controller) return;
          if (Date.now() - startedAt >= 900) {
            setMessage(`Finding ${targetLabel.toLowerCase()}… ${Math.round(progress * 100)}%`);
          }
        },
      });
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      setCandidate(next);
      setMessage(`${targetLabel} preview ready. Check the highlighted area before using it.`);
    } catch (error) {
      if (controller.signal.aborted || error instanceof LocalSegmentationCancelledError) {
        setMessage('Selection search stopped.');
      } else if (error instanceof LocalSegmentationNoSkyError) {
        setMessage('No sky found in this photo.');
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
    requestAnimationFrame(() => primaryButtonRef.current?.focus());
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
    // Not `Float32Array.from`: one call for each pixel of a large photo stops the window for a quarter of a second.
    const coverage = new Float32Array(alpha.length);
    for (let index = 0; index < alpha.length; index += 1) coverage[index] = alpha[index]! / 255;
    if (onAccept(coverage, `Select ${labelFor(candidate.selectionDescriptor.candidate as SelectionKind)}`, next)) onOpenChange(false);
  };

  const removeBackgroundReady = Boolean(candidate) && !busy && candidate?.selectionDescriptor.candidate === 'subject';
  const changeSettings = () => {
    setCandidate(null);
    setMessage('Settings changed. Find the selection again to update the preview.');
  };

  return (
    <Dialog
      icon={SquareDashedMousePointer}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={LOCAL_SEGMENTATION_SUBTITLE}
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title="Select Subject, Background, or Sky"
      tone="tool"
    >
      <div aria-busy={busy} className="grid gap-4">
        <DialogChoiceCards
          choices={busy ? CHOICE_CARDS.map((choice) => ({ ...choice, disabled: true })) : CHOICE_CARDS}
          label="What to select"
          onChange={(next) => { setKind(next); changeSettings(); }}
          value={kind}
        />
        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>Strictness</span>
            <span className="text-[13px] font-medium tabular-nums text-primary">{strictnessPercent}%</span>
          </div>
          <Slider
            ariaLabel="Selection strictness"
            disabled={busy}
            label="Strictness"
            defaultValue={0.55}
            max={0.8}
            min={0.35}
            onChange={(next) => { setThreshold(next); changeSettings(); }}
            step={0.05}
            value={threshold}
            valueText={`${strictnessPercent}%`}
          />
          <p className="text-[11px] text-muted">Higher selects less</p>
        </div>
        {candidate
          ? <canvas aria-label="Selection preview overlay" className="max-h-[55vh] w-full rounded-floating bg-inset object-contain" ref={canvasRef} role="img" />
          : (
            <div className="flex min-h-[148px] bg-inset items-center justify-center rounded-floating px-4 text-center" data-selection-preview-placeholder="">
              <p className="rounded-full bg-elevated px-3 py-1 text-[12px] text-secondary shadow-sm">Choose Find {targetLabel} to preview the selection.</p>
            </div>
          )}
        {message ? <p aria-live="polite" className="text-[12px] text-secondary" role="status">{message}</p> : null}
        <DialogDetails summary="Details">
          <p className="text-[12px] leading-5 text-secondary">Nothing leaves this device. This only makes a selection. It doesn&apos;t change any pixels. You can refine, feather, invert, or turn it into a mask.</p>
        </DialogDetails>
      </div>
      <div className={DIALOG_SPLIT_FOOTER_CLASS}>
        <div className="flex items-center">
          {kind === 'subject' ? (
            <button
              aria-disabled={!removeBackgroundReady || undefined}
              className={FOOTER_LINK_CLASS}
              onClick={() => { if (removeBackgroundReady) void accept('remove-background'); }}
              title={removeBackgroundReady ? undefined : 'Find the subject first'}
              type="button"
            >
              Remove Background…
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {busy ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelGeneration} ref={stopButtonRef} type="button">Stop</button> : null}
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => handleOpenChange(false)} type="button">Cancel</button>
          {candidate && !busy ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => void generate()} type="button">Find Again</button> : null}
          {/* One primary: it finds, then (with a reviewed preview) uses the selection. One element, so focus stays on it. */}
          <button
            aria-disabled={busy || undefined}
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${PRIMARY_BUSY_CLASS}`}
            onClick={() => {
              if (busy) return;
              if (candidate) void accept('selection');
              else void generate();
            }}
            ref={primaryButtonRef}
            type="button"
          >
            {candidate ? 'Use Selection' : `Find ${targetLabel}`}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
