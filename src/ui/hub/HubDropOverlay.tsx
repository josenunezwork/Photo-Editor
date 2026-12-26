import { useEffect, useRef, useState } from 'react';

import { openConvertPhotos, readDroppedPhotos } from '@/ui/dialogs/convertPhotosState';
import { ConvertPhotos } from '@/ui/icons/glyphs/file';
import { MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { StartMoon } from './StartMoon';

/** Flat photos by type. Layered files and SVG are left out: the hub does not make a project from them. */
const PHOTO_TYPE = /^image\/(?!.*(?:photoshop|psd|openraster|svg))/iu;

/**
 * How many photos the drag holds, or 0 when it cannot be told before the drop: a folder and some
 * formats show no type, and some browsers hide the items until then.
 */
function heldPhotoCount(event: DragEvent): number {
  const items = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file');
  return items.every((item) => PHOTO_TYPE.test(item.type)) ? items.length : 0;
}

/** The files over the window: how many photos (0 when unknown), whether over the area that converts them, and whether just let go. */
interface HeldFiles { readonly count: number; readonly converting: boolean; readonly letGo: boolean }

/**
 * Whole-window drop target for the Hub. It only shows what a drop will do: the window's own drop handler
 * (`useWindowFileDrop` in the canvas) still routes the files. Only a drop on the area that converts them is
 * taken here. Leave that area out (`converts`) where cards take a drag themselves, for it would cover some.
 * A project card that takes the drag itself prevents the dragover first, and the overlay steps aside.
 * After a drop it stays for the moment in which the door grows and the page comes back; it takes no pointer.
 */
export function HubDropOverlay({ enabled, converts }: { enabled: boolean; converts: boolean }) {
  const [held, setHeld] = useState<HeldFiles | null>(null);
  const convertArea = useRef<HTMLDivElement>(null);
  const letGo = held?.letGo ?? false;
  useEffect(() => {
    if (!letGo) return undefined;
    const timer = window.setTimeout(() => { setHeld(null); }, motionStill() ? 0 : MOTION_MS.enter);
    return () => { window.clearTimeout(timer); };
  }, [letGo]);
  useEffect(() => {
    if (!enabled) {
      // A dropped photo starts opening at once, which must not cut the moment after the drop short.
      setHeld((was) => (was?.letGo ? was : null));
      return;
    }
    let depth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const reset = () => { depth = 0; setHeld(null); };
    const isConverting = (event: DragEvent) => event.target instanceof Node && Boolean(convertArea.current?.contains(event.target));
    const drop = (event: DragEvent) => {
      if (event.dataTransfer && isConverting(event)) {
        // Prevented before the window's own handler runs, which would open the files.
        event.preventDefault();
        reset();
        openConvertPhotos(readDroppedPhotos(event.dataTransfer));
        return;
      }
      depth = 0;
      setHeld((was) => was && { ...was, letGo: true });
    };
    const show = (event: DragEvent) => {
      const count = event.defaultPrevented ? null : heldPhotoCount(event);
      const converting = isConverting(event);
      // The same object while nothing changed, so a steady dragover re-renders nothing.
      setHeld((was) => (count === null ? null
        : was?.count === count && was.converting === converting && !was.letGo ? was : { count, converting, letGo: false }));
    };
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      show(event);
    };
    const over = (event: DragEvent) => {
      if (hasFiles(event)) show(event);
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setHeld(null);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') reset(); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop, true);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', key);
    };
  }, [enabled]);
  if (held === null) return null;
  const { count, converting } = held;
  return (
    // The page goes, not a box over it: the window itself is the target, and one line says what the drop will do.
    <div className={`pointer-events-none fixed inset-0 z-dialog grid place-items-center bg-app p-6 ${letGo ? 'animate-fade-out' : 'motion-safe:animate-fade-in'}`}
      data-hub-drop-overlay="true" role="status" style={letGo ? { animationDelay: 'var(--mo-exit)', animationFillMode: 'forwards' } : undefined}>
      <div className={`absolute inset-3 rounded-panel border-2 ${converting ? 'border-hairline' : 'border-accent'}`} aria-hidden="true" />
      <div className="relative flex max-w-[480px] animate-slide-up-fade flex-col items-center text-center">
        <StartMoon files={letGo ? 'letGo' : 'held'} size={116} />
        <p className="mt-5 text-[20px] font-semibold leading-tight text-primary">{count > 0 ? FIRST_RUN_COPY.dropCounted(count) : FIRST_RUN_COPY.dropHere}</p>
        {count > 0 ? null : <p className="mt-1.5 text-[13px] text-secondary [text-wrap:balance]">{FIRST_RUN_COPY.dropDetail}</p>}
      </div>
      {/* One photo has one thing to do here: open. */}
      {converts && count !== 1 ? (
        <div className={`absolute inset-x-6 bottom-6 flex h-24 animate-slide-up-fade items-center justify-center gap-2.5 rounded-panel text-[15px] font-medium text-primary ${letGo ? '' : 'pointer-events-auto'} ${converting ? 'border-2 border-accent bg-accent-surface' : 'border border-dashed border-control'}`}
          data-hub-drop-convert="true" ref={convertArea}>
          <ConvertPhotos className="pointer-events-none h-5 w-5 text-secondary" />
          {FIRST_RUN_COPY.dropConvert}
        </div>
      ) : null}
    </div>
  );
}
