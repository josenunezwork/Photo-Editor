import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Undo2, ZoomIn } from 'lucide-react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { isMethodOutlineFailure } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import type { ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import type { ThingsLeftOut } from '@/lib/automation/generalImage/thingsLeftOut';
import type { CloserLook } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import type { OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useObjectModelAsk } from '@/ui/projects/away/objectModelAsk';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { Dialog } from '@/ui/primitives/Dialog';
import type { ReviewStillHeld } from './projectMethodReviewResolve';
import { projectMethodReasonText } from './projectMethodsCopy';
import { RgbaView } from './RgbaView';
import { SHOW_PRODUCT_COPY as COPY } from './showProductCopy';
import { keepShownOutline, openHeldPhoto, runWithShownOutline, type OpenHeldPhoto, type ShownPhotoInput } from './showProductReview';
import type { ShowProductGesture, ShowProductSession } from './showProductSession';

export interface HeldPhotoToShow { readonly ordinal: number; readonly documentRefId: string; readonly title: string }
interface Step { readonly mask: Uint8Array | null; readonly box: ShownBox | null }
interface Point { readonly x: number; readonly y: number }

const NO_PLACES: readonly OutlinePlace[] = [], NO_FAULTS: CloserLook['faults'] = [];
const NO_STEPS: readonly Step[] = [];
const NOTHING: Step = { mask: null, box: null };
/** A drag shorter than this, in points, is a click. */
const DRAG = 6;
const KEY_STEP = 0.02;
const HEIGHT = 'min(66vh, 720px)';
/** How far a place is enlarged at most: past this the copy shows only its own pixels. */
const CLOSEST = 6;
const inside = (value: number): number => Math.max(0, Math.min(1, value));
const boxOf = (a: Point, b: Point): ShownBox => ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) });

function whyText(why: ReviewStillHeld): string {
  if (why === 'not-saved') return COPY.notSaved;
  if (typeof why === 'string') return COPY.photoChanged;
  return why.length ? projectMethodReasonText(why) : COPY.failed;
}

/** What a photo would be held for, said while the person can still mend it. */
function stopText(stop: string): string {
  if (stop === 'background-residual') return COPY.stop.background;
  if (stop === 'edge-disagreement') return COPY.stop.missing;
  if (stop === 'cropped-at-source-frame') return COPY.stop.edge;
  return stop === 'implausible-subject-size' ? COPY.stop.small : COPY.stop.other(projectMethodReasonText([stop]));
}

/** The photo moved and enlarged so that a place fills about half of the window. */
function closeUp({ left, top, right, bottom }: OutlinePlace): { readonly scale: number; readonly transform: string } {
  const scale = Math.max(1.5, Math.min(CLOSEST, 0.5 / Math.max(right - left, bottom - top)));
  return { scale, transform: `scale(${scale}) translate(${50 - (left + right) * 50}%, ${50 - (top + bottom) * 50}%)` };
}

/** The photo dimmed outside the outline, with a white line on the outline itself, coral and wider where the edge is not clear. A thing left out has a coral line of its own. */
function Outline({ photo, mask, places, leftOut }: { readonly photo: ShownPhoto; readonly mask: Uint8Array; readonly places: readonly OutlinePlace[]; readonly leftOut: Uint8Array | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current, { width, height } = photo;
    if (!canvas) return;
    canvas.width = width; canvas.height = height;
    const shade = new ImageData(width, height), line = Math.max(1, Math.round(Math.max(width, height) / 640));
    const near = (of: Uint8Array, i: number, x: number, y: number, by: number) =>
      of[i - Math.min(by, x)] || of[i + Math.min(by, width - 1 - x)] || of[i - Math.min(by, y) * width] || of[i + Math.min(by, height - 1 - y) * width];
    const [red, green, blue] = parseHexBackgroundColor(getComputedStyle(canvas).getPropertyValue('--door').trim());
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!mask[i]) shade.data.set(near(mask, i, x, y, line) ? [255, 255, 255, 255] : leftOut?.[i] ? [0, 0, 0, 90] : leftOut && near(leftOut, i, x, y, line * 2) ? [red, green, blue, 255] : [0, 0, 0, 170], i * 4);
    }
    for (const { left, top, right, bottom } of places) for (let y = Math.floor(top * height); y < bottom * height; y += 1) for (let x = Math.floor(left * width); x < right * width; x += 1) {
      const i = y * width + x;
      if (!mask[i] && near(mask, i, x, y, line * 2)) shade.data.set([red, green, blue, 255], i * 4);
    }
    canvas.getContext('2d')?.putImageData(shade, 0, 0);
  }, [photo, mask, places, leftOut]);
  return <canvas aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" ref={ref} />;
}

