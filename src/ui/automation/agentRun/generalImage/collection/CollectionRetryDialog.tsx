import { RotateCcw } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionRetryDialog({ open, busy, fileName, onClose, onConfirm, onStop }: Readonly<{
  open: boolean; busy: boolean; fileName: string | null; onClose: () => void; onConfirm: () => void; onStop: () => void;
}>) {
  return <Dialog open={open} icon={RotateCcw} tone="ask" onOpenChange={next => { if (!next) { if (busy) onStop(); else onClose(); } }} title={COPY.retryTitle} description={COPY.retryMeaning}>
    <div className="grid gap-3"><p className="break-all">{fileName ? COPY.retryName(fileName) : null}</p><div className="flex flex-wrap gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy} onClick={onConfirm}>{COPY.retryConfirm}</button><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={busy ? onStop : onClose}>{busy ? COPY.stopWrite : COPY.cancel}</button></div></div>
  </Dialog>;
}
