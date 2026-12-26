import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import {
  resizeSelectionTransform,
  selectionOutlinePath,
  selectionTransformBox,
  selectionTransformContains,
  selectionTransformIsIdentity,
  selectionTransformPoint,
  transformSelectionMask,
  turnSelectionTransform,
  type DocumentPoint,
  type SelectionTransformBox,
  type SelectionTransformHandle,
} from '@/lib/selection/transformSelection';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { HANDLE_ACTIVE_FILL, HANDLE_EDGE, HANDLE_FILL } from '@/ui/canvas/overlay/canvasInk';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { noteCanvasDraft, registerCanvasDraftUndo } from '@/lib/shell/canvasDraftUndo';
import { closeTransformSelection, isTransformSelectionOpen, openTransformSelection, transformSelectionStart } from '@/ui/canvas/transformSelectionState';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { TRANSFORM_SELECTION_COPY as COPY } from './transformSelectionCopy';

const HANDLES: readonly SelectionTransformHandle[] = [
  { hx: -1, hy: -1 }, { hx: 1, hy: -1 }, { hx: 1, hy: 1 }, { hx: -1, hy: 1 },
  { hx: 0, hy: -1 }, { hx: 1, hy: 0 }, { hx: 0, hy: 1 }, { hx: -1, hy: 0 },
];
const HANDLE_REACH_PX = 12;
/** Below this many screen pixels a side has no room for its middle handle beside the corners. */
const SIDE_HANDLE_MIN_PX = 48;
const MAX_SIDE_PX = 99_999;
const BUTTON_CLASS = 'btn focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent px-2.5 text-[12px] font-medium ';

type Grip = { readonly kind: 'move' } | { readonly kind: 'turn' } | { readonly kind: 'handle'; readonly handle: SelectionTransformHandle };
interface Drag { readonly grip: Grip; readonly box: SelectionTransformBox; readonly from: DocumentPoint }

export interface TransformSelectionProps {
  /** Seats the bar where the selection's own readout stood. */
  readonly barClassName: string;
  /** Held Space pans, so the overlay lets the press through. */
  readonly spacePressedRef: RefObject<boolean>;
}

/** Select ▸ Transform Selection: a box around the outline that moves, scales and turns it. Pixels never change. */
export function TransformSelection(props: TransformSelectionProps) {
  const selection = useEditorStore((state) => state.document?.selection ?? null);
  const [source] = useState(selection);
  const activeTool = useEditorStore((state) => state.activeTool);
  const [openedWith] = useState(activeTool);
  // Undo, another command, another tab or another tool ends it: this box describes a selection that is gone.
  const current = source?.bounds != null && selection === source && activeTool === openedWith;
  useEffect(() => { if (!current) closeTransformSelection(); }, [current]);
  return current ? <TransformSelectionBox {...props} source={source} /> : null;
}

const draftOf = (box: SelectionTransformBox) => ({ kind: 'transform-selection', label: COPY.title, mark: JSON.stringify(box) });

