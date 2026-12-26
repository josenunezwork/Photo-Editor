import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import { playMotion } from '@/ui/primitives/motion';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { useScrollRestPointer } from '@/ui/primitives/useScrollRestPointer';
import { AskLooksStrip, type AskLooksStripHandle } from './AskLooksStrip';
import { ASK_LIFT_CLASS } from './askConversationStyle';
import { askJobList, askJobLooks, type AskJobRow } from './askJobRows';
import { ASK_JOB_LIST_COPY, ASK_JOB_SET_STRIP_PHOTOS } from './askJobListCopy';
import type { AskStarterThumbnailsView } from './askPresentationTypes';
import type { AskStarterFit } from './askStarterFit';

/** The composer drives the list through this: Down Arrow in the box calls `focusFirst`. */
export type AskJobListHandle = Readonly<{ focusFirst: () => boolean }>;

const ROW = 'button[data-ask-job-row]';

/** `alone`: the strip's only photo, drawn as the 44 px square a single-photo row has instead of a 20 px slice. */
function SetPhotoTile({ value, alone, index }: Readonly<{ value: string; alone: boolean; index: number }>) {
  const isRef = isLibraryThumbnailReference(value);
  const resolved = useLibraryThumbnailSource(isRef ? value : null);
  const src = isRef ? resolved : value;
  const size = alone ? 'h-11 w-11' : 'h-11 w-5';
  return src
    ? <img src={src} alt="" decoding="async" draggable={false} className={`${size} object-cover`} />
    : <span className={`relative block overflow-hidden ${size} bg-button-fill`}><SkeletonSheen index={index} /></span>;
}

function JobThumbnail({ index, row, thumbnails, setPhotos }: Readonly<{ index: number; row: AskJobRow;
  thumbnails: Pick<AskStarterThumbnailsView, 'plainUrl' | 'looks'> | null; setPhotos: readonly string[] | null }>) {
  const plainUrl = thumbnails?.plainUrl ?? null;
  const lookUrl = row.thumb ? thumbnails?.looks[row.thumb] ?? null : null;
  if (setPhotos) {
    const shown = setPhotos.slice(0, ASK_JOB_SET_STRIP_PHOTOS);
    return <span aria-hidden="true" data-ask-job-thumb="set" className={`${ASK_LIFT_CLASS} flex h-11 shrink-0 gap-px overflow-hidden rounded bg-button-fill${shown.length === 0 ? ' w-11' : ''}`}>
      {shown.map((url, tileIndex) => <SetPhotoTile key={`${tileIndex}-${url}`} value={url} alone={shown.length === 1} index={tileIndex} />)}
    </span>;
  }
  if (row.hero) {
    // The photo as it is on the left, this job on the right: one picture cut down the middle, so the row explains itself.
    return <span aria-hidden="true" data-ask-job-thumb="split" data-ask-job-split={lookUrl ? 'ready' : 'pending'}
      className={`${ASK_LIFT_CLASS} relative block h-24 w-36 shrink-0 overflow-hidden rounded [@media(max-height:820px)]:size-11 ${plainUrl || lookUrl ? 'bg-canvas' : 'bg-button-fill'}`}>
      {!plainUrl && !lookUrl ? <SkeletonSheen index={index} /> : null}
      {plainUrl ? <img src={plainUrl} alt="" decoding="async" draggable={false} data-ask-job-before="true" className="absolute inset-0 size-full object-cover" /> : null}
      {lookUrl ? <img src={lookUrl} alt="" decoding="async" draggable={false} data-ask-job-after="true" className="absolute inset-0 size-full object-cover [clip-path:inset(0_0_0_50%)] animate-fade-in motion-reduce:animate-none" /> : null}
      {lookUrl ? <span className="absolute inset-y-0 left-1/2 w-px bg-panel animate-fade-in motion-reduce:animate-none" /> : null}
    </span>;
  }
  return <span aria-hidden="true" data-ask-job-thumb={lookUrl ? 'look' : 'plain'} className={`${ASK_LIFT_CLASS} relative block size-11 shrink-0 overflow-hidden rounded ${lookUrl || plainUrl ? 'bg-canvas' : 'bg-button-fill'}`}>
    {/* The job's own picture fades in over the plain photo, so a row fills in rather than blinking.
        A PNG is a see-through result, and the plain photo would show in its holes, so it stands alone. */}
    {!plainUrl && !lookUrl ? <SkeletonSheen index={index} /> : null}
    {lookUrl ? <img src={lookUrl} alt="" decoding="async" draggable={false} className="relative z-[1] size-full object-cover animate-fade-in motion-reduce:animate-none" /> : null}
    {plainUrl && !lookUrl?.startsWith('data:image/png') ? <img src={plainUrl} alt="" decoding="async" draggable={false} className="absolute inset-0 size-full object-cover" /> : null}
  </span>;
}

