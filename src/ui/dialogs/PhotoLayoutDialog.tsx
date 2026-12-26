import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { Check, ImagePlus, LayoutGrid, X } from 'lucide-react';

import {
  layoutForPhotos, layoutPhotoCount, mostRadius, mostSpacing, PHOTO_LAYOUTS, photoLayoutCells, photoLayoutIn, photoLayoutLine, startingSpacing,
  type PhotoLayoutId, type PhotoLayoutSpacing,
} from '@/lib/layer/photoLayouts';
import { publishBridgedRecentColor } from '@/lib/recent/recentColors';
import { countNoun, dimensionText, percentText } from '@/lib/shell/copyFormat';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { PhotoLayoutRequest } from '@/state/slices/photoFrameSlice';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ColorSwatch, Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { FillSwatch, TRANSPARENT_SWATCH } from './LayerFillChoice';
import { PHOTO_LAYOUT_COPY as COPY } from './photoLayoutCopy';
import { useDialogVisit } from './useDialogVisit';

const WIDTH_CLASS = 'w-[min(760px,calc(100vw-24px))]';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
/** The room for the preview; the canvas is fitted into it. */
const PREVIEW: Size = { w: 392, h: 392 };
const PICTURE_EDGE = 640;
const WHITE = '#ffffff';

/** What a shop is asked for. The first is the start. */
const SIZES: readonly (Size & { readonly name: string })[] = [
  { name: 'Square', w: 2000, h: 2000 }, { name: 'Portrait', w: 1600, h: 2000 }, { name: 'Landscape', w: 2000, h: 1500 },
  { name: 'Wide', w: 2400, h: 1350 }, { name: 'Story', w: 1080, h: 1920 },
];

/** A photo for a frame: one from disk has its `file`, an open one its `tabId`. */
interface Picture { readonly key: string; readonly name: string; readonly url: string | null; readonly file?: File; readonly tabId?: string }
interface OpenPhotos { readonly all: readonly Picture[]; readonly ticked: readonly Picture[] }

const NO_OPEN_PHOTOS: OpenPhotos = { all: [], ticked: [] };

/** The photos that are open. They start in the layout, as many as the widest one holds; an empty canvas and another layout wait to be asked for. */
function readOpenPhotos(): OpenPhotos {
  const tabs = useDocumentTabsStore.getState().tabs.filter(({ session }) => session?.document);
  const all = tabs.map(({ displayTitle, id, preview, title }): Picture => ({ key: id, name: displayTitle ?? title, tabId: id, url: preview ?? null }));
  const ticked = all.filter((_, index) => tabs[index]!.origin !== undefined && !photoLayoutIn(tabs[index]!.session!.document!));
  return { all, ticked: ticked.slice(0, layoutPhotoCount('row', ticked.length)) };
}

const share = (part: number, whole: number) => percentText(part / whole, 4);
const placed = (box: RectShape, canvas: Size): CSSProperties => ({
  left: share(box.x, canvas.w), top: share(box.y, canvas.h), width: share(box.w, canvas.w), height: share(box.h, canvas.h),
});

