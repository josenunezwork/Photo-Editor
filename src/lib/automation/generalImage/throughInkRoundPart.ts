const ROUND_BINS = 72;
const ROUND_MIN_RADIUS = 5;
const ROUND_MAX_RADIUS = 42;
/** Rim directions the source must show (120 degrees): a shorter arc does not fix a circle's place and size. */
const ROUND_MIN_VISIBLE_BINS = 24;
const ROUND_MIN_CONTRAST = 16;
/** How far a rim may lie from the fitted circle: one pixel, less on a small part, where a pixel is a real change of size. */
const roundRimTolerance = (radius: number): number => Math.min(1, 0.08 * radius);
const ROUND_FACE_TOLERANCE = 28;

/**
 * Whether the new part at `pt` is the rest of a round part the source shows beside the mark. The circle is found in the
 * source alone, from rim pixels no mark covers; the draft must then carry the same rim, at the same radius and with the
 * same dark-to-light direction, all the way round. A moved, resized or second part has no such rim in the source.
 */
export function completesVisibleRound(
  source: Float32Array, draft: Float32Array, hidden: Uint8Array, width: number, height: number, pt: readonly [number, number],
): boolean {
  const reach = ROUND_MAX_RADIUS;
  const bx = Math.round(pt[0]) - reach, by = Math.round(pt[1]) - reach, side = 2 * reach + 1;
  // Rim pixels vote for the centre lying one radius along their gradient, on either side.
  const rim: { x: number; y: number; ux: number; uy: number }[] = [];
  for (let y = Math.max(1, by - reach); y < Math.min(height - 1, by + side + reach); y++) {
    for (let x = Math.max(1, bx - reach); x < Math.min(width - 1, bx + side + reach); x++) {
      const p = y * width + x;
      if (hidden[p]) continue;
      const gx = source[p + 1]! - source[p - 1]!, gy = source[p + width]! - source[p - width]!;
      const strength = Math.hypot(gx, gy);
      if (strength >= ROUND_MIN_CONTRAST) rim.push({ x, y, ux: gx / strength, uy: gy / strength });
    }
  }
  const at = (plane: Float32Array, x: number, y: number): number => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return Number.NaN;
    const fx = x - x0, fy = y - y0, p = y0 * width + x0;
    return (plane[p]! * (1 - fx) + plane[p + 1]! * fx) * (1 - fy) + (plane[p + width]! * (1 - fx) + plane[p + width + 1]! * fx) * fy;
  };
  /** The strongest signed step within 3 px of the radius, and how far from the radius it lies; null when there is none. */
  const step = (plane: Float32Array, cx: number, cy: number, radius: number, bin: number): { rise: number; offset: number } | null => {
    const angle = bin * 2 * Math.PI / ROUND_BINS, ux = Math.cos(angle), uy = Math.sin(angle);
    const rises: number[] = [];
    let best = 0;
    for (let d = -3; d <= 3; d += 0.5) {
      const rise = at(plane, cx + ux * (radius + d + 1), cy + uy * (radius + d + 1)) - at(plane, cx + ux * (radius + d - 1), cy + uy * (radius + d - 1));
      if (Number.isNaN(rise)) return null;
      rises.push(rise);
      if (Math.abs(rise) > Math.abs(best)) best = rise;
    }
    if (Math.abs(best) < ROUND_MIN_CONTRAST) return null;
    let sum = 0, n = 0;
    rises.forEach((rise, i) => { if (rise * best >= 0.9 * best * best) { sum += i * 0.5 - 3; n++; } });
    return { rise: best, offset: sum / n };
  };
  const uncovered = (cx: number, cy: number, radius: number): number[] => {
    const bins: number[] = [];
    for (let bin = 0; bin < ROUND_BINS; bin++) {
      const angle = bin * 2 * Math.PI / ROUND_BINS;
      let covered = false;
      for (let d = -4; d <= 4 && !covered; d++) {
        const x = Math.round(cx + Math.cos(angle) * (radius + d)), y = Math.round(cy + Math.sin(angle) * (radius + d));
        covered = x < 0 || y < 0 || x >= width || y >= height || hidden[y * width + x] !== 0;
      }
      if (!covered) bins.push(bin);
    }
    return bins;
  };
  /** No new detail on the face: hidden pixels stay within the tones the source shows at their distance, the others keep theirs. */
  const plainFace = (cx: number, cy: number, radius: number): boolean => {
    const rings = Math.max(1, Math.floor(radius)), low = new Float32Array(rings).fill(256), high = new Float32Array(rings).fill(-1);
    const covered: { ring: number; tone: number }[] = [];
    let odd = 0, face = 0;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
        const ring = Math.floor(Math.hypot(x - cx, y - cy)), p = y * width + x;
        if (ring >= rings) continue;
        face++;
        if (hidden[p]) { covered.push({ ring, tone: draft[p]! }); continue; }
        if (Math.abs(draft[p]! - source[p]!) > ROUND_FACE_TOLERANCE) odd++;
        low[ring] = Math.min(low[ring]!, source[p]!);
        high[ring] = Math.max(high[ring]!, source[p]!);
      }
    }
    // The mark may hide the very middle: it is compared with the nearest distance the source does show.
    for (let ring = rings - 2; ring >= 0; ring--) if (high[ring]! < 0) { low[ring] = low[ring + 1]!; high[ring] = high[ring + 1]!; }
    for (const { ring, tone } of covered) if (tone < low[ring]! - ROUND_FACE_TOLERANCE || tone > high[ring]! + ROUND_FACE_TOLERANCE) odd++;
    return odd <= Math.max(2, 0.01 * face);
  };
  /** Refines a voted circle on the rim the source shows, then asks the draft for the same rim all the way round. */
  const closes = (cx: number, cy: number, radius: number): boolean => {
    for (let pass = 0; pass < 3; pass++) {
      const bins = uncovered(cx, cy, radius);
      if (bins.length < ROUND_MIN_VISIBLE_BINS) return false;
      // Least squares of offset = dr + dx cos + dy sin.
      const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      let shown = 0, on = 0, contrast = 0;
      for (const bin of bins) {
        const found = step(source, cx, cy, radius, bin);
        if (!found) continue;
        shown++;
        contrast += found.rise;
        if (Math.abs(found.offset) <= roundRimTolerance(radius)) on++;
        const angle = bin * 2 * Math.PI / ROUND_BINS, row = [1, Math.cos(angle), Math.sin(angle), found.offset];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i]![j] = m[i]![j]! + row[i]! * row[j]!;
      }
      if (shown < 0.7 * bins.length) return false;
      if (pass === 2) {
        const mean = contrast / shown;
        if (on < 0.9 * bins.length || Math.abs(mean) < ROUND_MIN_CONTRAST) return false;
        let closed = 0;
        for (let bin = 0; bin < ROUND_BINS; bin++) {
          const found = step(draft, cx, cy, radius, bin);
          if (found && Math.abs(found.offset) <= roundRimTolerance(radius) && found.rise * mean >= 0.5 * mean * mean) closed++;
        }
        return closed >= 0.95 * ROUND_BINS && plainFace(cx, cy, radius);
      }
      for (let i = 0; i < 3; i++) {
        if (Math.abs(m[i]![i]!) < 1e-6) return false;
        for (let k = 0; k < 3; k++) {
          if (k === i) continue;
          const f = m[k]![i]! / m[i]![i]!;
          for (let j = i; j < 4; j++) m[k]![j] = m[k]![j]! - f * m[i]![j]!;
        }
      }
      radius += m[0]![3]! / m[0]![0]!;
      cx += m[1]![3]! / m[1]![1]!;
      cy += m[2]![3]! / m[2]![2]!;
      if (radius < ROUND_MIN_RADIUS || radius > ROUND_MAX_RADIUS || Math.hypot(cx - pt[0], cy - pt[1]) > radius) return false;
    }
    return false;
  };
  const votes = new Uint16Array(side * side);
  for (let radius = ROUND_MAX_RADIUS; radius >= ROUND_MIN_RADIUS; radius--) {
    votes.fill(0);
    for (const { x, y, ux, uy } of rim) for (const sign of [-1, 1]) {
      const cx = Math.round(x + sign * ux * radius) - bx, cy = Math.round(y + sign * uy * radius) - by;
      if (cx >= 1 && cy >= 1 && cx < side - 1 && cy < side - 1) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) votes[(cy + dy) * side + cx + dx]!++;
      }
    }
    let top = 0;
    for (let v = 1; v < votes.length; v++) if (votes[v]! > votes[top]!) top = v;
    if (votes[top]! >= radius && closes(top % side + bx, Math.floor(top / side) + by, radius)) return true;
  }
  return false;
}
