import type { GeneralImageCollectionItemSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

/** Retained negative findings and numeric variants explain an attempt without restoring its execution authority. */
export function CollectionNumericRepairHistory({ item, requirements }: Readonly<{
  item: GeneralImageCollectionItemSnapshot; requirements: readonly Readonly<{ id: string; text: string }>[];
}>) {
  const trace = item.repair;
  if (!trace) return null;
  const negative = trace.phase === 'original-negative' || trace.phase === 'declined' ? trace.negative : trace.variant.negative;
  const variant = trace.phase === 'variant-issued' || trace.phase === 'repair-executed' ? trace.variant : null;
  const declineReason = trace.phase === 'declined' ? trace.declineReason : null;
  const unmet = negative.unmetRequirementIds.flatMap(id => { const requirement = requirements.find(entry => entry.id === id); return requirement ? [requirement] : []; });
  const finalOutcome = item.executionState === 'ready' ? COPY.finalStates.ready : item.executionState === 'needs-repair' ? COPY.finalStates['needs-repair'] : item.executionState === 'unresolved' ? COPY.finalStates.unresolved : item.executionState === 'unsupported' ? COPY.finalStates.unsupported : null;
  return <details><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.history}</summary><div className="grid gap-2 text-secondary">
    <p>{COPY.metadataOnly}</p><p>{COPY.tracePhases[trace.phase]}</p>
    <section aria-label={COPY.originalNegative} className="grid gap-1"><h5 className="font-medium text-primary">{COPY.originalNegative}</h5><p>{COPY.verdicts[negative.verdict]}</p><p className="whitespace-pre-wrap break-words">{negative.summary}</p>{negative.issues.length ? <ul className="list-disc pl-4">{negative.issues.map((issue, index) => <li key={index} className="break-words">{issue}</li>)}</ul> : null}{unmet.length ? <><p>{COPY.unmetOriginal}</p><ul className="list-disc pl-4">{unmet.map(requirement => <li key={requirement.id}>{requirement.text}</li>)}</ul></> : null}</section>
    {declineReason ? <p>{COPY.declines[declineReason]}</p> : null}
    {variant ? <section aria-label={COPY.changedValues} className="grid gap-1"><h5 className="font-medium text-primary">{COPY.changedValues}</h5><dl>{variant.changes.map(change => { const original = item.member.kind === 'image' ? item.member.invocation.parameters.find(parameter => parameter.name === change.name)?.value : undefined; return <div key={change.name} className="grid gap-1"><dt className="break-words text-primary">{change.name}</dt>{typeof original === 'number' ? <dd>{COPY.originalValue(original)}</dd> : null}<dd>{COPY.adjustedValue(change.value)}</dd></div>; })}</dl></section> : null}
    {finalOutcome ? <p>{finalOutcome}</p> : null}
  </div></details>;
}
