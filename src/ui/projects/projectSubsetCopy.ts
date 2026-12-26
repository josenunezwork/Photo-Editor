import { fittingProjectName } from '@/lib/library/projectNames';
import { countText, countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_SUBSET_COPY = {
  launch: 'Create Project from Selected…',
  title: 'Create Project from Selected',
  dialogTitle: (count: number) => `New Project from ${countNoun(count, 'Photo')}`,
  subtitle: (sourceName: string | null) =>
    sourceName ? `From ${sourceName} · shared on this device` : 'Shared on this device',
  description: 'Create a project on this device from the selected photos, sharing their saved versions and original files. Notes, briefs and Cloud backup settings are not copied. This is not a separate backup.',
  scope: (total: number, hidden: number) =>
    hidden > 0
      ? `${countNoun(total, 'selected photo')} · ${countNoun(hidden, 'hidden photo')} included`
      : countNoun(total, 'selected photo'),
  selectedPhotos: 'Selected photos',
  name: 'Project name',
  namePlaceholder: (sourceName: string | null) =>
    sourceName ? fittingProjectName(sourceName, ' — Selection') : 'Untitled selection',
  detailsSummary: 'What is copied',
  factShared: 'Photos share saved versions and originals on this device',
  factNotCopied: 'Notes, briefs and Cloud backup settings are not copied',
  factNotBackup: 'This is not a separate backup',
  create: 'Create Project',
  createWithCount: (count: number) =>
    count > 0 ? `Create Project (${countText(count)})` : 'Create Project',
  open: 'Open Project',
  cancel: 'Cancel',
  close: 'Close',
  return: 'Return to Selection',
  loading: 'Loading…',
  unavailable: 'This tool couldn’t load. Check your connection, or reload if the editor was just updated, then open it again.',
  busy: 'Finish the current project work before creating this project.',
  preparing: 'Checking the source project…',
  pending: 'Creating the project…',
  created: (name: string, count: number) => `Created “${name}” with ${countNoun(count, 'photo')}.`,
  recovered: (name: string, count: number) => `Created “${name}” with ${countNoun(count, 'photo')}.`,
  cacheFailed: 'The project was saved. Reopen Projects to see it; avoid creating a duplicate.',
  absent: 'The created project is no longer available in Projects.',
  unconfirmed: 'Creating the project was interrupted. Check Projects before creating it again.',
  sourceUnavailable: 'This project could not be read. Reopen Projects and try again.',
  openFailed: 'The project was created, but it did not open. Choose Open Project to try again without creating another project.',
  sourceChanged: 'Some selected photos are no longer available. Review your selection and try again.',
  placeholder: 'Some selected photos are not on this device. Leave them out, or get them first.',
  refused: 'The project was not created. Return to the selection, review it and try again.',
} as const;
