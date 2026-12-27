import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { Check, ImagePlus, LayoutGrid, RectangleHorizontal, RectangleVertical, X } from 'lucide-react';

import { createCollageDecodeSession } from '@/lib/image/collageDecodeSession';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import {
  LAYOUT_MOST, layoutForPhotos, layoutFrameCount, layoutPhotoCount, layoutsForCount, mostRadius, mostSpacing, photoLayoutCells, photoLayoutIn, photoLayoutLine, startingSpacing,
  type PhotoLayoutId, type PhotoLayoutSpacing,
} from '@/lib/layer/photoLayouts';
import { countNoun, dimensionText, percentText } from '@/lib/shell/copyFormat';
import type { RectShape } from '@/model/Selection';
import type { Point, Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { PhotoLayoutRequest } from '@/state/slices/photoFrameSlice';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CollageSlotInput } from '@/ui/canvas/collageLoad';
import type { PhotosForLayout } from '@/ui/canvas/photoVersionPictures';
import { ColorSwatch, Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { COLLAGE_SHAPES, collageCanvasSize, collagePaperDpi, UNKNOWN_PHOTO_PIXELS, type CollageShape } from './collageShapes';
import { createSubjectQueue, shareFor, type SubjectQueue } from './collageSubject';
import { FillSwatch, TRANSPARENT_SWATCH } from './LayerFillChoice';
import { isEligibleOpenPhotoTab } from './multiPhotoDocument';
import { PHOTO_LAYOUT_COPY as COPY } from './photoLayoutCopy';
import { useDialogVisit } from './useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from './useLeaveQuestion';

const WIDTH_CLASS = 'w-[min(784px,calc(100vw-24px))]';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff,.dng,.nef,.arw';
/** The room for the preview; the canvas is fitted into it. */
const PREVIEW: Size = { w: 392, h: 392 };
const PICTURE_EDGE = 640;
const THUMB_EDGE = 384;
const WHITE = '#ffffff';

/** A photo for a frame: one from disk has its `file`, an open one its `tabId`. `pixels` is its size once known. */
interface Picture {
  readonly key: string; readonly name: string; readonly url: string | null;
  readonly file?: File; readonly tabId?: string; readonly pixels?: number; readonly size?: Size;
  readonly previewBlob?: Blob | null; readonly subjectX?: number;
}
interface OpenPhotos { readonly all: readonly Picture[]; readonly ticked: readonly Picture[] }

const NO_OPEN_PHOTOS: OpenPhotos = { all: [], ticked: [] };

/** The photos that are open. They start in the layout, as many as the widest one holds; an empty canvas and another layout wait to be asked for. */
function readOpenPhotos(): OpenPhotos {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const activeDoc = useEditorStore.getState().document;
  const ordered = activeTabId ? [...tabs.filter((t) => t.id === activeTabId), ...tabs.filter((t) => t.id !== activeTabId)] : tabs;
  const withDoc = ordered
    .map((tab) => ({ tab, doc: tab.id === activeTabId ? (activeDoc ?? tab.session?.document) : tab.session?.document }))
    .filter((entry): entry is { tab: typeof ordered[number]; doc: NonNullable<typeof entry.doc> } => Boolean(entry.doc));
  const all = withDoc.map(({ doc, tab: { displayTitle, id, preview, title } }): Picture => (
    { key: id, name: displayTitle ?? title, tabId: id, url: preview ?? null, pixels: doc.width * doc.height, size: { w: doc.width, h: doc.height } }
  ));
  const ticked = all.filter((_, index) => isEligibleOpenPhotoTab(withDoc[index]!.tab, withDoc[index]!.doc));
  return { all, ticked: ticked.slice(0, LAYOUT_MOST) };
}

const share = (part: number, whole: number) => percentText(part / whole, 4);
const placed = (box: RectShape, canvas: Size): CSSProperties => ({
  left: share(box.x, canvas.w), top: share(box.y, canvas.h), width: share(box.w, canvas.w), height: share(box.h, canvas.h),
});

/** A layout drawn from the very boxes it makes, in the shape of the canvas chosen, with the person's own photos in it. */
function LayoutTile({ canvas, chosen, disabledReason, id, name, onPick, photos, shownAt }: {
  canvas: Size; chosen: boolean; disabledReason: string | null; id: PhotoLayoutId; name: string; onPick: () => void; photos: readonly Picture[];
  shownAt: (photo: Picture, cell: RectShape) => Point;
}) {
  const edge = 52 / Math.max(canvas.w, canvas.h);
  const drawn = { w: canvas.w * edge, h: canvas.h * edge };
  const room = { w: Math.round(drawn.w * 10), h: Math.round(drawn.h * 10) };
  const cells = photoLayoutCells(id, room, { gap: id === 'before-after' ? 10 : 22, margin: 0 });
  return (
    <button
      aria-disabled={disabledReason ? true : undefined}
      aria-pressed={chosen}
      className={'flex min-w-0 flex-col items-center gap-1.5 rounded-floating px-0.5 pb-1.5 pt-2.5 aria-disabled:opacity-45 ' + choiceCard(chosen)}
      data-dialog-choice=""
      onClick={() => { if (!disabledReason) onPick(); }}
      title={disabledReason ?? undefined}
      type="button"
    >
      <span aria-hidden="true" className="grid h-[52px] place-items-center">
        <span className="relative block" style={{ width: drawn.w, height: drawn.h }}>
          {cells.map((cell, index) => {
            const photo = photos[index];
            const shows = photo ? shownAt(photo, cell) : MIDDLE;
            return (
              <span className={'absolute overflow-hidden rounded-[2px] ' + (photo?.url || !chosen ? 'bg-control-fill' : 'bg-accent-surface-strong')} key={[cell.x, cell.y].join()} style={placed(cell, room)}>
                {photo?.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} style={{ objectPosition: `${percentText(shows.x, 2)} ${percentText(shows.y, 2)}` }} /> : null}
              </span>
            );
          })}
        </span>
      </span>
      <span className="max-w-full truncate text-[11px] leading-4 text-primary">{name}</span>
    </button>
  );
}

