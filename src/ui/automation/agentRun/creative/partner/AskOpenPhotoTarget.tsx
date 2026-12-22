import { useEffect, useState, type CSSProperties } from 'react';
import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_OPEN_PHOTO_COPY } from './askOpenPhotoCopy';
import { MOTION_MS } from '@/ui/primitives/motion';

/** Motion tokens this file uses, in ms; `sparkDelay` is when the spark follows the drawn frame. */
const MO = { swap: MOTION_MS.swap, arrive: MOTION_MS.arrive, stagger: MOTION_MS.stagger, sparkDelay: 200 } as const;
const EASE_OUT = 'var(--ease-out)';

/**
 * A drag that leaves the window, or whose target is removed mid-drag, can end without a matching
 * `dragleave`. Browsers repeat `dragover` at least every 550 ms while a drag is over the page, so
 * this long without any drag event means the file is no longer over the window.
 */
const DRAG_QUIET_MS = 1200;

const FRAME_OPEN = 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8';
const HORIZON = 'M2.25 11L5.5 7.75L8.25 10.25L10 8.75L13.75 10.75';
const CORNER_SPARK = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';

const GLYPH_PX = 32;
const GLYPH_STROKE_PX = 2;

function prefersReducedMotionNow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** A drag of files, and of an image where the browser lists the dragged items: a drop the window would not open never lights. */
function carriesFiles(event: Event): boolean {
  const transfer = (event as DragEvent).dataTransfer;
  if (!transfer?.types || !Array.from(transfer.types).includes('Files')) return false;
  const items = Array.from(transfer.items ?? []);
  return items.length === 0 || items.some(item => item.kind === 'file' && item.type.startsWith('image/'));
}

/**
 * True while a drag carrying files is over the window. It only watches: it never calls
 * `preventDefault`, never reads the files and never stops an event, so the window's own drop
 * handler still decides what a drop does.
 */
function useFileDragOverWindow(): boolean {
  const [over, setOver] = useState(false);

  useEffect(() => {
    let depth = 0;
    let quiet: number | undefined;
    const rest = () => {
      depth = 0;
      window.clearTimeout(quiet);
      quiet = undefined;
      setOver(false);
    };
    const alive = () => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(rest, DRAG_QUIET_MS);
      setOver(true);
    };
    const enter = (event: Event) => {
      if (!carriesFiles(event)) return;
      depth += 1;
      alive();
    };
    const move = (event: Event) => {
      if (!carriesFiles(event)) return;
      // A drag already over the window when this mounts never sent it a `dragenter`.
      depth = Math.max(depth, 1);
      alive();
    };
    const leave = () => {
      if (depth === 0) return;
      depth -= 1;
      if (depth === 0) rest();
    };
    // Capture, so a handler below that stops propagation cannot leave the target lit or unlit.
    const options = { capture: true, passive: true } as const;
    window.addEventListener('dragenter', enter, options);
    window.addEventListener('dragover', move, options);
    window.addEventListener('dragleave', leave, options);
    window.addEventListener('drop', rest, options);
    return () => {
      window.clearTimeout(quiet);
      window.removeEventListener('dragenter', enter, options);
      window.removeEventListener('dragover', move, options);
      window.removeEventListener('dragleave', leave, options);
      window.removeEventListener('drop', rest, options);
    };
  }, []);

  return over;
}

/**
 * The open photo frame with the Ask spark in its missing corner. `still` mounts the final geometry
 * with no draw or fade; otherwise the frame and horizon draw once and the spark follows.
 */
