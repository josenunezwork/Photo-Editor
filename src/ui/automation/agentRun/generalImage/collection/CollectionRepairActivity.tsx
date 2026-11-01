import { useEffect, useState } from 'react';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { sameCollectionUiContext } from './collectionCurrentness';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

interface Activity { readonly memberId: string; readonly phase: 'original-negative' | 'proposing-repair' | 'variant-issued' | 'repair-executing' | 'repair-reviewing' }
/** Live phases come from actual runner callbacks; retained traces never imply that work is still running. */
export function CollectionRepairActivity({ snapshot, activities, store }: Readonly<{
  snapshot: GeneralImageCollectionSnapshot; activities: readonly Activity[]; store: GeneralImageCollectionStorePort;
}>) {
  const [labels, setLabels] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; names: Readonly<Record<string, string>> }> | null>(null);
  const active = activities.slice(0, 2);
  useEffect(() => {
    let cancelled = false;
    if (!activities.length) { setLabels(null); return; }
    void Promise.all(activities.slice(0, 2).map(async activity => {
      const member = snapshot.manifest.members.find(item => item.memberId === activity.memberId);
      if (!member) return null;
      const [row] = await store.readPage({ fence: snapshot.fence, offset: member.index, limit: 1 });
      return row?.memberId === activity.memberId ? [activity.memberId, row.name] as const : null;
    })).then(entries => { if (!cancelled) setLabels({ snapshot, names: Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null)) }); }, () => { if (!cancelled) setLabels(null); });
    return () => { cancelled = true; };
  }, [activities, snapshot, store]);
  if (!active.length) return null;
  const names = labels && sameCollectionUiContext(labels.snapshot, snapshot) ? labels.names : {};
  return <section aria-label={COPY.activity} className="grid gap-2"><h4 className="font-medium">{COPY.activity}</h4>{active.map(activity => <article key={activity.memberId} className="grid gap-1 rounded border border-border p-2"><h5 className="break-words">{names[activity.memberId] ?? COPY.photoInProgress}</h5><p role="status" className="text-secondary">{COPY.stages[activity.phase]}</p></article>)}</section>;
}
