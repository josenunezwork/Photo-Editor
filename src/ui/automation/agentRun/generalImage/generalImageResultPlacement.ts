interface Rect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/**
 * Canvas margins get first choice; the bottom fallback leaves the view controls their own row.
 *
 * `bar.height` is the height of the bar's button row alone, not of the whole bar: the status lines under the buttons
 * come and go as the draft is checked, and measuring them here moved the bar between the top and the bottom of the
 * photo while the person was reaching for Keep. `grow` says which way those lines extend so the button row never moves:
 * down from a top seat, up from a bottom seat, where growing down would run into the view controls.
 */
export function generalImageResultPlacement(photo: Rect, host: Readonly<{ width: number; height: number }>, bar: Readonly<{ width: number; height: number }>) {
  const gap = 6;
  const inset = 8;
  const above = photo.top - gap - bar.height;
  const below = photo.top + photo.height + gap;
  const top = above >= inset && above + bar.height <= host.height - inset ? above
    : below >= inset && below + bar.height <= host.height - 60 ? below
      : Math.max(inset, host.height - bar.height - 60);
  return { left: Math.max(inset, (host.width - bar.width) / 2), top, grow: top === above ? 'down' as const : 'up' as const };
}