function SpacingRow({ label, max, onChange, start, value }: { label: string; max: number; onChange: (value: number) => void; start: number; value: number }) {
  return (
    <>
      <span className="text-[12px] text-secondary">{label}</span>
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <Slider defaultValue={start} label={label} max={max} min={0} onChange={(next) => onChange(Math.round(next))} value={Math.min(max, value)} valueText={`${Math.min(max, value).toString()} ${COPY.pixels}`} />
        </div>
        <span aria-hidden="true" className="numeric w-12 text-right text-[12px] text-primary">{Math.min(max, value)} <span className="text-muted">{COPY.pixels}</span></span>
      </div>
    </>
  );
}

const MIDDLE: Point = { x: 0.5, y: 0.5 };
/** How far one press of Option and an arrow key moves what shows of a photo, as a share of what lies outside its frame. */
const FOCUS_STEP = 0.1;
const clampShare = (share: number) => Math.min(1, Math.max(0, share));

/**
 * A drag that starts in a photo moves what shows of it while the pointer stays off other photos (`pan`); once the
 * pointer reaches another photo, the photo is lifted (`swap`) and changes places with the one it is let go on.
 */
interface PreviewDrag {
  readonly from: number; readonly over: number | null; readonly dx: number; readonly dy: number; readonly x: number; readonly y: number;
  readonly mode: 'pan' | 'swap'; readonly start: Point; readonly saved: Point | undefined;
  /** Screen pixels of the photo outside its frame, across and down. */
  readonly spare: Point;
}

/** What of a picture of `natural` size lies outside a frame of `frame` size that it covers. */
function spareOutside(natural: Size, frame: Size): Point {
  if (natural.w <= 0 || natural.h <= 0) return { x: 0, y: 0 };
  const scale = Math.max(frame.w / natural.w, frame.h / natural.h);
  return { x: natural.w * scale - frame.w, y: natural.h * scale - frame.h };
}

