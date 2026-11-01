import type { ChangeEvent } from 'react';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CollectionBlobImage } from './CollectionBlobImage';
import { canPrepareCollectionReferenceMethod, isCollectionReferenceMethod } from './collectionReferenceUi';
import { COLLECTION_REFERENCE_COPY as COPY } from './collectionReferenceCopy';

export function CollectionReferenceSetup({ method, status, preview, disabled, sourceReady, onFile, onRemove }: Readonly<{
  method: GeneralImageMethodVersion | null; status: GeneralImageWorkerStatus | null; preview: Blob | null;
  disabled: boolean; sourceReady: boolean; onFile: (event: ChangeEvent<HTMLInputElement>) => void; onRemove: () => void;
}>) {
  if (!method || !isCollectionReferenceMethod(method)) return null;
  const capable = canPrepareCollectionReferenceMethod(method, status);
  return <section aria-label={COPY.title} className="grid gap-2 rounded border border-border p-2"><h4 className="font-medium">{COPY.title}</h4>
    <label className="grid gap-1">{COPY.choose}<input type="file" accept="image/png" disabled={disabled || !sourceReady || !capable} onChange={onFile} /></label>
    {!sourceReady ? <p className="text-secondary">{COPY.sourceFirst}</p> : null}{!capable ? <p className="text-secondary">{method.definition.schema === 'general-image-method-v4' ? COPY.preparationUnavailable : COPY.unavailable}</p> : null}
    <p className="text-secondary">{COPY.limits}</p><p className="text-secondary">{COPY.bindings(method.definition.referenceSlots.map(slot => slot.name))}</p>
    {status ? <p className="text-secondary">{COPY.sharing(status.provider, status.modelRouting.critic.model, status.modelRouting['expert-critic'].model)}</p> : null}
    {method.definition.schema === 'general-image-method-v4' ? <p className="text-secondary">{COPY.sourcePreparation}</p> : null}<p className="text-secondary">{COPY.noImageService}</p><p className="text-secondary">{COPY.sampleSourcesOnly}</p><p className="text-secondary">{COPY.immutable}</p>
    {preview ? <><CollectionBlobImage blob={preview} alt={COPY.preview} /><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={disabled} onClick={onRemove}>{COPY.remove}</button></> : null}
  </section>;
}
