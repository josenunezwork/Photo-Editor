import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { Checkbox } from '@/ui/primitives/Checkbox';
import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { hasCollectionSampleCapability, hasCollectionSampleCandidates, canAffordCollectionSample } from './collectionSampleUi';
import { COLLECTION_SAMPLE_COPY as COPY } from './collectionSampleCopy';

export function CollectionSampleOption({ status, method, census, budgets, value, disabled, onChange }: Readonly<{
  status: GeneralImageWorkerStatus | null; method: GeneralImageMethodVersion | null; census: readonly CollectionCensusEntry[];
  budgets: GeneralImageCollectionBudgets; value: boolean; disabled: boolean; onChange: (value: boolean) => void;
}>) {
  const imageUnavailable = method?.definition.artifact.kind === 'image-service' && !status?.imageService;
  const capable = hasCollectionSampleCapability(status); const candidates = hasCollectionSampleCandidates(census); const affordable = canAffordCollectionSample(status, method, budgets);
  return <section className="grid gap-2 rounded border border-border p-2"><Checkbox rowClassName="min-h-11" checked={value} disabled={disabled || (!value && (!capable || !candidates || imageUnavailable || !affordable))} onChange={event => onChange(event.target.checked)} label={COPY.option} />
    <p className="text-secondary">{COPY.meaning}</p><p className="text-secondary">{COPY.coverage}</p>
    {!capable ? <p className="text-secondary">{COPY.capabilityUnavailable}</p> : !candidates ? <p className="text-secondary">{COPY.sampleUnavailable}</p> : imageUnavailable ? <p className="text-secondary">{COPY.methodUnavailable}</p> : !affordable ? <p className="text-secondary">{COPY.allowanceUnavailable}</p> : null}
    {status && capable ? <p className="text-secondary">{COPY.sharing(status.provider, status.modelRouting.routine.model)}</p> : null}
    <p className="text-secondary">{COPY.limits}</p>
  </section>;
}
