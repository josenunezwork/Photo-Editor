import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function ExportOptionsDisclosure({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <section className="overflow-hidden rounded border border-border bg-input">
    <button aria-controls={id} aria-expanded={open} data-export-options-disclosure
      className="focus-ring flex min-h-9 w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-primary hover:bg-hover"
      onClick={() => setOpen((current) => !current)} type="button">
      {title}<ChevronDown aria-hidden="true" className={`h-3.5 w-3.5 text-secondary ${open ? 'rotate-180' : ''}`} />
    </button>
    <div className="space-y-3 border-t border-border p-2" hidden={!open} id={id}>{children}</div>
  </section>;
}
