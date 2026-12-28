import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

import type { HandLightFrom } from '@/lib/hand/contract';
import { isClosed } from '@/lib/hand/pickPlace';
import type { HandPoint } from '@/lib/hand/snapPath';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { seatNumbers, whereInPhoto } from '@/ui/canvas/hand/numberSeats';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { AskReply } from './AskConversation';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_NUMBERS_MOST, isMended, type AskNumbersControl, type AskNumbersView } from './askNumbersControl';
import { ASK_NUMBERS_COPY as COPY } from './askNumbersCopy';
import { ASK_RESULT_BAR_GHOST_CLASS } from './AskResultBar';

export interface AskNumbersProps { readonly numbers: AskNumbersControl; readonly view: AskNumbersView }

/** The numbers' part of the thread, under the person's words. `onModel`: a service key is loaded, so its card can be opened as the second way. */
export function AskNumbersTurn({ numbers, view, onModel }: AskNumbersProps & { readonly onModel?: (() => void) | undefined }) {
  const history = useEditorStore((state) => state.history), { show, what, rows, confirm, note, again, busy, busyStrengthen } = view, fault = COPY.fault[what];
  const act = (label: string, onClick: () => void) => <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={onClick}>{label}</button>;
  const count = rows.filter((row) => isMended(row, history)).length;
  const doneLine = (n: number) => (what === 'missing shadow' && n === 1 && rows.some((row) => isMended(row, history) && row.strengthen) ? COPY.strengthened : fault.done(n));
  // Undo and Redo go on telling the truth about the photo after the numbers are gone.
  if (show === 'ended' && rows.some((row) => row.command)) return <AskReply line={count ? doneLine(count) : COPY.untouched} />;
  if (show === 'ended') return note ? <AskReply line={note} action={again ? act(COPY.again, numbers.retry) : onModel ? act(COPY.model, onModel) : null} /> : null;
  if (busy !== null) {
    const workingLine = what === 'missing shadow' ? (busyStrengthen ? COPY.strengthening : COPY.addingShadow) : COPY.working;
    return <AskReply line={workingLine} action={<div className="-ml-1.5 flex basis-full gap-1">{act(COPY.cancel, numbers.escape)}</div>} />;
  }
  if (confirm !== null) {
    return <AskReply line={COPY.alreadyShadow} action={<div className="-ml-1.5 flex basis-full flex-wrap gap-1">
      {act(COPY.makeStronger, () => numbers.makeStronger(confirm))}
      {act(COPY.addAnyway, () => numbers.addAnyway(confirm))}
      {act(COPY.cancel, () => { document.getElementById('canvas-workspace')?.focus({ preventScroll: true }); numbers.cancelConfirm(); })}
    </div>} />;
  }
  const line = note ?? (rows.length === 0 ? fault.none : count === 0 ? rows.length === 1 ? fault.one : COPY.which : count === rows.length ? doneLine(count) : `${doneLine(count)} ${COPY.more}`);
  return <AskReply line={line} action={<div className="-ml-1.5 flex basis-full gap-1">{act(count ? COPY.done : COPY.cancel, () => { document.getElementById('canvas-workspace')?.focus({ preventScroll: true }); numbers.close(); })}{act(fault.byHand, numbers.byHand)}{onModel ? act(COPY.model, onModel) : null}</div>} />;
}

