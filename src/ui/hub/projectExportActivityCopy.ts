import type { ProjectExportActivityDelivery, ProjectExportReceipt, ProjectExportReceiptStatus } from '@/lib/library/projectExportActivity';
import { countNoun } from '@/lib/shell/copyFormat';

const DELIVERY: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'Downloads requested',
  zip: 'ZIP requested',
  folder: 'Saved to folder',
};
const DONE: Record<ProjectExportActivityDelivery, string> = {
  downloads: 'requested',
  zip: 'requested',
  folder: 'saved',
};

/** Recents' list of export attempts. A receipt records a request and its outcome, never that files are still in place. */
export const PROJECT_EXPORT_ACTIVITY_COPY = {
  heading: 'Project exports',
  description: 'What each export on this device requested. It does not show whether the files are still there.',
  unavailableProject: 'Project no longer available',
  openLabel: (projectName: string, summary: string) => `Open ${projectName} · ${summary}`,
  /** The one-line result. Only a complete attempt reads as plain delivery; every other state names itself and keeps its counts. */
  summary: (receipt: ProjectExportReceipt, status: ProjectExportReceiptStatus): string => {
    const { delivery, requested, total } = receipt;
    const ofTotal = `${requested.toString()} of ${countNoun(total, 'photo')}`;
    switch (status) {
      case 'complete': return `${DELIVERY[delivery]} · ${countNoun(total, 'photo')}`;
      case 'partial': return `${DELIVERY[delivery]} · ${ofTotal}`;
      case 'failed': return `Export failed · ${ofTotal} ${DONE[delivery]}`;
      case 'stopped': return `Export stopped · ${ofTotal} ${DONE[delivery]}`;
      case 'unconfirmed': return `Export unconfirmed · ${ofTotal} ${DONE[delivery]}`;
    }
  },
  /** Counts that kept the attempt from being complete; empty for a complete attempt. */
  detail: (receipt: ProjectExportReceipt, status: ProjectExportReceiptStatus): string => [
    receipt.failed > 0 ? `${countNoun(receipt.failed, 'photo')} to check` : '',
    receipt.unrequested > 0 ? `${countNoun(receipt.unrequested, 'photo')} ${status === 'unconfirmed' ? 'not confirmed' : 'not exported'}` : '',
  ].filter(Boolean).join(' · '),
} as const;
