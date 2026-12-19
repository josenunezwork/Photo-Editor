import { createGeneralImageCollectionRepairPolicy } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { Checkbox } from '@/ui/primitives/Checkbox';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { hasCollectionNumericRepairCapability } from './collectionNumericRepair';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

export function CollectionNumericRepairOption({ method, status, value, disabled, onChange }: Readonly<{
  method: GeneralImageMethodVersion | null; status: GeneralImageWorkerStatus | null;
  value: boolean; disabled: boolean; onChange: (value: boolean) => void;
}>) {
  if (!method) return null;
  const policy = createGeneralImageCollectionRepairPolicy(method.definition);
  if (!policy) return <section className="grid gap-1 text-secondary"><p>{COPY.ineligible}</p><details><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.eligibilityDetails}</summary><p>{COPY.eligibilityMeaning}</p></details></section>;
  const available = hasCollectionNumericRepairCapability(status);
  return <section aria-label={COPY.title} className="grid gap-2 rounded bg-panel-raised p-3">
    <Checkbox rowClassName="min-h-11" checked={value} disabled={disabled || (!value && !available)} onChange={event => onChange(event.target.checked)} label={COPY.option} />
    {!available ? <p className="text-secondary">{COPY.unavailable}</p> : null}
    {status ? <p className="text-secondary">{COPY.sharing(status.provider, status.modelRouting.routine.model)}</p> : null}
    <p className="text-secondary">{COPY.frozenNames(policy.numericParameters)}</p><p className="text-secondary">{COPY.meaning}</p><p className="text-secondary">{COPY.allowance}</p><p className="text-secondary">{COPY.canary}</p>
  </section>;
}