export interface ShowProductDialogProps {
  /** The held photos as they stood when the window opened. */
  readonly photos: readonly HeldPhotoToShow[];
  readonly first: number;
  readonly jobId: string;
  readonly project: LibraryProject;
  /** A photo left the held ones. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

/**
 * Held photos one after the other: a person shows the product, by a box or by clicks on its parts, and the photo goes
 * through the look again while the next one, opened ahead, is already there. Closing the window leaves the photo in it as it was.
 */
export function ShowProductDialog({ photos, first, jobId, project, onChanged, onClose }: ShowProductDialogProps) {
  // The photos still to show, the one in the window first.
  const [line, setLine] = useState<readonly number[]>(() => {
    const start = Math.max(0, photos.findIndex(({ ordinal }) => ordinal === first));
    return photos.map((_, i) => (start + i) % photos.length);
  });
  const [session, setSession] = useState<ShowProductSession | 'opening' | 'unavailable' | 'missing'>('opening');
  // What was drawn, with the photo it was drawn on: an outline never passes to the next photo.
  const [drawn, setDrawn] = useState<{ readonly on: ShowProductSession | null; readonly steps: readonly Step[] }>({ on: null, steps: NO_STEPS });
  const [note, setNote] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [drag, setDrag] = useState<{ readonly from: Point; readonly to: Point } | null>(null);
  const [cross, setCross] = useState<Point | null>(null);
  const [closer, setCloser] = useState<{ readonly mask: Uint8Array; readonly look: CloserLook | null } | null>(null);
  const [beside, setBeside] = useState<{ readonly mask: Uint8Array; readonly things: ThingsLeftOut | null } | null>(null);
  const [near, setNear] = useState<{ readonly place: OutlinePlace; readonly next: number } | null>(null);
  const [work, setWork] = useState({ running: 0, done: 0, still: [] as readonly { readonly index: number; readonly text: string; readonly mendable: boolean }[] });
  const ahead = useRef<{ readonly index: number; readonly aborter: AbortController; readonly held: Promise<OpenHeldPhoto | null> } | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latestChanged = useRef(onChanged);
  latestChanged.current = onChanged;
  const picture = useRef<HTMLDivElement>(null);
  const model = useObjectModelAsk();
  const finder = model.state === 'on-device' || model.state === 'allowed';
  const known = model.state !== 'unknown';
  const finished = line.length === 0, last = useRef(0), at = last.current = line[0] ?? last.current;
  const photo = photos[at]!, open = typeof session === 'object' ? session : null, steps = open && drawn.on === open ? drawn.steps : NO_STEPS, step = steps.at(-1) ?? NOTHING;
  const look = closer && closer.mask === step.mask ? closer.look : null, unclear = look?.places ?? NO_PLACES, faults = look?.faults ?? NO_FAULTS;
  const leftOut = beside && beside.mask === step.mask ? beside.things : null, left = leftOut?.places.length ?? 0;
  // Where to look: what was left out of the box first, then where the outline looks torn, then where the edge is not clear.
  const doubtful = useMemo(() => faults.length ? [...faults.map(({ place }) => place), ...unclear] : unclear, [faults, unclear]);
  const places = useMemo(() => leftOut ? [...leftOut.places, ...doubtful] : doubtful, [leftOut, doubtful]);
  // The outline whose fault was shown up close at the first press of Use. A second press is the person's own answer.
  const [warned, setWarned] = useState<Uint8Array | null>(null), isWarned = faults.length > 0 && warned === step.mask;

  const inputOf = useCallback((index: number, signal: AbortSignal): ShownPhotoInput => {
    const { ordinal, documentRefId } = photos[index]!;
    return { jobId, ordinal, documentRefId, project, database: automationJobsDatabase, signal, readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }) };
  }, [jobId, photos, project]);
  const show = useCallback(async (on: ShowProductSession, answer: Promise<Uint8Array | null>, box: ShownBox | null, nothing: string, begin = false) => {
    setLooking(true);
    setNote(null);
    const mask = await answer;
    setLooking(false);
    if (mask) setDrawn(before => ({ on, steps: begin ? [{ mask, box }] : [...(before.on === on && before.steps.length ? before.steps : [NOTHING]), { mask, box }] }));
    else setNote(nothing);
  }, []);
  const gesture = (on: ShowProductSession, what: ShowProductGesture, box: ShownBox | null, nothing: string) => void show(on, on.ask(what, finder), box, nothing);

  const dropAhead = useCallback(() => { ahead.current?.aborter.abort(); ahead.current = null; }, []);
  useEffect(() => dropAhead, [dropAhead]);
  useEffect(() => {
    if (finished) return undefined;
    if (ahead.current?.index !== at) dropAhead();
    const aborter = ahead.current?.aborter ?? new AbortController(), { signal } = aborter, opening = ahead.current?.held ?? openHeldPhoto(inputOf(at, signal));
    ahead.current = null;
    setSession('opening'); setDrawn({ on: null, steps: NO_STEPS }); setNote(null); setCross(null); setDrag(null); setLooking(false); setNear(null); setCloser(null); setBeside(null);
    void opening.then(held => {
      if (signal.aborted) return;
      if (held?.shown) setDrawn({ on: held.session, steps: [{ mask: held.shown, box: null }] });
      setSession(held?.session ?? 'unavailable');
    }, () => { if (!signal.aborted) setSession('missing'); });
    return () => aborter.abort();
  }, [at, finished, inputOf, dropAhead]);

  // The outline to begin with, once the photo is open and it is known whether the finder is here; again when it arrives.
  const untouched = steps.length === 0;
  useEffect(() => {
    if (!open || !known || !untouched) return;
    if (finder) void show(open, open.whole(), null, COPY.nothingYet, true);
    else setNote(COPY.nothingYet);
  }, [open, known, finder, untouched, show]);

  // The last check of the outline that stands; after it there is time to open the next photo.
  const { mask: standing } = step, following = line[1];
  useEffect(() => {
    let current = true;
    const openNext = () => {
      if (!current || following === undefined || ahead.current?.index === following) return;
      dropAhead();
      const aborter = new AbortController(), held = openHeldPhoto(inputOf(following, aborter.signal));
      ahead.current = { index: following, aborter, held };
      void held.then(async next => {
        const mask = next?.shown ?? (finder ? await next?.session.whole() : null);
        if (mask) await next?.session.look(mask);
      }).catch(() => undefined);
    };
    if (open && standing) void open.leftOut(standing).then(things => { if (current) setBeside({ mask: standing, things }); });
    if (open && standing) void open.look(standing).then(result => { if (current) { setCloser({ mask: standing, look: result }); setNear(before => before && { ...before, next: 0 }); openNext(); } });
    else if (session === 'unavailable' || session === 'missing') openNext();
    return () => { current = false; };
  }, [open, session, standing, following, finder, inputOf, dropAhead]);

  const canDraw = open !== null && !finished;
  const showBox = (box: ShownBox) => { if (open && box.right - box.left > 0.02 && box.bottom - box.top > 0.02) gesture(open, { kind: 'box', box }, box, COPY.nothingInBox); };
  const touch = ({ x, y }: Point) => {
    if (open) gesture(open, { kind: 'touch', x, y, mask: step.mask ?? new Uint8Array(open.photo.width * open.photo.height), box: step.box, leftOut: leftOut?.mask ?? null }, step.box, COPY.nothingHere);
  };
  const undo = () => { setNote(null); setDrawn(before => before.steps.length > 1 ? { ...before, steps: before.steps.slice(0, -1) } : before); };
  const placeOf = (event: PointerEvent): Point => {
    const { left, top, width, height } = picture.current!.getBoundingClientRect();
    return { x: inside((event.clientX - left) / width), y: inside((event.clientY - top) / height) };
  };
  // The places without a clear edge go with the outline as the person's own answer. Before the check has named them, a press would send none, and
  // the look would hold the photo for exactly those places after the person has gone on.
  const checking = step.mask !== null && closer?.mask !== step.mask;
  const next = () => setLine(before => before.slice(1));
  const nextPlace = () => {
    const to = near?.next ?? 0, place = places[to];
    setCross(null);
    setNear(place ? { place, next: to + 1 } : null);
  };
  const use = () => {
    if (!open || !step.mask || checking) return;
    if (faults.length && !isWarned) { setNote(null); setWarned(step.mask); setNear({ place: faults[0]!.place, next: left + 1 }); return; }
    const index = at, { width, height } = open.photo, outline = { width, height, alpha: step.mask, places: isWarned ? [...unclear, ...faults.map(({ seen }) => seen)] : unclear };
    setWork(before => ({ ...before, running: before.running + 1 }));
    const input = inputOf(index, new AbortController().signal), kept = keepShownOutline(input, outline).then(() => true, () => false);
    queue.current = queue.current.then(async () => {
      const why = !await kept ? 'not-saved' : await runWithShownOutline({ ...input, ensureReadPermission }).catch((): ReviewStillHeld => []);
      setWork(before => ({ running: before.running - 1, done: before.done + Number(why === null),
        still: why === null ? before.still : [...before.still, { index, text: COPY.still(photos[index]!.title, whyText(why)), mendable: typeof why !== 'string' && (why.length === 0 || isMethodOutlineFailure(why)) }] }));
      latestChanged.current();
    });
    next();
  };
  const stuck = work.still.at(-1);
  const goBack = () => {
    if (!stuck) return;
    setWork(before => ({ ...before, still: before.still.filter(one => one !== stuck) }));
    setLine(before => [stuck.index, ...before.filter(index => index !== stuck.index)]);
  };
  const settled = finished && work.running === 0;
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => { if (settled && !stuck) closing.current(); }, [settled, stuck]);

  // N works wherever the focus is in the window, and Escape leaves the enlarged view before it closes the window.
  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || finished) return;
    if (event.key.toLowerCase() === 'n' && (near || places.length > 0)) nextPlace();
    else if (event.key === 'Escape' && near) setNear(null);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);

  const zoom = near && closeUp(near.place), middle: Point = near ? { x: (near.place.left + near.place.right) / 2, y: (near.place.top + near.place.bottom) / 2 } : { x: 0.5, y: 0.5 };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!canDraw || event.altKey || event.ctrlKey || event.metaKey) return;
    const by = KEY_STEP / (zoom?.scale ?? 1), dx = event.key === 'ArrowLeft' ? -by : event.key === 'ArrowRight' ? by : 0, dy = event.key === 'ArrowUp' ? -by : event.key === 'ArrowDown' ? by : 0;
    if (dx || dy) {
      event.preventDefault();
      const from = drag?.from ?? cross ?? middle, to = drag?.to ?? from, moved = { x: inside(to.x + dx), y: inside(to.y + dy) };
      setCross(moved);
      setDrag(event.shiftKey ? { from, to: moved } : null);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (drag) { showBox(boxOf(drag.from, drag.to)); setDrag(null); } else if (cross) touch(cross); else setCross(middle);
    }
  };
  const box = drag ? boxOf(drag.from, drag.to) : null;
  const advice = () => {
    if (isWarned && near?.next === left + 1) return `${COPY.fault[faults[0]!.reason]} ${COPY.useAllTheSame}`;
    if (near && places.length) return COPY.place(Math.max(1, near.next), places.length);
    if (left) return look?.stop ? `${COPY.leftOut(left)} ${stopText(look.stop)}` : COPY.leftOut(left);
    if (look?.stop) return stopText(look.stop);
    if (faults.length) return COPY.fault[faults[0]!.reason];
    if (places.length) return COPY.places(places.length);
    return step.mask && (closer?.mask !== step.mask || beside?.mask !== step.mask) ? `${COPY.help} ${COPY.checking}` : COPY.help;
  };
  const words = finished ? '' : session === 'opening' ? COPY.opening : session === 'unavailable' ? COPY.unavailable : session === 'missing' ? COPY.fileMissing : looking ? COPY.looking : note ?? advice();
  const status = [work.running > 0 ? COPY.running(work.running) : work.done > 0 ? COPY.done(work.done) : null, work.still.length > 1 ? COPY.moreStill(work.still.length) : null, stuck?.text].filter(Boolean).join(' ');

  return <Dialog onOpenChange={now => { if (!now) onClose(); }} open subtitle={COPY.subtitle(photo.title, Math.min(photos.length, photos.length - line.length + 1), photos.length)} surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]" title={COPY.title}
    footer={<div className="flex w-full flex-wrap items-center gap-2" data-show-product-footer="true">
      <button className={`${GHOST} ${BUSY_REFUSED_CLASS}`} type="button" {...busyRefusal(steps.length < 2 || finished, undo)}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" />{COPY.undo}</button>
      {near || places.length > 0 ? <button className={GHOST} onClick={nextPlace} type="button"><ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />{near && near.next >= places.length ? COPY.wholePhoto : COPY.nextPlace}</button> : null}
      <p className="min-w-0 flex-1 text-[12px] text-secondary" role="status">{status}</p>
      {stuck?.mendable ? <button className={GHOST} onClick={goBack} type="button">{COPY.back}</button> : null}
      <button className={GHOST} onClick={onClose} type="button">{finished ? COPY.close : COPY.cancel}</button>
      {photos.length > 1 && !finished ? <button className={GHOST} onClick={next} type="button">{COPY.skip}</button> : null}
      {!finished ? <button className={`${PRIMARY} ${BUSY_REFUSED_CLASS}`} data-show-product-use="true" type="button" {...busyRefusal(!step.mask || looking || checking, use)}>{isWarned ? COPY.useAnyway : steps.length > 1 ? COPY.use : COPY.allOfIt}</button> : null}
    </div>}>
    <div className="grid gap-2" onKeyDown={event => {
      if (event.key.toLowerCase() !== 'z' || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      undo();
    }}>
      <div className="flex items-center justify-center overflow-hidden rounded bg-canvas" style={{ height: HEIGHT }}>
        {open ? <div aria-describedby="show-product-help show-product-keys" aria-label={COPY.picture(photo.title)} data-show-product-picture="true"
          className={`focus-ring relative touch-none select-none transition-transform duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none ${canDraw ? 'cursor-crosshair' : ''}`}
          onKeyDown={onKeyDown} ref={picture} role="application" tabIndex={0}
          style={{ width: `min(100%, calc(${HEIGHT} * ${open.photo.width / open.photo.height}))`, aspectRatio: `${open.photo.width} / ${open.photo.height}`, transform: zoom?.transform }}
          onPointerDown={event => {
            if (!canDraw || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const from = placeOf(event);
            setCross(null);
            setDrag({ from, to: from });
          }}
          onPointerMove={event => { if (drag && event.currentTarget.hasPointerCapture(event.pointerId)) setDrag({ from: drag.from, to: placeOf(event) }); }}
          onPointerCancel={() => setDrag(null)}
          onPointerUp={event => {
            if (!drag) return;
            const { width, height } = event.currentTarget.getBoundingClientRect(), to = placeOf(event);
            setDrag(null);
            if (Math.hypot((to.x - drag.from.x) * width, (to.y - drag.from.y) * height) < DRAG) touch(to); else showBox(boxOf(drag.from, to));
          }}>
          <RgbaView className="block h-full w-full" label={photo.title} pixels={open.photo} />
          {step.mask ? <Outline leftOut={leftOut?.mask ?? null} mask={step.mask} photo={open.photo} places={doubtful} /> : null}
          {box ? <span aria-hidden="true" className="pointer-events-none absolute border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
            style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${(box.right - box.left) * 100}%`, height: `${(box.bottom - box.top) * 100}%` }} /> : null}
          {cross ? <span aria-hidden="true" className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black"
            style={{ left: `${cross.x * 100}%`, top: `${cross.y * 100}%`, scale: 1 / (zoom?.scale ?? 1) }} /> : null}
        </div> : session === 'opening' ? <BusyMark size={24} /> : null}
      </div>
      <p className="flex min-h-5 items-center gap-1.5 text-[12px] text-secondary" id="show-product-help" role="status">
        {looking ? <BusyMark size={14} /> : null}{words}
      </p>
      <p className="sr-only" id="show-product-keys">{COPY.keys}</p>
      {declined || finished ? null : <ObjectModelAsk ask={model} onNotNow={() => setDeclined(true)} question={COPY.ask} quiet />}
    </div>
  </Dialog>;
}

export default ShowProductDialog;
