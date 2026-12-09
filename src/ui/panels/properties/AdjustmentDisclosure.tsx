import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

export const ADJUSTMENT_DISCLOSURE_COPY = {
  settings: 'More settings',
  clamps: 'Clipping',
  range: 'Shared settings',
} as const;

/** Preferences are chrome only; unavailable storage must never block an adjustment. */
export function AdjustmentDisclosure({ children, id, title = ADJUSTMENT_DISCLOSURE_COPY.settings }: {
  children: ReactNode;
  id: string;
  title?: string;
}) {
  const contentId = useId();
  const key = 'gimpshop:adjustmentDisclosure:' + id;
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(key) === 'true'; } catch { return false; }
  });
  const Chevron = open ? ChevronDown : ChevronRight;
  return <div className="border-t border-border" data-adjustment-disclosure={id}>
    <button aria-controls={contentId} aria-expanded={open}
      className="focus-ring flex min-h-7 w-full items-center gap-2 rounded text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary"
      onClick={() => {
        const next = !open;
        setOpen(next);
        try { localStorage.setItem(key, String(next)); } catch { /* Storage is optional for panel preferences. */ }
      }} type="button"><Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" /><span>{title}</span></button>
    <div className="space-y-2 pb-2" hidden={!open} id={contentId}>{children}</div>
  </div>;
}
