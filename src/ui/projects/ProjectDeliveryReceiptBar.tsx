import { useMemo, useSyncExternalStore } from 'react';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  diffProjectDeliveryState,
  readProjectDeliveryHeads,
  subscribeProjectDeliveryLedger,
} from '@/lib/library/projectDeliveryLedger';
import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
} from '@/lib/library/projectExportActivity';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { PROJECT_EXPORT_ACTIVITY_COPY as RECEIPT_COPY } from '@/ui/hub/projectExportActivityCopy';

import { PROJECT_DELIVERY_LEDGER_COPY as COPY } from './projectDeliveryLedgerCopy';
import { projectDeliverableDocuments } from './projectDeliverableDocuments';

const subscribeBoth = (listener: () => void) => {
  const offActivity = subscribeProjectExportActivity(listener);
  const offLedger = subscribeProjectDeliveryLedger(listener);
  return () => { offActivity(); offLedger(); };
};

/**
 * One quiet row in Project Detail: the newest export attempt for this project on this device, named by its honest
 * status, and how many photos changed or were added since their last delivery.
 */
export function ProjectDeliveryReceiptBar({ project, documents, disabled = false, lookStates, onExportChanged }: {
  project: Pick<LibraryProject, 'id' | 'createdAt'>;
  /** The photos an export could include, in the order an export would use. */
  documents: readonly LibraryDocumentRef[];
  disabled?: boolean;
  /** Held and need-a-check photos are not delivered by the next export, so they never count as changed. */
  lookStates?: ReadonlyMap<string, ProjectPhotoLookState>;
  onExportChanged: (changed: readonly LibraryDocumentRef[]) => void;
}) {
  const receipts = useSyncExternalStore(subscribeBoth, readProjectExportActivity, readProjectExportActivity);
  const heads = useSyncExternalStore(subscribeBoth,
    () => readProjectDeliveryHeads(project.id, project.createdAt), () => readProjectDeliveryHeads(project.id, project.createdAt));
  const receipt = receipts.find(entry => entry.projectId === project.id && entry.projectCreatedAt === project.createdAt);
  const state = useMemo(() => heads ? diffProjectDeliveryState(projectDeliverableDocuments(documents, lookStates), heads) : null,
    [documents, heads, lookStates]);
  if (!receipt) return null;
  const status = projectExportReceiptStatus(receipt);
  const changed = state?.changedOrNew ?? [];
  return (
    <section aria-label={COPY.region} title={COPY.meaning}
      className="flex min-h-8 min-w-0 items-center gap-2 text-[11px] text-secondary"
      data-delivery-status={status} data-project-delivery-receipt="true">
      <p className="min-w-0 flex-1 truncate">
        <span className="text-muted">{COPY.lastExport} · {formatRecentRelativeTime(receipt.at)} · </span>
        <span>{RECEIPT_COPY.summary(receipt, status)}</span>
        {state ? <span className="text-muted"> · {changed.length > 0 ? COPY.changedSince(changed.length) : COPY.noneChanged}</span> : null}
      </p>
      {changed.length > 0 ? (
        <button type="button" disabled={disabled}
          aria-label={COPY.exportChangedLabel(changed.length)}
          className="focus-ring inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded border border-border bg-panel-raised px-2 text-[11px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
          data-project-export-changed="true"
          onClick={() => onExportChanged(changed)}>
          {COPY.exportChanged(changed.length)}
        </button>
      ) : null}
    </section>
  );
}
