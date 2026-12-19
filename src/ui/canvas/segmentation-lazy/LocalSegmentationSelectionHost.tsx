export { createCanvasSubjectSelection, createCanvasSubjectSelectionController } from './subjectSelectionCanvas';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { SUBJECT_SELECTION_COPY as COPY } from '@/lib/selection/subjectSelectionCopy';
import type { SelectionCombineMode } from '@/model/Selection';
import type { SubjectPartsChoice } from './subjectSelectionCanvas';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { LocalSegmentationSelectionDialog } from './LocalSegmentationSelectionDialog';

/*
 * CR7 Cut 2 routes through this module on purpose (cr7 § 3.4). This file is the
 * one exact-pinned entry into the `local-segmentation` chunk, so owning the
 * candidate host statically here puts it in the ALREADY REGISTERED first-use
 * root — where an unpinned second dynamic import from the eager canvas would
 * have formed its own chunk under `assets/` and tripped the boundary script.
 * No lane may add a Vite pin; this is the shape that needs none.
 */
export { CircleItCandidateHost, type CircleItCandidateHostProps } from './CircleItCandidateHost';
import { LocalSegmentationCancelledError, LocalSegmentationRuntime } from './localSegmentationRuntime';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export type LocalSegmentationSelectionKind = 'subject' | 'background' | 'sky-estimate';

