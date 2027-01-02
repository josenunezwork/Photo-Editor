import { useLayoutEffect, type RefObject } from 'react';
import { ASK_STAGE, askStageSeat, canvasDraftRect, canvasDraftSeat, canvasFitInsets, canvasFitMargins, CANVAS_SEAT_GAP, KEPT_PILL_ROW_WIDTH, photoSeatRect, sameCanvasInsets, seatsTouch, type CanvasDraftSeat, type CanvasFitInsets, type CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import { useEditorStore } from '@/state/editorStore';
import { FIT_MARGIN, fitTopForResultBar, fitViewport } from '@/state/slices/viewportSlice';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

/** The Kept pill an engine result leaves with no bar around it. */
const RESULT_PILL = '[data-general-image-settled] [data-ask-kept-pill]';
/** The bar, or that pill: both take the seat, and the view bar yields. */
const DRAFT_BAR = `[data-ask-draft-bar], ${RESULT_PILL}`;
/** Ask for the open photo. Its room only grows, so the photo never goes back and forth over what the bar says. */
const STAGE = '[data-ask-stage-bar]';
/** Opened by a press for a moment: it lies over the photo and takes no room. */
const STAGE_BESIDE = '[data-ask-beside]';
/** The button that stays after Keep until the panels are asked for. As long as it is there, the photo stays where it stood. */
const STAGE_RESTS = '[data-ask-by-hand]';
const stageHeight = (bar: HTMLElement): number => {
  const first = [...bar.children].find(child => !child.matches(STAGE_BESIDE));
  return first ? bar.getBoundingClientRect().bottom - first.getBoundingClientRect().top : 0;
};
/** Ask beside the canvas. While it shows, the draft bar's room stays reserved so the photo holds still between drafts. */
const ASK_PANEL = '[data-creative-partner-host="true"]';
/** The one-row draft bar's height, reserved before the first draft has shown its own. */
const DRAFT_BAR_ROW_HEIGHT = 36;
/** The engine at work on the photo, and the bar its drafts bring, which stands over the photo (`generalImageResultPlacement`). */
const RESULT_BAR = '[data-general-image-canvas-result-bar="true"]';
const ENGINE_ON_PHOTO = `[data-general-image-canvas-progress], ${RESULT_BAR}`;
/** That bar's usual size, reserved as the engine starts, so the photo has already made room when the first draft arrives. */
const RESULT_BAR_SIZE = { width: 296, height: 62 };
const RULER = '[data-canvas-horizontal-ruler]';
const INSTANT_EFFECT_PILL = '[data-instant-effect-pill]';
const BOTTOM_SEATS = `[data-contextual-action-seat], [data-canvas-bottom-controls], ${INSTANT_EFFECT_PILL}`;
/**
 * Bottom-row controls the draft bar must not cover, the editor's selection bar included (the bar sits beside or above
 * it); only the view bar also reserves fit space.
 */
const DRAFT_ROW_SEATS = '[data-canvas-bottom-controls], [data-canvas-notification-seat], [data-automation-jobs-launcher], [data-selection-hud]';
/** The view bar (zoom). Where the draft bar would be lifted over it, the draft bar takes the bottom row and it yields. */
const VIEW_BAR = '[data-canvas-bottom-controls="true"]';
/** The view bar hides immediately when yielding and fades back into the bottom row this fast. */
const VIEW_BAR_YIELD_MS = MOTION_MS.swap;
/**
 * The draft seat, lifted again while it would cover a row seat above the bottom row. The selection bar floats one
 * row up, exactly where a bar lifted over the view bar lands; `canvasDraftSeat` only weighs the bottom row.
 */
function clearDraftSeat(canvas: CanvasSeatRect, leftInset: number, height: number, seats: readonly CanvasSeatRect[], leastRow?: number): CanvasDraftSeat {
  const seat = canvasDraftSeat(canvas, leftInset, height, seats, leastRow);
  for (let lifts = 0; lifts < seats.length; lifts += 1) {
    const covered = seats.filter(other => seatsTouch(canvasDraftRect(canvas, seat, height), other));
    if (!covered.length) break;
    seat.bottom = Math.max(seat.bottom, ...covered.map(other => canvas.bottom - other.top + CANVAS_SEAT_GAP));
  }
  return seat;
}

/**
 * The draft seat, and whether the view bar yields its row to it. Two pills stacked on the photo's bottom edge read as
 * clutter, so where the bar would be lifted over the view bar it takes the bottom row instead and the view bar fades
 * while a draft shows. The view bar keeps its box (it only fades), so the photo's fit is the same with or without a
 * draft, and the arrival wipe is never cut short by a re-zoom.
 */
function draftSeatYielding(canvas: CanvasSeatRect, leftInset: number, height: number, seats: readonly CanvasSeatRect[], viewBar: CanvasSeatRect | null, leastRow?: number): Readonly<{ seat: CanvasDraftSeat; yieldViewBar: boolean }> {
  const withViewBar = clearDraftSeat(canvas, leftInset, height, seats, leastRow);
  if (!viewBar) return { seat: withViewBar, yieldViewBar: false };
  const without = clearDraftSeat(canvas, leftInset, height, seats.filter(seat => seat !== viewBar), leastRow);
  return without.bottom < withViewBar.bottom ? { seat: without, yieldViewBar: true } : { seat: withViewBar, yieldViewBar: false };
}

const FIT_SEATS = `${BOTTOM_SEATS}, ${DRAFT_BAR}, ${ENGINE_ON_PHOTO}, ${RULER}, ${DRAFT_ROW_SEATS}, ${ASK_PANEL}`;
/** `RulerOverlay`'s `w-7` vertical strip, present whenever the horizontal ruler is. */
const VERTICAL_RULER_WIDTH_PX = 28;
/** The fit insets ease over this long when either bar starts or stops needing room. */
const DRAFT_EASE_MS = MOTION_MS.move;
const ZERO_INSETS: CanvasFitInsets = { top: 0, bottom: 0 };

function containsFitSeat(node: Node): boolean {
  return node instanceof Element && (node.matches(FIT_SEATS) || node.querySelector(FIT_SEATS) !== null);
}

function containsDraftBar(node: Node): boolean {
  return node instanceof Element && (node.matches(DRAFT_BAR) || node.querySelector(DRAFT_BAR) !== null);
}

/** Measure shared canvas seats; only views still following Fit change their framing. */
export function useCanvasFitInsets(container: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const host: HTMLElement = node;
    let measureFrame = 0;
    let motionFrame = 0;
    let target = useEditorStore.getState().canvasSize.fitInsets ?? ZERO_INSETS;
    let transientFitBottom = 0;
    let draft: HTMLElement | null = null;
    let draftBottom = 0;
    // Ask showing on `roomDocument`, and the tallest bar it has shown there: the room is reserved for that bar from
    // the moment Ask opens until it closes or the photo changes, not per draft (which re-zoomed the photo each request).
    // The engine's bar is taller and stands over the photo: its room is held the same way, from the engine's first work.
    let askOpen = false;
    let roomDocument: string | null = null;
    let roomHeight = 0;
    let stageRoom: number = ASK_STAGE.height;
    let resultSize: typeof RESULT_BAR_SIZE | null = null;
    const observed = new Set<Element>();
    let yielded: { element: HTMLElement; animation: Animation } | null = null;
    const yieldViewBar = (element: HTMLElement | null) => {
      if ((yielded?.element ?? null) === element) return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (yielded) {
        const { element: previous, animation } = yielded;
        yielded = null;
        animation.cancel();
        if (previous.isConnected && !reduced) previous.animate([{ opacity: 0 }, { opacity: 1 }], { duration: VIEW_BAR_YIELD_MS, easing: MOTION_EASE.out });
      }
      if (!element || typeof element.animate !== 'function') return;
      // Visibility, not display: the bar keeps its box (and the fit it reserves) and leaves the tab order.
      // Hide immediately so the higher-z view bar never paints over the incoming draft bar; return still fades in.
      yielded = { element, animation: element.animate([{ opacity: 1, visibility: 'visible' }, { opacity: 0, visibility: 'hidden' }],
        { duration: 0, easing: MOTION_EASE.out, fill: 'forwards' }) };
    };
    const publish = (insets: CanvasFitInsets) => {
      const state = useEditorStore.getState();
      const size = state.canvasSize;
      const changed = !sameCanvasInsets(size.fitInsets, insets) || (size.transientFitBottom ?? 0) !== transientFitBottom;
      // A hidden canvas can still hold its last measured size while its controls have no layout.
      if (changed && host.getClientRects().length > 0) {
        state.setCanvasSize({ ...size, fitInsets: insets, transientFitBottom });
      }
    };
    const schedule = () => { if (!measureFrame) measureFrame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    const css = (name: string, value: number) => {
      const text = `${value}px`;
      if (host.style.getPropertyValue(name) !== text) host.style.setProperty(name, text);
    };
    function measure() {
      measureFrame = 0;
      draft = host.querySelector<HTMLElement>(DRAFT_BAR);
      const ask = globalThis.document.querySelector<HTMLElement>(ASK_PANEL);
      const resultBar = host.querySelector<HTMLElement>(RESULT_BAR);
      const engineOnPhoto = host.querySelector(ENGINE_ON_PHOTO) !== null;
      const isResting = draft === null && !engineOnPhoto && target.isExact === true && host.querySelector(STAGE_RESTS) !== null;
      askOpen = draft !== null || isResting || engineOnPhoto || (ask !== null && ask.getClientRects().length > 0);
      const ruler = host.querySelector<HTMLElement>(RULER);
      const rulerLeft = ruler && ruler.getClientRects().length > 0 ? VERTICAL_RULER_WIDTH_PX : 0;
      const seats = [...globalThis.document.querySelectorAll<HTMLElement>(BOTTOM_SEATS)];
      const elements = new Set<Element>(seats);
      if (draft) elements.add(draft);
      if (resultBar) elements.add(resultBar);
      if (ask) elements.add(ask);
      if (ruler) elements.add(ruler);
      for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
      for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }

      const bottomSeats: DOMRect[] = [];
      const transientSeats: DOMRect[] = [];
      for (const seat of seats) {
        if (!seat.getClientRects().length) continue;
        (seat.matches(INSTANT_EFFECT_PILL) ? transientSeats : bottomSeats).push(seat.getBoundingClientRect());
      }
      const canvas = askOpen || bottomSeats.length || transientSeats.length ? host.getBoundingClientRect() : null;
      const bottom = canvas ? canvasFitInsets(canvas, [], bottomSeats).bottom : 0;
      transientFitBottom = canvas ? canvasFitInsets(canvas, [], transientSeats).bottom : 0;
      const state = useEditorStore.getState();
      const from = state.canvasSize.fitInsets ?? ZERO_INSETS;
      const bottomInset = draft ? Math.max(bottom, transientFitBottom) : bottom;
      let nextDraftBottom = 0;
      let nextTop = 0;
      let stageBottom: number | null = null;
      let viewBarYields: HTMLElement | null = null;
      const documentId = state.document?.id ?? null;
      if (!askOpen || documentId !== roomDocument) { roomDocument = askOpen ? documentId : null; roomHeight = 0; stageRoom = ASK_STAGE.height; resultSize = null; }
      const stage = draft?.matches(STAGE) ? draft : null;
      if (engineOnPhoto) {
        // Its height only: while it says what it does the bar is wider for a moment, and the photo must not move for that.
        const held = resultSize ?? RESULT_BAR_SIZE;
        resultSize = { ...held, height: Math.max(held.height, resultBar?.offsetHeight ?? 0) };
      }
      // An engine result stands over the photo and leaves only its pill down here, which a short row holds: the bottom keeps
      // no room for a device draft, and the photo shrinks a little for the drafts over it. Not while a device draft is up too.
      const onlyPill = draft ? draft.matches(RESULT_PILL) : resultSize !== null;
      const leastRow = onlyPill ? KEPT_PILL_ROW_WIDTH : undefined;
      const shrinks = onlyPill || !engineOnPhoto;
      if (askOpen && canvas) {
        // The bar floats in the bottom-centre seat. The photo keeps its fitted box unless the bar would cover it
        // there; then only the bottom inset grows, by exactly the bar.
        const rowElements = [...globalThis.document.querySelectorAll<HTMLElement>(DRAFT_ROW_SEATS)]
          .filter(seat => seat.getClientRects().length > 0);
        const rowSeats = rowElements.map(seat => seat.getBoundingClientRect());
        const viewBarIndex = rowElements.findIndex(seat => seat.matches(VIEW_BAR));
        const viewBar = viewBarIndex >= 0 ? rowSeats[viewBarIndex]! : null;
        if (draft) {
          if (stage) stageRoom = Math.max(stageRoom, Math.ceil(stageHeight(stage)));
          const height = stage ? stageRoom : draft.getBoundingClientRect().height, others = rowSeats.filter(one => one !== viewBar);
          const wide = stage ? askStageSeat(canvas, rulerLeft, others, height) : null;
          const { seat, yieldViewBar: yields } = stage ? { seat: wide ?? clearDraftSeat(canvas, rulerLeft, height, others), yieldViewBar: viewBar !== null } : draftSeatYielding(canvas, rulerLeft, height, rowSeats, viewBar, leastRow);
          css('--canvas-draft-bottom', seat.bottom);
          css('--canvas-draft-x', seat.centerX);
          css('--canvas-draft-width', seat.width);
          if (!stage) roomHeight = Math.max(roomHeight, height);
          if (yields) viewBarYields = rowElements[viewBarIndex] ?? null;
          if (stage) stageBottom = seat.bottom + height + CANVAS_SEAT_GAP;
        } else if (isResting) stageBottom = target.bottom;
        const height = onlyPill ? DRAFT_BAR_ROW_HEIGHT : roomHeight || DRAFT_BAR_ROW_HEIGHT;
        const bar = canvasDraftRect(canvas, draftSeatYielding(canvas, rulerLeft, height, rowSeats, viewBar, leastRow).seat, height);
        const photo = state.document;
        if (photo && stageBottom === null) {
          const size = { ...state.canvasSize, width: canvas.width, height: canvas.height, fitInsets: { top: 0, bottom: 0, left: rulerLeft } };
          const topFor = (bottom: number) => resultSize ? fitTopForResultBar(photo, size, bottom, resultSize, shrinks) : 0;
          nextTop = topFor(bottomInset);
          const fitted = fitViewport(photo, { ...size, fitInsets: { top: nextTop, bottom: bottomInset, left: rulerLeft } });
          if (seatsTouch(bar, photoSeatRect(canvas, fitted, photo.width, photo.height))) {
            nextDraftBottom = canvas.bottom - bar.top + CANVAS_SEAT_GAP;
            // The photo moves for this device draft anyway, so it takes back the room an engine result had at the top.
            if (draft && !onlyPill && !engineOnPhoto) resultSize = null;
            nextTop = topFor(Math.max(bottomInset, nextDraftBottom));
          }
        }
      }
      yieldViewBar(viewBarYields);
      const roomChanged = nextDraftBottom !== draftBottom || nextTop !== target.top || (stageBottom !== null) !== (target.isExact === true) || (stageBottom !== null && stageBottom !== target.bottom);
      // A draft that is there at once (a reopened project) has its bar on the photo already: the room cannot wait.
      const barWaits = resultBar !== null && nextTop > target.top;
      draftBottom = nextDraftBottom;
      const next: CanvasFitInsets = stageBottom !== null
        ? { top: ASK_STAGE.top, bottom: stageBottom, isExact: true, ...(rulerLeft > 0 ? { left: rulerLeft } : {}) }
        : rulerLeft > 0
        ? { top: nextTop, bottom: Math.max(bottomInset, nextDraftBottom), left: rulerLeft }
        : { top: nextTop, bottom: Math.max(bottomInset, nextDraftBottom) };

      if (sameCanvasInsets(target, next)) {
        publish(from);
        return;
      }
      target = next;
      cancelAnimationFrame(motionFrame);
      if (!roomChanged || barWaits || !state.viewportFollowsCanvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        publish(next);
        return;
      }
      publish(from);
      // Between Fit's own margins and the stage's the sum stays the same, so the photo glides and keeps its size.
      const isStaged = next.isExact === true || from.isExact === true, begins = isStaged ? canvasFitMargins({ ...state.canvasSize, fitInsets: from }, FIT_MARGIN) : from, ends = isStaged ? canvasFitMargins({ ...state.canvasSize, fitInsets: next }, FIT_MARGIN) : next;
      const start = performance.now();
      const animate = (now: number) => {
        const progress = Math.min(1, (now - start) / DRAFT_EASE_MS);
        const eased = 1 - (1 - progress) ** 3;
        publish(progress === 1 ? next : {
          top: begins.top + (ends.top - begins.top) * eased,
          bottom: begins.bottom + (ends.bottom - begins.bottom) * eased,
          ...(isStaged ? { isExact: true } : {}),
          ...(next.left ? { left: next.left } : {}),
        });
        if (progress < 1) motionFrame = requestAnimationFrame(animate);
      };
      motionFrame = requestAnimationFrame(animate);
    }
    const mutations = new MutationObserver((records) => {
      // The portal sits outside the canvas. A seat can move when an ancestor's gutter changes
      // without resizing the seat itself, so watch its ancestor chain as well as mount and removal.
      if (records.some(record => record.type === 'childList' && [...record.addedNodes].some(containsDraftBar))) {
        cancelAnimationFrame(measureFrame);
        measure();
        return;
      }
      if (records.some(record => {
        if (record.type === 'childList') return [...record.addedNodes, ...record.removedNodes].some(containsFitSeat);
        if (record.target === host && record.attributeName === 'style') return false;
        return [...observed].some(element => record.target.contains(element));
      })) schedule();
    });
    mutations.observe(globalThis.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    // The bell stands beside the view bar, whose width is published here: it moves without a change of its own.
    mutations.observe(globalThis.document.documentElement, { attributes: true, attributeFilter: ['style'] });
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      // The bar's need for room is judged against the photo's fitted box, which follows the document's size.
      if (askOpen && (next.viewportFollowsCanvas !== prev.viewportFollowsCanvas || next.document !== prev.document)) schedule();
    });
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(measureFrame); cancelAnimationFrame(motionFrame);
      mutations.disconnect(); resize.disconnect(); unsubscribe();
      yieldViewBar(null);
      window.removeEventListener('resize', schedule);
    };
  }, [container]);
}
