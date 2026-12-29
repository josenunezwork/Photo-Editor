import type { ProjectExportActivityDelivery, ProjectExportReceipt, ProjectExportReceiptStatus } from '@/lib/library/projectExportActivity';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

const WEB_DELIVERY: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'Sent to Downloads',
  zip: 'ZIP sent to Downloads',
  folder: 'Saved to folder',
};
const DESKTOP_DELIVERY: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'Saved to Downloads',
  zip: 'Saved ZIP',
  folder: 'Saved to folder',
};
const WEB_DONE: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'sent',
  zip: 'sent',
  folder: 'saved',
};
const DESKTOP_DONE: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'saved',
  zip: 'saved',
  folder: 'saved',
};

/** Recents' list of export attempts. A receipt records a request and its outcome, never that files are still in place. */
export const PROJECT_EXPORT_ACTIVITY_COPY = {
  heading: 'Project Exports',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get description(): string {
    return savesGoStraightToDownloads()
      ? 'Exports saved on this Mac'
      : 'What each export on this device sent. It does not show whether the files are still there.';
  },
  unavailableProject: 'Project no longer available',
  archived: 'Archived',
  showAll: (count: number) => `Show all ${countNoun(count, 'export')}`,
  showFewer: 'Show fewer exports',
  openLabel: (projectName: string, summary: string) => `Open ${projectName} · ${summary}`,
  /** The one-line result. Only a complete attempt reads as plain delivery; every other state names itself and keeps its counts. */
  summary: (receipt: ProjectExportReceipt, status: ProjectExportReceiptStatus): string => {
    const { delivery, requested, total } = receipt;
    const desktop = savesGoStraightToDownloads();
    const deliveryLabel = desktop ? DESKTOP_DELIVERY[delivery] : WEB_DELIVERY[delivery];
    const doneLabel = desktop ? DESKTOP_DONE[delivery] : WEB_DONE[delivery];
    const ofTotal = `${countText(requested)} of ${countNoun(total, 'photo')}`;
    switch (status) {
      case 'complete': {
        if (receipt.skippedExisting) {
          const already = `${countText(receipt.skippedExisting)} ${receipt.skippedExisting === 1 ? 'was' : 'were'} already there`;
          return requested > 0 ? `${deliveryLabel} · ${countText(requested)} saved · ${already}` : `${deliveryLabel} · ${already}`;
        }
        return `${deliveryLabel} · ${countNoun(total, 'photo')}`;
      }
      case 'partial': return `${deliveryLabel} · ${ofTotal}`;
      case 'failed': return `Export failed · ${ofTotal} ${doneLabel}`;
      case 'stopped': return `Export stopped · ${ofTotal} ${doneLabel}`;
      case 'unconfirmed': return `Export unconfirmed · ${ofTotal} ${doneLabel}`;
      // A browser close can outrun the last localStorage flush, so a positive count is a lower bound until verified.
      case 'interrupted': return requested > 0
        ? `Export interrupted · at least ${ofTotal} ${WEB_DONE[delivery]}`
        : `Export interrupted · ${ofTotal} ${WEB_DONE[delivery]}`;
    }
  },
  /** Counts that kept the attempt from being complete; empty for a complete attempt. */
  detail: (receipt: ProjectExportReceipt, status: ProjectExportReceiptStatus): string => [
    receipt.failed > 0 ? `${countNoun(receipt.failed, 'photo')} to check` : '',
    receipt.unrequested > 0 ? `${countNoun(receipt.unrequested, 'photo')} ${status === 'unconfirmed' || status === 'interrupted' ? 'not confirmed' : 'not exported'}` : '',
  ].filter(Boolean).join(' · '),
} as const;
