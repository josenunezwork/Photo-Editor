import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Undo2 } from 'lucide-react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import type { ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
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
import { openHeldPhoto, runWithShownOutline } from './showProductReview';
import { openShowProduct, type ShowProductGesture, type ShowProductSession } from './showProductSession';

export interface HeldPhotoToShow { readonly ordinal: number; readonly documentRefId: string; readonly title: string }
interface Step { readonly mask: Uint8Array | null; readonly box: ShownBox | null }
interface Point { readonly x: number; readonly y: number }

const NOTHING: Step = { mask: null, box: null };
/** A drag shorter than this, in points, is a click. */
const DRAG = 6;
const KEY_STEP = 0.02;
const HEIGHT = 'min(66vh, 720px)';
const inside = (value: number): number => Math.max(0, Math.min(1, value));
const boxOf = (a: Point, b: Point): ShownBox => ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) });

function whyText(why: ReviewStillHeld): string {
  if (why === 'not-saved') return COPY.notSaved;
  if (typeof why === 'string') return COPY.photoChanged;
  return why.length ? projectMethodReasonText(why) : COPY.failed;
}

/** The photo dimmed outside the outline, with a white line on the outline itself. */
function Outline({ photo, mask }: { readonly photo: ShownPhoto; readonly mask: Uint8Array }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current, { width, height } = photo;
    if (!canvas) return;
    canvas.width = width; canvas.height = height;
    const shade = new ImageData(width, height), line = Math.max(1, Math.round(Math.max(width, height) / 640));
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (mask[i]) continue;
      const edge = mask[i - Math.min(line, x)] || mask[i + Math.min(line, width - 1 - x)] || mask[i - Math.min(line, y) * width] || mask[i + Math.min(line, height - 1 - y) * width];
      shade.data.set(edge ? [255, 255, 255, 255] : [0, 0, 0, 170], i * 4);
    }
    canvas.getContext('2d')?.putImageData(shade, 0, 0);
  }, [photo, mask]);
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
 * through the look again while the next one opens. Closing the window leaves the photo in it as it was.
 */
