import { useMemo, useRef, useSyncExternalStore } from 'react';

import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectDeliveryHeads, subscribeProjectDeliveryLedger, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readLastProjectExport, subscribeProjectExportActivity, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectPhotoLookStatus } from '@/ui/projects/useProjectPhotoLookStates';
import { projectOverview, type ProjectOverview } from './projectOverview';

const subscribeExports = (listener: () => void) => {
  const offActivity = subscribeProjectExportActivity(listener);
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
}, sameContent: ReadonlySet<string> | undefined): ProjectOverviewView {
  const readLast = () => readLastProjectExport({ projectId: project.id, projectCreatedAt: project.createdAt });
  const lastExport = useSyncExternalStore(subscribeExports, readLast, readLast);
  const read = () => readProjectDeliveryHeads(project.id, project.createdAt);
  const storedHeads = useSyncExternalStore(subscribeExports, read, read);
  const deliveryRead = storedHeads !== undefined && lastExport !== undefined;
  const heads = storedHeads ?? null, receipt = lastExport ?? null;
  // Each Keep starts a fresh read; the earlier states stay on show meanwhile, so the numbers do not blink out.
  const key = `${project.createdAt.toString()}:${project.id}`;
  const readFor = useRef<string | null>(null);
  if (looks.status === 'ready') readFor.current = key;
  const looksKnown = looks.status !== 'unavailable' && readFor.current === key;
  const { states, resolvedStates, fixKinds } = looks;
  const overview = useMemo(() => projectOverview({
    documents: project.documents, lookStates: states, resolvedStates, fixKinds, looksKnown, deliveryRead, receipt, heads, ...(sameContent ? { sameContent } : {}),
  }), [project.documents, states, resolvedStates, fixKinds, looksKnown, deliveryRead, receipt, heads, sameContent]);
  return { overview, receipt, heads };
}
