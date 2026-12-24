import { useEffect, useState } from 'react';

import { FIRST_RUN_COPY } from './firstRunCopy';
import { Spot } from '@/ui/primitives/Spot';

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

/**
 * Whole-window drop target for the Hub. It only shows what a drop will do: the window's own drop handler
 * (`useWindowFileDrop` in the canvas) still routes the files, so this never prevents or consumes an event.
 * A project card that takes the drag itself prevents the dragover first, and the overlay steps aside.
 */
export function HubDropOverlay({ enabled }: { enabled: boolean }) {
  // The held photo count while files are over the window (0 when unknown), else null. A number, so a steady dragover re-renders nothing.
  const [held, setHeld] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) {
      setHeld(null);
      return;
    }
    let depth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const reset = () => { depth = 0; setHeld(null); };
    const show = (event: DragEvent) => setHeld(event.defaultPrevented ? null : heldPhotoCount(event));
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
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', key);
    };
  }, [enabled]);
  if (held === null) return null;
  return (
    // The page goes, not a box over it: the window itself is the target, and one line says what the drop will do.
    <div className="pointer-events-none fixed inset-0 z-dialog grid place-items-center bg-[color-mix(in_srgb,var(--bg-app)_94%,transparent)] p-6 motion-safe:animate-fade-in"
      data-hub-drop-overlay="true" role="status">
      <div className="absolute inset-3 rounded-panel border-2 border-accent" aria-hidden="true" />
      <div className="relative flex max-w-[480px] animate-slide-up-fade flex-col items-center text-center">
        <Spot className="text-primary" name={held === 1 ? 'photoDrop' : 'photoSet'} size={120} />
        <p className="mt-5 text-[20px] font-semibold leading-tight text-primary">{held > 0 ? FIRST_RUN_COPY.dropCounted(held) : FIRST_RUN_COPY.dropHere}</p>
        {held > 0 ? null : <p className="mt-1.5 text-[13px] text-secondary [text-wrap:balance]">{FIRST_RUN_COPY.dropDetail}</p>}
      </div>
    </div>
  );
}
