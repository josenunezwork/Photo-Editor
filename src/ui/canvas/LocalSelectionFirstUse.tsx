import { Component, Suspense, useMemo, useState, type ReactNode } from 'react';
import type { Document as EditorDocument } from '@/model/Document';
import type { PointShape, Selection } from '@/model/Selection';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogWait } from '@/ui/primitives/Waiting';

// The bundled segmentation runtime is large and strictly local. This first-use
// host owns candidate preparation/review; Canvas only supplies a narrow
// composite capture and publishes the accepted ordinary selection.
interface LocalSegmentationFirstUseBoundaryProps {
  readonly children: ReactNode;
  readonly resetKey: number;
  readonly onDismiss: () => void;
  readonly onRetry: () => void;
}

class LocalSegmentationFirstUseBoundary extends Component<LocalSegmentationFirstUseBoundaryProps, { readonly failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: true } { return { failed: true }; }

  componentDidUpdate(previous: LocalSegmentationFirstUseBoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Dialog
        description="The on-device selection tool could not load."
        onOpenChange={(open) => { if (!open) this.props.onDismiss(); }}
        open
        title="Load Local Selection"
      >
        <p className="text-[12px] leading-5 text-secondary">This feature needs to load once while you’re online. Your photo is unchanged. Try again when this device has a connection; after the first use it works offline.</p>
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={this.props.onDismiss} type="button">Use Manual Selection</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={this.props.onRetry} type="button">Try Again</button>
        </div>
      </Dialog>
    );
  }
}

interface LocalSegmentationFirstUseProps {
  readonly initialKind: 'subject' | 'background' | 'sky-estimate';
  readonly captureSource: import('./segmentation-lazy/LocalSegmentationSelectionHost').CaptureLocalSegmentationSource;
  readonly onClose: () => void;
  readonly onPreparationFailure: () => void;
  readonly publishAcceptedSelection: import('./segmentation-lazy/LocalSegmentationSelectionHost').LocalSegmentationSelectionHostProps['publishAcceptedSelection'];
}

interface SamSelectionFirstUseProps {
  readonly sourceVersion: string;
  readonly captureSource: import('./segmentation-lazy/LocalSegmentationSelectionHost').CaptureLocalSegmentationSource;
  readonly onClose: () => void;
  readonly onPreparationFailure: () => void;
  readonly publishAcceptedSelection: import('./segmentation-lazy/SamSelectionHost').SamSelectionHostProps['publishAcceptedSelection'];
}

export function SamSelectionFirstUse(props: SamSelectionFirstUseProps): ReactNode {
  const Host = useMemo(() => retryableSurface<SamSelectionFirstUseProps>(() => __AGENTIC_PROVIDERS__ ? import('./segmentation-lazy/SamSelectionHost').then((module) => ({ default: module.SamSelectionHost })) : Promise.resolve({ default: () => null }), 'Local Selection', 'inline'), []);
  return <Suspense fallback={<DialogWait name="object selection" shape={{ title: null }} onClose={props.onClose} />}><Host {...props} onLoadClose={props.onClose} /></Suspense>;
}

export function LocalSegmentationFirstUse(props: LocalSegmentationFirstUseProps): ReactNode {
  const [attempt, setAttempt] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `attempt` must create a fresh lazy payload so Try Again can retry a rejected dynamic import.
  const Host = useMemo(() => retryableSurface(async () => ({ default: (await import('./segmentation-lazy/LocalSegmentationSelectionHost')).LocalSegmentationSelectionHost }), 'Local Selection', 'inline'), [attempt]);
  return (
    <LocalSegmentationFirstUseBoundary onDismiss={props.onClose} onRetry={() => setAttempt((value) => value + 1)} resetKey={attempt}>
      <Suspense fallback={<DialogWait name="local selection" shape={{ widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 6, title: null }} onClose={props.onClose} />}><Host {...props} onLoadClose={props.onClose} /></Suspense>
    </LocalSegmentationFirstUseBoundary>
  );
}

/*
 * CR7 Cut 2 — Circle It's ring review.
 *
 * It rides the ALREADY REGISTERED `segmentation-lazy` root through its own
 * dynamic import, exactly as the first-use dialog above does. Nothing about the
 * ring, the candidate model, or the copy may be reachable from this file
 * statically: `scripts/check-segmentation-lazy-boundary.ts` fails the build if
 * any of it appears in an eager sourcemap.
 */
export type CircleItRegionSourceV1 = Readonly<{
  document: EditorDocument;
  candidate: 'subject' | 'background' | 'skin' | 'sky-estimate';
  correlationId: string;
  /** Exactly one of these is set; `points` is a drawn ring, `coverage` a selection. */
  points: readonly PointShape[] | null;
  coverage: Float32Array | null;
  width: number;
  height: number;
  ringKey: string;
}>;

interface CircleItReviewMountProps {
  readonly region: CircleItRegionSourceV1;
  readonly captureSource: import('./segmentation-lazy/LocalSegmentationSelectionHost').CaptureLocalSegmentationSource;
  readonly sourceNow: import('./segmentation-lazy/CircleItCandidateHost').CircleItCandidateHostProps['sourceNow'];
  readonly onAccept: (selection: Selection, label: string) => boolean;
  readonly onCancel: () => void;
  readonly onDrawAgain?: () => void;
  readonly announce?: (sentence: string) => void;
  readonly featherRadius: number;
}

const CircleItCandidateHostLazy = retryableSurface(async () => ({ default: (await import('./segmentation-lazy/LocalSegmentationSelectionHost')).CircleItCandidateHost }), 'Local Selection', 'corner');

export function CircleItReviewMount(props: CircleItReviewMountProps): ReactNode {
  const { region } = props;
  return (
    <Suspense fallback={null}>
      <CircleItCandidateHostLazy
        onLoadClose={props.onCancel}
        announce={props.announce}
        captureSource={props.captureSource}
        sourceNow={props.sourceNow}
        featherRadius={props.featherRadius}
        fromRing={region.points !== null}
        height={region.height}
        onAccept={props.onAccept}
        onCancel={props.onCancel}
        onDrawAgain={props.onDrawAgain}
        ringCoverage={region.coverage}
        ringKey={region.ringKey}
        ringPoints={region.points}
        skyRequested={region.candidate === 'sky-estimate'}
        width={region.width}
      />
    </Suspense>
  );
}