/** The canvas as it will be. Photos change places when one is dragged onto another, and show another part when dragged inside. */
function LayoutPreview({ background, canvas, cells, focus, line, onChoose, onDropFiles, onFocus, onMove, onRemove, photos, radius, shownAt }: {
  background: string | null; canvas: Size; cells: readonly RectShape[]; line: RectShape | null; photos: readonly Picture[]; radius: number;
  focus: ReadonlyMap<string, Point>; shownAt: (photo: Picture, cell: RectShape) => Point; onFocus?: (key: string, focus: Point | null) => void;
  onChoose?: () => void; onDropFiles?: (files: File[]) => void; onMove?: (from: number, to: number) => void; onRemove?: (index: number) => void;
}) {
  const scale = Math.min(PREVIEW.w / canvas.w, PREVIEW.h / canvas.h);
  const [drag, setDrag] = useState<PreviewDrag | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const board = useRef<HTMLDivElement>(null);

  const cellAt = (event: PointerEvent): number | null => {
    const box = board.current?.getBoundingClientRect();
    if (!box) return null;
    const x = (event.clientX - box.left) * canvas.w / box.width, y = (event.clientY - box.top) * canvas.h / box.height;
    const index = cells.findIndex((cell) => x >= cell.x && y >= cell.y && x < cell.x + cell.w && y < cell.y + cell.h);
    return index < 0 || index >= photos.length ? null : index;
  };
  const release = () => {
    if (drag?.mode === 'swap' && drag.over !== null && drag.over !== drag.from) onMove?.(drag.from, drag.over);
    setDrag(null);
  };
  const follow = (event: PointerEvent, held: PreviewDrag) => {
    const dx = event.clientX - held.x, dy = event.clientY - held.y, over = cellAt(event);
    const key = photos[held.from]?.key;
    const overOther = over !== null && over !== held.from;
    if (held.mode === 'pan' && !overOther) {
      if (key && ((held.spare.x > 0.5 && dx !== 0) || (held.spare.y > 0.5 && dy !== 0))) onFocus?.(key, {
        x: held.spare.x > 0.5 ? clampShare(held.start.x - dx / held.spare.x) : held.start.x,
        y: held.spare.y > 0.5 ? clampShare(held.start.y - dy / held.spare.y) : held.start.y,
      });
      setDrag({ ...held, dx, dy, over });
      return;
    }
    // Over another photo: the part it showed comes back, and the photo is carried to swap.
    if (held.mode === 'pan' && key) onFocus?.(key, held.saved ?? null);
    setDrag({ ...held, mode: 'swap', dx, dy, over });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const photo = photos[index];
    if (step !== 0 && event.altKey && onFocus && photo) {
      event.preventDefault();
      const cell = cells[index];
      const img = event.currentTarget.querySelector('img');
      const natural = photo.size ?? (img ? { w: img.naturalWidth, h: img.naturalHeight } : null);
      const spare = cell && natural ? spareOutside(natural, { w: cell.w * scale, h: cell.h * scale }) : { x: 0, y: 0 };
      const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      if ((sideways ? spare.x : spare.y) <= 0.5) return;
      const now = cell ? shownAt(photo, cell) : MIDDLE;
      onFocus(photo.key, sideways ? { ...now, x: clampShare(now.x - step * FOCUS_STEP) } : { ...now, y: clampShare(now.y - step * FOCUS_STEP) });
    } else if (step !== 0 && onMove && photos[index + step]) {
      event.preventDefault();
      onMove(index, index + step);
      board.current?.querySelector<HTMLElement>(`[data-layout-photo="${(index + step).toString()}"]`)?.focus();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && onRemove) {
      event.preventDefault();
      onRemove(index);
    }
  };
  const fileEvents = onDropFiles ? {
    onDragLeave: () => setFileOver(false),
    onDragOver: (event: DragEvent) => { event.preventDefault(); setFileOver(true); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setFileOver(false); onDropFiles(Array.from(event.dataTransfer.files)); },
  } : {};

  return (
    <div aria-label={COPY.preview} className="grid w-full place-items-center rounded-floating bg-canvas p-3" role="group" style={{ height: PREVIEW.h + 24 }} {...fileEvents}>
      <div
        className={'relative overflow-hidden shadow-[0_0_0_1px_var(--control-edge)] ' + (background ? '' : 'checkerboard') + (fileOver ? ' outline outline-2 outline-offset-2 outline-accent' : '')}
        ref={board}
        style={{ width: canvas.w * scale, height: canvas.h * scale, ...(background ? { background } : {}) }}
      >
        {cells.map((cell, index) => {
          const photo = photos[index];
          const held = drag?.from === index;
          const lifted = held && drag.mode === 'swap';
          const shows = photo ? shownAt(photo, cell) : MIDDLE;
          const corner = Math.min(radius, cell.w / 2, cell.h / 2) * scale;
          const box: CSSProperties = { ...placed(cell, canvas), borderRadius: corner };
          if (!photo) return (
            <button
              aria-label={COPY.emptyFrame(index + 1)}
              className="focus-ring absolute grid place-items-center bg-elevated text-muted shadow-[inset_0_0_0_1px_var(--control-edge)] transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:text-primary"
              disabled={!onChoose}
              key={'empty-' + index.toString()}
              onClick={onChoose}
              style={box}
              type="button"
            >
              <ImagePlus aria-hidden size={18} />
            </button>
          );
          return (
            <div
              className={'group/photo absolute ' + (lifted ? 'z-10' : '')}
              key={photo.key}
              style={{ ...placed(cell, canvas), ...(lifted ? { transform: `translate(${drag.dx.toString()}px, ${drag.dy.toString()}px)` } : {}) }}
            >
              <div
                {...(onMove ? {
                  'aria-label': COPY.photo(index + 1, photo.name), role: 'button', tabIndex: 0,
                  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => onKeyDown(event, index),
                  onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const img = event.currentTarget.querySelector('img');
                    const spare = img ? spareOutside({ w: img.naturalWidth, h: img.naturalHeight }, { w: event.currentTarget.clientWidth, h: event.currentTarget.clientHeight }) : { x: 0, y: 0 };
                    setDrag({ from: index, over: index, dx: 0, dy: 0, x: event.clientX, y: event.clientY, mode: 'pan', start: shows, saved: focus.get(photo.key), spare });
                  },
                  onPointerMove: (event: PointerEvent) => { if (held) follow(event, drag); },
                  onPointerUp: release,
                  onPointerCancel: () => {
                    if (drag?.mode === 'pan') {
                      const key = photos[drag.from]?.key;
                      if (key) onFocus?.(key, drag.saved ?? null);
                    }
                    setDrag(null);
                  },
                } : {})}
                className={'h-full w-full overflow-hidden bg-white ' + (onMove ? 'focus-ring touch-none ' + (lifted ? 'cursor-grabbing opacity-85' : held ? 'cursor-grabbing' : 'cursor-grab') : '')
                  + (drag && !held && drag.over === index ? ' outline outline-2 outline-accent' : '')}
                data-layout-photo={index}
                style={{ borderRadius: corner }}
              >
                {photo.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} style={{ objectPosition: `${percentText(shows.x, 2)} ${percentText(shows.y, 2)}` }} />
                  : <span className="grid h-full w-full place-items-center bg-control-fill px-2 text-center text-[11px] leading-4 text-secondary">{photo.name}</span>}
              </div>
              {onRemove && !drag ? (
                <button
                  aria-label={COPY.remove(photo.name)}
                  className="focus-ring absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-elevated text-primary opacity-0 shadow-floating transition-opacity duration-[var(--mo-hover)] ease-pro focus-visible:opacity-100 group-focus-within/photo:opacity-100 group-hover/photo:opacity-100"
                  onClick={() => onRemove(index)}
                  type="button"
                >
                  <X aria-hidden size={13} />
                </button>
              ) : null}
            </div>
          );
        })}
        {line ? <div className="pointer-events-none absolute bg-white" style={placed(line, canvas)} /> : null}
      </div>
    </div>
  );
}