const boxOf = (line: readonly HandPoint[]) => {
  const xs = line.map((p) => p.x), ys = line.map((p) => p.y), left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
  return { left, top, right, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
};
const BAR_HEIGHT = 40, GAP = 12, /** The zoom controls lie along the bottom of the canvas. */ DOCK = 56;

/** On the photo: a thin line and a number for each place, and at the place that was mended last what can still be changed. */
export function AskNumbersOnPhoto({ numbers, view }: AskNumbersProps) {
  const [host] = useState(() => document.getElementById('canvas-workspace')), root = useRef<HTMLDivElement>(null);
  const viewport = useEditorStore((state) => state.viewport), size = useEditorStore((state) => state.canvasSize), photo = useEditorStore((state) => state.document);
  const history = useEditorStore((state) => state.history), tool = useEditorStore((state) => state.activeTool);
  const [near, setNear] = useState<number | null>(null), [moving, setMoving] = useState(false), { rows, what, busy } = view, foot = what === 'missing shadow', closed = isClosed(what);
  const open = rows.map((row) => !isMended(row, history)), left = open.filter(Boolean).length;

  // The photo has the focus and not a number: a second Enter from the box mends nothing.
  useLayoutEffect(() => {
    const mine = root.current;
    mine?.focus({ preventScroll: true });
    return () => { if (mine?.contains(document.activeElement)) document.getElementById('canvas-workspace')?.focus({ preventScroll: true }); };
  }, []);
  const show = (at: number): void => {
    const { viewport: v, canvasSize: c, setViewport } = useEditorStore.getState(), m = boxOf(rows[at]!.place.outline), x = v.panX + m.x * v.zoom, y = v.panY + m.y * v.zoom;
    if (x < 0 || y < 0 || x > c.width || y > c.height) setViewport({ panX: v.panX + c.width / 2 - x, panY: v.panY + c.height / 2 - y });
  };
  useEffect(() => {
    const { viewport: v, canvasSize: c } = useEditorStore.getState();
    const seen = rows.some(({ place }) => { const m = boxOf(place.outline), x = v.panX + m.x * v.zoom, y = v.panY + m.y * v.zoom; return x >= 0 && y >= 0 && x <= c.width && y <= c.height; });
    if (!seen && rows.length) show(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the numbers appear.
  }, []);

  useEffect(() => addCanvasKeyListener(window, 'keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    const { key, target } = event, field = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && target.type !== 'range' ? target : null;
    if (key === 'Escape' && !field?.value) numbers.escape();
    else if (/^[1-9]$/u.test(key) && !field && !(target instanceof HTMLElement && target.isContentEditable)) { if (!event.repeat && numbers.getView().rows[Number(key) - 1]) numbers.press(Number(key) - 1); }
    // What moves or deletes a layer elsewhere does nothing here.
    else if (!(/^(?:Arrow|Delete$|Backspace$)/u.test(key) && target === root.current)) { if (key === ' ' && target === root.current) setMoving(true); return; }
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true }), [numbers]);
  useEffect(() => {
    if (!moving) return undefined;
    const over = () => setMoving(false), unlisten = addCanvasKeyListener(window, 'keyup', over, { capture: true });
    window.addEventListener('blur', over);
    return () => { unlisten(); window.removeEventListener('blur', over); };
  }, [moving]);
  // Zooming and moving the photo go on under the numbers.
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopPropagation();
      host?.querySelector(':scope > [data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [host]);

  if (!host || !photo) return null;
  const onScreen = (line: readonly HandPoint[]) => line.map((p) => ({ x: viewport.panX + p.x * viewport.zoom, y: viewport.panY + p.y * viewport.zoom }));
  const waiting = rows.flatMap(({ place }, at) => (open[at] ? [{ at, line: onScreen(place.outline), where: whereInPhoto(place.outline, photo) }] : []));
  const seats = seatNumbers(waiting.map(({ line }) => line), closed, { width: size.width, height: size.height - DOCK });
  // The smaller of two places that share ground lies on top, so that both can be clicked.
  const areas = waiting.map((one) => { const b = boxOf(one.line); return { ...one, area: (b.right - b.left) * (b.bottom - b.top) }; }).sort((a, b) => b.area - a.area);
  const newest = rows.findIndex((row) => row.command !== null && row.command === history.undoStack.at(-1)), at = busy === null || busy < 0 ? newest : busy;
  const own = at < 0 ? null : boxOf(onScreen(rows[at]!.place.outline)), showLight = foot && at >= 0 && !rows[at]!.strengthen, wide = showLight ? 420 : closed || foot ? 232 : 80;
  // The bar stands below its place, or above it, wherever it covers fewest numbers.
  const bar = own && [own.bottom + GAP + (foot ? 20 : 0), own.top - GAP - BAR_HEIGHT, own.bottom + GAP + 44, own.top - GAP - BAR_HEIGHT - 44].map((top) => {
    const x = Math.min(Math.max(own.x, wide / 2 + 8), Math.max(wide / 2 + 8, size.width - wide / 2 - 8)), y = Math.min(Math.max(top, 8), Math.max(8, size.height - BAR_HEIGHT - DOCK));
    const covers = seats.filter((p) => Math.abs(p.x - x) < wide / 2 + 14 && p.y > y - 14 && p.y < y + BAR_HEIGHT + 14).length;
    return { x, y, cost: covers * 1000 + Math.abs(top - y) };
  }).reduce((best, one) => (one.cost < best.cost ? one : best));
  const passes = moving || tool === 'hand' || tool === 'zoom' || left === 0 && rows.length > 0;
  const keepsKeys = (event: KeyboardEvent) => { if (event.key === ' ' || event.key === 'Enter') event.stopPropagation(); };

  return createPortal(
    <div ref={root} role="group" aria-label={COPY.group(rows.length)} tabIndex={-1} data-ask-numbers="true"
      className={`absolute inset-0 z-[8] overflow-clip outline-none animate-fade-in motion-reduce:animate-none ${passes ? 'pointer-events-none' : 'pointer-events-auto'} ${busy === null ? what === 'stain' ? 'cursor-crosshair' : '' : 'cursor-progress'}`}
      onPointerDown={(event) => { if (event.button === 0) event.stopPropagation(); }} onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.target !== event.currentTarget || what !== 'stain') return;
        const seat = event.currentTarget.getBoundingClientRect(), x = (event.clientX - seat.left - viewport.panX) / viewport.zoom, y = (event.clientY - seat.top - viewport.panY) / viewport.zoom;
        if (x >= 0 && y >= 0 && x < photo.width && y < photo.height) numbers.point({ x, y });
      }}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" fill="none" strokeLinejoin="round" strokeLinecap="round">
        {areas.map(({ at: i, line }) => {
          const d = `M${line.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}${closed ? 'Z' : ''}`, lit = near === i || busy === i || view.confirm === i;
          return <g key={i} data-ask-number-line={i + 1}>
            <path d={d} stroke="var(--canvas-ink-casing)" strokeWidth={3.5} />
            <path d={d} stroke={lit ? 'var(--door)' : 'var(--canvas-ink)'} strokeWidth={1.5} className="transition-colors duration-150 ease-pro motion-reduce:transition-none" />
            <path d={d} style={{ pointerEvents: passes ? 'none' : closed ? 'all' : 'stroke', cursor: 'pointer' }} stroke="transparent" strokeWidth={closed ? 10 : 24}
              onPointerEnter={() => setNear(i)} onPointerLeave={() => setNear(null)} onClick={() => numbers.press(i)} />
          </g>;
        })}
      </svg>
      {/* A number and the bar keep the plain keys to themselves, so that an arrow key there never moves a layer; Command+Z goes on. */}
      {waiting.map(({ at: i, where }, k) => <button key={i} type="button" data-ask-number={i + 1} data-automation-workspace-host="true" data-ask-document-shortcuts="true" aria-label={COPY.number(COPY.fault[what].name, i + 1, rows.length, where)} aria-busy={busy === i || undefined}
        className="numeric pointer-events-auto absolute grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full border text-[12px] font-semibold leading-none outline-none"
        style={{ left: seats[k]!.x, top: seats[k]!.y, background: 'black', color: 'var(--canvas-ink)', borderColor: near === i || busy === i || view.confirm === i ? 'var(--door)' : 'var(--canvas-ink)', boxShadow: near === i || view.confirm === i ? '0 0 0 2px var(--door)' : undefined } as CSSProperties}
        onPointerEnter={() => setNear(i)} onPointerLeave={() => setNear(null)} onFocus={() => { setNear(i); show(i); }} onBlur={() => setNear(null)} onKeyDown={keepsKeys}
        onClick={() => { root.current?.focus({ preventScroll: true }); setNear(null); numbers.press(i); }}>{busy === i ? <BusyMark progress={null} /> : i + 1}</button>)}
      {bar && rows[at]!.command && (busy !== null || !open[at]) ? <div role="group" aria-label={COPY.bar} data-ask-numbers-bar="true" data-automation-workspace-host="true" data-ask-document-shortcuts="true" onKeyDown={keepsKeys}
        className="pointer-events-auto absolute z-[1] flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-floating border border-border floating-material px-1.5 py-1 text-[12px] text-primary shadow-md shadow-black/30"
        style={{ left: bar.x, top: bar.y }}>
        {showLight ? <><span className="pl-1.5 text-secondary">{COPY.light}</span><ToggleGroup label={COPY.light} value={rows[at]!.lightFrom} items={COPY.lights} onValueChange={(value) => numbers.lightFrom(value as HandLightFrom)} /></> : null}
        {what === 'thin line' ? null : <>
          <button type="button" disabled={busy !== null || rows[at]!.size <= -ASK_NUMBERS_MOST} className={`${ASK_RESULT_BAR_GHOST_CLASS} disabled:pointer-events-none disabled:opacity-40`} onClick={() => numbers.resize(-1)}>{rows[at]!.strengthen ? COPY.softer : COPY.smaller}</button>
          <button type="button" disabled={busy !== null || rows[at]!.size >= ASK_NUMBERS_MOST} className={`${ASK_RESULT_BAR_GHOST_CLASS} disabled:pointer-events-none disabled:opacity-40`} onClick={() => numbers.resize(1)}>{rows[at]!.strengthen ? COPY.stronger : COPY.larger}</button>
        </>}
        <button type="button" disabled={busy !== null} className={`${ASK_RESULT_BAR_GHOST_CLASS} disabled:pointer-events-none disabled:opacity-40`} onClick={() => { root.current?.focus({ preventScroll: true }); numbers.undo(); }}>{COPY.undo}</button>
      </div> : null}
    </div>, host);
}
