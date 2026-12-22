import { Info } from 'lucide-react';
import { useState } from 'react';

import { Tooltip } from '@/ui/primitives';

/** An "i" beside a control: the words are its name, and a hover, focus or click shows them. */
export function LayerInfoMark({ summary, words }: { readonly summary?: string; readonly words: string }) {
  const [open, setOpen] = useState(false);
  return <div className="shrink-0 text-[11px] text-secondary" role="note">
    <Tooltip content={words} side="left"
      open={open} onOpenChange={setOpen}>
      <button aria-label={words} className="focus-ring flex h-6 w-6 items-center justify-center rounded text-left transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11"
        onClick={(event) => { event.preventDefault(); setOpen(true); }} type="button">
        <Info aria-hidden="true" className="h-3.5 w-3.5" />
        {summary ? <span className="sr-only">{summary}</span> : null}
      </button>
    </Tooltip>
  </div>;
}
