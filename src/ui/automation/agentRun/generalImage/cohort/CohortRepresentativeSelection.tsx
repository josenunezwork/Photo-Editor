import type { GeneralImageCohortSnapshot } from '@/lib/automation/generalImage/cohortStoreTypes';
import { COHORT_COPY as COPY } from './cohortCopy';

/** A pending or blocked representative policy has no inferred first-photo canary. */
export function cohortCanaryItem(snapshot: GeneralImageCohortSnapshot) {
  const policy = snapshot.manifest.canarySelectionPolicy;
  if (policy?.kind !== 'representative') return snapshot.items.find(item => item.itemId === snapshot.manifest.items[0]?.itemId) ?? null;
  const selection = snapshot.selection;
  if (selection?.status !== 'selected') return null;
  const member = snapshot.manifest.items[selection.receipt.chosenIndex];
  if (member?.itemId !== selection.receipt.chosenItemId) return null;
  return snapshot.items.find(item => item.itemId === member.itemId) ?? null;
}

/** Stored bounded recommendations are presentation data and cannot change set membership or execution. */
export function CohortRepresentativeSelection({ snapshot }: Readonly<{ snapshot: GeneralImageCohortSnapshot }>) {
  const selection = snapshot.selection;
  if (snapshot.manifest.canarySelectionPolicy?.kind !== 'representative' || !selection) return null;
  if (selection.status === 'pending' || selection.status === 'selecting') return <p role="status">{snapshot.stopped ? COPY.phase.stopped : COPY.phase.selecting}</p>;
  if (selection.status === 'blocked') return <p className="text-secondary">{COPY.representativeBlocked}</p>;
  const chosen = cohortCanaryItem(snapshot);
  if (!chosen) return <p className="text-secondary">{COPY.representativeBlocked}</p>;
  const decision = selection.decision;
  const nameAt = (index: number) => snapshot.items.find(item => item.itemId === snapshot.manifest.items[index]?.itemId)?.name ?? '';
  return <section aria-label={COPY.representativeDecision} className="grid gap-2 rounded border border-border p-2">
    <h4>{selection.receipt.selectionKind === 'first-photo-fallback' ? COPY.representativeFallback(chosen.name) : COPY.representativeChosen(chosen.name)}</h4>
    {selection.receipt.selectionKind === 'first-photo-fallback' ? <p className="text-secondary">{COPY.representativeFallbackMeaning}</p> : null}
    {decision?.reason ? <p className="whitespace-pre-wrap break-words text-secondary">{decision.reason}</p> : null}
    {decision?.groups?.length ? <details><summary className="focus-ring min-h-11 cursor-pointer py-2">{COPY.representativeGroups}</summary><ul className="grid gap-2">{decision.groups.map((group, index) => <li key={index}><p className="break-words">{group.label}</p><ul className="list-disc pl-4 text-secondary">{group.indexes.map(member => <li key={member}>{nameAt(member)}</li>)}</ul></li>)}</ul></details> : null}
    {decision?.hints?.length ? <details><summary className="focus-ring min-h-11 cursor-pointer py-2">{COPY.representativeHints}</summary><ul className="grid gap-2 text-secondary">{decision.hints.map(hint => <li key={hint.index}><p>{nameAt(hint.index)} · {COPY.representativeSuitability[hint.suitability]}</p><p className="whitespace-pre-wrap break-words">{hint.reason}</p></li>)}</ul></details> : null}
    <p className="text-secondary">{COPY.representativeAdvisory}</p>
  </section>;
}
