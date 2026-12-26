import { X } from 'lucide-react';

import { AskMark } from '@/ui/primitives/AskMark';
import { IconButton } from '@/ui/primitives/IconButton';

/**
 * Ask's empty frame, in its place beside a photo from the moment the photo stands until Ask itself has loaded.
 * Every line sits where `AskPanel` draws it (resize handle, 44 px title row, composer band), so nothing moves when
 * the panel takes over. It loads with the editor's bars, never with Ask, whose code it stands in for.
 */
export function AskPanelFrame({ onClose }: { readonly onClose: () => void }) {
  return <>
    <div aria-hidden="true" className="graphite-dock-divider grid place-items-center border-x border-strong bg-panel-raised" style={{ gridColumn: 3 }}>
      <span className="h-8 w-0.5 rounded-full bg-border" />
    </div>
    <section aria-busy="true" aria-label="Ask" className="flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel"
      data-ask-panel-frame="true" style={{ gridColumn: 4 }}>
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-3">
        <AskMark className="opacity-80" />
        <h2 className="flex-1 text-[15px] font-semibold leading-5 tracking-[-0.01em] text-primary">Ask</h2>
        <IconButton label="Close Ask" size="sm" onClick={onClose}><X aria-hidden="true" absoluteStrokeWidth size={16} strokeWidth={1.5} /></IconButton>
      </header>
      <div aria-hidden="true" className="mt-auto h-[101px] shrink-0 border-t border-border px-3 pt-3 [@media(max-height:820px)]:pt-2">
        <div className="h-[68px] rounded-panel bg-panel-raised" />
      </div>
    </section>
  </>;
}
