import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  cropRectFromOperationV1,
  formatStraightenDegreesV1,
  CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1,
  type CropOperationValueV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { canApplyCropTip, cropOutputRect } from '@/tools/cropGeometry';
import type { SquareCropChoiceV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { ASK_CROP_DRAFT_COPY, cropSizeReadout } from './askCropDraftCopy';
import { turnCutsThing } from './askSetTurnCuts';
import { readAskAreaPickPhoto } from './area/askAreaPhotoRead';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_MS } from '@/ui/primitives/motion';

const MO = { swap: MOTION_MS.swap, brackets: MOTION_MS.exit, readoutHold: 900 } as const;
const GRIP_MIN_SIDE = 72;
const BRACKET_DRAG_SCALE = 1.35;

const CANVAS_AREA_ID = 'canvas-workspace';

function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(() =>
    typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById(CANVAS_AREA_ID) : null,
  );
  useEffect(() => {
    setHost(current => current ?? globalThis.document.getElementById(CANVAS_AREA_ID));
  }, []);
  return host;
}

export interface AskCropDraftOverlayProps {
  readonly crop: CropOperationValueV1;
  readonly angleMillidegrees?: number;
  readonly tipMillidegrees?: number;
  readonly disabled?: boolean;
  readonly holding?: boolean;
  readonly onReposition?: (position: Readonly<{ x: number; y: number }>) => boolean | void;
}

interface DragOrigin {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
}

/**
 * Draws the Ask draft crop frame over `#canvas-workspace`: the kept rectangle stays at full
 * brightness while the excluded photo margin is dimmed, and dragging or pressing Arrow keys
 * repositions the frame before Keep without mutating the document.
 */
