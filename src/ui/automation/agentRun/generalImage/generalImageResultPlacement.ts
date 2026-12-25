interface Rect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** One row of chips under the bar, with its gap. */
const STACK_ROOM = 34;
/** The least room on each side of the bar for the drafts and the corrections to stand there, off the middle of the photo. */
const SIDE_ROOM_MIN = 200;

/**
 * Canvas margins get first choice; the bottom fallback leaves the view controls their own row.
 *
 * `bar.height` is the height of the bar's button row alone, not of the whole bar: the status lines under the buttons
 * come and go as the draft is checked, and measuring them here moved the bar between the top and the bottom of the
 * photo while the person was reaching for Keep. `grow` says which way those lines extend so the button row never moves:
 * down from a top seat, up from a bottom seat, where growing down would run into the view controls. A top seat stands
 * as far off the photo as the margin allows, up to `STACK_ROOM`, so its row of chips hangs beside the photo, not over it.
 */
export function generalImageResultPlacement(photo: Rect, host: Readonly<{ width: number; height: number }>, bar: Readonly<{ width: number; height: number }>) {
  const gap = 6;
  const inset = 8;
  const above = photo.top - gap - bar.height;
  const below = photo.top + photo.height + gap;
  const seatAbove = above >= inset && above + bar.height <= host.height - inset;
  const top = seatAbove ? Math.max(inset, above - STACK_ROOM)
    : below >= inset && below + bar.height <= host.height - 60 ? below
      : Math.max(inset, host.height - bar.height - 60);
  const left = Math.max(inset, (host.width - bar.width) / 2);
  const beside = Math.floor(left - inset - gap);
  return { left, top, grow: seatAbove ? 'down' as const : 'up' as const, sideRoom: beside >= SIDE_ROOM_MIN ? beside : null };
}
