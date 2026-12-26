import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';

import { formatExportBytes } from '@/lib/export/exportSizePresets';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { WAIT_QUIET_MS } from '@/ui/primitives/Waiting';

export interface MeasuredSize { readonly bytes: number; readonly estimated: boolean }
export const exportSizeText = ({ bytes, estimated }: MeasuredSize): string => (estimated ? '≈ ' : '') + formatExportBytes(bytes);

export const PREVIEW_PLATE_CLASS = 'pointer-events-none absolute flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded bg-elevated px-2 py-1 text-[11px] text-secondary shadow-xl';
export const QUIET_LINK_CLASS = 'btn btn-ghost btn-hit focus-ring relative rounded-inner text-[11px] font-medium leading-4 text-secondary underline underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11';
/** Once the busy pill appears, keep it readable for a short beat so it never flashes for a single frame. */
const MIN_VISIBLE_MS = 300;

/** Says the picture is being made, once it has taken long enough to notice. */
export function PreviewBusy({ active, label }: { active: boolean; label: string }) {
  const [shown, setShown] = useState(false);
  const shownAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (active) {
      if (shownAtRef.current !== null) return undefined;
      const timer = window.setTimeout(() => {
        shownAtRef.current = performance.now();
        setShown(true);
      }, WAIT_QUIET_MS);
      return () => { window.clearTimeout(timer); };
    }
    if (shownAtRef.current === null) return undefined;
    const remain = Math.max(0, MIN_VISIBLE_MS - (performance.now() - shownAtRef.current));
    const timer = window.setTimeout(() => {
      shownAtRef.current = null;
      setShown(false);
    }, remain);
    return () => { window.clearTimeout(timer); };
  }, [active]);
  return shown ? <div className={clsx(PREVIEW_PLATE_CLASS, 'right-3 top-3 animate-fade-in motion-reduce:animate-none')}><BusyMark size={12} />{label}</div> : null;
}
