import { X } from 'lucide-react';

import { AskMark } from '@/ui/primitives/AskMark';
import { IconButton } from '@/ui/primitives/IconButton';

/**
 * Ask's title row and the shape of its field, without Ask: shown beside a photo while Ask's code loads, and by Ask
 * itself until its session stands. Every line sits where `AskHeader` and `AskComposer` draw it, so nothing moves then.
 */
export function AskFrameLines({ onClose }: { readonly onClose?: () => void }) {
  return <>
    <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border bg-panel px-3">
      <AskMark className="opacity-80" />
      <h2 className="flex-1 text-[15px] font-semibold leading-5 tracking-[-0.01em] text-primary">Ask</h2>
      {onClose ? <IconButton label="Close Ask" size="sm" onClick={onClose}><X aria-hidden="true" absoluteStrokeWidth size={16} strokeWidth={1.5} /></IconButton> : null}
    </header>
    <div aria-hidden="true" className="mt-auto h-[101px] shrink-0 border-t border-border px-3 pt-3 [@media(max-height:820px)]:h-[93px] [@media(max-height:820px)]:pt-2">
      <div className="h-[68px] rounded-panel bg-panel-raised" />
    </div>
  </>;
}
