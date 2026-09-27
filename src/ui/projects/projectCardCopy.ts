import type { ProjectColorTag } from '@/lib/library/types';

export const PROJECT_CARD_COPY = {
  colorLabel: 'Color Label',
  noColorLabel: 'No Color Label',
  importPreparing: 'Preparing dropped files…',
  importStopping: 'Stopping import…',
  importBusy: 'An import is already in progress for this project.',
  importStoppedBeforeAdding: 'Stopped before adding any files.',
  importUnsupported: 'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.',
  importFailed: 'Could not add the dropped files.',
  stopPreparingTooltip: 'Stop before adding files',
} as const;

export function projectCardStopLabel(projectName: string, phase: 'preparing' | 'adding' | 'stopping'): string {
  if (phase === 'preparing') return `Stop preparing files for ${projectName}`;
  if (phase === 'stopping') return `Stopping import for ${projectName}`;
  return `Stop adding files to ${projectName}`;
}

export function projectColorOptionLabel(tag: ProjectColorTag): string {
  return `${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
}

export function projectCardProgressCopy(projectName: string, done: number, total: number) {
  return {
    label: `Processing files for ${projectName}`,
    text: `Processed ${done} of ${total} ${total === 1 ? 'file' : 'files'}`,
  };
}
