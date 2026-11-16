import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_VERSION_SAVE_COPY = {
  title: 'Save Version',
  source: (title: string, project: string, revision: number, fidelity: string) => `“${title}” in “${project}” · revision ${revision} · ${fidelity}`,
  assessing: 'Checking snapshot capacity…',
  confirming: 'Review the flattened snapshot before saving.',
  confirmingEviction: 'Review version retention before saving.',
  capturing: 'Capturing the selected revision…',
  attaching: 'Attaching the captured snapshot…',
  saved: (count: number) => `Version saved. ${countNoun(count, 'earlier version')} retained.`,
  evictionTitle: 'Version Limit Reached',
  evictionBody: (description: string, bytesLabel: string, maxUnpinned: number) =>
    `Saving this version will remove ${description} (${bytesLabel}) because ${countNoun(maxUnpinned, 'unpinned version')} are already saved for this photo. Choose Keep Forever & Save to pin that version so it is never automatically removed, or Replace Oldest & Save to remove it.`,
  evictionCancel: 'Cancel',
  evictionKeepForever: 'Keep Forever & Save',
  evictionReplaceOldest: 'Replace Oldest & Save',
  notAttached: 'The snapshot was captured but was not attached to the project. The target may be missing or no longer accept versions.',
  unconfirmed: 'The version save is unconfirmed. Attachment was requested and may have completed. Inspect Versions before starting another save.',
  blocked: 'The version was not attached to the project.',
  failed: 'The snapshot could not be prepared.',
  retry: 'Try Again',
  dismiss: 'Dismiss',
  view: 'View Versions',
  viewNotice: 'View Versions opens current cached Library metadata and clears photo filters while preserving selected documents. It performs no save or restore.',
  unavailable: 'Versions could not be opened for this target. Its current cached Library entry may be missing or busy.',
  shown: 'Opened current cached Versions. Photo filters were cleared; selected documents were preserved.',
  busy: 'Versions were not opened because this project is busy. Use its Versions control after the current work finishes.',
} as const;
