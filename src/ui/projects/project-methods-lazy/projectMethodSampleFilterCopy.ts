import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_METHOD_SAMPLE_FILTER_COPY = {
  label: 'Find a sample',
  placeholder: 'Photo name',
  matches: (shown: number, total: number) => `${shown} of ${countNoun(total, 'photo')} match`,
  noMatch: 'No photo matches that name.',
  clear: 'Clear',
} as const;
