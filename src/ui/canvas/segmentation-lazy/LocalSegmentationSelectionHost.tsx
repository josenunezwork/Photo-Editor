export { createCanvasSubjectSelection, createCanvasSubjectSelectionController } from './subjectSelectionCanvas';
export { CutoutMendPanel } from './CutoutMendPanel';
import { DialogWait } from '@/ui/primitives/Waiting';
import { useEffect, useRef, useState } from 'react';

import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { SPATIAL_MASK_MAX_PIXELS } from '@/lib/automation/spatial/spatialMaskLimits';
import { APP_NAME } from '@/lib/brand';
import { Dialog } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { selectionPlaneAtSize } from './circleItCandidateModel';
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

/** The photo a selection is found on, and its state then. */
export interface LocalSegmentationSourceNow {
  readonly document: object;
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly width: number;
  readonly height: number;
}

/** The photo's pixels; of a photo with more than the asked `maxPixels` a smaller copy, `rgbaWidth` x `rgbaHeight`. */
export interface LocalSegmentationSourceCapture extends LocalSegmentationSourceNow {
  readonly rgba: Uint8Array;
  readonly rgbaWidth: number;
  readonly rgbaHeight: number;
}

/** A deliberately narrow Canvas-owned composite readback, invoked only after this host has loaded. */
export type CaptureLocalSegmentationSource = (maxPixels?: number) => LocalSegmentationSourceCapture | null | Promise<LocalSegmentationSourceCapture | null>;

export interface LocalSegmentationSelectionHostProps {
  readonly initialKind: LocalSegmentationSelectionKind;
  readonly onClose: () => void;
  readonly captureSource: CaptureLocalSegmentationSource;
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
  // `binding` and `rgba` are what the finder looks at; `width` and `height` are the photo's own.
  const [prepared, setPrepared] = useState<{
    readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly width: number; readonly height: number;
  } | null>(null);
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
    void runtime.initialize(controller.signal).then(async () => {
      if (cancelled) return;
      let source: LocalSegmentationSourceCapture | null;
      try { source = await captureSourceRef.current(SPATIAL_MASK_MAX_PIXELS); } catch { source = null; }
      if (cancelled) return;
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
          width: source.rgbaWidth, height: source.rgbaHeight,
        });
        setPrepared({ binding, rgba: new Uint8Array(source.rgba), width: source.width, height: source.height });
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
    <Dialog description={`The optional model and its local runtime must be ready before ${APP_NAME} can read a composite for review.`} onOpenChange={(open) => { if (!open) handleClose(); }} open title="Load Local Selection">
      <p className="text-[12px] leading-5 text-secondary">{`${MODEL_START_COPY.needsConnection} ${MODEL_START_COPY.nothingRead} ${MODEL_START_COPY.tryAgain}`}</p>
      <div className={DIALOG_FOOTER_CLASS}>
        <button className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={handleClose} type="button">Use Manual Selection</button>
        <button className="btn btn-solid focus-ring mo-press min-h-8 rounded bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11" onClick={() => setAttempt((value) => value + 1)} type="button">Try Again</button>
      </div>
    </Dialog>
  );

  if (!prepared) return <DialogWait name={initialKind === 'sky-estimate' ? 'Select Sky' : 'Local Selection'} onClose={handleClose}
    shape={{ widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 6 }} />;
  const { binding, width, height } = prepared;
  return (
    <LocalSegmentationSelectionDialog
      binding={binding}
      initialKind={initialKind}
      onAccept={(coverage, label, next) => publishRef.current(
        { ...binding, width, height }, selectionPlaneAtSize(coverage, binding.width, binding.height, width, height), label, next,
      )}
      onOpenChange={(open) => { if (!open) closeRef.current(); }}
      open
      rgba={prepared.rgba}
      runtime={runtimeRef.current ?? undefined}
    />
  );
}
