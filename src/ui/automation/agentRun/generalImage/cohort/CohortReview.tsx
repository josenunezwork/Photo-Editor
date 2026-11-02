import { useEffect, useState } from 'react';
import type { GeneralImageCohortSnapshot, GeneralImageCohortStorePort, GeneralImageCohortStoredItem } from '@/lib/automation/generalImage/cohortStoreTypes';
import { readGeneralImageCohortPolicyIdentity } from '@/lib/automation/generalImage/cohortHistory';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CohortRepresentativeSelection } from './CohortRepresentativeSelection';
import { CohortPreparationDetails } from './CohortPreparationDetails';
import { GeneralImageMethodLocalization } from '@/ui/automation/agentRun/generalImage/GeneralImageMethodLocalization';
import { needsCohortPreparationPreview, readCohortPreparationPreview, type CohortPreparationPreview } from './cohortPreparationPreview';
import { COHORT_COPY as COPY } from './cohortCopy';

export function CohortPolicyHistory({ snapshot }: Readonly<{ snapshot: GeneralImageCohortSnapshot }>) {
  return readGeneralImageCohortPolicyIdentity(snapshot.manifest).kind === 'historical-openai' ? <p className="text-secondary">{COPY.historicalPolicy}</p> : null;
}

export type CohortReviewFilter = keyof typeof COPY.filterNames;
export function cohortReviewItems(snapshot: GeneralImageCohortSnapshot, filter: CohortReviewFilter) {
  const byId = new Map(snapshot.items.map(item => [item.itemId, item]));
  return snapshot.manifest.items.flatMap(entry => {
    const item = byId.get(entry.itemId);
    if (!item) return [];
    const matches = filter === 'all' || (filter === 'attention' && (item.state === 'needs-repair' || item.state === 'unresolved')) || (filter === 'ready' && item.state === 'ready') || (filter === 'notRun' && item.state === 'queued');
    return matches ? [item] : [];
  });
}

/** Blob identity gates rendering so a replaced source never paints using its predecessor's URL. */
export function CohortBlobImage({ blob, alt, native = false }: Readonly<{ blob: Blob; alt: string; native?: boolean }>) {
  const [resource, setResource] = useState<Readonly<{ blob: Blob; url: string }> | null>(null);
  useEffect(() => { const url = URL.createObjectURL(blob); setResource({ blob, url }); return () => URL.revokeObjectURL(url); }, [blob]);
  return resource?.blob === blob ? <img src={resource.url} alt={alt} className={native ? 'max-w-none rounded border border-border' : 'max-h-40 w-full rounded border border-border object-contain'} /> : null;
}

export function CohortInspection({ snapshot, item, store }: Readonly<{ snapshot: GeneralImageCohortSnapshot; item: GeneralImageCohortStoredItem; store: GeneralImageCohortStorePort }>) {
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCohortSnapshot; item: GeneralImageCohortStoredItem; source: Blob; result: Blob | null; preparation: CohortPreparationPreview | null }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoaded(null); setFailed(false);
    void (async () => {
      const preparation = await readCohortPreparationPreview(store, snapshot, item);
      if (item.state === 'ready') {
        const result = await store.readReadyResult(snapshot.fence.projectId, snapshot.fence.cohortId, item.itemId);
        if (!result || result.revision !== item.revision) throw new Error('stale');
        const source = await store.readSource(result.fence, item.itemId);
        if (!await store.isReadyResultCurrent(result)) throw new Error('stale');
        if (preparation && !await store.isPreparationCurrent(preparation)) throw new Error('stale');
        if (!cancelled) setLoaded({ snapshot, item, source, result: result.png, preparation });
      } else if (item.state === 'needs-repair' || item.state === 'unresolved') {
        const source = await store.readRepairSource({ fence: snapshot.fence, itemId: item.itemId, expectedRevision: item.revision });
        if (!source || !await store.isRepairSourceCurrent(source)) throw new Error('stale');
        if (preparation && !await store.isPreparationCurrent(preparation)) throw new Error('stale');
        if (!cancelled) setLoaded({ snapshot, item, source: source.png, result: null, preparation });
      } else {
        const source = await store.readSource(snapshot.fence, item.itemId);
        const latest = await store.read(snapshot.fence.projectId, snapshot.fence.cohortId);
        if (!latest || latest.manifestDigest !== snapshot.manifestDigest || latest.fence.generation !== snapshot.fence.generation || latest.fence.cohortEpoch !== snapshot.fence.cohortEpoch || latest.items.find(entry => entry.itemId === item.itemId)?.revision !== item.revision) throw new Error('stale');
        if (preparation && !await store.isPreparationCurrent(preparation)) throw new Error('stale');
        if (!cancelled) setLoaded({ snapshot, item, source, result: null, preparation });
      }
    })().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [snapshot, item, store]);
  const current = loaded?.snapshot === snapshot && loaded.item === item ? loaded : null;
  const invocation = snapshot.manifest.items.find(entry => entry.itemId === item.itemId)?.invocation;
  return <section aria-label={COPY.comparison} className="grid gap-2 rounded border border-border p-2">
    <h4 className="break-words">{item.name}</h4><CohortRepresentativeSelection snapshot={snapshot} /><CohortPolicyHistory snapshot={snapshot} /><p>{COPY.states[item.state]}</p>
    <p>{COPY.methodIdentity(snapshot.manifest.method.definition.name, snapshot.manifest.method.version)}</p>
    <p className="break-all text-secondary">{snapshot.manifest.method.contentDigest}</p>
    <p>{snapshot.manifest.goal}</p>
    <GeneralImageMethodLocalization method={snapshot.manifest.method} />
    <details><summary className="min-h-11 cursor-pointer">{COPY.requirements}</summary><ul>{snapshot.manifest.visualRequirements.map(requirement => <li key={requirement.id}>{requirement.text}</li>)}</ul></details>
    <details><summary className="min-h-11 cursor-pointer">{COPY.exactParameters}</summary><dl>{invocation?.parameters.map(parameter => <div key={parameter.name}><dt>{parameter.name}</dt><dd className="break-words">{String(parameter.value)}</dd></div>)}</dl></details>
    {item.reason ? <p>{COPY.itemReason(item.reason)}</p> : null}
    {item.state === 'needs-repair' || item.state === 'unresolved' ? <p className="text-secondary">{COPY.retainedFailure}</p> : null}
    {failed ? <p role="status">{COPY.unavailablePreview}</p> : current ? <div className="grid gap-2"><figure><figcaption>{COPY.original}</figcaption><div className="max-h-[60vh] overflow-auto"><CohortBlobImage blob={current.source} alt={COPY.original} native /></div></figure>{current.preparation?.overlayThumbnail ? <figure><figcaption>{COPY.support}</figcaption><div className="max-h-[60vh] overflow-auto"><CohortBlobImage blob={current.preparation.overlayThumbnail} alt={COPY.support} native /></div><CohortPreparationDetails preview={current.preparation} /></figure> : needsCohortPreparationPreview(snapshot) ? <p>{COPY.supportUnavailable}</p> : null}{current.result ? <figure><figcaption>{COPY.result}</figcaption><div className="max-h-[60vh] overflow-auto"><CohortBlobImage blob={current.result} alt={COPY.result} native /></div></figure> : null}</div> : <p role="status">{COPY.loading}</p>}
  </section>;
}

