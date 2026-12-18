import type { MouseEvent, PointerEvent } from 'react';
import { SET_ASIDE_COPY } from './setAsideCopy';

/**
 * The grid tile's "Not This One" pill. The tile opens on click and starts a drag on pointer down, so both stop here;
 * the words are the control, with no icon-only form.
 */
export function NotThisOne({ onPress, tabIndex }: { onPress: () => void; tabIndex?: number }) {
  return (
    <button className="focus-ring inline-flex h-6 items-center rounded border border-border bg-panel px-2 text-[11px] font-medium text-secondary shadow-sm transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
      data-not-this-one="" tabIndex={tabIndex} title={SET_ASIDE_COPY.tooltip} type="button"
      onClick={(event: MouseEvent) => { event.stopPropagation(); onPress(); }}
      onPointerDown={(event: PointerEvent) => { event.stopPropagation(); }}>
      {SET_ASIDE_COPY.notThisOne}
    </button>
  );
}
