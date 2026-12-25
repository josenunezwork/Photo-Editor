import { Suspense, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { graphicsMemoryJustRefused } from '@/engine/gl/textureRefusedError';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { proposeStraightenForDocument } from '@/tools/cropGeometry';
import { useCropSession } from '@/tools/cropSession';
import type { CanvasInteractionResult } from '@/ui/canvas/hooks/canvasInteractionPorts';
import type { CanvasInteraction, RectInteraction } from '@/ui/canvas/hooks/interactionTypes';
import type { useCropPreviewEntry } from '@/ui/canvas/hooks/useCropPreviewEntry';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { CropPreviewCompletion } from './CropActionStrip';

const CropActionStrip = retryableSurface(async () => ({ default: (await import('./CropActionStrip')).CropActionStrip }), 'Crop', 'inline');

interface CropActionStripSeatProps extends Pick<CanvasInteractionResult, 'commitCrop' | 'updateCropPreviewRect'> {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly containerRef: MutableRefObject<HTMLElement | null>;
  /** The crop box in hand, or null while the tool is picked and there is none. */
  readonly cropPreview: RectInteraction | null;
  readonly cropPreviewCompletionRef: MutableRefObject<CropPreviewCompletion | null>;
  readonly cropPreviewEntry: ReturnType<typeof useCropPreviewEntry>;
  readonly cropStripSeated: boolean;
  /** An observed ref: setting `.current` schedules a frame, so pass the ref itself, never its value. */
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly document: EditorDocument | null;
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  readonly setInteraction: Dispatch<SetStateAction<CanvasInteraction>>;
}

/** The crop strip in its row above the canvas, and what each of its controls does to the crop box. */
export function CropActionStripSeat({
  commitCrop, compositorRef, containerRef, cropPreview, cropPreviewCompletionRef, cropPreviewEntry, cropStripSeated, dirtyRef, document,
  interactionRef, setInteraction, updateCropPreviewRect,
}: CropActionStripSeatProps) {
  return <>
    {cropStripSeated && document ? (
      <Suspense fallback={null}><CropActionStrip
        canvasFocusRef={containerRef}
        documentSize={document}
        idle={!cropPreview}
        angle={cropPreview?.angle}
        constrain={cropPreview ? cropPreview.constrain !== false : useCropSession.getState().constrain}
        drawing={cropPreview?.drawHorizon}
        onAngleChange={(angle) => {
          if (!cropPreviewEntry.current()) return;
          setInteraction(current => current?.type === 'crop' ? { ...current, angle } : current);
          dirtyRef.current = true;
        }}
        onConstrainChange={(constrain) => {
          useCropSession.setState({ constrain });
          if (cropPreviewEntry.current()) setInteraction(current => current?.type === 'crop' ? { ...current, constrain } : current);
        }}
        onTurning={(turning) => {
          setInteraction(current => current?.type === 'crop' && (current.turning ?? false) !== turning ? { ...current, turning } : current);
        }}
        onDrawHorizon={() => {
          if (cropPreviewEntry.current()) setInteraction(current => current?.type === 'crop' ? { ...current, drawHorizon: !current.drawHorizon } : current);
          containerRef.current?.focus({ preventScroll: true });
        }}
        onAuto={async () => {
          const source = useEditorStore.getState().document;
          const original = interactionRef.current;
          if (!source || original?.type !== 'crop' || !cropPreviewEntry.current()) return null;
          const { proposeSureStraighten } = await import('@/tools/sureStraighten');
          if (useEditorStore.getState().document !== source || interactionRef.current !== original || !cropPreviewEntry.current()) return null;
          const proposal = proposeStraightenForDocument(source, shown => {
            const sample = compositorRef.current?.captureCompositeSample(shown, 512);
            dirtyRef.current = true;
            return sample ? proposeSureStraighten(sample) : null;
          });
          // The sample comes back empty where the graphics card had no room, which says nothing about the photo.
          if (!proposal && graphicsMemoryJustRefused()) throw new Error('No graphics memory to read the photo.');
          if (!proposal) return 'unsure';
          // Whole tenths, so the figure in the field is the angle kept.
          const angle = Math.round(proposal.angle * 1800 / Math.PI) * Math.PI / 1800 || 0;
          setInteraction(current => current === original ? { ...original, angle } : current);
          return angle === 0 ? 'level' : 'turned';
        }}
        onApply={(rect) => {
          if (!cropPreviewEntry.current()) return false;
          if (interactionRef.current?.type !== 'crop') return false;
          commitCrop(rect, { angle: interactionRef.current.angle, constrain: interactionRef.current.constrain });
          return interactionRef.current === null;
        }}
        onCancel={() => {
          if (interactionRef.current?.type !== 'crop') return false;
          interactionRef.current = null;
          setInteraction(null);
          return true;
        }}
        onRectChange={(rect, edge) => {
          if (cropPreviewEntry.current()) updateCropPreviewRect(rect, edge);
        }}
        rect={cropPreview?.rect ?? { x: 0, y: 0, w: document.width, h: document.height }}
        completionRef={cropPreviewCompletionRef}
      /></Suspense>
    ) : null}
  </>;
}
