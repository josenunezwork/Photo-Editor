import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { textPathNearestStart, textPathStartHandle } from '@/lib/text/textBend';
import { flattenVectorPath } from '@/lib/vector/vector';
import { findLayerById, type TextPathBend } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createOneStepLayerEdit } from '@/ui/layout/oneStepLayerEdit';

/** Screen pixels of drag for the whole way from straight to the most bend. */
const DRAG_FOR_FULL_BEND_PX = 160;
/** How far above the words the bend handle stands, in screen pixels. */
const HANDLE_GAP_PX = 22;

interface HeldCurveDrag { readonly kind: 'curve'; readonly pointerId: number; readonly startY: number; readonly startAmount: number; readonly handleY: number; readonly y: number }
interface HeldPathDrag { readonly kind: 'path'; readonly pointerId: number }
type HeldDrag = HeldCurveDrag | HeldPathDrag;

/**
 * The small coral handle on the photo while the Text tool is on a text layer:
 * - For straight, arc, circle or wave text: stands above the words' middle and pulls the bend up/down.
 * - For text on a Pen path: stands where the words start on the path and slides them along it.
 * One drag is one Undo step, as with the slider in the Bend menu; Escape mid-drag cancels cleanly.
 */
export function TextBendHandle({ layerId, runEdit }: {
  layerId: string;
  /** Refuses the edit, with a word why, while words are being typed on the photo. */
  runEdit: (edit: () => void) => void;
}) {
  const layer = useEditorStore((state) => findLayerById(state.document?.layers, layerId));
  const viewport = useEditorStore((state) => state.viewport);
  const [held, setHeld] = useState<HeldDrag | null>(null);
  const [, setLayoutTick] = useState(0);
  const editRef = useRef<ReturnType<typeof createOneStepLayerEdit> | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const workspace = globalThis.document.getElementById('canvas-workspace');
  const canvas = workspace?.querySelector('canvas');
  useEffect(() => () => editRef.current?.end(), []);
  useEffect(() => {
    if (!held) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      editRef.current?.cancel();
      if (buttonRef.current?.hasPointerCapture(held.pointerId)) {
        buttonRef.current.releasePointerCapture(held.pointerId);
      }
      setHeld(null);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [held]);
  useEffect(() => {
    if (!workspace || !canvas || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setLayoutTick((tick) => tick + 1));
    observer.observe(workspace);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvas, workspace]);
  if (!layer?.text || !layer.visible || !workspace || !canvas) return null;

  const bend = layer.text.bend;
  const workspaceRect = workspace.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  const inset = { x: canvasRect.left - workspaceRect.left, y: canvasRect.top - workspaceRect.top };
  const edit = () => (editRef.current ??= createOneStepLayerEdit());

  if (bend?.style === 'path') {
    const startPlace = textPathStartHandle(bend, { x: layer.text.x, y: layer.text.y });
    const docPoint = startPlace ? trySourceToDocumentPoint(layer, startPlace) : null;
    if (!docPoint) return null;
    const x = inset.x + docPoint.x * viewport.zoom + viewport.panX;
    const y = inset.y + docPoint.y * viewport.zoom + viewport.panY;
    const guidePath = flattenVectorPath(bend.path, 0.5).flatMap((sub) => {
      if (sub.points.length < 2) return [];
      const screen = sub.points.map((pt) => {
        const doc = trySourceToDocumentPoint(layer, { x: layer.text!.x + pt.x, y: layer.text!.y + pt.y });
        return doc ? `${(inset.x + doc.x * viewport.zoom + viewport.panX).toFixed(1)} ${(inset.y + doc.y * viewport.zoom + viewport.panY).toFixed(1)}` : null;
      });
      if (screen.some((entry) => entry === null)) return [];
      return [`M${screen.join('L')}${sub.closed ? 'Z' : ''}`];
    }).join('');
    const setStart = (next: number) => {
      const clamped = Math.round(Math.max(0, Math.min(1, next)) * 1000) / 1000;
      if (Math.abs(clamped - bend.start) > 1e-4) {
        const updated: TextPathBend = bend.flip
          ? { style: 'path', path: bend.path, start: clamped, flip: true }
          : { style: 'path', path: bend.path, start: clamped };
        runEdit(() => edit().text(layerId, 'bend', { bend: updated }));
      }
    };
    const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setHeld({ kind: 'path', pointerId: event.pointerId });
    };
    const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
      if (held?.kind !== 'path' || held.pointerId !== event.pointerId) return;
      event.stopPropagation();
      const docX = (event.clientX - canvasRect.left - viewport.panX) / viewport.zoom;
      const docY = (event.clientY - canvasRect.top - viewport.panY) / viewport.zoom;
      const sourcePt = tryDocumentToSourcePoint(layer, { x: docX, y: docY });
      if (!sourcePt) return;
      setStart(textPathNearestStart(bend, { x: layer.text!.x, y: layer.text!.y }, sourcePt));
    };
    const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
      if (held?.kind !== 'path' || held.pointerId !== event.pointerId) return;
      event.stopPropagation();
      setHeld(null);
      editRef.current?.end();
    };
    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? 0.05 : 0.01;
      const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? bend.start + step
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? bend.start - step : null;
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      setStart(next);
      editRef.current?.end();
    };
    return createPortal(
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {guidePath ? (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none" style={{ opacity: held?.kind === 'path' ? 0.85 : 0.45 }}>
            <path d={guidePath} stroke="var(--canvas-ink-casing)" strokeDasharray="4 4" strokeWidth={2.5} />
            <path d={guidePath} stroke="var(--canvas-ink)" strokeDasharray="4 4" strokeWidth={1} />
          </svg>
        ) : null}
        <button
          aria-label="Start on path"
          aria-orientation="horizontal"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(bend.start * 100)}
          className="focus-ring pointer-events-auto absolute size-3.5 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border-2 border-white bg-[var(--door)] shadow-[0_0_0_1px_rgba(14,14,16,0.65),0_1px_3px_rgba(14,14,16,0.45)] active:cursor-grabbing"
          onKeyDown={onKeyDown}
          onLostPointerCapture={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          ref={buttonRef}
          role="slider"
          style={{ left: x, top: y }}
          title="Drag along the path to move where the words start"
          type="button"
        />
      </div>,
      workspace,
    );
  }

  const amount = bend?.amount ?? 0;
  // A straight text pulled from here bends as an arc; the Bend menu picks another way.
  const style = bend?.style ?? 'arc';
  const box = layerContentBounds(layer);
  const x = inset.x + (box.x + box.w / 2) * viewport.zoom + viewport.panX;
  const restY = inset.y + box.y * viewport.zoom + viewport.panY - HANDLE_GAP_PX;
  const y = held?.kind === 'curve' ? held.y : restY;
  const setAmount = (next: number) => {
    const value = Math.round(Math.max(-100, Math.min(100, next)));
    if (value !== amount) runEdit(() => edit().text(layerId, 'bend', { bend: { style, amount: value } }));
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setHeld({ kind: 'curve', pointerId: event.pointerId, startY: event.clientY, startAmount: amount, handleY: restY, y: restY });
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (held?.kind !== 'curve' || held.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const pulled = held.startY - event.clientY;
    setHeld({ ...held, y: held.handleY - pulled });
    setAmount(held.startAmount + (pulled / DRAG_FOR_FULL_BEND_PX) * 100);
  };
  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    if (held?.kind !== 'curve' || held.pointerId !== event.pointerId) return;
    event.stopPropagation();
    setHeld(null);
    editRef.current?.end();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 10 : 1;
    const next = event.key === 'ArrowUp' ? amount + step : event.key === 'ArrowDown' ? amount - step : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setAmount(next);
    editRef.current?.end();
  };

  return createPortal(
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <button
        aria-label="Bend"
        aria-orientation="vertical"
        aria-valuemax={100}
        aria-valuemin={-100}
        aria-valuenow={Math.round(amount)}
        className="focus-ring pointer-events-auto absolute size-3 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize touch-none rounded-full border-2 border-white bg-[var(--door)] shadow-[0_0_0_1px_rgba(14,14,16,0.65),0_1px_3px_rgba(14,14,16,0.45)]"
        onDoubleClick={() => { if (amount !== 0) { setAmount(0); editRef.current?.end(); } }}
        onKeyDown={onKeyDown}
        onLostPointerCapture={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        ref={buttonRef}
        role="slider"
        style={{ left: x, top: y }}
        title="Drag up or down to bend, double-click to straighten"
        type="button"
      />
    </div>,
    workspace,
  );
}
