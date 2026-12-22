import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_OVERLAY_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from './dialogLayout';
import { IconButton } from './IconButton';
import { SkeletonSheen } from './SkeletonSheen';
import { WAITING_COPY as COPY } from './waitingCopy';

/**
 * Every wait goes through the same three stages: nothing at all (most waits end here), a skeleton in the shape of what will arrive, then a
 * sentence saying what is happening. `WAIT_QUIET_MS` is also the delay of `.wait-quiet` in `src/theme/energy.css`.
 */
export const WAIT_QUIET_MS = 300;
export const WAIT_LONG_MS = 8000;
export type WaitStage = 'quiet' | 'shown' | 'long';

/** Dialog-shaped waits on screen now. A wait that takes over from one of them continues it instead of blinking out. */
let visibleDialogWaits = 0;

/** The stage of a wait that began when this component mounted. */
export function useWaitStage(initial: () => WaitStage = () => 'quiet'): WaitStage {
  const [stage, setStage] = useState<WaitStage>(initial);
  useEffect(() => {
    const shown = window.setTimeout(() => setStage((current) => (current === 'quiet' ? 'shown' : current)), WAIT_QUIET_MS);
    const long = window.setTimeout(() => setStage('long'), WAIT_LONG_MS);
    return () => { window.clearTimeout(shown); window.clearTimeout(long); };
  }, []);
  return stage;
}

/** One placeholder. Size it with `className` to match what replaces it. */
export function WaitBlock({ className, index = 0 }: Readonly<{ className: string; index?: number }>) {
  return <span aria-hidden="true" className={`relative block overflow-hidden rounded bg-control-track ${className}`} data-wait-block="true">
    <SkeletonSheen index={index} />
  </span>;
}

const LONG_LINE_CLASS = 'text-[12px] leading-5 text-secondary';

/**
 * A wait's one live region: `status` for assistive technology from the start, `long` in view once the wait runs long.
 * Omit `status` where another region already announces the work. Never put it inside `aria-busy`: that mutes it.
 */
export function WaitLine({ status = '', long, className = '' }: Readonly<{ status?: string; long: string; className?: string }>) {
  const isLong = useWaitStage() === 'long';
  return <p className={isLong ? `${LONG_LINE_CLASS} ${className}` : 'sr-only'} data-wait-long={isLong ? 'true' : undefined} role="status">
    {isLong ? long : status}
  </p>;
}

/**
 * The rows of a panel, section or form that is still loading. `status` replaces the default "Loading <name>…"; `local` marks
 * data read from this device, where a slow connection is not the reason for a long wait.
 */
export function WaitRows({ name, status = COPY.loading(name), rows = 3, className = 'p-3', rowClassName = 'h-7', local = false }: Readonly<{
  name: string; status?: string; rows?: number; className?: string; rowClassName?: string; local?: boolean;
}>) {
  return <div className={className} data-wait-rows="true">
    <div className="wait-quiet space-y-2">
      {Array.from({ length: rows }, (_, index) => <WaitBlock className={rowClassName} index={index} key={index} />)}
    </div>
    <WaitLine className="mt-2" long={local ? COPY.longRead(name) : COPY.longLoad(name)} status={status} />
  </div>;
}

/** What a lazy dialog will look like, stated where it is declared so nothing jumps when it arrives. */
export interface DialogWaitShape {
  /** The dialog's own width class; the 420 px default needs none. */
  readonly widthClass?: string;
  /** The whole surface class, for a dialog that does not use the shared centred surface. */
  readonly frameClass?: string;
  readonly rows?: number;
  /** The title the dialog opens with, when it differs from the surface's name; null when only the dialog knows it. */
  readonly title?: string | null;
}

/** Long enough for an entrance animation held at 1 ms to have ended before its real duration comes back. */
const HANDOFF_MS = 400;
let handoffTimer: number | undefined;

/** The dialog that replaces a visible wait is already on screen as far as the person can tell, so it must not enter again. */
function holdDialogEntrance(): void {
  const root = document.documentElement;
  root.dataset.waitHandoff = 'true';
  window.clearTimeout(handoffTimer);
  handoffTimer = window.setTimeout(() => { delete root.dataset.waitHandoff; }, HANDOFF_MS);
}

/**
 * A lazy dialog's place while its code loads. Not a real dialog on purpose: focus stays on the opener, so the dialog
 * that arrives records the right control to return it to. Escape, the backdrop and the close button all cancel, and
 * `data-gimpshop-focus-layer` keeps editor shortcuts off meanwhile. After cancel it stays gone until it is mounted again.
 */
export function DialogWait({ name, shape = {}, onClose }: Readonly<{ name: string; shape?: DialogWaitShape; onClose?: () => void }>) {
  const stage = useWaitStage(() => (visibleDialogWaits > 0 ? 'shown' : 'quiet'));
  const [dismissed, setDismissed] = useState(false);
  const visible = stage !== 'quiet' && !dismissed;
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const close = () => { setDismissed(true); closeRef.current?.(); };
  const cancellable = onClose !== undefined;

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !closeRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
      closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [visible]);

  // A layout effect: its cleanup runs in the commit that mounts the arriving dialog, before that dialog's first frame.
  useLayoutEffect(() => {
    if (!visible) return;
    visibleDialogWaits += 1;
    return () => { visibleDialogWaits -= 1; holdDialogEntrance(); };
  }, [visible]);

  if (!visible) return null;
  const title = shape.title === undefined ? name : shape.title;
  return createPortal(<>
    <div aria-hidden="true" className={`${DIALOG_OVERLAY_CLASS} pointer-events-auto`} data-state="open" onClick={cancellable ? close : undefined} />
    <div className={`${shape.frameClass ?? dialogSurfaceClass({ widthClass: shape.widthClass })} pointer-events-auto`}
      data-dialog-wait={name} data-gimpshop-focus-layer="true" data-state="open">
      <div className={DIALOG_HEADER_CLASS}>
        {title === null ? <WaitBlock className="h-4 w-40" /> : <span aria-hidden="true" className={DIALOG_TITLE_CLASS}>{title}</span>}
        {cancellable ? <IconButton className="md:h-7 md:w-7" label={COPY.cancelOpening(name)} onClick={close} size="lg">
          <X aria-hidden="true" className="h-4 w-4" />
        </IconButton> : null}
      </div>
      <div className={`${DIALOG_BODY_CLASS} space-y-3`}>
        {Array.from({ length: shape.rows ?? 3 }, (_, index) => <WaitBlock className="h-8" index={index} key={index} />)}
        <p className={stage === 'long' ? LONG_LINE_CLASS : 'sr-only'} data-wait-long={stage === 'long' ? 'true' : undefined} role="status">
          {stage === 'long' ? `${COPY.longLoad(name)}${cancellable ? ` ${COPY.escCancels}` : ''}` : COPY.loading(name)}
        </p>
      </div>
    </div>
  </>, document.body);
}
