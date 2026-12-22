import { useEffect, useRef, type RefObject } from 'react';

/** A selection box in the scroll pane's content coordinates, so it holds its place while the page scrolls under it. */
export interface MarqueeBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

interface Ports {
  pane: RefObject<HTMLDivElement>;
  /** False while a press on a photo would be refused too. */
  enabled: boolean;
  /** Select mode: a box then only adds, and a click on empty space keeps the ticks. */
  selecting: boolean;
  selected: ReadonlySet<string>;
  /** Photos of the grid the box touches, in the order shown, mounted or not. */
  photosInBox: (box: MarqueeBox) => readonly string[];
  select: (ids: ReadonlySet<string>, anchorId: string | null) => void;
}

/** What a box does to the photos already selected: replace them, add to them, or flip the ones it touches. */
export type MarqueeMode = 'replace' | 'add' | 'toggle';

const START_PX = 4;
/** How near an edge the pointer scrolls the page, and the most it scrolls in one frame. */
const EDGE_PX = 40;
const MAX_STEP_PX = 24;
const GRIDS = '[data-project-doc-grid], [data-project-families-grid]';
/** Inside a grid, everything a press already means something on, and text a person may want to copy. */
const NOT_EMPTY = '[data-project-doc-tile], [data-product-group-header], [data-product-family-notice], [data-product-family-new-drop], '
  + '[data-project-families-finding], button, a, input, textarea, select, p, h3';
const OPEN_LAYER = '[data-project-doc-details], [role="menu"]:not([data-state="closed"])';

export function marqueeSelection(base: ReadonlySet<string>, touched: readonly string[], mode: MarqueeMode): ReadonlySet<string> {
  if (mode === 'replace') return new Set(touched);
  const next = new Set(base);
  for (const id of touched) if (mode === 'toggle' && base.has(id)) next.delete(id); else next.add(id);
  return next;
}

function isEmptySpace(pane: HTMLElement, target: EventTarget | null): boolean {
  if (target === pane) return true;
  return target instanceof Element && target.closest(GRIDS) !== null && target.closest(NOT_EMPTY) === null;
}

/** Tiles drawn above the grid (the need-you rows, the first row). They are never windowed, so their boxes are read once. */
function tilesAboveGrid(pane: HTMLElement, toBox: (rect: DOMRect) => MarqueeBox): readonly { id: string; box: MarqueeBox }[] {
  return [...pane.querySelectorAll<HTMLElement>('[data-project-doc-tile]')]
    .filter(tile => tile.closest(GRIDS) === null)
    .map(tile => ({ id: tile.dataset.projectDocTile!, box: toBox(tile.getBoundingClientRect()) }));
}

const touches = (a: MarqueeBox, b: MarqueeBox): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Selecting photos by dragging a box from empty space, as a desktop file manager does: a plain box replaces the
 * selection, Shift adds, Cmd or Ctrl flips; Escape puts back what was selected; a click on empty space clears.
 * The box is drawn on its own element and the selection is set only when the photos under it change, so a drag costs
 * the page one render per photo row or column crossed, not one per pointer move.
 */
