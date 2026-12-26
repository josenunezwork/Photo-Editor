import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

import { FoldMotion } from '@/ui/primitives/layoutMotion';

/**
 * A secondary group of export settings, closed by default. dialog-language.md "Details": a quiet row on a hairline,
 * not a boxed card.
 */
export function ExportOptionsDisclosure({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrapper = useRef<HTMLElement>(null);
  return <section className="border-t border-hairline pt-1" ref={wrapper}>
    <FoldMotion of={wrapper} open={open} />
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <button aria-controls={id} aria-expanded={open} data-export-options-disclosure
        className={action ? 'focus-ring flex min-h-9 items-center gap-1.5 rounded px-1 py-2 text-left text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary' : 'focus-ring flex min-h-9 w-full items-center gap-1.5 rounded px-1 py-2 text-left text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary'}
        onClick={() => setOpen((current) => !current)} type="button">
        <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro ${open ? 'rotate-90' : ''}`} />
        {title}
      </button>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
    {/* The panels inside bring their own card chrome; stripping it here stops a card sitting inside a card. */}
    <div className="space-y-4 px-1 pb-2 pt-2 [&>section]:rounded-none [&>section]:border-0 [&>section]:bg-transparent [&>section]:p-0" hidden={!open} id={id}>{children}</div>
  </section>;
}
