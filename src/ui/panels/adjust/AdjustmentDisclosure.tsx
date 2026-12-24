import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';

import { FoldMotion } from '@/ui/primitives/layoutMotion';

export const ADJUSTMENT_DISCLOSURE_COPY = {
  settings: 'More settings',
  clamps: 'Clipping',
} as const;

/** Preferences are chrome only; unavailable storage must never block an adjustment. */
export function AdjustmentDisclosure({ children, id, reveal = false, summary, title = ADJUSTMENT_DISCLOSURE_COPY.settings }: {
  children: ReactNode;
  id: string;
  /** Opens the fold when it turns true (something inside was picked elsewhere), without saving that as the choice. */
  reveal?: boolean;
  /** Shown at the row's right edge while closed: what the hidden rows would say. */
  summary?: ReactNode;
  title?: string;
}) {
  const contentId = useId();
  const key = 'gimpshop:adjustmentDisclosure:' + id;
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(key) === 'true'; } catch { return false; }
  });
  // Settled during render, so what was picked can be scrolled into view in the same commit.
  const [revealed, setRevealed] = useState(false);
  if (reveal !== revealed) {
    setRevealed(reveal);
    if (reveal) setOpen(true);
  }
  const wrapper = useRef<HTMLDivElement>(null);
  const Chevron = open ? ChevronDown : ChevronRight;
  return <div className="border-t border-border" data-adjustment-disclosure={id} ref={wrapper}>
    <FoldMotion of={wrapper} open={open} />
    <button aria-controls={contentId} aria-expanded={open}
      className="focus-ring flex min-h-7 w-full items-center gap-2 rounded text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary"
      onClick={() => {
        const next = !open;
        setOpen(next);
        try { localStorage.setItem(key, String(next)); } catch { /* Storage is optional for panel preferences. */ }
      }} type="button"><Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" /><span>{title}</span>
      {summary && !open ? <span aria-hidden="true" className="numeric ml-auto min-w-0 truncate text-[11px] font-normal text-secondary">{summary}</span> : null}</button>
    <div className="space-y-2 pb-2" hidden={!open} id={contentId}>{children}</div>
  </div>;
}