export function CohortReview({ snapshot, store, active, busy, canRepair, canOpen, onRepair, onOpen, onSubset }: Readonly<{ snapshot: GeneralImageCohortSnapshot; store: GeneralImageCohortStorePort; active: boolean; busy: boolean; canRepair: boolean; canOpen: boolean; onRepair: (item: GeneralImageCohortStoredItem) => void; onOpen: (item: GeneralImageCohortStoredItem) => void; onSubset: (ids: readonly string[]) => void }>) {
  const [filter, setFilter] = useState<CohortReviewFilter>('all');
  const [inspected, setInspected] = useState<string | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  useEffect(() => { setSelected([]); setInspected(null); setFilter('all'); }, [snapshot.fence.cohortId]);
  const item = snapshot.items.find(entry => entry.itemId === inspected);
  const items = cohortReviewItems(snapshot, filter);
  return <section aria-label={COPY.queue} className="grid gap-2"><h4>{COPY.queue}</h4><CohortPolicyHistory snapshot={snapshot} />
    <div role="group" aria-label={COPY.filters} className="flex flex-wrap gap-2">{(Object.keys(COPY.filterNames) as CohortReviewFilter[]).map(value => <button key={value} type="button" aria-pressed={filter === value} className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setFilter(value)}>{COPY.filterCount(COPY.filterNames[value], cohortReviewItems(snapshot, value).length)}</button>)}</div>
    {!items.length ? <p>{COPY.noFilteredPhotos}</p> : null}
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{items.map(entry => <article key={entry.itemId} className="grid content-start gap-1 rounded border border-border p-2">
      {(entry.state === 'ready' ? entry.resultThumbnail ?? entry.thumbnail : entry.thumbnail) ? <CohortBlobImage blob={(entry.state === 'ready' ? entry.resultThumbnail ?? entry.thumbnail : entry.thumbnail)!} alt={entry.name} /> : null}
      <p className="break-words">{entry.name}</p><p className="text-secondary">{COPY.states[entry.state]}</p>
      {entry.reason ? <p className="text-secondary">{COPY.details}: {COPY.itemReason(entry.reason)}</p> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} aria-pressed={inspected === entry.itemId} onClick={() => setInspected(entry.itemId)}>{COPY.inspect(entry.name)}</button>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" aria-label={COPY.selectOriginal(entry.name)} checked={selected.includes(entry.itemId)} disabled={active || busy} onChange={event => setSelected(previous => event.target.checked ? [...previous, entry.itemId] : previous.filter(id => id !== entry.itemId))} />{COPY.selectOriginal(entry.name)}</label>
      {!active && (entry.state === 'needs-repair' || entry.state === 'unresolved') ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={busy || !canRepair} onClick={() => onRepair(entry)}>{COPY.repair(entry.name)}</button> : null}
      {entry.state === 'ready' ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={!canOpen} onClick={() => onOpen(entry)}>{COPY.open(entry.name)}</button> : null}
    </article>)}</div>
    {item ? <CohortInspection snapshot={snapshot} item={item} store={store} /> : null}
    <p className="text-secondary">{COPY.subsetMeaning}</p><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={active || busy || !selected.length} onClick={() => onSubset(selected)}>{COPY.createSelected}</button>
  </section>;
}