function TransformSelectionBox({ barClassName, spacePressedRef, source }: TransformSelectionProps & { readonly source: Selection }) {
  const bounds = source.bounds!;
  const viewport = useEditorStore((state) => state.viewport);
  const [box, setBox] = useState(() => transformSelectionStart() ?? selectionTransformBox(bounds));
  const [hover, setHover] = useState<Grip>({ kind: 'move' });
  const [activeGrip, setActiveGrip] = useState<Grip | null>(null);
  const [outside, setOutside] = useState(false);
  const [clamp, setClamp] = useState<HeldClampNotice | null>(null);
  const drag = useRef<Drag | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const outline = useMemo(() => selectionOutlinePath(source), [source]);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    overlay?.focus({ preventScroll: true });
    // Hand focus to the canvas as this leaves, so the editor's keys go on working.
    return () => {
      const active = globalThis.document.activeElement;
      if (!active || active === globalThis.document.body || active.closest('[data-transform-selection]')) {
        globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
    };
  }, []);
  // The menu that opened this hands focus back to its own button a moment later; take it again once.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!globalThis.document.activeElement?.closest('[data-transform-selection]')) overlayRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // The newest box, or null once it is let go; Undo reads it before React renders again.
  const live = useRef<SelectionTransformBox | null>(box);
  const change = (next: SelectionTransformBox) => { live.current = next; setBox(next); setOutside(false); };
  const dropDrag = () => {
    if (!drag.current) return false;
    change(drag.current.box);
    drag.current = null;
    setActiveGrip(null);
    return true;
  };
  const close = () => { live.current = null; closeTransformSelection(); };
  /** Undo closes the box; Redo opens it where it was, while the outline is still the one it was drawn around. */
  const stepBack = () => {
    const closed = live.current;
    const fromDocumentId = useEditorStore.getState().document?.id ?? null;
    close();
    const canRestore = (): boolean | 'never' => {
      const doc = useEditorStore.getState().document;
      if (!closed || !fromDocumentId || doc?.id !== fromDocumentId) return 'never';
      const now = doc.selection?.bounds;
      return Boolean(!isTransformSelectionOpen() && now && now.x === bounds.x && now.y === bounds.y && now.w === bounds.w && now.h === bounds.h);
    };
    return {
      canRestore,
      restore: () => {
        if (canRestore() !== true) return false;
        openTransformSelection(closed!);
        return true;
      },
    };
  };
  const stepBackRef = useRef(stepBack);
  useLayoutEffect(() => {
    stepBackRef.current = stepBack;
    noteCanvasDraft(draftOf(box), 'transform-selection');
  });
  useEffect(() => {
    const release = registerCanvasDraftUndo({
      read: () => live.current && draftOf(live.current),
      stepBack: () => stepBackRef.current(),
    }, 'transform-selection');
    return () => { release(); noteCanvasDraft(null, 'transform-selection'); };
  }, []);
  const apply = () => {
    if (selectionTransformIsIdentity(bounds, box)) { closeTransformSelection(); return; }
    const result = transformSelectionMask(source, box);
    if (!result.bounds) { setOutside(true); return; }
    useEditorStore.getState().setSelectionDirect(result, COPY.history);
    closeTransformSelection();
  };

  const toScreen = (point: DocumentPoint) => ({ x: viewport.panX + point.x * viewport.zoom, y: viewport.panY + point.y * viewport.zoom });
  const toDocument = (event: PointerEvent<HTMLDivElement>): DocumentPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left - viewport.panX) / viewport.zoom, y: (event.clientY - rect.top - viewport.panY) / viewport.zoom };
  };
  const handles = HANDLES.filter(({ hx, hy }) => (hx !== 0 || box.w * viewport.zoom >= SIDE_HANDLE_MIN_PX)
    && (hy !== 0 || box.h * viewport.zoom >= SIDE_HANDLE_MIN_PX));
  const gripAt = (point: DocumentPoint): Grip => {
    let nearest: SelectionTransformHandle | null = null;
    let reach = HANDLE_REACH_PX;
    for (const handle of handles) {
      const at = selectionTransformPoint(box, handle.hx, handle.hy);
      const distance = Math.hypot(at.x - point.x, at.y - point.y) * viewport.zoom;
      if (distance <= reach) { nearest = handle; reach = distance; }
    }
    if (nearest) return { kind: 'handle', handle: nearest };
    return { kind: selectionTransformContains(box, point) ? 'move' : 'turn' };
  };
  const cursorClass = hover.kind === 'move' ? 'cursor-move' : hover.kind === 'turn' ? 'cursor-transform-rotate'
    : `cursor-resize-${(((Math.round((Math.atan2(hover.handle.hy, hover.handle.hx) + box.angle) * 180 / Math.PI / 15) * 15) % 180) + 180) % 180}`;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || spacePressedRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = toDocument(event);
    const grip = gripAt(from);
    drag.current = { grip, box, from };
    setActiveGrip(grip);
    setHover(grip);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const point = toDocument(event);
    const held = drag.current;
    if (!held) {
      // The active tool's own hover (a wand preview, a brush ring) has no business under the box. A pan still passes.
      if (event.buttons === 0) { event.stopPropagation(); setHover(gripAt(point)); }
      return;
    }
    event.stopPropagation();
    if (held.grip.kind === 'handle') {
      change(resizeSelectionTransform(held.box, held.grip.handle, point, { proportional: event.shiftKey, fromCenter: event.altKey }));
    } else if (held.grip.kind === 'turn') {
      change(turnSelectionTransform(held.box, held.from, point, event.shiftKey));
    } else {
      // Whole pixels, like every other selection move, so a plain move leaves the mask's own values alone.
      let dx = Math.round(point.x - held.from.x), dy = Math.round(point.y - held.from.y);
      if (event.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      change({ ...held.box, cx: held.box.cx + dx, cy: held.box.cy + dy });
    }
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    event.stopPropagation();
    if (event.type === 'pointercancel') { dropDrag(); return; }
    drag.current = null;
    setActiveGrip(null);
  };
  const onBarKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const field = event.target instanceof HTMLInputElement ? event.target : null;
    if (!field) { onKeyDown(event); return; }
    if (event.key === 'Tab') return;
    event.stopPropagation();
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    // The first Enter or Escape settles what is typed; the next one ends the transform.
    if (field.dataset['draftActive']) { if (event.key === 'Escape') overlayRef.current?.focus({ preventScroll: true }); return; }
    if (event.key === 'Escape') closeTransformSelection(); else if (!event.repeat) apply();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const command = event.metaKey || event.ctrlKey;
    // Space pans and Cmd with + − 0 1 zooms as ever; every other key would act on the photo under an open box.
    if (event.key === ' ' || event.key === 'Tab' || (command && /^[-+=_01]$/u.test(event.key))) return;
    if (event.target instanceof HTMLButtonElement && event.key === 'Enter') { event.stopPropagation(); return; }
    // The editor's own Undo and Redo weigh this box against the document's edits, and so does Undo in the palette.
    if (documentHistoryShortcut(event) || (command && event.key.toLowerCase() === 'k' && !event.shiftKey)) return;
    if (event.nativeEvent.isComposing || event.key === 'Shift' || event.key === 'Alt') return;
    event.stopPropagation();
    const step = event.shiftKey ? 10 : 1;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (dx || dy) { event.preventDefault(); if (!drag.current) change({ ...box, cx: box.cx + dx, cy: box.cy + dy }); return; }
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat && !drag.current) apply(); return; }
    if (event.key !== 'Escape') { if (command) event.preventDefault(); return; }
    event.preventDefault();
    // Escape in a drag takes back that drag alone, as it does for every other drag on the canvas.
    if (!dropDrag()) close();
  };

  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([hx, hy]) => toScreen(selectionTransformPoint(box, hx!, hy!)));
  const degrees = Math.round(box.angle * 180 / Math.PI * 10) / 10;
  const outlineMatrix = [
    (corners[1]!.x - corners[0]!.x), (corners[1]!.y - corners[0]!.y),
    (corners[3]!.x - corners[0]!.x), (corners[3]!.y - corners[0]!.y), corners[0]!.x, corners[0]!.y,
  ].join(' ');
  const fields = [
    { ...COPY.width, value: Math.round(box.w), min: 1, max: MAX_SIDE_PX, set: (w: number) => ({ w }) },
    { ...COPY.height, value: Math.round(box.h), min: 1, max: MAX_SIDE_PX, set: (h: number) => ({ h }) },
    { ...COPY.angle, value: degrees, min: -180, max: 180, set: (turn: number) => ({ angle: turn * Math.PI / 180 }) },
  ];

  return (
    <>
      <div
        aria-label={COPY.instructions}
        className="absolute inset-0 z-[9] touch-none overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
        data-transform-selection="box"
        onKeyDown={onKeyDown}
        onDoubleClick={(event) => { event.stopPropagation(); if (hover.kind === 'move') apply(); }}
        onLostPointerCapture={() => { drag.current = null; setActiveGrip(null); }}
        onPointerCancel={endDrag}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        ref={overlayRef}
        role="group"
        style={{ cursor: canvasCursor(cursorClass, { tool: null }) ?? (hover.kind === 'move' ? 'move' : 'default') }}
        tabIndex={0}
      >
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none">
          <path d={outline} stroke="var(--canvas-ink-casing)" strokeWidth={3} transform={`matrix(${outlineMatrix})`} vectorEffect="non-scaling-stroke" />
          <path d={outline} stroke="var(--canvas-ink)" strokeWidth={1.25} transform={`matrix(${outlineMatrix})`} vectorEffect="non-scaling-stroke" />
          <polygon points={corners.map(({ x, y }) => `${x},${y}`).join(' ')} stroke="var(--canvas-ink-casing)" strokeWidth={3} />
          <polygon points={corners.map(({ x, y }) => `${x},${y}`).join(' ')} stroke="var(--canvas-ink)" strokeDasharray="4 3" strokeWidth={1} />
          {handles.map(({ hx, hy }) => {
            const at = toScreen(selectionTransformPoint(box, hx, hy));
            const held = activeGrip?.kind === 'handle' && activeGrip.handle.hx === hx && activeGrip.handle.hy === hy;
            const over = !activeGrip && hover.kind === 'handle' && hover.handle.hx === hx && hover.handle.hy === hy;
            const size = held || over ? 12 : 8;
            const half = size / 2;
            const rotate = `rotate(${degrees} ${at.x} ${at.y})`;
            return (
              <g key={`${hx},${hy}`}>
                {held ? <rect fill="none" height={size} stroke="var(--canvas-ink-casing)" strokeWidth={3.5} transform={rotate} width={size} x={at.x - half} y={at.y - half} /> : null}
                <rect fill={held ? HANDLE_ACTIVE_FILL : HANDLE_FILL} height={size}
                  stroke={held ? HANDLE_FILL : over ? HANDLE_ACTIVE_FILL : HANDLE_EDGE}
                  strokeWidth={held || over ? 1.5 : 1} transform={rotate} width={size} x={at.x - half} y={at.y - half} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className={barClassName} data-transform-selection="bar" onKeyDown={onBarKeyDown} onPointerDown={(event) => event.stopPropagation()}>
        <div className="flex min-h-7 flex-auto items-center gap-2 rounded bg-input px-2 text-[12px]">
          <span className="shrink-0 text-muted">{COPY.title}</span>
          {fields.map(({ label, name, notice, value, min, max, set }) => (
            <DraftNumberInput aria-label={name} className="!w-14 !px-1.5" key={name} label={label} max={max} min={min}
              onClamp={(typed, kept) => setClamp(heldClampNotice(notice, typed, kept))}
              onCommit={(next) => change({ ...box, ...set(next) })} step={1} value={value} />
          ))}
          <ClampNotice text={heldClampText(clamp, Object.fromEntries(fields.map(({ notice, value }) => [notice, value])))} />
          <span className={outside ? 'text-warn' : 'sr-only'} role="status">{outside ? COPY.outside : ''}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button className={BUTTON_CLASS + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'} onClick={closeTransformSelection} type="button">
            {COPY.cancel}
          </button>
          <button className={BUTTON_CLASS + 'btn-solid bg-action text-on-action hover:bg-action-hover'} onClick={apply} type="button">
            {COPY.apply}
          </button>
        </div>
      </div>
    </>
  );
}
