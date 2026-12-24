import { useCallback, useEffect, useMemo, useState } from 'react';

import { destinationProjectKey } from '@/lib/library/deliverables/destination';
import { projectDeliveryStore, subscribeProjectDeliveries, type ProjectDeliveries } from '@/lib/library/deliverables/deliveryStore';
import { destinationDelivery, type DestinationDelivery } from '@/lib/library/deliverables/deliveryState';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

const NO_ROWS: ReadonlyMap<string, never> = new Map<string, never>();

/** When each linked file was last written. Only files already allowed are read, and the person is never asked. */
async function linkedFileTimes(refs: readonly LibraryDocumentRef[], signal: AbortSignal): Promise<ReadonlyMap<string, number>> {
  const times = new Map<string, number>();
  const queue = refs.slice();
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let ref = queue.shift(); ref && !signal.aborted; ref = queue.shift()) {
      if (ref.source.kind !== 'handle') continue;
      const { handle } = ref.source;
      try {
        if (typeof handle.queryPermission === 'function' && await handle.queryPermission({ mode: 'read' }) !== 'granted') continue;
        times.set(ref.id, (await handle.getFile()).lastModified);
      } catch { /* A file that cannot be opened is named by the checks before an export. */ }
    }
  }));
  return times;
}

export interface ProjectDeliveriesView {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly destinations: readonly DestinationDelivery[];
  readonly retry: () => void;
}

/** The project's destinations and where its photos stand with each, read again after any change here or in another tab. */
export function useProjectDeliveries(project: LibraryProject, decisions: PhotoDecisions): ProjectDeliveriesView {
  const { id, createdAt, documents } = project;
  const [read, setRead] = useState<{ key: string; data: ProjectDeliveries | null } | null>(null);
  const [version, setVersion] = useState(0);
  const key = `${id}:${createdAt.toString()}`;
  const retry = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => subscribeProjectDeliveries(changed => { if (changed === id) retry(); }), [id, retry]);
  useEffect(() => {
    let current = true;
    projectDeliveryStore().read(destinationProjectKey({ id, createdAt })).then(
      data => { if (current) setRead({ key, data }); },
      // A failed re-read keeps what is on screen; only a first read with nothing to show says so.
      () => { if (current) setRead(shown => shown?.key === key && shown.data ? shown : { key, data: null }); },
    );
    return () => { current = false; };
  }, [createdAt, id, key, version]);
  const data = read?.key === key ? read.data : undefined;
  // Another app can save over a linked file, so its time is read again whenever the person comes back to this window.
  const [fileTimes, setFileTimes] = useState<ReadonlyMap<string, number>>(NO_ROWS);
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    const back = () => setVisit(value => value + 1);
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);
  useEffect(() => {
    const rows = [...data?.deliveries.values() ?? []];
    const linked = documents.filter(ref => ref.source.kind === 'handle' && rows.some(photos => photos.has(ref.id)));
    if (linked.length === 0) return;
    const controller = new AbortController();
    void linkedFileTimes(linked, controller.signal).then(times => { if (!controller.signal.aborted) setFileTimes(times); });
    return () => controller.abort();
  }, [data, documents, visit]);
  const destinations = useMemo(() => (data?.destinations ?? []).map(destination => destinationDelivery(
    destination, documents, data?.deliveries.get(destination.id) ?? NO_ROWS, data?.choices.get(destination.id) ?? NO_ROWS, decisions, fileTimes,
  )), [data, decisions, documents, fileTimes]);
  return { status: data === undefined ? 'loading' : data === null ? 'failed' : 'ready', destinations, retry };
}
