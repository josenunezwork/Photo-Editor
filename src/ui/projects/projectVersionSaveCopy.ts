import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_VERSION_SAVE_COPY = {
  title: 'Save Version',
  source: (title: string, project: string, fidelity: string) => `“${title}” in “${project}”${fidelity === 'flattened' ? ' · flattened' : ''}`,
  assessing: 'Checking available storage…',
  confirming: 'Review the flattened copy before saving.',
  confirmingEviction: 'Review which version will be removed before saving.',
  capturing: 'Preparing this version…',
  attaching: 'Saving this version…',
  saved: (count: number) => `Version saved. ${countNoun(count, 'earlier version')} kept.`,
  notAttached: 'This version could not be added to the project. Check the photo and try again.',
  unconfirmed: 'Saving was interrupted. Check Versions before saving again.',
  blocked: 'This version could not be added to the project.',
  failed: 'This version could not be prepared, and your open photo is unchanged. Try Save Version again.',
  retry: 'Try Again',
  evictionTitle: 'Version Limit Reached',
  evictionBody: (description: string, bytesLabel: string, maxUnpinned: number) =>
    `This photo already has ${countNoun(maxUnpinned, 'version')}. Saving removes ${description} (${bytesLabel}).`,
  evictionCancel: 'Cancel',
  evictionKeepForever: 'Keep Forever & Save',
  evictionReplaceOldest: 'Replace Oldest & Save',
  dismiss: 'Dismiss',
  view: 'View Versions',
  viewNotice: 'View Versions shows your saved versions and clears photo filters. Your selection stays in place.',
  unavailable: 'Versions could not be opened. The photo may be unavailable or busy.',
  shown: 'Versions opened. Photo filters were cleared; your selection stayed in place.',
  busy: 'Versions were not opened because this project is busy. Use its Versions control after the current work finishes.',
} as const;