/** One press puts an open photo into the layout or takes it out. */
function OpenPhotoTiles({ inLayout, onToggle, photos }: { inLayout: readonly Picture[]; onToggle: (photo: Picture) => void; photos: readonly Picture[] }) {
  return (
    <div aria-label={COPY.open} className="-m-0.5 flex max-h-[82px] min-w-0 flex-wrap gap-1.5 overflow-y-auto p-0.5" role="group">
      {photos.map((photo) => {
        const isIn = inLayout.some(({ key }) => key === photo.key);
        return (
          <button aria-label={photo.name} aria-pressed={isIn} data-open-photo={photo.key} key={photo.key} onClick={() => onToggle(photo)} title={photo.name} type="button"
            className={'focus-ring relative h-9 w-9 overflow-hidden rounded bg-control-fill transition-opacity duration-[var(--mo-hover)] ease-pro ' + (isIn ? 'shadow-[0_0_0_1.5px_var(--accent)]' : 'shadow-[0_0_0_1px_var(--control-hairline)] opacity-dim hover:opacity-100')}>
            {photo.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} /> : null}
            {isIn ? <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-elevated text-primary"><Check size={10} strokeWidth={3} /></span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Disk photos are probed from their headers and thumbnailed in a worker so large files never stall the dialog. */
function usePictures(first: readonly Picture[], detectSubject: boolean) {
  const [pictures, setPictures] = useState(first);
  const urls = useRef(new Set<string>());
  const nextId = useRef(0);
  const alive = useRef(true);
  const subjectQueueRef = useRef<SubjectQueue | null>(null);
  const getSubjectQueue = () => (subjectQueueRef.current ??= createSubjectQueue());
  const poolRef = useRef<{ sessions: ReturnType<typeof createCollageDecodeSession>[]; queues: Promise<void>[]; cursor: number } | null>(null);
  useEffect(() => {
    alive.current = true;
    const made = urls.current;
    return () => {
      alive.current = false;
      subjectQueueRef.current?.dispose();
      subjectQueueRef.current = null;
      for (const session of poolRef.current?.sessions ?? []) session.dispose();
      poolRef.current = null;
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, []);
  useEffect(() => {
    if (!detectSubject) return;
    const queue = getSubjectQueue();
    const cached = new Map<string, number>();
    for (const { key, subjectX, url } of pictures) {
      if (!url || subjectX !== undefined) continue;
      const known = queue.peek(key);
      if (known !== undefined) { if (known !== null) cached.set(key, known); continue; }
      queue.enqueue(key, url, (x) => {
        if (!alive.current) return;
        setPictures((now) => now.map((entry) => (entry.key === key ? { ...entry, subjectX: x } : entry)));
      });
    }
    if (cached.size > 0) {
      setPictures((now) => now.map((entry) => {
        const x = cached.get(entry.key);
        return x !== undefined && entry.subjectX === undefined ? { ...entry, subjectX: x } : entry;
      }));
    }
  }, [detectSubject, pictures]);
  const resolveSubject = async (entry: Picture): Promise<number | undefined> => {
    if (!detectSubject) return undefined;
    if (entry.subjectX !== undefined) return entry.subjectX;
    return await getSubjectQueue().resolve(entry.key, entry.url) ?? undefined;
  };
  const queueThumb = (key: string, file: File) => {
    if (!poolRef.current) {
      const sessions = [createCollageDecodeSession(), createCollageDecodeSession()];
      poolRef.current = { sessions, queues: sessions.map(() => Promise.resolve()), cursor: 0 };
    }
    const pool = poolRef.current;
    const lane = pool.cursor % pool.sessions.length;
    pool.cursor += 1;
    pool.queues[lane] = pool.queues[lane]!.then(async () => {
      if (!alive.current) return;
      const result = await pool.sessions[lane]!.thumb(file, THUMB_EDGE).catch(() => null);
      if (!alive.current || !result) return;
      const thumbUrl = result.thumb ? URL.createObjectURL(result.thumb) : null;
      if (thumbUrl) urls.current.add(thumbUrl);
      const size = result.originalWidth > 0 && result.originalHeight > 0 ? { w: result.originalWidth, h: result.originalHeight } : undefined;
      setPictures((now) => now.map((entry) => (entry.key === key
        ? { ...entry, ...(thumbUrl ? { url: thumbUrl, previewBlob: result.thumb } : {}), ...(size ? { size, pixels: size.w * size.h } : {}) }
        : entry)));
    });
  };
  const add = (files: readonly File[]) => {
    const photos = files.filter((file) => file.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp|dng|nef|arw)$/iu.test(file.name));
    const next = photos.map((file): Picture => {
      nextId.current += 1;
      const key = `photo-${nextId.current.toString()}-${file.name}`;
      void probeImageDimensionsFast(file).then((dims) => {
        if (!alive.current || !dims) return;
        const size = { w: dims.width, h: dims.height };
        setPictures((now) => now.map((entry) => (entry.key === key && !entry.size ? { ...entry, size, pixels: size.w * size.h } : entry)));
      }, () => undefined);
      queueThumb(key, file);
      return { file, key, name: file.name, url: null };
    });
    setPictures((now) => [...now, ...next]);
    return next.length;
  };
  return { add, pictures, resolveSubject, setPictures };
}

interface SubmitRun {
  readonly signal: AbortSignal;
  /** Marks that tab creation has started, so Cancel waits for cleanup before hiding the dialog. */
  readonly markCreating: () => void;
  readonly end: () => void;
}

interface LayoutBodyProps {
  readonly change: boolean; readonly formId: string; readonly firstRef: RefObject<HTMLButtonElement>; readonly openPhotos: OpenPhotos;
  /** Closes the dialog. */
  readonly onDone: () => void;
  readonly onLeaveBody: (body: string | null) => void;
  /** Begins a cancellable submit run; `end` always clears the busy state. */
  readonly onReading: () => SubmitRun;
  readonly onSubtitle: (text: string) => void;
}

function LayoutBody({ change, firstRef, formId, onDone, onLeaveBody, onReading, onSubtitle, openPhotos }: LayoutBodyProps) {
  const actions = useCanvasActions();
  // The photo as the dialog found it; Apply looks at the live one again.
  const [found] = useState(() => {
    const { document } = useEditorStore.getState();
    const layout = change && document ? photoLayoutIn(document) : null;
    return document && layout ? { canvas: { w: document.width, h: document.height }, layout } : null;
  });
  const [shape, setShape] = useState<CollageShape>(COLLAGE_SHAPES[0]!);
  const [turned, setTurned] = useState(false);
  const [picked, setPicked] = useState<PhotoLayoutId | null>(found?.layout.id ?? null);
  const { add, pictures, resolveSubject, setPictures } = usePictures(openPhotos.ticked, !change);
  const shown = pictures.slice(0, LAYOUT_MOST);
  const pixelKey = shown.map(({ pixels }) => pixels ?? UNKNOWN_PHOTO_PIXELS).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `pixelKey` stands for the photos' sizes, which is all the size depends on.
  const made = useMemo(() => collageCanvasSize(shape, turned, pixelKey.split(',').filter(Boolean).map(Number)), [pixelKey, shape, turned]);
  const canvas = found?.canvas ?? made;
  const [spacing, setSpacing] = useState<PhotoLayoutSpacing>(found?.layout ?? startingSpacing('two', canvas));
  const [radius, setRadius] = useState(found?.layout.radius ?? 0);
  const [background, setBackground] = useState<string | null>(found ? found.layout.background : WHITE);
  const [color, setColor] = useState(background ?? WHITE);
  // Gap, margin and corners are the person's choice in proportion: a canvas that grows with more photos keeps their look.
  const [spacedFor, setSpacedFor] = useState(canvas);
  if (spacedFor.w !== canvas.w || spacedFor.h !== canvas.h) {
    const by = Math.min(canvas.w, canvas.h) / Math.min(spacedFor.w, spacedFor.h);
    setSpacedFor(canvas);
    setSpacing({ gap: Math.round(spacing.gap * by), margin: Math.round(spacing.margin * by) });
    setRadius(Math.round(radius * by));
  }
  const fileInput = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  // What shows of each photo in its frame, by photo: it goes along when photos change places.
  const [focus, setFocus] = useState<ReadonlyMap<string, Point>>(new Map());
  const shownAt = (photo: Picture, cell: RectShape): Point =>
    focus.get(photo.key) ?? (!change && photo.subjectX !== undefined && photo.size ? shareFor(photo.subjectX, photo.size, cell) : MIDDLE);

  useEffect(() => {
    const read = actions?.photoLayouts?.readPicture;
    if (!found || !read) return undefined;
    let left = false;
    setPictures(found.layout.photos.map((photo) => ({ key: photo.id, name: photo.name, url: null })));
    for (const photo of found.layout.photos) {
      void read(photo, PICTURE_EDGE).then((url) => {
        if (!left) setPictures((now) => now.map((entry) => (entry.key === photo.id ? { ...entry, url } : entry)));
      }, () => undefined);
    }
    return () => { left = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per visit: the dialog stands over the photo, which cannot change under it.
  }, []);

  // A layout is offered for as many frames as there are photos; Change keeps as many frames as there are photos in them, or more.
  const frames = layoutFrameCount(change ? Math.max(found?.layout.frames ?? 0, found?.layout.photos.length ?? 0) : pictures.length);
  const offered = layoutsForCount(frames);
  const id = picked && layoutPhotoCount(picked) === frames ? picked : found?.layout.id && layoutPhotoCount(found.layout.id) === frames ? found.layout.id : layoutForPhotos(frames);
  const count = layoutPhotoCount(id);
  const cells = useMemo(() => photoLayoutCells(id, canvas, spacing), [canvas, id, spacing]);
  const line = photoLayoutLine(id, cells);
  const start = startingSpacing(id, canvas);
  const most = mostSpacing(canvas);
  const roundest = mostRadius(cells);
  const extra = pictures.length - count;

  const initialKeys = useMemo(() => openPhotos.ticked.map((photo) => photo.key), [openPhotos.ticked]);
  const hasWork = !change && (
    pictures.length !== initialKeys.length
    || pictures.some((photo, index) => photo.key !== initialKeys[index])
    || pictures.some((photo) => focus.has(photo.key))
  );
  useEffect(() => {
    onLeaveBody(hasWork ? LEAVE_QUESTION_COPY.body(pictures.length > 0 ? [countNoun(pictures.length, 'photo')] : []) : null);
  }, [hasWork, onLeaveBody, pictures.length]);

  useEffect(() => {
    onSubtitle([dimensionText(canvas.w, canvas.h), ...(pictures.length > 0 ? [countNoun(pictures.length, 'photo')] : [])].join(' · '));
  }, [canvas, onSubtitle, pictures.length]);

  /** A person's own spacing is kept from one layout to the next; only a comparison starts from a line of its own. */
  const pickLayout = (next: PhotoLayoutId) => {
    if ((next === 'before-after') !== (id === 'before-after')) setSpacing(startingSpacing(next, canvas));
    setPicked(next);
  };
  const choose = () => fileInput.current?.click();
  const toggle = (photo: Picture) => setPictures((now) => (now.some(({ key }) => key === photo.key) ? now.filter(({ key }) => key !== photo.key) : [...now, photo]));
  const submit = async () => {
    if (submittingRef.current) return;
    const layout: PhotoLayoutRequest = { background, cells, line, radius: Math.min(radius, roundest) };
    const photoLayouts = actions?.photoLayouts;
    if (change) {
      useEditorStore.getState().applyPhotoLayout(layout);
      onDone();
      return;
    }
    if (!photoLayouts) {
      onDone();
      return;
    }
    submittingRef.current = true;
    const run = onReading();
    try {
      const chosen = pictures.slice(0, count);
      const slots: CollageSlotInput[] = [];
      const missed: PhotosForLayout['missed'][number][] = [];
      const placedFocus = async (entry: Picture, cell: RectShape | undefined): Promise<Point> => {
        if (!cell) return MIDDLE;
        if (focus.has(entry.key)) return focus.get(entry.key)!;
        const subjectX = await resolveSubject(entry);
        return subjectX !== undefined && entry.size ? shareFor(subjectX, entry.size, cell) : MIDDLE;
      };
      for (const entry of chosen) {
        if (run.signal.aborted) return;
        if (entry.file) {
          const entryFocus = await placedFocus(entry, cells[slots.length]);
          if (run.signal.aborted) return;
          slots.push({ file: entry.file, natural: entry.size, previewBlob: entry.previewBlob, focus: entryFocus });
          continue;
        }
        if (!entry.tabId) continue;
        const one = await photoLayouts.readPhotos([entry.tabId]);
        if (run.signal.aborted) return;
        missed.push(...one.missed);
        if (one.files[0]) {
          const entryFocus = await placedFocus(entry, cells[slots.length]);
          if (run.signal.aborted) return;
          slots.push({ file: one.files[0], natural: entry.size, focus: entryFocus });
        }
      }
      if (run.signal.aborted) return;
      const photos: PhotosForLayout = { files: slots.map(({ file }) => file), missed };
      const dpi = collagePaperDpi(shape, canvas);
      run.markCreating();
      const created = await photoLayouts.create({
        width: canvas.w, height: canvas.h, ...(dpi ? { dpi } : {}), layout, photos, slots,
        focus: slots.map((slot) => slot.focus ?? MIDDLE),
        signal: run.signal,
      });
      if (run.signal.aborted) {
        if (created?.tabId) await actions.closeDocumentTab(created.tabId);
        return;
      }
      onDone();
    } catch {
      if (!run.signal.aborted) actions.showToast('Could not create the collage. Try again.', 'error');
    } finally {
      submittingRef.current = false;
      run.end();
    }
  };
  const canTurn = shape.w !== shape.h;
  const isTurned = canTurn && turned;
  const hint = extra > 0
    ? COPY.tooMany(extra)
    : pictures.length === 0
      ? COPY.drop
      : change
        ? null
        : pictures.length >= 2
          ? COPY.arrange
          : COPY.frameOne;

  return (
    <form className="grid grid-cols-[minmax(0,1fr)_296px] gap-5" id={formId} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="flex min-w-0 flex-col gap-2">
        <LayoutPreview
          background={background}
          canvas={canvas}
          cells={cells}
          focus={focus}
          line={line}
          photos={pictures.slice(0, count)}
          radius={Math.min(radius, roundest)}
          shownAt={shownAt}
          {...(change ? {} : {
            onChoose: choose,
            onDropFiles: add,
            onFocus: (key: string, next: Point | null) => setFocus((now) => {
              const copy = new Map(now);
              if (next) copy.set(key, next); else copy.delete(key);
              return copy;
            }),
            onMove: (from: number, to: number) => setPictures((now) => now.map((entry, index) => (index === from ? now[to]! : index === to ? now[from]! : entry))),
            onRemove: (index: number) => setPictures((now) => now.filter((_, at) => at !== index)),
          })}
        />
        {openPhotos.all.length > 0 ? (
          <div className="flex min-h-4 items-baseline justify-between gap-3">
            <span className={DIALOG_SECTION_LABEL_CLASS + ' shrink-0'}>{COPY.open}</span>
            <span aria-live="polite" className="min-w-0 text-right text-[11px] leading-4 text-secondary">{hint}</span>
          </div>
        ) : null}
        {change ? null : (
          <div className="flex min-h-7 items-start justify-between gap-3">
            {openPhotos.all.length > 0 ? <OpenPhotoTiles inLayout={pictures} onToggle={toggle} photos={openPhotos.all} />
              : <span aria-live="polite" className="min-w-0 self-center text-[12px] leading-4 text-secondary">{hint}</span>}
            <button className={DIALOG_CANCEL_BUTTON_CLASS + ' shrink-0'} onClick={choose} ref={firstRef} type="button">{pictures.length > 0 ? COPY.addMore : COPY.choose}</button>
            <input accept={PHOTO_ACCEPT} aria-label={COPY.choose} className="hidden" data-photo-layout-input="" multiple ref={fileInput} tabIndex={-1} type="file"
              onChange={(event) => { add(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-4">
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.layout}</div>
          <div aria-label={COPY.layout} className="grid grid-cols-3 gap-1.5" role="group">
            {offered.map((layout) => (
              <LayoutTile canvas={canvas} chosen={layout.id === id} disabledReason={null}
                id={layout.id} key={layout.id} name={layout.name} onPick={() => pickLayout(layout.id)} photos={pictures} shownAt={shownAt} />
            ))}
          </div>
        </div>
        {change ? null : (
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.size}</div>
            <div aria-label={COPY.size} className="grid grid-cols-5 gap-1.5" role="group">
              {COLLAGE_SHAPES.map((entry) => {
                const chosen = entry.key === shape.key;
                const [w, h] = turned ? [entry.h, entry.w] : [entry.w, entry.h];
                const edge = 18 / Math.max(w, h);
                return (
                  <button aria-label={entry.name} aria-pressed={chosen} className={'flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-floating ' + choiceCard(chosen)}
                    data-dialog-choice="" key={entry.key} onClick={() => setShape(entry)} title={chosen ? `${entry.name} · ${dimensionText(canvas.w, canvas.h)}` : entry.name} type="button">
                    <span aria-hidden="true" className={'block shrink-0 rounded-[2px] border-[1.5px] ' + (chosen ? 'border-accent bg-accent-surface-strong' : 'border-control bg-button-fill')}
                      style={{ width: w * edge, height: h * edge }} />
                    <span className="max-w-full truncate text-[11px] leading-3 text-secondary">{entry.name}</span>
                  </button>
                );
              })}
              <button aria-label={COPY.turn} aria-pressed={isTurned}
                className={'flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-floating disabled:opacity-45 disabled:pointer-events-none ' + choiceCard(isTurned)}
                data-dialog-choice="" disabled={!canTurn} onClick={() => setTurned(!turned)} title={COPY.turn} type="button">
                {(shape.w > shape.h) !== turned ? <RectangleVertical aria-hidden size={16} /> : <RectangleHorizontal aria-hidden size={16} />}
                <span className="max-w-full truncate text-[11px] leading-3 text-secondary">{COPY.turn}</span>
              </button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-3">
          <SpacingRow label={line || id === 'before-after' ? COPY.line : COPY.gap} max={most} onChange={(gap) => setSpacing({ ...spacing, gap })} start={start.gap} value={spacing.gap} />
          <SpacingRow label={COPY.margin} max={most} onChange={(margin) => setSpacing({ ...spacing, margin })} start={start.margin} value={spacing.margin} />
          <SpacingRow label={COPY.corners} max={roundest} onChange={setRadius} start={0} value={radius} />
          <span className="text-[12px] text-secondary">{COPY.background}</span>
          <div className="flex items-center gap-2">
            <ToggleGroup
              items={[{ icon: <FillSwatch style={{ background: color }} />, label: COPY.color, value: 'color' }, { icon: <FillSwatch style={TRANSPARENT_SWATCH} />, label: COPY.none, value: 'none' }]}
              label={COPY.background}
              onValueChange={(value) => setBackground(value === 'none' ? null : color)}
              value={background ? 'color' : 'none'}
            />
            {background ? <ColorSwatch hideLabel label={COPY.background} onChange={(next) => { setColor(next); setBackground(next); }} value={color} /> : null}
          </div>
        </div>
      </div>
    </form>
  );
}

/** One dialog for making a composition of photos and for changing the one that is open. */
export function PhotoLayoutDialog({ change, onOpenChange, open }: { change: boolean; onOpenChange: (open: boolean) => void; open: boolean }) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const firstRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState('');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per visit: no photo opens or closes while the dialog is up.
  const openPhotos = useMemo(() => (change || !open ? NO_OPEN_PHOTOS : readOpenPhotos()), [change, visit]);
  const [readingVisit, setReadingVisit] = useState<unknown>(null);
  const [leaveState, setLeaveState] = useState<{ visit: unknown; body: string | null }>({ visit: null, body: null });
  const isReading = readingVisit === visit;
  const leaveBody = leaveState.visit === visit ? leaveState.body : null;
  const setLeaveBody = useCallback((body: string | null) => setLeaveState({ visit, body }), [visit]);
  const runRef = useRef<{ visit: unknown; controller: AbortController; creating: boolean } | null>(null);
  useEffect(() => () => { runRef.current?.controller.abort(); }, []);

  const closeNow = () => {
    const active = runRef.current;
    if (active && active.visit === visit) {
      active.controller.abort();
      // Once the new tab is being built, wait the moment it takes to stop and close it before hiding the dialog.
      if (active.creating) return;
      runRef.current = null;
      setReadingVisit(null);
    }
    onOpenChange(false);
  };

  const leave = useLeaveQuestion({ open, hasWork: !isReading && leaveBody !== null, body: leaveBody ?? '', onLeave: closeNow });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      const active = runRef.current;
      if (active && active.visit === visit) { closeNow(); return; }
      leave.ask();
      return;
    }
    onOpenChange(true);
  };

  const beginReading = (): SubmitRun => {
    const controller = new AbortController();
    const run = { visit, controller, creating: false };
    runRef.current = run;
    setReadingVisit(visit);
    return {
      signal: controller.signal,
      markCreating: () => { run.creating = true; },
      end: () => {
        if (runRef.current === run) runRef.current = null;
        setReadingVisit((current: unknown) => (current === visit ? null : current));
        if (run.creating && controller.signal.aborted) onOpenChange(false);
      },
    };
  };

  return (
    <>
      <Dialog
        footer={(
          <>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={closeNow} type="button">Cancel</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} ref={submitRef} type="submit" {...busyRefusal(isReading)}>
              {change ? COPY.apply : <SteadyLabel busy={isReading} rest={COPY.create} working={COPY.creating} />}
            </button>
          </>
        )}
        icon={LayoutGrid}
        initialFocusRef={change ? undefined : (openPhotos.ticked.length > 0 ? submitRef : firstRef) as RefObject<HTMLElement>}
        onOpenChange={handleOpenChange}
        open={open}
        subtitle={subtitle}
        surfaceWidthClass={WIDTH_CLASS}
        title={change ? COPY.changeTitle : COPY.newTitle}
        tone="tool"
      >
        <LayoutBody change={change} firstRef={firstRef} formId={formId} key={visit} onDone={() => onOpenChange(false)} onLeaveBody={setLeaveBody} onSubtitle={setSubtitle} openPhotos={openPhotos}
          onReading={beginReading} />
      </Dialog>
      {leave.question}
    </>
  );
}