export function AskCropDraftOverlay({
  crop,
  angleMillidegrees = 0,
  tipMillidegrees = 0,
  disabled = false,
  holding = false,
  onReposition,
}: AskCropDraftOverlayProps) {
  const host = useCanvasArea();
  const document = useDocumentExceptEffectPreview();
  const viewport = useEditorStore(state => state.viewport);
  useEditorStore(state => state.canvasSize);

  const [dragPos, setDragPos] = useState<Readonly<{ x: number; y: number }> | null>(null);
  const [dragging, setDragging] = useState(false);
  const originRef = useRef<DragOrigin | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [nudged, setNudged] = useState(false);
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  useEffect(() => () => { if (nudgeTimer.current) clearTimeout(nudgeTimer.current); }, []);

  const cropSignature = `${crop.leftPixels}:${crop.topPixels}:${crop.rightPixels}:${crop.bottomPixels}:${crop.aspectWidth}:${crop.aspectHeight}:${angleMillidegrees}:${tipMillidegrees}`;
  useEffect(() => {
    if (!originRef.current) setDragPos(null);
  }, [cropSignature]);

  if (!host || !document || holding || !(viewport.zoom > 0) || !Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY)) {
    return null;
  }

  const angle = (angleMillidegrees * Math.PI) / 180_000;
  const rawTip = (tipMillidegrees * Math.PI) / 180_000;
  const tip = rawTip !== 0 && canApplyCropTip(document, angle, rawTip) ? rawTip : 0;
  const rawRect = cropRectFromOperationV1(document, crop);
  const committedRect = cropOutputRect(
    { x: rawRect.x, y: rawRect.y, w: rawRect.w, h: rawRect.h },
    document,
    angle,
    true,
    tip,
  );
  const rect = dragPos
    ? cropOutputRect({ x: dragPos.x, y: dragPos.y, w: committedRect.w, h: committedRect.h }, document, angle, true, tip)
    : committedRect;

  const uncropped = rect.x === 0 && rect.y === 0 && rect.w >= document.width && rect.h >= document.height;
  if (uncropped) return null;

  const movable = !disabled && Boolean(onReposition) && (rect.w < document.width || rect.h < document.height);

  const docLeft = viewport.panX;
  const docTop = viewport.panY;
  const docWidth = document.width * viewport.zoom;
  const docHeight = document.height * viewport.zoom;
  const docRight = docLeft + docWidth;
  const docBottom = docTop + docHeight;

  const left = docLeft + rect.x * viewport.zoom;
  const top = docTop + rect.y * viewport.zoom;
  const width = rect.w * viewport.zoom;
  const height = rect.h * viewport.zoom;
  const right = left + width;
  const bottom = top + height;

  const bracket = Math.min(18, Math.max(8, Math.min(width, height) * 0.08));

  const pointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !movable) return;
    const pointerId = event.pointerId ?? 0;
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(pointerId); } catch { /* synthetic pointers may omit capture */ }
    originRef.current = {
      pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: rect.x,
      startY: rect.y,
    };
    setDragging(true);
    setDragPos({ x: rect.x, y: rect.y });
  };

  const pointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const origin = originRef.current;
    const pointerId = event.pointerId ?? 0;
    if (!origin || origin.pointerId !== pointerId || !(viewport.zoom > 0)) return;
    event.preventDefault();
    event.stopPropagation();
    const dx = (event.clientX - origin.startClientX) / viewport.zoom;
    const dy = (event.clientY - origin.startClientY) / viewport.zoom;
    const clamped = cropOutputRect(
      { x: origin.startX + dx, y: origin.startY + dy, w: committedRect.w, h: committedRect.h },
      document,
      angle,
      true,
    );
    setDragPos({ x: clamped.x, y: clamped.y });
  };

  const settleDrag = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const origin = originRef.current;
    const pointerId = event.pointerId ?? 0;
    if (!origin || origin.pointerId !== pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    originRef.current = null;
    setDragging(false);
    try { event.currentTarget.releasePointerCapture(pointerId); } catch { /* already released */ }
    if (!commit) {
      setDragPos(null);
      return;
    }
    const dx = (event.clientX - origin.startClientX) / viewport.zoom;
    const dy = (event.clientY - origin.startClientY) / viewport.zoom;
    const clamped = cropOutputRect(
      { x: origin.startX + dx, y: origin.startY + dy, w: committedRect.w, h: committedRect.h },
      document,
      angle,
      true,
    );
    if (clamped.x !== committedRect.x || clamped.y !== committedRect.y) {
      // A refused move leaves the draft where it was, so the frame returns to the committed rectangle.
      const accepted = onReposition?.({ x: clamped.x, y: clamped.y }) !== false;
      setDragPos(accepted ? { x: clamped.x, y: clamped.y } : null);
    } else {
      setDragPos({ x: clamped.x, y: clamped.y });
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!movable) return;
    const step = event.shiftKey ? 50 : 10;
    const delta = event.key === 'ArrowLeft' ? { x: -step, y: 0 }
      : event.key === 'ArrowRight' ? { x: step, y: 0 }
        : event.key === 'ArrowUp' ? { x: 0, y: -step }
          : event.key === 'ArrowDown' ? { x: 0, y: step }
            : null;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const clamped = cropOutputRect(
      { x: rect.x + delta.x, y: rect.y + delta.y, w: committedRect.w, h: committedRect.h },
      document,
      angle,
      true,
    );
    if (clamped.x !== rect.x || clamped.y !== rect.y) {
      if (onReposition?.({ x: clamped.x, y: clamped.y }) !== false) {
        setDragPos({ x: clamped.x, y: clamped.y });
        setNudged(true);
        if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
        nudgeTimer.current = setTimeout(() => setNudged(false), MO.readoutHold);
      }
    }
  };

  const shieldPath = `M ${docLeft} ${docTop} H ${docRight} V ${docBottom} H ${docLeft} Z M ${left} ${top} H ${right} V ${bottom} H ${left} Z`;
  const thirdW = width / 3;
  const thirdH = height / 3;

  const showGrip = movable && Math.min(width, height) >= GRIP_MIN_SIDE;
  const gripOpacity = dragging ? 0.6 : hovered || focused ? 1 : 0;
  const thirdsOpacity = dragging ? 0.55 : hovered || focused ? 0.28 : 0.18;
  const showReadout = dragging || nudged;
  const readoutHeight = 22;
  const hostHeight = host.clientHeight;
  const flipInside = hostHeight > 0 && bottom + 8 + readoutHeight > hostHeight;
  const readoutTop = flipInside ? bottom - 8 - readoutHeight : bottom + 8;
  const fade = (property: string, ms: number) => (reducedMotion ? undefined : `${property} ${ms}ms var(--ease-out)`);
  const bracketScale = dragging ? BRACKET_DRAG_SCALE : 1;
  const corners = [
    { x: left, y: top, dx: 1, dy: 1 },
    { x: right, y: top, dx: -1, dy: 1 },
    { x: left, y: bottom, dx: 1, dy: -1 },
    { x: right, y: bottom, dx: -1, dy: -1 },
  ] as const;

  return createPortal(
    <div data-ask-crop-overlay="true" className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
      <svg aria-hidden="true" className="pointer-events-none h-full w-full">
        <path d={shieldPath} fill="rgba(0, 0, 0, 0.52)" fillRule="evenodd" data-ask-crop-shield="true" />
        <rect x={left} y={top} width={width} height={height} fill="none" stroke="rgba(0, 0, 0, 0.55)" strokeWidth={2.5} />
        <rect x={left} y={top} width={width} height={height} fill="none" stroke="rgba(255, 255, 255, 0.92)" strokeWidth={1.5} />
        <g
          data-ask-crop-thirds="true"
          stroke="white"
          strokeWidth={1}
          style={{ strokeOpacity: thirdsOpacity, transition: fade('stroke-opacity', MO.swap) }}
        >
          <line x1={left + thirdW} y1={top} x2={left + thirdW} y2={bottom} />
          <line x1={left + thirdW * 2} y1={top} x2={left + thirdW * 2} y2={bottom} />
          <line x1={left} y1={top + thirdH} x2={right} y2={top + thirdH} />
          <line x1={left} y1={top + thirdH * 2} x2={right} y2={top + thirdH * 2} />
        </g>
        {corners.map(corner => (
          <g
            key={`${corner.dx}:${corner.dy}`}
            data-ask-crop-bracket="true"
            stroke="white"
            strokeWidth={3}
            strokeLinecap="butt"
            style={{
              transformOrigin: `${corner.x}px ${corner.y}px`,
              transform: `scale(${reducedMotion ? 1 : bracketScale})`,
              transition: fade('transform', MO.brackets),
            }}
          >
            <line x1={corner.x} y1={corner.y} x2={corner.x + corner.dx * bracket} y2={corner.y} vectorEffect="non-scaling-stroke" />
            <line x1={corner.x} y1={corner.y} x2={corner.x} y2={corner.y + corner.dy * bracket} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {showGrip ? (
          <g
            data-ask-crop-grip="true"
            style={{ opacity: gripOpacity, transition: fade('opacity', MO.swap) }}
          >
            <circle cx={left + width / 2} cy={top + height / 2} r={14} fill="rgb(18 18 24 / .55)" />
            <svg
              data-ask-crop-grip-glyph="true"
              x={left + width / 2 - 8}
              y={top + height / 2 - 8}
              width={16}
              height={16}
              viewBox="0 0 16 16"
              fill="none"
              stroke="white"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M5.5 5.25L8 2.75L10.5 5.25M5.5 10.75L8 13.25L10.5 10.75M5.25 5.5L2.75 8L5.25 10.5M10.75 5.5L13.25 8L10.75 10.5" />
              <circle cx="8" cy="8" r="1" fill="white" stroke="none" />
            </svg>
          </g>
        ) : null}
      </svg>
      {showReadout ? (
        <div
          aria-hidden="true"
          data-ask-crop-readout="true"
          className="absolute whitespace-nowrap rounded-full border border-border px-2 text-[11px] leading-[20px] tabular-nums text-primary"
          style={{
            left: left + width / 2,
            top: readoutTop,
            transform: 'translateX(-50%)',
            background: 'color-mix(in srgb, var(--bg-panel-raised) 90%, transparent)',
          }}
        >
          {cropSizeReadout(rect.w, rect.h)}
        </div>
      ) : null}
      <button
        type="button"
        data-ask-crop-frame="true"
        data-ask-crop-x={rect.x}
        data-ask-crop-y={rect.y}
        data-ask-crop-w={rect.w}
        data-ask-crop-h={rect.h}
        aria-label={ASK_COPY.cropDraftFrame(crop.aspectWidth, crop.aspectHeight, rect.x, rect.y)}
        title={movable ? ASK_COPY.cropDraftDragHint : undefined}
        disabled={!movable}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={event => settleDrag(event, true)}
        onPointerCancel={event => settleDrag(event, false)}
        onKeyDown={keyDown}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={event => setFocused(focusIsVisible(event.currentTarget))}
        onBlur={() => setFocused(false)}
        style={{
          left,
          top,
          width,
          height,
          cursor: movable ? (dragging ? 'grabbing' : 'grab') : 'default',
          touchAction: 'none',
        }}
        className={`focus-ring absolute border-0 bg-transparent p-0 ${movable ? 'pointer-events-auto' : 'pointer-events-none'}`}
      />
    </div>,
    host,
  );
}

function focusIsVisible(element: HTMLElement): boolean {
  try { return element.matches(':focus-visible'); } catch { return false; }
}

const STEP_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-transparent bg-button-fill text-[14px] leading-none text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover';

export function AskSquareCropChoice({ choice, disabled, onChoose }: Readonly<{
  choice: SquareCropChoiceV1;
  disabled: boolean;
  onChoose: (words: string) => void;
}>) {
  const label = ASK_CROP_DRAFT_COPY[choice];
  return (
    <div className="flex flex-wrap items-center gap-2 px-1" data-ask-square-crop-choice={choice}>
      {choice === 'fit-whole-product' ? <p className="text-[12px] leading-5 text-primary">{ASK_CROP_DRAFT_COPY.clipsProduct}</p> : null}
      <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => onChoose(label)}>{label}</button>
    </div>
  );
}

/**
 * Whether the turn trims a thing the open photo shows whole. The photo is read only while Ask rests (`ready`): a read
 * during a draft's own check withdraws that draft as unproven.
 */
function useTurnCutsSubject(angleMillidegrees: number, tipMillidegrees: number, ready: boolean): boolean {
  const document = useEditorStore(s => s.document);
  const key = document ? `${document.id}:${document.revision}:${angleMillidegrees}:${tipMillidegrees}` : null;
  const [answer, setAnswer] = useState<Readonly<{ key: string; cuts: boolean }> | null>(null);
  const known = answer?.key === key;
  useEffect(() => {
    if (!document || !key || !ready || known) return undefined;
    let wanted = true;
    void readAskAreaPickPhoto({ documentId: document.id, revision: document.revision }, () => null).then(photo => {
      if (!wanted || !photo) return;
      const angle = (angleMillidegrees * Math.PI) / 180_000, rawTip = (tipMillidegrees * Math.PI) / 180_000;
      const tip = rawTip !== 0 && canApplyCropTip(document, angle, rawTip) ? rawTip : 0;
      const { x, y, w, h } = cropOutputRect({ x: 0, y: 0, w: document.width, h: document.height }, document, angle, true, tip);
      const pixels = { width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) };
      setAnswer({ key, cuts: turnCutsThing(pixels, document, { x, y, width: w, height: h, angle, tip }, null, true) === true });
    }, () => undefined);
    return () => { wanted = false; };
  }, [document, key, ready, known, angleMillidegrees, tipMillidegrees]);
  return known && answer.cuts;
}

