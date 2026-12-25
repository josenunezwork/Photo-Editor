import { RESULT_BAR_SEAT, resultBarSideRoom, resultBarStack } from '@/lib/shell/canvasFitInsets';

interface Rect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/**
 * Canvas margins get first choice; the bottom fallback leaves the view controls their own row. A photo at Fit always has
 * the room over it (`resultBarRoom`), so the fallback is for a photo somebody moved or zoomed by hand.
 *
 * `bar.height` is the height of the bar's button row alone, not of the whole bar: the status lines under the buttons
 * come and go as the draft is checked, and measuring them here moved the bar between the top and the bottom of the
 * photo while the person was reaching for Keep. `grow` says which way those lines extend so the button row never moves:
 * down from a top seat, up from a bottom seat, where growing down would run into the view controls. A top seat stands
 * as far off the photo as the margin allows, up to the room of what hangs under it, so that hangs beside the photo, not
 * over it: one line, or the drafts and corrections too where the sides have no room for them.
 */
export function generalImageResultPlacement(photo: Rect, host: Readonly<{ width: number; height: number }>, bar: Readonly<{ width: number; height: number }>) {
  const { gap, edge: inset, line } = RESULT_BAR_SEAT;
  const sideRoom = resultBarSideRoom(host.width, bar.width);
  const stack = resultBarStack(host.width);
  const above = photo.top - gap - bar.height;
  const below = photo.top + photo.height + gap;
  const seatAbove = above >= inset && above + bar.height <= host.height - inset;
  const top = seatAbove ? Math.max(inset, above - (sideRoom === null ? stack.height : line))
    : below >= inset && below + bar.height <= host.height - 60 ? below
      : Math.max(inset, host.height - bar.height - 60);
  const left = Math.max(inset, (host.width - bar.width) / 2);
  return { left, top, grow: seatAbove ? 'down' as const : 'up' as const, sideRoom, stackRoom: stack.room };
}
