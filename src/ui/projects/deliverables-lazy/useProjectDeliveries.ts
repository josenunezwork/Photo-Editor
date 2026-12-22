import { useCallback, useEffect, useMemo, useState } from 'react';

import { destinationProjectKey } from '@/lib/library/deliverables/destination';
import { projectDeliveryStore, subscribeProjectDeliveries, type ProjectDeliveries } from '@/lib/library/deliverables/deliveryStore';
import { destinationDelivery, type DestinationDelivery } from '@/lib/library/deliverables/deliveryState';
import type { LibraryProject } from '@/lib/library/types';

const NO_ROWS: ReadonlyMap<string, never> = new Map<string, never>();

export interface ProjectDeliveriesView {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly destinations: readonly DestinationDelivery[];
  readonly retry: () => void;
}

/** The project's destinations and where its photos stand with each, read again after any change here or in another tab. */
export function useProjectDeliveries(project: LibraryProject): ProjectDeliveriesView {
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
  const destinations = useMemo(() => (data?.destinations ?? []).map(destination => destinationDelivery(
    destination, documents, data?.deliveries.get(destination.id) ?? NO_ROWS, data?.choices.get(destination.id) ?? NO_ROWS,
  )), [data, documents]);
  return { status: data === undefined ? 'loading' : data === null ? 'failed' : 'ready', destinations, retry };
}