export function AskStraightenNudgeControl({
  angleMillidegrees,
  tipMillidegrees = 0,
  disabled,
  onNudge,
}: Readonly<{
  angleMillidegrees: number;
  tipMillidegrees?: number;
  disabled: boolean;
  onNudge: (direction: 'less' | 'more') => void;
}>) {
  const document = useEditorStore(s => s.document);
  const cutsSubject = useTurnCutsSubject(angleMillidegrees, tipMillidegrees, !disabled);
  const pureTip = angleMillidegrees === 0 && tipMillidegrees !== 0;
  const nextAngle = angleMillidegrees !== 0
    ? Math.max(-45000, Math.min(45000, angleMillidegrees + Math.sign(angleMillidegrees) * CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1))
    : 0;
  const nextTip = tipMillidegrees !== 0
    ? Math.max(-25000, Math.min(25000, tipMillidegrees + Math.sign(tipMillidegrees) * CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1))
    : 0;
  const atLimit = (angleMillidegrees !== 0 && Math.abs(angleMillidegrees) >= 45000)
    || (tipMillidegrees !== 0 && Math.abs(tipMillidegrees) >= 25000)
    || (tipMillidegrees !== 0 && document !== null && !canApplyCropTip(document, (nextAngle * Math.PI) / 180_000, (nextTip * Math.PI) / 180_000));
  const readout = pureTip
    ? formatStraightenDegreesV1(tipMillidegrees)
    : tipMillidegrees !== 0
      ? `${formatStraightenDegreesV1(angleMillidegrees)} · ${formatStraightenDegreesV1(tipMillidegrees)}`
      : formatStraightenDegreesV1(angleMillidegrees);
  const groupLabel = pureTip ? 'Vertical' : tipMillidegrees !== 0 ? 'Straighten and Vertical' : ASK_COPY.straightenAngle;
  return (
    <>
    <div role="group" aria-label={groupLabel} data-ask-straighten-nudge="true" className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        className={STEP_BUTTON_CLASS}
        aria-label={ASK_COPY.straightenLess}
        title={ASK_COPY.straightenLess}
        data-ask-straighten-step="less"
        disabled={disabled}
        onClick={() => onNudge('less')}
      >−</button>
      <span data-ask-straighten-value="true" className="min-w-12 whitespace-nowrap text-center text-[11px] tabular-nums text-secondary">
        {readout}
      </span>
      <button
        type="button"
        className={STEP_BUTTON_CLASS}
        aria-label={ASK_COPY.straightenMore}
        title={ASK_COPY.straightenMore}
        data-ask-straighten-step="more"
        disabled={disabled || atLimit}
        onClick={() => onNudge('more')}
      >+</button>
    </div>
    {/* Over the bar, where its own line of what to check stands. */}
    <p role="status" data-ask-turn-cuts={cutsSubject || undefined} className={cutsSubject
      ? 'pointer-events-none absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-floating border border-border floating-material px-3 py-1 text-[11px] leading-4 text-primary shadow-md shadow-black/30'
      : 'sr-only'}>{cutsSubject ? ASK_CROP_DRAFT_COPY.turnCutsSubject : ''}</p>
    </>
  );
}
