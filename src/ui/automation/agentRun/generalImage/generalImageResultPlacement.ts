interface Rect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** Canvas margins get first choice; the bottom fallback leaves the view controls their own row. */
export function generalImageResultPlacement(photo: Rect, host: Readonly<{ width: number; height: number }>, bar: Readonly<{ width: number; height: number }>) {
  const gap = 6;
  const inset = 8;
  const above = photo.top - gap - bar.height;
  const below = photo.top + photo.height + gap;
  const top = above >= inset && above + bar.height <= host.height - inset ? above
    : below >= inset && below + bar.height <= host.height - 60 ? below
      : Math.max(inset, host.height - bar.height - 60);
  return { left: Math.max(inset, (host.width - bar.width) / 2), top };
}
