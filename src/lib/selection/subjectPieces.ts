// Pieces of a product that the finder left out because their colour comes near the backdrop's, a white sole on pale green
// say. Its outline holds them; what tells them from an opening is that they do not look like the ground around it.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
interface Outline { readonly width: number; readonly height: number; readonly seed: Uint8Array }

/** Smallest piece, as a share of the product, and the most an earlier answer may have beside the outline. */
const LEAST_PIECE = 0.004, MOST_BESIDE = 0.015;
/** How far a piece's mean colour lies from the ground's in the same light, in levels, and the darkest and brightest light. */
const UNLIKE_GROUND = 10, DARKEST = 0.55, BRIGHTEST = 1.06;
/** Share of a piece's own cells with the product on three sides or more. */
const HELD = 0.6;

/** `outline` without the pieces that only it holds and that are ground, or null when it adds no piece of the product to `mask`. */
export function outlineWithPieces(mask: Uint8Array, width: number, height: number, outline: Outline, photo: Photo): Uint8Array | null {
  const { width: w, height: h, seed } = outline, n = w * h, old = new Uint8Array(n), colour = new Float32Array(n * 3);
  let area = 0, beside = 0;
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    old[i] = Number(mask[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128);
    if (seed[i]) area += 1; else beside += old[i]!;
    let count = 0;
    for (let py = Math.floor(y * photo.height / h); py < Math.floor((y + 1) * photo.height / h); py += 1) for (let px = Math.floor(x * photo.width / w); px < Math.floor((x + 1) * photo.width / w); px += 1) {
      const p = (py * photo.width + px) * 4;
      for (let c = 0; c < 3; c += 1) colour[i * 3 + c]! += photo.data[p + c]!;
      count += 1;
    }
    for (let c = 0; c < 3; c += 1) colour[i * 3 + c]! /= Math.max(1, count);
  }
  if (!area || beside > area * MOST_BESIDE) return null;
  const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1), top = new Int32Array(w).fill(h), foot = new Int32Array(w).fill(-1);
  for (let i = 0; i < n; i += 1) if (old[i] && seed[i]) {
    const x = i % w, y = (i - x) / w;
    left[y] = Math.min(left[y]!, x); right[y] = Math.max(right[y]!, x); top[x] = Math.min(top[x]!, y); foot[x] = Math.max(foot[x]!, y);
  }
  const seen = new Uint8Array(n), out = seed.slice();
  let added = 0;
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || !seed[start] || old[start]) continue;
    const cells = [start];
    seen[start] = 1;
    let x0 = w, x1 = 0, y0 = h, y1 = 0, held = 0;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w, y = (i - x) / w;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (Number(left[y]! < x) + Number(right[y]! > x) + Number(top[x]! < y) + Number(foot[x]! > y) >= 3) held += 1;
      for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) if (inside && !seen[j] && seed[j] && !old[j]) { seen[j] = 1; cells.push(j); }
    }
    if (cells.length < area * LEAST_PIECE) continue;
    // The ground beside it, and the piece's own colour away from its rim.
    const round = Math.max(6, Math.round(Math.max(w, h) * 0.06)), ground = [0, 0, 0], own = [0, 0, 0];
    let grounds = 0, owns = 0;
    for (let y = Math.max(0, y0 - round); y <= Math.min(h - 1, y1 + round); y += 1) for (let x = Math.max(0, x0 - round); x <= Math.min(w - 1, x1 + round); x += 1) {
      const i = y * w + x;
      if (seed[i] || old[i] || (x > 1 && seed[i - 2]) || (x < w - 2 && seed[i + 2]) || (y > 1 && seed[i - w * 2]) || (y < h - 2 && seed[i + w * 2])) continue;
      for (let c = 0; c < 3; c += 1) ground[c]! += colour[i * 3 + c]!;
      grounds += 1;
    }
    for (const i of cells) if (seed[i - 1]! & seed[i + 1]! & seed[i - w]! & seed[i + w]!) { for (let c = 0; c < 3; c += 1) own[c]! += colour[i * 3 + c]!; owns += 1; }
    if (!grounds || !owns) continue;
    const [gr, gg, gb] = ground.map(v => v / grounds) as [number, number, number], [r, g, b] = own.map(v => v / owns) as [number, number, number];
    const level = Math.max(DARKEST, Math.min(BRIGHTEST, (r * gr + g * gg + b * gb) / Math.max(1, gr * gr + gg * gg + gb * gb)));
    const apart = Math.hypot(r - gr * level, g - gg * level, b - gb * level) / level;
    if (apart >= UNLIKE_GROUND && held >= cells.length * HELD) added += cells.length;
    else for (const i of cells) out[i] = 0;
  }
  return added ? out : null;
}
