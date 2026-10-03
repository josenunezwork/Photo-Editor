import { dimensionText } from '@/lib/shell/copyFormat';
import type { VersionReviewMetadata, VersionReviewPreview } from './versionReviewModel';

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
});
function timeText(time: number): string {
  const date = new Date(time);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : 'Time unavailable';
}

export const VERSION_REVIEW_COPY = {
  head: 'Current Saved Library Head',
  version: 'Chosen Saved Version',
  choose: 'Saved version to review',
  fitted: 'Each preview fits independently. Different sizes are not aligned for pixel comparison. The checkerboard shows transparency.',
  local: 'Review reads local saved composites only. It does not open tabs, change the project or transfer Cloud content.',
  loading: 'Reading the saved preview…',
  missing: 'This exact saved composite is missing or unreadable on this device. No thumbnail or newer snapshot is substituted.',
  corrupt: 'This saved snapshot’s metadata or composite is inconsistent. Its preview cannot be shown.',
  oversize: 'This saved preview exceeds the local review memory allowance. Use the existing Open Copy action to inspect it separately.',
  displayUnavailable: 'This browser could not prepare the fitted preview. The saved snapshot has not changed.',
  open: 'Open Copy',
  restore: 'Restore…',
  actionNotice: 'Open Copy uses a new editor tab. Restore opens the existing confirmation. Both recheck the selected saved source.',
  added: (time: number) => `Library reference added ${timeText(time)}. The saved head’s save time is not recorded.`,
  saved: (time: number) => `Version archived ${timeText(time)}`,
  snapshot: (id: string) => `Snapshot identity: ${id}`,
  image: (role: string, title: string, snapshotId: string, metadata?: VersionReviewMetadata) =>
    `${role} for “${title}” · Snapshot identity: ${snapshotId}${metadata ? ` · ${dimensionText(metadata.width, metadata.height)}` : ''}`,
  metadata: (metadata: VersionReviewMetadata) => `${dimensionText(metadata.width, metadata.height)} · ${metadata.fidelity === 'editable' ? 'Editable' : 'Flattened'}`,
  fidelity: (fidelity?: 'editable' | 'flattened') => fidelity === 'editable' ? 'Editable' : fidelity === 'flattened' ? 'Flattened' : 'Legacy snapshot',
} as const;

export function versionReviewPreviewStatus(label: string, preview: VersionReviewPreview): string {
  return `${label}: ${preview.status === 'ready' ? VERSION_REVIEW_COPY.metadata(preview.metadata) : versionReviewPreviewMessage(preview)}`;
}

export function versionReviewPreviewMessage(preview: VersionReviewPreview): string {
  return preview.status === 'loading' ? VERSION_REVIEW_COPY.loading
    : preview.status === 'missing' ? VERSION_REVIEW_COPY.missing
      : preview.status === 'corrupt' ? VERSION_REVIEW_COPY.corrupt
        : preview.status === 'oversize' ? VERSION_REVIEW_COPY.oversize
          : preview.status === 'display-unavailable' ? VERSION_REVIEW_COPY.displayUnavailable : '';
}
