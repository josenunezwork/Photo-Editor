import type { MouseEvent, PointerEvent } from 'react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ON_PHOTO_CHIP } from '@/ui/projects/projectButtonStyles';
import { SET_ASIDE_COPY } from './setAsideCopy';

/**
 * The grid tile's "Not This One" pill. The tile opens on click and starts a drag on pointer down, so both stop here;
 * the words are the control, with no icon-only form.
 */
export function NotThisOne({ onPress, tabIndex }: { onPress: () => void; tabIndex?: number }) {
  return (
    <Tooltip content={SET_ASIDE_COPY.tooltip} side="top">
      <button className={ON_PHOTO_CHIP} data-not-this-one="" tabIndex={tabIndex} type="button"
        onClick={(event: MouseEvent) => { event.stopPropagation(); onPress(); }}
        onPointerDown={(event: PointerEvent) => { event.stopPropagation(); }}>
        {SET_ASIDE_COPY.notThisOne}
      </button>
    </Tooltip>
  );
}