/**
 * The photo is read a moment after its list shows. The order the list opened with holds until it closes, and the order
 * chosen once the photo was read holds for as long as it is open: an edit must not move the rows a person has learned.
 * A later reading may only drop a job that would do nothing here, and not even that under the pointer or focus.
 */
function nextShownFit(shown: AskStarterFit | null, fit: AskStarterFit | null, open: boolean, held: boolean): AskStarterFit | null {
  const samePhoto = shown !== null && shown.photoId === fit?.photoId;
  if (!samePhoto && (!open || shown !== null) || !open && !shown?.read) return fit;
  if (held || shown === null || fit === null) return held ? shown : fit;
  return shown.hide.join() === fit.hide.join() ? shown : { ...shown, hide: fit.hide };
}

/**
 * The one list that answers "what can I ask?": at most six jobs, each drawn on the person's own photo, the first a
 * before/after of it. The same list filters as words are typed; when nothing fits it is gone and Enter sends the words.
 * It never sends anything itself: `onPick` hands the chosen row to the host, which reads `row.action`.
 */
export function AskJobList({ text, open, onPick, onPreview, onClose, onExitUp, onLooksOpenChange, handleRef, area = false, engine, jobs = 'photo',
  measuredEnhance = null, recent, thumbnails = null, setPhotos, setSize, fit = null }: Readonly<{
  text: string;
  open: boolean;
  onPick: (job: AskJobRow) => void;
  /** A row that can show its draft on the photo is hovered or focused; `null` when that ends. */
  onPreview?: (job: AskJobRow | null) => void;
  onClose: () => void;
  /** Up Arrow on the first row: the composer takes focus back. */
  onExitUp?: () => void;
  /** The filmstrip opened or closed, so the host renders the other looks only when they can be seen. */
  onLooksOpenChange?: (open: boolean) => void;
  handleRef?: Ref<AskJobListHandle>;
  area?: boolean;
  engine: 'on' | 'off';
  jobs?: 'photo' | 'set';
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  recent?: Iterable<string>;
  thumbnails?: Pick<AskStarterThumbnailsView, 'plainUrl' | 'looks'> | null;
  /** `jobs="set"`: the set's first photos, drawn as each row's thumbnail strip. */
  setPhotos?: readonly string[];
  /** `jobs="set"`: how many photos the set holds (the strip shows at most three). */
  setSize?: number;
  /** What suits the open photo; `null` while nothing is known shows the catalogue's own order. */
  fit?: AskStarterFit | null;
}>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<AskLooksStripHandle | null>(null);
  const stripId = useId();
  const [looksWanted, setLooksWanted] = useState(false);
  // A list that opens under a resting pointer gets an enter but no move: only a move previews, once for each visit.
  const movedOn = useRef<string | null>(null);
  const hasPointerMoved = useScrollRestPointer(open, () => {
    if (movedOn.current !== null) {
      movedOn.current = null;
      onPreview?.(null);
    }
  }, listRef);
  const [pointerOn, setPointerOn] = useState(false);
  const [focusOn, setFocusOn] = useState(false);
  const [shownFit, setShownFit] = useState(fit);
  const nextFit = nextShownFit(shownFit, fit, open, pointerOn || focusOn);
  if (nextFit !== shownFit) setShownFit(nextFit);
  const rows = open ? askJobList({ text, area, engine, jobs, measuredEnhance, recent, looks: thumbnails?.looks, setSize, fit: shownFit }) : null;
  const looksRow = rows?.find(row => row.action === 'open-looks') ?? null;
  const looksOpen = looksWanted && looksRow !== null;
  const focusStrip = useRef(false);
  useEffect(() => {
    onLooksOpenChange?.(looksOpen);
    if (looksOpen && focusStrip.current) stripRef.current?.focusFirst();
    focusStrip.current = false;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reports the change of state, not a new callback identity
  }, [looksOpen]);
  // A list that closed forgets the open filmstrip, so it reopens as the six rows.
  // Unmounted rows report no leave or blur either.
  useEffect(() => { if (!open) { setLooksWanted(false); setPointerOn(false); setFocusOn(false); } }, [open]);

  const rowButtons = () => [...listRef.current?.querySelectorAll<HTMLButtonElement>(ROW) ?? []];
  useImperativeHandle(handleRef, () => ({
    focusFirst: () => {
      const first = rowButtons()[0];
      first?.focus({ preventScroll: true });
      return first !== undefined;
    },
  }));
  // The rows rise in one after another when the list opens; filtering it by typing moves nothing.
  const listed = rows !== null;
  const arrived = useRef(false);
  useLayoutEffect(() => {
    if (!open) { arrived.current = false; return; }
    if (!listed || arrived.current) return;
    arrived.current = true;
    rowButtons().forEach((button, index) => { playMotion(button, 'reveal', { index }); });
  }, [open, listed]);
  if (!rows) return null;

  const pick = (row: AskJobRow, fromKeyboard: boolean) => {
    onPreview?.(null);
    if (row.action === 'open-looks') {
      focusStrip.current = fromKeyboard && !looksOpen;
      setLooksWanted(!looksOpen);
      return;
    }
    onPick(row);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = rowButtons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onPreview?.(null); onClose(); return; }
    if (at < 0) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); buttons[Math.min(buttons.length - 1, at + 1)]?.focus({ preventScroll: true }); return; }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (at === 0) onExitUp?.(); else buttons[at - 1]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Home') { event.preventDefault(); buttons[0]?.focus({ preventScroll: true }); return; }
    if (event.key === 'End') { event.preventDefault(); buttons.at(-1)?.focus({ preventScroll: true }); return; }
    const row = rows[at];
    // Enter is handled here (and its click suppressed) so one press picks exactly once.
    if (event.key === 'Enter' && row) { event.preventDefault(); pick(row, true); }
  };
  const strip = jobs === 'set' ? setPhotos ?? [] : null;
  return <div ref={listRef} role="group" aria-label={ASK_JOB_LIST_COPY.listLabel} data-ask-job-list={jobs} onKeyDown={onKeyDown}
    onPointerEnter={() => setPointerOn(true)} onPointerLeave={() => setPointerOn(false)}
    onFocus={() => setFocusOn(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusOn(false); }} className="grid gap-0.5">
    {rows.map((row, index) => {
      const isLooks = row.action === 'open-looks';
      return <div key={row.id} className="grid gap-1">
        <button type="button" data-ask-job-row={row.id} data-ask-job-action={row.action} data-ask-job-hero={row.hero ? 'true' : undefined}
          aria-expanded={isLooks ? looksOpen : undefined} aria-controls={isLooks && looksOpen ? stripId : undefined}
          title={row.paid ? ASK_JOB_LIST_COPY.usesPaid : undefined}
          className={`focus-ring ask-focus-ring group flex w-full min-w-0 items-center gap-2 rounded px-2 text-left mo-press [--mo-press-scale:0.985] motion-reduce:[--mo-press-scale:1] hover:bg-button-fill ${row.hero ? 'h-[104px] [@media(max-height:820px)]:h-[52px]' : 'h-[52px]'}`}
          onFocus={() => { if (row.previews) onPreview?.(row); }}
          onBlur={() => onPreview?.(null)}
          onPointerMove={event => {
            if (event.pointerType === 'touch' || event.buttons !== 0 || !row.previews || movedOn.current === row.id) return;
            if (!hasPointerMoved(event.clientX, event.clientY)) return;
            movedOn.current = row.id;
            onPreview?.(row);
          }}
          onPointerLeave={() => { movedOn.current = null; onPreview?.(null); }}
          onClick={() => pick(row, false)}>
          <JobThumbnail index={index} row={row} thumbnails={thumbnails} setPhotos={strip} />
          <span className={`min-w-0 flex-1 truncate text-primary ${row.hero ? 'text-[15px] font-medium leading-5 [@media(max-height:820px)]:text-[13px]' : 'text-[13px] leading-5'}`}>{row.name}</span>
          {row.tag ? <span data-ask-job-tag="paid" data-ask-starter-paid="true" className="shrink-0 rounded-full bg-button-fill px-2 text-[11px] leading-4 text-primary">{row.tag}</span> : null}
          {isLooks ? <ChevronRight aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth
            className={`shrink-0 text-secondary transition-transform duration-150 ease-pro motion-reduce:transition-none ${looksOpen ? 'rotate-90' : 'group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5 motion-reduce:transform-none'}`} /> : null}
        </button>
        {isLooks && looksOpen ? <div id={stripId}>
          <AskLooksStrip handleRef={stripRef} looks={askJobLooks({ area, engine, measuredEnhance, looks: thumbnails?.looks })} thumbnails={thumbnails}
            onPick={onPick} onPreview={onPreview}
            onClose={() => { setLooksWanted(false); listRef.current?.querySelector<HTMLButtonElement>(`${ROW}[data-ask-job-action="open-looks"]`)?.focus({ preventScroll: true }); }} />
        </div> : null}
      </div>;
    })}
  </div>;
}
