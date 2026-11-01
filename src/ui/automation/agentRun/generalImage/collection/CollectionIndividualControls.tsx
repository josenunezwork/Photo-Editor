import type { ChangeEvent } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { COLLECTION_INDIVIDUAL_COPY as COPY } from './collectionIndividualCopy';

export function CollectionIndividualControls({ name, sourceRequired, opening, disabled, onFile, onCancel }: Readonly<{
  name: string; sourceRequired: boolean; opening: boolean; disabled: boolean;
  onFile: (event: ChangeEvent<HTMLInputElement>) => void; onCancel: () => void;
}>) {
  return <section aria-label={COPY.title} className="grid gap-2 rounded border border-border p-2"><h4 className="font-medium">{COPY.title}</h4><p>{name}</p><p className="text-secondary">{COPY.meaning}</p><p className="text-secondary">{COPY.history}</p>
    {sourceRequired ? <><p role="status">{COPY.required}</p><label className="grid gap-1">{COPY.original}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || opening} onChange={onFile} /></label></> : null}
    {opening ? <p role="status">{COPY.opening}</p> : null}<button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={disabled} onClick={onCancel}>{COPY.cancel}</button>
  </section>;
}
