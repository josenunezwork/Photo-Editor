import { useMemo, useRef, useSyncExternalStore } from 'react';

import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectDeliveryHeads, subscribeProjectDeliveryLedger, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readLastProjectExport, subscribeLastProjectExports } from '@/lib/library/lastProjectExports';
import { type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectPhotoLookStatus } from '@/ui/projects/useProjectPhotoLookStates';
import { projectOverview, type ProjectOverview } from './projectOverview';

const subscribeExports = (listener: () => void) => {
  const offActivity = subscribeLastProjectExports(listener);
  const offLedger = subscribeProjectDeliveryLedger(listener);
  return () => { offActivity(); offLedger(); };
};

export interface ProjectOverviewView {
  readonly overview: ProjectOverview;
  readonly receipt: ProjectExportReceipt | null;
  readonly heads: ProjectDeliveryHeads | null;
}

/** `projectOverview` over this device's records. The look snapshot and the export record are the caller's: both are already read there. */
export function useProjectOverview(project: LibraryProject, looks: {
  readonly states: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly status: ProjectPhotoLookStatus;
}, sameContent: ReadonlySet<string> | undefined, writtenByReceipt?: ReadonlyMap<string, ReadonlySet<string>>): ProjectOverviewView {
  const readLast = () => readLastProjectExport({ projectId: project.id, projectCreatedAt: project.createdAt });
  const lastExport = useSyncExternalStore(subscribeExports, readLast, readLast);
  const read = () => readProjectDeliveryHeads(project.id, project.createdAt);
  const storedHeads = useSyncExternalStore(subscribeExports, read, read);
  const deliveryRead = storedHeads !== undefined && lastExport !== undefined;
  const heads = storedHeads ?? null, rawReceipt = lastExport ?? null;
  const interruptedDelivered = rawReceipt?.outcome === 'interrupted' ? writtenByReceipt?.get(rawReceipt.id) : undefined;
  const receipt = useMemo(() => {
    if (!rawReceipt || rawReceipt.outcome !== 'interrupted' || !interruptedDelivered || interruptedDelivered.size <= rawReceipt.requested) {
      return rawReceipt;
    }
    const requested = Math.min(rawReceipt.total, interruptedDelivered.size);
    return { ...rawReceipt, requested, unrequested: Math.max(0, rawReceipt.total - requested - rawReceipt.failed - (rawReceipt.skippedExisting ?? 0)) };
  }, [interruptedDelivered, rawReceipt]);
  // Each Keep starts a fresh read; the earlier states stay on show meanwhile, so the numbers do not blink out.
  const key = `${project.createdAt.toString()}:${project.id}`;
  const readFor = useRef<string | null>(null);
  if (looks.status === 'ready') readFor.current = key;
  const looksKnown = looks.status !== 'unavailable' && readFor.current === key;
  const { states, resolvedStates, fixKinds } = looks;
  const overview = useMemo(() => projectOverview({
    documents: project.documents, lookStates: states, resolvedStates, fixKinds, looksKnown, deliveryRead, receipt, heads,
    ...(sameContent ? { sameContent } : {}),
    ...(interruptedDelivered ? { interruptedDelivered } : {}),
  }), [project.documents, states, resolvedStates, fixKinds, looksKnown, deliveryRead, receipt, heads, sameContent, interruptedDelivered]);
  return { overview, receipt, heads };
}
