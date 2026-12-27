import { countNoun, countText } from '@/lib/shell/copyFormat';

export const PROJECT_METHOD_SAMPLE_FILTER_COPY = {
  label: 'Find a sample',
  placeholder: 'Find a photo',
  matches: (shown: number, total: number) => `${countText(shown)} of ${countNoun(total, 'photo')} match`,
  noMatch: 'No photo matches that name. Try fewer letters.',
  clear: 'Clear',
} as const;
