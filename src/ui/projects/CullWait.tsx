import { X } from 'lucide-react';

import { IconButton } from '@/ui/primitives/IconButton';
import { WaitBlock, WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';

/** Cull's place while its code loads: the header bar, one large photo and the filmstrip, with a way back. */
export function CullWait({ onClose }: Readonly<{ onClose: () => void }>) {
  return <div className="wait-quiet absolute inset-0 z-cover flex flex-col bg-app" data-cull-wait="true"
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}>
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline bg-panel px-4">
      <WaitBlock className="h-4 w-48" />
      <span className="ml-auto"><IconButton autoFocus label={WAITING_COPY.cancelOpening('Cull')} onClick={onClose} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton></span>
    </div>
    <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col items-center gap-3 p-4">
      <WaitBlock className="min-h-0 w-full max-w-4xl flex-1" index={1} />
      <div className="flex shrink-0 gap-2">{[0, 1, 2, 3, 4, 5].map(index => <WaitBlock className="h-14 w-20" index={index} key={index} />)}</div>
    </div>
    <WaitLine className="px-4 pb-3" long={`${WAITING_COPY.longLoad('Cull')} ${WAITING_COPY.escCancels}`} status={WAITING_COPY.loading('Cull')} />
  </div>;
}
