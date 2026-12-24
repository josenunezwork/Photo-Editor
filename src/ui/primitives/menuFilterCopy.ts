export const MENU_FILTER_COPY = {
  placeholder: 'Type to filter',
  none: 'Nothing found',
  found: (count: number) => count === 0 ? 'Nothing found' : count === 1 ? '1 match' : `${count.toString()} matches`,
};
