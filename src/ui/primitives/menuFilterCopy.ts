import { countNoun } from '@/lib/shell/copyFormat';

export const MENU_FILTER_COPY = {
  placeholder: 'Type to filter',
  none: 'Nothing found',
  searchAll: (words: string) => `Search all commands for “${words}”`,
  found: (count: number) => count === 0 ? 'Nothing found' : countNoun(count, 'match', 'matches'),
};
