import { Suspense, useLayoutEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { graphicsMemoryJustRefused } from '@/engine/gl/textureRefusedError';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { revealAllOperation } from '@/lib/document/pastEdgesFrame';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { canApplyCropTip, documentHasMaskIncompatibleWithTip, proposeStraightenForDocument } from '@/tools/cropGeometry';
import { printKeepsItsShape, sessionCropRatio, sessionCropRect, useCropSession } from '@/tools/cropSession';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CanvasInteractionResult } from '@/ui/canvas/hooks/canvasInteractionPorts';
import type { CanvasInteraction, RectInteraction } from '@/ui/canvas/hooks/interactionTypes';
import { cropFrameAtRest, type useCropPreviewEntry } from '@/ui/canvas/hooks/useCropPreviewEntry';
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
  const actions = useCanvasActions();
  const canRevealAll = useMemo(() => (cropStripSeated && document ? revealAllOperation(document) !== null : false), [cropStripSeated, document]);
  const canTip = useMemo(() => (cropStripSeated && document ? !documentHasMaskIncompatibleWithTip(document) : false), [cropStripSeated, document]);
  const isTurning = Boolean(cropPreview && (cropPreview.turning || cropPreview.turn));
  const wasTurningRef = useRef(false);
  useLayoutEffect(() => {
    if (wasTurningRef.current && !isTurning) dirtyRef.current = true;
    wasTurningRef.current = isTurning;
  }, [dirtyRef, isTurning]);
  return <>
    {cropStripSeated && document ? (
      <Suspense fallback={null}><CropActionStrip
        canvasFocusRef={containerRef}
        documentSize={document}
        idle={!cropPreview}
        angle={cropPreview?.angle}
        tip={cropPreview?.tip}
        constrain={cropPreview ? cropPreview.constrain !== false : useCropSession.getState().constrain}
        drawing={cropPreview?.drawHorizon}
        onAngleChange={(angle) => {
          if (!cropPreviewEntry.current()) return;
          const source = useEditorStore.getState().document;
          setInteraction(current => {
            if (current?.type !== 'crop') return current;
            const tip = current.tip && source && !canApplyCropTip(source, angle, current.tip) ? undefined : current.tip;
            return { ...current, angle, tip };
          });
          dirtyRef.current = true;
        }}
        onTipChange={canTip ? (tip) => {
          if (!cropPreviewEntry.current()) return;
          const source = useEditorStore.getState().document;
          setInteraction(current => {
            if (current?.type !== 'crop') return current;
            const nextTip = tip || undefined;
            if (nextTip && source && !canApplyCropTip(source, current.angle ?? 0, nextTip)) return current;
            return { ...current, tip: nextTip, drawHorizon: false };
          });
          dirtyRef.current = true;
        } : undefined}
        onResetAngles={() => {
          if (!cropPreviewEntry.current()) return;
          setInteraction(current => current?.type === 'crop' ? { ...current, angle: 0, tip: undefined } : current);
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
          if (cropPreviewEntry.current()) {
            setInteraction(current => current?.type === 'crop' ? { ...current, drawHorizon: !current.drawHorizon } : current);
            dirtyRef.current = true;
          }
          containerRef.current?.focus({ preventScroll: true });
        }}
        onRevealAll={canRevealAll && actions?.revealAll ? () => {
          if (!cropPreviewEntry.current()) return;
          const source = useEditorStore.getState().document;
          const operation = source ? revealAllOperation(source) : null;
          if (!source || !operation || Math.max(operation.width, operation.height) > MAX_PROJECT_DIMENSION) {
            void actions.revealAll?.();
            containerRef.current?.focus({ preventScroll: true });
            return;
          }
          const current = interactionRef.current;
          let applying: RectInteraction['applying'];
          if (current?.type === 'crop' && !cropFrameAtRest(current, source)) {
            applying = { source, rect: { x: 0, y: 0, w: 0, h: 0 } };
            const pending: RectInteraction = { ...current, drag: undefined, turn: undefined, applying };
            interactionRef.current = pending;
            setInteraction(pending);
          }
          void Promise.resolve(actions.revealAll?.()).finally(() => {
            if (!applying || useEditorStore.getState().document !== source) return;
            setInteraction((live) => {
              if (live?.type !== 'crop' || live.applying !== applying) return live;
              const restored: RectInteraction = { ...live, applying: undefined };
              interactionRef.current = restored;
              return restored;
            });
          });
          containerRef.current?.focus({ preventScroll: true });
        } : undefined}
        onAuto={async () => {
          const source = useEditorStore.getState().document;
          const started = interactionRef.current;
          if (!source || started?.type !== 'crop' || !cropPreviewEntry.current()) return null;
          // Opening Straighten from Search Commands arms Draw Horizon; Auto replaces it so its message and tipped preview show.
          const original = started.drawHorizon ? { ...started, drawHorizon: false } : started;
          if (original !== started) {
            interactionRef.current = original;
            setInteraction(original);
            dirtyRef.current = true;
          }
          const [{ straightenTenths, SURE_STRAIGHTEN_SAMPLE_EDGE }, { proposeSureAutoLevel }, { findPrintOnBed, frameInPrint, PRINT_SAMPLE_EDGE }]
            = await Promise.all([import('@/tools/sureStraighten'), import('@/tools/surePerspective'), import('@/tools/printOnBed')]);
          if (useEditorStore.getState().document !== source || interactionRef.current !== original || !cropPreviewEntry.current()) return null;
          const look = <Found,>(edge: number, find: (sample: ReadbackPixels) => Found | null) => proposeStraightenForDocument(source, shown => {
            // Above 6x shrink (12-24 MP photos), single-tap readback aliases thin horizons and posts; average down instead.
            const sample = compositorRef.current?.captureCompositeSample(shown, edge, Math.max(shown.width, shown.height) > edge * 6);
            dirtyRef.current = true;
            return sample ? find(sample) : null;
          });
          // The paper of a scanned print tells how it lies better than the lines in its picture.
          const print = look(PRINT_SAMPLE_EDGE, findPrintOnBed);
          const proposal = print ? { angle: -print.lean, tip: 0 } : look(SURE_STRAIGHTEN_SAMPLE_EDGE, proposeSureAutoLevel);
          // The sample comes back empty where the graphics card had no room, which says nothing about the photo.
          if (!proposal && graphicsMemoryJustRefused()) throw new Error('No graphics memory to read the photo.');
          if (!proposal) return 'unsure';
          const angle = straightenTenths(proposal.angle) * Math.PI / 1800;
          let tip = straightenTenths(proposal.tip) * Math.PI / 1800;
          if (tip !== 0 && !canApplyCropTip(source, angle, tip)) tip = 0;
          // A frame that the person has drawn stays as it is.
          const framed = print !== null && cropFrameAtRest({ ...original, angle: 0, tip: undefined }, source);
          const { toolOptions: { cropAspectRatio }, updateToolOptions } = useEditorStore.getState();
          const ownShape = framed && printKeepsItsShape(cropAspectRatio);
          const rect = framed ? frameInPrint(print, source, angle, ownShape ? null : sessionCropRatio(cropAspectRatio, source)) : original.rect;
          setInteraction(current => current === original ? { ...original, angle, tip: tip || undefined, rect } : current);
          if (ownShape) updateToolOptions({ cropAspectRatio: 'free' });
          return framed ? 'framed' : tip !== 0 ? 'upright' : angle === 0 ? 'level' : 'turned';
        }}
        onWholePhoto={() => {
          const { document: source, toolOptions } = useEditorStore.getState();
          if (source && cropPreviewEntry.current()) {
            setInteraction(current => current?.type === 'crop' ? { ...current, rect: sessionCropRect(toolOptions.cropAspectRatio, source) } : current);
          }
          containerRef.current?.focus({ preventScroll: true });
        }}
        onApply={(rect) => {
          if (!cropPreviewEntry.current()) return false;
          if (interactionRef.current?.type !== 'crop') return false;
          commitCrop(rect, { angle: interactionRef.current.angle, tip: interactionRef.current.tip, constrain: interactionRef.current.constrain });
          return interactionRef.current === null;
        }}
        onCancel={() => {
          if (interactionRef.current?.type !== 'crop') return false;
          const resting = cropFrameAtRest(interactionRef.current) && !interactionRef.current.drawHorizon;
          interactionRef.current = null;
          setInteraction(null);
          if (resting) useEditorStore.getState().setActiveTool('move');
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
