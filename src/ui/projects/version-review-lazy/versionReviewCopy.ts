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
  head: 'Current version',
  version: 'Selected version',
  details: 'Details',
  original: 'Original',
  originalNotice: 'The linked original is read-only. No copy of the original is stored.',
  choose: 'Saved version to review',
  fitted: 'Zoom and pan stay synchronized across both versions. Choose 100% to inspect full-resolution detail. The checkerboard shows transparency.',
  compareModeLabel: 'Comparison layout',
  sideBySide: 'Side by Side',
  split: 'Split',
  zoomGroupLabel: 'Comparison zoom controls',
  fit: 'Fit',
  halfSize: '50%',
  actualSize: '100%',
  doubleSize: '200%',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  centerView: 'Center',
  zoomPercent: (scale: number, fitted: boolean) =>
    `${Math.max(1, Math.round(scale * 100)).toString()}%${fitted ? ' · Fit' : ''}`,
  splitSliderLabel: 'Before and after split position',
  splitValueText: (percent: number) => `${Math.round(percent).toString()}% current version`,
  panHint: 'Drag either preview or use Arrow keys to pan both versions together. Scroll to zoom.',
  loading: 'Reading the saved preview…',
  missing: 'This version’s preview is unavailable on this device.',
  corrupt: 'This version could not be read. Its preview cannot be shown.',
  oversize: 'This photo is too large to preview here. Choose Open Copy to inspect it in the editor.',
  displayUnavailable: 'This browser could not prepare the fitted preview. The saved snapshot has not changed.',
  open: 'Open Copy',
  restore: 'Restore…',
  actionNotice: 'Open Copy creates a new editing tab. Restore replaces the current version after you confirm.',
  added: (time: number) => `Added ${timeText(time)}`,
  saved: (time: number) => `Saved ${timeText(time)}`,
  snapshot: (id: string) => `Snapshot identity: ${id}`,
  image: (role: string, title: string, _snapshotId: string, metadata?: VersionReviewMetadata) =>
    `${role} for “${title}”${metadata ? ` · ${dimensionText(metadata.width, metadata.height)}` : ''}`,
  metadata: (metadata: VersionReviewMetadata) => `${dimensionText(metadata.width, metadata.height)} · ${metadata.fidelity === 'original' ? 'Original' : metadata.fidelity === 'editable' ? 'Editable' : 'Flattened'}`,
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