export function useProjectGridMarquee(bindings: Ports): RefObject<HTMLDivElement> {
  const ports = useRef(bindings);
  ports.current = bindings;
  const overlay = useRef<HTMLDivElement>(null);
  const paneRef = bindings.pane;
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return undefined;
    let stop: (() => void) | null = null;

    const begin = (down: PointerEvent) => {
      if (stop || down.button !== 0 || down.pointerType === 'touch' || !ports.current.enabled || !isEmptySpace(pane, down.target)) return;
      const origin = () => {
        const rect = pane.getBoundingClientRect();
        return { left: rect.left + pane.clientLeft, top: rect.top + pane.clientTop };
      };
      // The scrollbar belongs to the pane too, and a press on it scrolls.
      if (down.clientX >= origin().left + pane.clientWidth) return;
      const toContent = (x: number, y: number) => {
        const at = origin();
        return { x: x - at.left + pane.scrollLeft, y: y - at.top + pane.scrollTop };
      };
      const start = toContent(down.clientX, down.clientY);
      const base = ports.current.selected;
      const mode: MarqueeMode = down.metaKey || down.ctrlKey ? 'toggle' : down.shiftKey || ports.current.selecting ? 'add' : 'replace';
      const dismisses = document.querySelector(OPEN_LAYER) !== null;
      let pinned: ReturnType<typeof tilesAboveGrid> = [];
      let pointer = { x: down.clientX, y: down.clientY };
      let dragging = false;
      let touched: readonly string[] = [];
      let forward = true;
      let frame = 0;

      const update = () => {
        const at = toContent(pointer.x, pointer.y);
        const end = { x: Math.max(0, Math.min(pane.clientWidth, at.x)), y: Math.max(0, Math.min(pane.scrollHeight, at.y)) };
        const box: MarqueeBox = { left: Math.min(start.x, end.x), top: Math.min(start.y, end.y), right: Math.max(start.x, end.x), bottom: Math.max(start.y, end.y) };
        forward = end.y >= start.y;
        const drawn = overlay.current;
        if (drawn) {
          drawn.hidden = false;
          Object.assign(drawn.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` });
        }
        const ids = [...new Set([...pinned.filter(tile => touches(tile.box, box)).map(tile => tile.id), ...ports.current.photosInBox(box)])];
        if (ids.length === touched.length && ids.every((id, index) => id === touched[index])) return;
        touched = ids;
        ports.current.select(marqueeSelection(base, ids, mode), (forward ? ids[0] : ids[ids.length - 1]) ?? null);
      };
      const edgeStep = (): number => {
        const top = origin().top;
        const sticky = pane.querySelector('[data-project-sticky-top]')?.getBoundingClientRect().bottom ?? top;
        const above = Math.max(top, sticky) + EDGE_PX - pointer.y;
        const below = pointer.y - (top + pane.clientHeight - EDGE_PX);
        const past = Math.max(above, below);
        return past <= 0 ? 0 : Math.sign(below - above) * Math.min(MAX_STEP_PX, Math.ceil(past / 3));
      };
      const autoScroll = () => {
        frame = 0;
        const step = edgeStep();
        if (step === 0) return;
        const before = pane.scrollTop;
        pane.scrollTop = before + step;
        if (pane.scrollTop === before) return;
        update();
        frame = requestAnimationFrame(autoScroll);
      };
      const move = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        // The button was let go outside the window.
        if (event.buttons === 0) { finish(); return; }
        pointer = { x: event.clientX, y: event.clientY };
        if (!dragging) {
          if (Math.hypot(pointer.x - down.clientX, pointer.y - down.clientY) < START_PX) return;
          dragging = true;
          pinned = tilesAboveGrid(pane, rect => {
            const from = toContent(rect.left, rect.top);
            return { left: from.x, top: from.y, right: from.x + rect.width, bottom: from.y + rect.height };
          });
          if (mode === 'replace' && base.size > 0) ports.current.select(new Set(), null);
        }
        update();
        if (frame === 0) frame = requestAnimationFrame(autoScroll);
      };
      const end = () => {
        stop?.();
        if (overlay.current) overlay.current.hidden = true;
      };
      const finish = () => {
        end();
        // The next arrow key goes on from where the box ended.
        const last = forward ? touched[touched.length - 1] : touched[0];
        if (last === undefined) return;
        for (const target of pane.querySelectorAll<HTMLElement>('[data-project-photo-target]')) {
          if (target.dataset.projectPhotoTarget === last) { target.focus({ preventScroll: true }); return; }
        }
      };
      const up = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        if (dragging) { finish(); return; }
        end();
        // A click that closes an open menu or details panel does only that.
        if (mode === 'replace' && !dismisses && ports.current.selected.size > 0) ports.current.select(new Set(), null);
      };
      const cancel = () => {
        end();
        if (dragging) ports.current.select(base, null);
      };
      const key = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !dragging) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      };
      // Keeps the drag from selecting text, and focus on the photo that has it; elsewhere the page takes focus, so a
      // name field being typed in still ends as it would on any click away.
      const mouseDown = (event: MouseEvent) => {
        event.preventDefault();
        const active = document.activeElement;
        if (!(active instanceof HTMLElement && pane.contains(active) && active.hasAttribute('data-project-photo-target'))) pane.focus({ preventScroll: true });
      };
      const scrolled = () => { if (dragging) update(); };
      stop = () => {
        stop = null;
        if (frame) cancelAnimationFrame(frame);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('contextmenu', cancel);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('keydown', key, true);
        pane.removeEventListener('mousedown', mouseDown);
        pane.removeEventListener('scroll', scrolled);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('contextmenu', cancel);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', key, true);
      pane.addEventListener('mousedown', mouseDown);
      pane.addEventListener('scroll', scrolled);
    };
    pane.addEventListener('pointerdown', begin);
    return () => {
      pane.removeEventListener('pointerdown', begin);
      stop?.();
    };
  }, [paneRef]);
  return overlay;
}
