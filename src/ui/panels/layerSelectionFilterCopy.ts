import { countNoun } from '@/lib/shell/copyFormat';

export function selectedLayersOutsideFilteredViewNotice(count: number): { message: string; actionLabel: string } {
  const singular = count === 1;

  return {
    message: countNoun(count, 'selected layer') + (singular ? ' is' : ' are')
      + ' outside this filtered view. Duplicate and Delete still include ' + (singular ? 'it.' : 'them.'),
    actionLabel: 'Clear Filters',
  };
}
