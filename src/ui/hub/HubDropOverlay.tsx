import { useEffect, useState } from 'react';

import { FIRST_RUN_COPY } from './firstRunCopy';
import { Spot } from '@/ui/primitives/Spot';

/**
 * Whole-window drop target for the Hub. It only shows what a drop will do: the window's own drop handler
 * (`useWindowFileDrop` in the canvas) still routes the files, so this never prevents or consumes an event.
 * A project card that takes the drag itself prevents the dragover first, and the overlay steps aside.
 */
export function HubDropOverlay({ enabled }: { enabled: boolean }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }
    let depth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const reset = () => { depth = 0; setActive(false); };
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setActive(!event.defaultPrevented);
    };
    const over = (event: DragEvent) => {
      if (hasFiles(event)) setActive(!event.defaultPrevented);
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setActive(false);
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
  if (!active) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-[color-mix(in_srgb,var(--bg-app)_70%,transparent)] p-6 motion-safe:animate-fade-in"
      data-hub-drop-overlay="true" role="status">
      <div className="pointer-events-none absolute inset-3 rounded-panel border-2 border-dashed border-accent" aria-hidden="true" />
      <div className="flex max-w-[420px] flex-col items-center rounded-panel bg-panel-raised px-8 py-6 text-center shadow-floating">
        <Spot className="text-accent" name="photoSet" size={120} />
        <p className="mt-4 text-[15px] font-semibold text-primary">{FIRST_RUN_COPY.dropTitle}</p>
        <p className="mt-1 text-[13px] text-secondary [text-wrap:balance]">{FIRST_RUN_COPY.dropDetail}</p>
      </div>
    </div>
  );
}