/** A layout drawn from the very boxes it makes, in the shape of the canvas chosen. */
function LayoutTile({ canvas, chosen, disabledReason, id, name, onPick, photos }: {
  canvas: Size; chosen: boolean; disabledReason: string | null; id: PhotoLayoutId; name: string; onPick: () => void; photos: number;
}) {
  const edge = 40 / Math.max(canvas.w, canvas.h);
  const drawn = { w: canvas.w * edge, h: canvas.h * edge };
  const cells = photoLayoutCells(id, layoutPhotoCount(id, photos), { w: Math.round(drawn.w * 10), h: Math.round(drawn.h * 10) }, { gap: id === 'before-after' ? 12 : 30, margin: 0 });
  return (
    <button
      aria-disabled={disabledReason ? true : undefined}
      aria-pressed={chosen}
      className={'flex min-w-0 flex-col items-center gap-1.5 rounded-floating px-1 pb-1.5 pt-2.5 aria-disabled:opacity-45 ' + choiceCard(chosen)}
      data-dialog-choice=""
      onClick={() => { if (!disabledReason) onPick(); }}
      title={disabledReason ?? undefined}
      type="button"
    >
      <span aria-hidden="true" className="grid h-10 place-items-center">
        <svg className={chosen ? 'text-accent' : 'text-secondary'} height={drawn.h} viewBox={`0 0 ${(drawn.w * 10).toString()} ${(drawn.h * 10).toString()}`} width={drawn.w}>
          {cells.map((cell, index) => <rect fill="currentColor" fillOpacity={id === 'before-after' && index === 0 ? 0.45 : 1} height={cell.h} key={[cell.x, cell.y].join()} rx={20} width={cell.w} x={cell.x} y={cell.y} />)}
        </svg>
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

/** The canvas as it will be. Photos change places when one is dragged onto another. */
function LayoutPreview({ background, canvas, cells, line, onChoose, onDropFiles, onMove, onRemove, photos, radius }: {
  background: string | null; canvas: Size; cells: readonly RectShape[]; line: RectShape | null; photos: readonly Picture[]; radius: number;
  onChoose?: () => void; onDropFiles?: (files: File[]) => void; onMove?: (from: number, to: number) => void; onRemove?: (index: number) => void;
}) {
  const scale = Math.min(PREVIEW.w / canvas.w, PREVIEW.h / canvas.h);
  const [drag, setDrag] = useState<{ from: number; over: number | null; dx: number; dy: number; x: number; y: number } | null>(null);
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
    if (drag && drag.over !== null && drag.over !== drag.from) onMove?.(drag.from, drag.over);
    setDrag(null);
  };
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step !== 0 && onMove && photos[index + step]) {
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
          const corner = Math.min(radius, cell.w / 2, cell.h / 2) * scale;
          const box: CSSProperties = { ...placed(cell, canvas), borderRadius: corner };
          if (!photo) return (
            <button
              aria-label={COPY.emptyFrame(index + 1)}
              className="focus-ring absolute grid place-items-center bg-elevated text-muted shadow-[inset_0_0_0_1px_var(--control-edge)] transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-control-fill-hover enabled:hover:text-primary"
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
              className={'group/photo absolute ' + (held ? 'z-10' : '')}
              key={photo.key}
              style={{ ...placed(cell, canvas), ...(held ? { transform: `translate(${drag.dx.toString()}px, ${drag.dy.toString()}px)` } : {}) }}
            >
              <div
                {...(onMove ? {
                  'aria-label': COPY.photo(index + 1, photo.name), role: 'button', tabIndex: 0,
                  onKeyDown: (event: KeyboardEvent) => onKeyDown(event, index),
                  onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag({ from: index, over: null, dx: 0, dy: 0, x: event.clientX, y: event.clientY });
                  },
                  onPointerMove: (event: PointerEvent) => { if (held) setDrag({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y, over: cellAt(event) }); },
                  onPointerUp: release,
                  onPointerCancel: () => setDrag(null),
                } : {})}
                className={'h-full w-full overflow-hidden bg-white ' + (onMove ? 'focus-ring touch-none ' + (held ? 'cursor-grabbing opacity-85' : 'cursor-grab') : '')
                  + (drag && !held && drag.over === index ? ' outline outline-2 outline-accent' : '')}
                data-layout-photo={index}
                style={{ borderRadius: corner }}
              >
                {photo.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} />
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
            className={'focus-ring relative h-9 w-9 overflow-hidden rounded bg-control-fill transition-opacity duration-[var(--mo-hover)] ease-pro ' + (isIn ? '' : 'opacity-dim hover:opacity-100')}>
            {photo.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} /> : null}
            {isIn ? <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-elevated text-primary"><Check size={10} strokeWidth={3} /></span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** A picture the browser cannot show, such as a camera's own format, is named instead. */
function usePictures(first: readonly Picture[]) {
  const [pictures, setPictures] = useState(first);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const made = urls.current;
    return () => { for (const url of made) URL.revokeObjectURL(url); };
  }, []);
  const add = (files: readonly File[]) => {
    const photos = files.filter((file) => file.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp)$/iu.test(file.name));
    const next = photos.map((file): Picture => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      const picture = { file, key: url, name: file.name, url };
      const probe = new Image();
      probe.onerror = () => setPictures((now) => now.map((entry) => (entry.key === url ? { ...entry, url: null } : entry)));
      probe.src = url;
      return picture;
    });
    setPictures((now) => [...now, ...next]);
    return next.length;
  };
  return { add, pictures, setPictures };
}

