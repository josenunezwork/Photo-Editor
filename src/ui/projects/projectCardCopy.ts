import type { ProjectColorTag } from '@/lib/library/types';

export const PROJECT_CARD_COPY = {
  colorLabel: 'Color Label',
  noColorLabel: 'No Color Label',
} as const;

export function projectColorOptionLabel(tag: ProjectColorTag): string {
  return `${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
}

export function projectCardProgressCopy(projectName: string, done: number, total: number) {
  return {
    label: `Processing files for ${projectName}`,
    text: `Processed ${done} of ${total} ${total === 1 ? 'file' : 'files'}`,
  };
}