/** A deliberately narrow Canvas-owned composite readback, invoked only after this host has loaded. */
export interface LocalSegmentationSourceCapture {
  readonly document: object;
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface LocalSegmentationSelectionHostProps {
  readonly initialKind: LocalSegmentationSelectionKind;
  readonly onClose: () => void;
  readonly captureSource: () => LocalSegmentationSourceCapture | null;
  /** Applies only this accepted mask; it is not a general mutation callback. */
  readonly publishAcceptedSelection: (
    binding: LocalSegmentationSourceBinding,
    coverage: Float32Array,
    label: string,
    next: 'selection' | 'remove-background',
  ) => boolean;
  readonly onPreparationFailure: () => void;
  /** Test seam only; production uses the closed, same-origin LiteRT runtime. */
  readonly createRuntime?: () => LocalSegmentationRuntime;
  /** Test seam only; production computes the fixed local-selection source digest. */
  readonly digestSource?: (rgba: Uint8Array) => Promise<string>;
}

/**
 * First-use boundary for the local, human-reviewed segmentation workflow.
 * Runtime/model readiness is intentionally a prerequisite for composite
 * readback: a cold offline failure never captures pixels or changes a document.
 */
export function LocalSegmentationSelectionHost({
  initialKind,
  onClose,
  captureSource,
  publishAcceptedSelection,
  onPreparationFailure,
  createRuntime,
  digestSource = (rgba) => sha256Bytes(rgba, { domain: 'gimpshop-web:local-selection-source:v1' }),
}: LocalSegmentationSelectionHostProps) {
  const [prepared, setPrepared] = useState<{ readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const captureSourceRef = useRef(captureSource);
  const publishRef = useRef(publishAcceptedSelection);
  const closeRef = useRef(onClose);
  const preparationFailureRef = useRef(onPreparationFailure);
  const digestSourceRef = useRef(digestSource);
  const runtimeRef = useRef<LocalSegmentationRuntime | null>(null);
  const cancelAttemptRef = useRef<(() => void) | null>(null);
  captureSourceRef.current = captureSource;
  publishRef.current = publishAcceptedSelection;
  closeRef.current = onClose;
  preparationFailureRef.current = onPreparationFailure;
  digestSourceRef.current = digestSource;

  const handleClose = () => {
    cancelAttemptRef.current?.();
    closeRef.current();
  };

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const runtime = createRuntime ? createRuntime() : new LocalSegmentationRuntime();
    runtimeRef.current = runtime;
    const cancelAttempt = () => {
      if (cancelled) return;
      cancelled = true;
      controller.abort();
      runtime.dispose();
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
    cancelAttemptRef.current = cancelAttempt;
    setPrepared(null);
    setLoadFailed(false);
    void runtime.initialize(controller.signal).then(() => {
      if (cancelled) return;
      let source: LocalSegmentationSourceCapture | null;
      try { source = captureSourceRef.current(); } catch { source = null; }
      if (!source) {
        preparationFailureRef.current();
        closeRef.current();
        return;
      }
      // A source has now been read. Digest/preparation failures must never use
      // the cold-load copy, which promises that no image pixels were read.
      void digestSourceRef.current(source.rgba).then((sourceDigest) => {
        if (cancelled) return;
        const binding: LocalSegmentationSourceBinding = Object.freeze({
          source: Object.freeze({}), document: source.document, documentId: source.documentId,
          revision: source.revision, generation: source.generation, sourceDigest,
          width: source.width, height: source.height,
        });
        setPrepared({ binding, rgba: new Uint8Array(source.rgba) });
      }).catch(() => {
        if (!cancelled) {
          preparationFailureRef.current();
          closeRef.current();
        }
      });
    }).catch((error: unknown) => {
      if (!cancelled && !(error instanceof LocalSegmentationCancelledError)) setLoadFailed(true);
    });
    return () => {
      if (cancelAttemptRef.current === cancelAttempt) cancelAttemptRef.current = null;
      cancelAttempt();
    };
  }, [attempt, createRuntime]);

  if (loadFailed) return (
    <Dialog description="The optional model and its local runtime must be ready before GIMPshop Web can read a composite for review." onOpenChange={(open) => { if (!open) handleClose(); }} open title="Load Local Selection">
      <p className="text-[12px] leading-5 text-secondary">{`${MODEL_START_COPY.needsConnection} ${MODEL_START_COPY.nothingRead} ${MODEL_START_COPY.tryAgain}`}</p>
      <div className={DIALOG_FOOTER_CLASS}>
        <button className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={handleClose} type="button">Use Manual Selection</button>
        <button className="btn btn-solid focus-ring mo-press min-h-8 rounded bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11" onClick={() => setAttempt((value) => value + 1)} type="button">Try Again</button>
      </div>
    </Dialog>
  );

  if (!prepared) return (
    <Dialog
      description="Preparing the local selection model before reading the photo."
      onOpenChange={(open) => { if (!open) handleClose(); }}
      open
      title={initialKind === 'sky-estimate' ? 'Select Sky' : 'Local Selection'}
    >
      <p className="text-[12px] leading-5 text-secondary" role="status">Preparing local selection…</p>
      <div className={DIALOG_FOOTER_CLASS}>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">Cancel</button>
      </div>
    </Dialog>
  );
  return (
    <LocalSegmentationSelectionDialog
      binding={prepared.binding}
      initialKind={initialKind}
      onAccept={(coverage, label, next) => publishRef.current(prepared.binding, coverage, label, next)}
      onOpenChange={(open) => { if (!open) closeRef.current(); }}
      open
      rgba={prepared.rgba}
      runtime={runtimeRef.current ?? undefined}
    />
  );
}

interface SubjectPartsReviewProps {
  mode: SelectionCombineMode;
  choice: SubjectPartsChoice;
  actionLabel?: string;
  choose(choice: SubjectPartsChoice): void;
  keep(): void;
  cancel(): void;
}

export function SubjectPartsReview({ mode, choice, actionLabel, choose, keep, cancel }: SubjectPartsReviewProps) {
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const surface = panel.current;
    let opener = document.activeElement;
    let frame = 0;
    const layer = () => document.querySelector('[data-gimpshop-focus-layer="true"][data-state]');
    // The menu can finish its exit after the preview arrives. Let Radix restore the trigger before moving focus to review.
    const focusAfterLayerCloses = () => {
      frame = requestAnimationFrame(() => {
        if (layer()) { focusAfterLayerCloses(); return; }
        frame = requestAnimationFrame(() => {
          if (layer() || surface?.contains(document.activeElement)) return;
          opener = document.activeElement;
          heading.current?.focus({ preventScroll: true });
        });
      });
    };
    focusAfterLayerCloses();
    return () => {
      cancelAnimationFrame(frame);
      if (!surface?.contains(document.activeElement)) return;
      const target = opener instanceof HTMLElement && opener.isConnected && opener !== document.body
        ? opener : document.getElementById('canvas-workspace');
      target?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <section ref={panel} aria-labelledby="subject-parts-title" data-subject-parts-review
      className="absolute right-3 top-14 z-30 max-w-[calc(100%-24px)] rounded-floating bg-elevated p-3 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
      onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()}
      onPointerUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onDrop={event => { event.preventDefault(); event.stopPropagation(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); cancel(); }
      }}>
      <h2 ref={heading} tabIndex={-1} id="subject-parts-title" className="focus-ring rounded font-semibold">{COPY.partsTitle}</h2>
      <p className="mt-1 text-secondary">{COPY.partsHint}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(['all', 'largest'] as const).map(part => (
          <button key={part} type="button" aria-pressed={part === choice}
            className="focus-ring min-h-7 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11"
            onClick={() => choose(part)}>
            {part === 'all' ? COPY.allParts : COPY.largestPart}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-1.5">
        <button type="button" className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={cancel}>{COPY.cancelReview}</button>
        <button type="button" className="btn btn-solid focus-ring mo-press min-h-8 rounded border border-action-border bg-action px-3 font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11" onClick={keep}>{actionLabel ?? COPY.keep[mode]}</button>
      </div>
    </section>
  );
}