export function ShowProductDialog({ photos, first, jobId, project, onChanged, onClose }: ShowProductDialogProps) {
  const [at, setAt] = useState(() => Math.max(0, photos.findIndex(({ ordinal }) => ordinal === first)));
  const [seen, setSeen] = useState(1);
  const [session, setSession] = useState<ShowProductSession | 'opening' | 'unavailable'>('opening');
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [drag, setDrag] = useState<{ readonly from: Point; readonly to: Point } | null>(null);
  const [cross, setCross] = useState<Point | null>(null);
  const [work, setWork] = useState({ running: 0, done: 0, still: null as string | null });
  const [finished, setFinished] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latestChanged = useRef(onChanged);
  latestChanged.current = onChanged;
  const picture = useRef<HTMLDivElement>(null);
  const model = useObjectModelAsk();
  const finder = model.state === 'on-device' || model.state === 'allowed';
  const known = model.state !== 'unknown';
  const photo = photos[at]!, step = steps.at(-1) ?? NOTHING, open = typeof session === 'object' ? session : null;

  const gesture = useCallback(async (on: ShowProductSession, what: ShowProductGesture, box: ShownBox | null, nothing: string) => {
    setLooking(true);
    setNote(null);
    const mask = await on.ask(what, finder);
    setLooking(false);
    if (mask) setSteps(before => what.kind === 'whole' ? [{ mask, box }] : [...(before.length ? before : [NOTHING]), { mask, box }]);
    else setNote(nothing);
  }, [finder]);

  useEffect(() => {
    const aborter = new AbortController(), { signal } = aborter, { ordinal, documentRefId } = photos[at]!;
    let opened: ShowProductSession | null = null;
    setSession('opening'); setSteps([]); setNote(null); setCross(null); setDrag(null); setLooking(false);
    void (async () => {
      const held = await openHeldPhoto({ jobId, ordinal, documentRefId, project, database: automationJobsDatabase, signal,
        readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }) });
      if (signal.aborted) return;
      if (!held) { setSession('unavailable'); return; }
      opened = await openShowProduct(held.source, signal);
      const { shown } = held, { width, height } = opened.photo;
      // An outline shown before is the one to go on from.
      if (shown) setSteps([{ mask: shown.width === width && shown.height === height ? shown.alpha
        : upsampleAlpha8Bilinear(shown.alpha, shown.width, shown.height, width, height).map(v => v >= 128 ? 255 : 0), box: null }]);
      setSession(opened);
    })().catch(() => { if (!signal.aborted) setSession('unavailable'); });
    return () => { aborter.abort(); opened?.close(); };
  }, [at, jobId, photos, project]);

  // The outline to begin with, once the photo is open and it is known whether the finder is here; again when it arrives.
  const untouched = steps.length === 0;
  useEffect(() => {
    if (!open || !known || !untouched) return;
    if (finder) void gesture(open, { kind: 'whole' }, null, COPY.nothingYet);
    else setNote(COPY.nothingYet);
  }, [open, known, finder, untouched, gesture]);

  const canDraw = open !== null && !finished;
  const showBox = (box: ShownBox) => { if (open && box.right - box.left > 0.02 && box.bottom - box.top > 0.02) void gesture(open, { kind: 'box', box }, box, COPY.nothingInBox); };
  const touch = ({ x, y }: Point) => {
    if (open) void gesture(open, { kind: 'touch', x, y, mask: step.mask ?? new Uint8Array(open.photo.width * open.photo.height), box: step.box }, step.box, COPY.nothingHere);
  };
  const undo = () => { setNote(null); setSteps(before => before.length > 1 ? before.slice(0, -1) : before); };
  const placeOf = (event: PointerEvent): Point => {
    const { left, top, width, height } = picture.current!.getBoundingClientRect();
    return { x: inside((event.clientX - left) / width), y: inside((event.clientY - top) / height) };
  };
  const next = () => {
    if (seen >= photos.length) { setFinished(true); return; }
    setSeen(seen + 1);
    setAt((at + 1) % photos.length);
  };
  const use = () => {
    if (!open || !step.mask) return;
    const { ordinal, documentRefId, title } = photo, { width, height } = open.photo, outline = { width, height, alpha: step.mask };
    setWork(before => ({ ...before, running: before.running + 1 }));
    queue.current = queue.current.then(async () => {
      const why = await runWithShownOutline({ jobId, ordinal, documentRefId, project, database: automationJobsDatabase, outline, ensureReadPermission,
        readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }), signal: new AbortController().signal }).catch((): ReviewStillHeld => []);
      setWork(before => ({ running: before.running - 1, done: before.done + Number(why === null), still: why === null ? before.still : COPY.still(title, whyText(why)) }));
      latestChanged.current();
    });
    next();
  };
  const settled = finished && work.running === 0;
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => { if (settled && work.still === null) closing.current(); }, [settled, work.still]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!canDraw || event.altKey || event.ctrlKey || event.metaKey) return;
    const dx = event.key === 'ArrowLeft' ? -KEY_STEP : event.key === 'ArrowRight' ? KEY_STEP : 0, dy = event.key === 'ArrowUp' ? -KEY_STEP : event.key === 'ArrowDown' ? KEY_STEP : 0;
    if (dx || dy) {
      event.preventDefault();
      const from = drag?.from ?? cross ?? { x: 0.5, y: 0.5 }, to = drag?.to ?? from, moved = { x: inside(to.x + dx), y: inside(to.y + dy) };
      setCross(moved);
      setDrag(event.shiftKey ? { from, to: moved } : null);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (drag) { showBox(boxOf(drag.from, drag.to)); setDrag(null); } else if (cross) touch(cross); else setCross({ x: 0.5, y: 0.5 });
    }
  };
  const box = drag ? boxOf(drag.from, drag.to) : null;
  const words = finished ? '' : session === 'opening' ? COPY.opening : session === 'unavailable' ? COPY.unavailable : looking ? COPY.looking : note ?? COPY.help;
  const status = [work.running > 0 ? COPY.running(work.running) : work.done > 0 ? COPY.done(work.done) : null, work.still].filter(Boolean).join(' ');

  return <Dialog onOpenChange={now => { if (!now) onClose(); }} open subtitle={COPY.subtitle(photo.title, seen, photos.length)} surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]" title={COPY.title}
    footer={<div className="flex w-full flex-wrap items-center gap-2" data-show-product-footer="true">
      <button className={`${GHOST} ${BUSY_REFUSED_CLASS}`} type="button" {...busyRefusal(steps.length < 2 || finished, undo)}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" />{COPY.undo}</button>
      <p className="min-w-0 flex-1 text-[12px] text-secondary" role="status">{status}</p>
      <button className={GHOST} onClick={onClose} type="button">{finished ? COPY.close : COPY.cancel}</button>
      {photos.length > 1 && !finished ? <button className={GHOST} onClick={next} type="button">{COPY.skip}</button> : null}
      {!finished ? <button className={`${PRIMARY} ${BUSY_REFUSED_CLASS}`} data-show-product-use="true" type="button" {...busyRefusal(!step.mask || looking, use)}>{steps.length > 1 ? COPY.use : COPY.allOfIt}</button> : null}
    </div>}>
    <div className="grid gap-2" onKeyDown={event => {
      if (event.key.toLowerCase() !== 'z' || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      undo();
    }}>
      <div className="flex items-center justify-center overflow-hidden rounded bg-canvas" style={{ height: HEIGHT }}>
        {open ? <div aria-describedby="show-product-help show-product-keys" aria-label={COPY.picture(photo.title)} data-show-product-picture="true"
          className={`focus-ring relative touch-none select-none ${canDraw ? 'cursor-crosshair' : ''}`}
          onKeyDown={onKeyDown} ref={picture} role="application" tabIndex={0}
          style={{ width: `min(100%, calc(${HEIGHT} * ${open.photo.width / open.photo.height}))`, aspectRatio: `${open.photo.width} / ${open.photo.height}` }}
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
          {step.mask ? <Outline mask={step.mask} photo={open.photo} /> : null}
          {box ? <span aria-hidden="true" className="pointer-events-none absolute border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
            style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${(box.right - box.left) * 100}%`, height: `${(box.bottom - box.top) * 100}%` }} /> : null}
          {cross ? <span aria-hidden="true" className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black"
            style={{ left: `${cross.x * 100}%`, top: `${cross.y * 100}%` }} /> : null}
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
