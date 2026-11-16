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
  return <div className="border-t border-border" data-adjustment-disclosure={id}>
    <button aria-controls={contentId} aria-expanded={open}
      className="focus-ring flex min-h-7 w-full items-center justify-between rounded px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary"
      onClick={() => {
        const next = !open;
        setOpen(next);
        try { localStorage.setItem(key, String(next)); } catch { /* Storage is optional for panel preferences. */ }
      }} type="button"><span>{title}</span><span aria-hidden="true">{open ? '−' : '+'}</span></button>
    <div className="space-y-2 p-2" hidden={!open} id={contentId}>{children}</div>
  </div>;
}