interface LayoutBodyProps {
  readonly change: boolean; readonly formId: string; readonly firstRef: RefObject<HTMLButtonElement>; readonly openPhotos: OpenPhotos;
  /** Closes the dialog. */
  readonly onDone: () => void;
  /** The photos are being read; false once the dialog was closed meanwhile. */
  readonly onReading: () => () => boolean;
  readonly onSubtitle: (text: string) => void;
}

function LayoutBody({ change, firstRef, formId, onDone, onReading, onSubtitle, openPhotos }: LayoutBodyProps) {
  const actions = useCanvasActions();
  // The photo as the dialog found it; Apply looks at the live one again.
  const [found] = useState(() => {
    const { document } = useEditorStore.getState();
    const layout = change && document ? photoLayoutIn(document) : null;
    return document && layout ? { canvas: { w: document.width, h: document.height }, layout } : null;
  });
  const [canvas, setCanvas] = useState<Size>(found?.canvas ?? SIZES[0]!);
  const [picked, setPicked] = useState<PhotoLayoutId | null>(found?.layout.id ?? null);
  const [spacing, setSpacing] = useState<PhotoLayoutSpacing>(found?.layout ?? startingSpacing('two', canvas));
  const [radius, setRadius] = useState(found?.layout.radius ?? 0);
  const [background, setBackground] = useState<string | null>(found ? found.layout.background : WHITE);
  const [color, setColor] = useState(background ?? WHITE);
  const pickedColor = useRef<string | null>(null);
  const { add, pictures, setPictures } = usePictures(openPhotos.ticked);
  const fileInput = useRef<HTMLInputElement>(null);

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

  const id = picked ?? layoutForPhotos(Math.max(pictures.length, found?.layout.photos.length ?? 0));
  const least = change ? found?.layout.photos.length ?? 0 : 0;
  const rowPhotos = Math.max(pictures.length, found?.layout.id === 'row' ? found.layout.frames : 0);
  const count = layoutPhotoCount(id, rowPhotos);
  const cells = useMemo(() => photoLayoutCells(id, count, canvas, spacing), [canvas, count, id, spacing]);
  const line = photoLayoutLine(id, cells);
  const start = startingSpacing(id, canvas);
  const most = mostSpacing(canvas);
  const roundest = mostRadius(cells);
  const extra = pictures.length - count;

  useEffect(() => {
    onSubtitle([dimensionText(canvas.w, canvas.h), ...(pictures.length > 0 ? [countNoun(pictures.length, 'photo')] : [])].join(' · '));
  }, [canvas, onSubtitle, pictures.length]);

  /** A person's own spacing is kept from one layout to the next; only a comparison starts from a line of its own. */
  const pickLayout = (next: PhotoLayoutId) => {
    if ((next === 'before-after') !== (id === 'before-after')) setSpacing(startingSpacing(next, canvas));
    setPicked(next);
  };
  const pickSize = (next: Size) => {
    const by = Math.min(next.w, next.h) / Math.min(canvas.w, canvas.h);
    setSpacing({ gap: Math.round(spacing.gap * by), margin: Math.round(spacing.margin * by) });
    setRadius(Math.round(radius * by));
    setCanvas({ w: next.w, h: next.h });
  };
  const choose = () => fileInput.current?.click();
  const toggle = (photo: Picture) => setPictures((now) => (now.some(({ key }) => key === photo.key) ? now.filter(({ key }) => key !== photo.key) : [...now, photo]));
  const submit = async () => {
    const layout: PhotoLayoutRequest = { background, cells, line, radius: Math.min(radius, roundest) };
    const photoLayouts = actions?.photoLayouts;
    const picked = background ? pickedColor.current : null;
    if (change) {
      useEditorStore.getState().applyPhotoLayout(layout);
      if (picked) publishBridgedRecentColor(picked);
    } else if (photoLayouts) {
      const stillWanted = onReading();
      const photos = await photoLayouts.readPhotos(pictures.slice(0, count).flatMap(({ file, tabId }) => file ?? tabId ?? []));
      if (!stillWanted()) return;
      if (picked) publishBridgedRecentColor(picked);
      void photoLayouts.create({ width: canvas.w, height: canvas.h, layout, photos });
    }
    onDone();
  };
  const hint = extra > 0 ? COPY.tooMany(extra) : pictures.length === 0 ? COPY.drop : null;

  return (
    <form className="grid grid-cols-[minmax(0,1fr)_272px] gap-5" id={formId} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="flex min-w-0 flex-col gap-2">
        <LayoutPreview
          background={background}
          canvas={canvas}
          cells={cells}
          line={line}
          photos={pictures.slice(0, count)}
          radius={Math.min(radius, roundest)}
          {...(change ? {} : {
            onChoose: choose,
            onDropFiles: add,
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
          <div aria-label={COPY.layout} className="grid grid-cols-3 gap-2" role="group">
            {PHOTO_LAYOUTS.map((layout) => (
              <LayoutTile canvas={canvas} chosen={layout.id === id} disabledReason={layoutPhotoCount(layout.id, rowPhotos) < least ? COPY.tooFew : null}
                id={layout.id} key={layout.id} name={layout.name} onPick={() => pickLayout(layout.id)} photos={rowPhotos} />
            ))}
          </div>
        </div>
        {change ? null : (
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.size}</div>
            <div aria-label={COPY.size} className="grid grid-cols-5 gap-1.5" role="group">
              {SIZES.map((size) => {
                const chosen = size.w === canvas.w && size.h === canvas.h;
                const edge = 22 / Math.max(size.w, size.h);
                return (
                  <button aria-label={`${size.name}, ${dimensionText(size.w, size.h)}`} aria-pressed={chosen} className={'grid h-11 place-items-center rounded-floating ' + choiceCard(chosen)}
                    data-dialog-choice="" key={size.name} onClick={() => pickSize(size)} title={`${size.name} · ${dimensionText(size.w, size.h)}`} type="button">
                    <span aria-hidden="true" className={'block rounded-[2px] border-[1.5px] ' + (chosen ? 'border-accent bg-accent-surface-strong' : 'border-control bg-button-fill')}
                      style={{ width: size.w * edge, height: size.h * edge }} />
                  </button>
                );
              })}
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
              onValueChange={(value) => {
                if (value === 'none') pickedColor.current = null;
                setBackground(value === 'none' ? null : color);
              }}
              value={background ? 'color' : 'none'}
            />
            {background ? <ColorSwatch hideLabel label={COPY.background} onChange={(next) => { setColor(next); setBackground(next); }} onClose={(next) => { pickedColor.current = next; }} value={color} /> : null}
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
  const isReading = readingVisit === visit;
  const live = useRef({ open, visit });
  live.current = { open, visit };
  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">Cancel</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} ref={submitRef} type="submit" {...busyRefusal(isReading)}>
            {change ? COPY.apply : <SteadyLabel busy={isReading} rest={COPY.create} working={COPY.creating} />}
          </button>
        </>
      )}
      icon={LayoutGrid}
      initialFocusRef={change ? undefined : (openPhotos.ticked.length > 0 ? submitRef : firstRef) as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={change ? COPY.changeTitle : COPY.newTitle}
      tone="tool"
    >
      <LayoutBody change={change} firstRef={firstRef} formId={formId} key={visit} onDone={() => onOpenChange(false)} onSubtitle={setSubtitle} openPhotos={openPhotos}
        onReading={() => { setReadingVisit(visit); return () => live.current.open && live.current.visit === visit; }} />
    </Dialog>
  );
}