function OpenPhotoGlyph({ still, lifted }: { still: boolean; lifted: boolean }) {
  const [arrived, setArrived] = useState(still);

  useEffect(() => {
    if (still) return undefined;
    // Two frames: the undrawn state must be painted once before the transition has a start to run from.
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setArrived(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [still]);

  const draw = (step: number): { pathLength?: number; style?: CSSProperties } => still ? {} : {
    pathLength: 1,
    style: {
      strokeDasharray: 1,
      strokeDashoffset: arrived ? 0 : 1,
      transition: `stroke-dashoffset ${MO.arrive}ms ${EASE_OUT} ${step * MO.stagger}ms`,
    },
  };
  const sparkStyle: CSSProperties | undefined = still ? undefined : {
    opacity: arrived ? 1 : 0,
    transform: arrived ? 'scale(1)' : 'scale(0.4)',
    transformBox: 'fill-box',
    transformOrigin: 'center',
    transition: `opacity ${MO.swap}ms ${EASE_OUT} ${MO.sparkDelay}ms, transform ${MO.swap}ms ${EASE_OUT} ${MO.sparkDelay}ms`,
  };

  return (
    <svg data-ask-glyph="photoSpark" data-lifted={lifted ? 'true' : undefined} viewBox="0 0 16 16" width={GLYPH_PX} height={GLYPH_PX}
      fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE_PX * 16 / GLYPH_PX} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" className="shrink-0 text-secondary"
      style={{ transform: lifted ? 'translateY(-2px)' : 'translateY(0)', transition: still ? undefined : `transform ${MO.swap}ms ${EASE_OUT}` }}>
      <path d={FRAME_OPEN} {...draw(0)} />
      <path d={HORIZON} {...draw(1)} />
      <path data-ask-spark="true" d={CORNER_SPARK} fill="var(--ask)" stroke="none" style={sparkStyle} />
    </svg>
  );
}

export type AskOpenPhotoTargetProps = Readonly<{
  onOpenPhoto?: (() => void) | undefined;
  onCreateDocument?: (() => void) | undefined;
  onTrySample?: (() => void) | undefined;
  /** Words are already typed in the box; the target says they wait for a photo. */
  waitingWords: boolean;
}>;

/**
 * Ask's no-photo state: a drawn invite and the buttons that open a photo. It lights while a file is
 * dragged over the window but takes no part in the drop; the window's drop handler owns importing.
 */
export function AskOpenPhotoTarget({ onOpenPhoto, onCreateDocument, onTrySample, waitingWords }: AskOpenPhotoTargetProps) {
  // Read once at mount as well: the hook answers after the first paint, which would start a draw it then has to cancel.
  const [reducedAtMount] = useState(prefersReducedMotionNow);
  const reduced = usePrefersReducedMotion() || reducedAtMount;
  const ready = useFileDragOverWindow();

  return (
    <div data-ask-photo-target="true" data-drop-ready={ready ? 'true' : undefined}
      className={`mt-3 grid justify-items-center gap-2 rounded border border-dashed px-3 py-4 text-center ${ready ? 'border-ask' : 'border-control'}`}
      style={{
        backgroundColor: ready ? 'color-mix(in srgb, var(--ask) 8%, transparent)' : 'transparent',
        transition: reduced ? undefined : `border-color ${MO.swap}ms ${EASE_OUT}, background-color ${MO.swap}ms ${EASE_OUT}`,
      }}>
      <OpenPhotoGlyph still={reduced} lifted={ready && !reduced} />
      <p data-ask-photo-line="true" className={`text-[12px] leading-5 ${ready ? 'font-medium text-primary' : 'text-secondary'}`}>
        {ready ? ASK_OPEN_PHOTO_COPY.dropNow : ASK_OPEN_PHOTO_COPY.invite}
      </p>
      {/* The primary has its own row and the two others sit side by side under it: three in one wrapping row left the last alone on a second line. */}
      <div data-ask-photo-actions="true" className="grid justify-items-center gap-2">
        {onOpenPhoto ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={onOpenPhoto}>{ASK_COPY.openPhoto}</button> : null}
        {onCreateDocument || onTrySample ? <div className="flex flex-wrap justify-center gap-2">
          {onCreateDocument ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onCreateDocument}>{ASK_COPY.createDocument}</button> : null}
          {onTrySample ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onTrySample}>{ASK_COPY.trySample}</button> : null}
        </div> : null}
      </div>
      {waitingWords ? <p data-ask-words-waiting="true" className="text-[12px] leading-5 text-secondary">{ASK_OPEN_PHOTO_COPY.wordsWaiting}</p> : null}
    </div>
  );
}
