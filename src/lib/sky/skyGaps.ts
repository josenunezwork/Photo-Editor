/**
 * The sky between the leaves of a tree.
 *
 * A gap has the color of the open sky close by, and all around it is much darker. One gap leads to the next one, so a
 * whole crown is searched and not the rest of the photo. A window can look the same, but it is a plain rectangle.
 */

interface GapInput {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** 1 where the sky was found. The gaps are added here. */
  readonly inside: Uint8Array;
  /** 1 where the sky goes on behind what stands in front (`skyBehind`). */
  readonly behind: Uint8Array;
  /** The last row of each column that can be sky. */
  readonly lowestRow: Int32Array;
  readonly w: number;
  readonly h: number;
  /** How far the wish for less or more sky lies from the usual one. */
  readonly strictDelta: number;
  readonly isPerson: (i: number) => boolean;
}

export function addSkyGaps({ r, g, b, inside, behind, lowestRow, w, h, strictDelta, isPerson }: GapInput): void {
  const n = w * h;
  const light = (i: number): number => 0.3 * r[i]! + 0.59 * g[i]! + 0.11 * b[i]!;
  const most = 0.2 * (1 - 0.4 * strictDelta);
  const isLikeSky = (i: number, sky: number): boolean => (
    Math.hypot(r[i]! - r[sky]!, g[i]! - g[sky]!, b[i]! - b[sky]!) <= most && light(i) >= light(sky) - 0.18 && !isPerson(i)
  );
  const beside = (i: number, side: number): number => {
    const x = i % w;
    if (side === 0) return x > 0 ? i - 1 : -1;
    if (side === 1) return x + 1 < w ? i + 1 : -1;
    const next = side === 2 ? i - w : i + w;
    return next < n ? next : -1;
  };

  // Far below the edge of the sky in most columns, a light spot is a window or a puddle.
  const ends: number[] = [];
  for (let x = 0; x < w; x += 1) for (let y = h - 1; y >= 0; y -= 1) if (inside[y * w + x]) { ends.push(y); break; }
  const lowest = Math.max(ends.sort((one, other) => one - other)[ends.length >> 1] ?? 0, h * 0.5) + h * 0.14;

  const seen = new Uint8Array(n);
  /** The gap around one pixel, or null for something else that is as light as the sky. */
  const gapAround = (start: number, sky: number): number[] | null => {
    const gap = [start];
    seen[start] = 1;
    let left = w, right = 0, top = h, bottom = 0, lightSum = 0, ringSum = 0, ring = 0, isWhole = true;
    for (let k = 0; k < gap.length; k += 1) {
      const i = gap[k]!, x = i % w, y = (i - x) / w;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      lightSum += light(i);
      for (let side = 0; side < 4; side += 1) {
        const next = beside(i, side);
        if (next < 0 || inside[next]) continue;
        if (isLikeSky(next, sky)) {
          if (!seen[next]) { seen[next] = 1; gap.push(next); }
          else if (gap.length > n * 0.012) isWhole = false;
          continue;
        }
        // The pixel right at the gap is mixed, the one behind it is a leaf.
        const leaf = beside(next, side);
        if (leaf < 0 || isLikeSky(leaf, sky)) continue;
        ringSum += light(leaf);
        ring += 1;
      }
      if (gap.length > n * 0.012) return null;
    }
    const isRectangle = gap.length >= 24 && gap.length >= (right - left + 1) * (bottom - top + 1) * 0.82;
    if (!isWhole || isRectangle || ring === 0 || bottom >= lowest) return null;
    const around = ringSum / ring;
    return around <= 0.46 && lightSum / gap.length - around >= 0.22 ? gap : null;
  };

  // The search goes through what is darker than the sky, from the open sky and from each gap that it finds.
  const reach = Math.max(8, Math.round(h * 0.14));
  const further = new Uint16Array(n), nearest = new Int32Array(n);
  const search: number[] = [];
  const add = (i: number, rest: number, sky: number): void => { further[i] = rest; nearest[i] = sky; search.push(i); };
  for (let i = 0; i < n; i += 1) if (inside[i]) further[i] = reach;
  for (let i = 0; i < n; i += 1) {
    if (inside[i] && [0, 1, 2, 3].some((side) => { const next = beside(i, side); return next >= 0 && !inside[next]; })) add(i, reach, i);
  }
  for (let k = 0; k < search.length; k += 1) {
    const i = search[k]!, rest = further[i]! - 1, sky = nearest[i]!;
    for (let side = 0; side < 4; side += 1) {
      const next = beside(i, side);
      if (next < 0 || further[next]! >= rest || !behind[next] || next >= (lowestRow[next % w]! + 1) * w) continue;
      const gap = !inside[next] && !seen[next] && isLikeSky(next, sky) ? gapAround(next, sky) : null;
      if (gap) for (const pixel of gap) { inside[pixel] = 1; add(pixel, reach, sky); }
      else if (light(next) < Math.max(0.46, light(sky) - 0.18)) add(next, rest, sky);
    }
  }
}
