import { countNoun, countText } from '@/lib/shell/copyFormat';

/**
 * The words of the left-alone line under the suggested look. The line only counts what the person chose: it never
 * says which photos, why, or what share, because the app does not sort the photos for them.
 *
 * Reached through the lazy strip only. Nothing project Ask reads may import this file: the Ask chunk has no room.
 */
export const LEFT_ALONE_COPY = {
  /** Photos selected in the grid. `withResult` of them already have a result, which leaving alone does not touch. */
  selected: (selected: number, withResult: number) => withResult <= 0 ? `${countText(selected)} selected.`
    : `${countText(selected)} selected. ${countText(withResult)} already ${withResult === 1 ? 'has a result and stays as it is' : 'have a result and stay as they are'}.`,
  /** Takes the selected photos out of the look. The count is the photos it will act on, so it is never a surprise. */
  leaveAlone: (count: number) => `Leave Alone (${countText(count)})`,
  /** On the selection bar, beside the same count. */
  leaveAloneShort: 'Leave Alone',
  leftAlone: (count: number, total: number) => count >= total && total > 1 ? `All ${countNoun(total, 'photo')} are left alone.`
    : `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} left alone.`,
  /** Narrows the grid to the photos left alone. */
  show: (count: number) => count === 1 ? 'Show It' : 'Show Them',
  showing: (count: number) => `Showing the ${countText(count)} left alone.`,
  /** Brings every photo left alone back under the look. Not named `use…`: the hooks lint reads such a call as a React hook. */
  lookOnThese: (count: number) => count === 1 ? 'Use the Look on This Too' : 'Use the Look on These Too',
  showAll: 'Show All',
  /** The short form beside the ready heading after a run. */
  compact: (count: number) => `${countText(count)} left alone`,
  compactShow: 'Show',
  /** A control's accessible name: its own label first (so speech input still finds it), then the count it acts on. */
  named: (label: string, count: number) => `${label} (${countText(count)})`,
} as const;
