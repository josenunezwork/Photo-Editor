import { useEffect, useState } from 'react';
import { clsx } from 'clsx';

import { formatExportBytes } from '@/lib/export/exportSizePresets';
import { BusyMark } from '@/ui/primitives/BusyMark';

export interface MeasuredSize { readonly bytes: number; readonly estimated: boolean }
export const exportSizeText = ({ bytes, estimated }: MeasuredSize): string => (estimated ? '≈ ' : '') + formatExportBytes(bytes);

export const PREVIEW_PLATE_CLASS = 'pointer-events-none absolute flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded bg-elevated px-2 py-1 text-[11px] text-secondary shadow-xl';
/** Work shorter than this is over before a mark for it could be read. */
const PREVIEW_BUSY_DELAY_MS = 250;

/** Says the picture is being made, once it has taken long enough to notice. */
export function PreviewBusy({ active, label }: { active: boolean; label: string }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setLate(true), PREVIEW_BUSY_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [active]);
  return active && late ? <div className={clsx(PREVIEW_PLATE_CLASS, 'right-3 top-3 animate-fade-in')}><BusyMark size={12} />{label}</div> : null;
}
