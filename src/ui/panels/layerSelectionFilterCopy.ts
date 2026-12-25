import { countNoun } from '@/lib/shell/copyFormat';

export function selectedLayersOutsideFilteredViewNotice(count: number): string {
  const singular = count === 1;

  return countNoun(count, 'selected layer') + (singular ? ' is' : ' are')
    + ' outside this filtered view. Duplicate and Delete still include ' + (singular ? 'it.' : 'them.');
}
