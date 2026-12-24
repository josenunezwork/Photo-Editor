/** The last run's report per project, in memory only: it holds file names, which nothing here stores. */
import { useSyncExternalStore } from 'react';

import type { DeliveryReport } from '@/lib/library/deliverables/deliveryReport';
import type { LibraryProject } from '@/lib/library/types';

export type ShownDeliveryReport = DeliveryReport & {
  /** The ledger refused the write: files went out, but the states on screen do not know it. */
  readonly unnoted?: true;
};

const reports = new Map<string, ShownDeliveryReport>();
const listeners = new Set<() => void>();
type Key = Pick<LibraryProject, 'id' | 'createdAt'>;
const keyOf = ({ id, createdAt }: Key) => `${id}:${createdAt.toString()}`;

export function setDeliveryReport(project: Key, report: ShownDeliveryReport): void {
  reports.set(keyOf(project), report);
  for (const listener of [...listeners]) listener();
}

export function readDeliveryReport(project: Key): ShownDeliveryReport | null {
  return reports.get(keyOf(project)) ?? null;
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useDeliveryReport(project: Key): ShownDeliveryReport | null {
  return useSyncExternalStore(subscribe, () => readDeliveryReport(project));
}
