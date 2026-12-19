import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { GENERAL_IMAGE_METHODS_COPY as METHOD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageMethodsCopy';
import { COLLECTION_NUMERIC_REPAIR_COPY as REPAIR_COPY } from './collectionNumericRepairCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionRequestSummary({ snapshot }: Readonly<{ snapshot: GeneralImageCollectionSnapshot }>) {
  return <section aria-label={COPY.request} className="grid gap-2 rounded bg-panel-raised p-3"><h4 className="font-medium">{COPY.request}</h4><p className="break-words">{snapshot.manifest.goal}</p><p className="break-words text-secondary">{METHOD_COPY.includedVersion(snapshot.manifest.method.definition.name, snapshot.manifest.method.version)}</p>{snapshot.manifest.numericRepair ? <><p className="text-secondary">{REPAIR_COPY.enabledRecorded}</p><p className="text-secondary">{REPAIR_COPY.frozenNames(snapshot.manifest.numericRepair.numericParameters)}</p></> : null}<details><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.criteria}</summary><ul className="list-disc pl-4 text-secondary">{snapshot.manifest.visualRequirements.map(requirement => <li key={requirement.id}>{requirement.text}</li>)}</ul></details></section>;
}
