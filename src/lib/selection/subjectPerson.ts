// A person the finder is not sure of: the person model leaves patches out of a plain shirt and takes in plain wall between
// hair and shoulder. A smooth area of one colour is one thing, so it belongs to the person as a whole or not at all.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Long side of the grid, the greatest change between neighbours in one area, in levels, and the least share of the photo it fills. */
const SIDE = 320, SMOOTH = 5, LEAST_AREA = 0.002;
/** Share of an area the model must have taken for all of it to belong, and below which none does; in between it stays as it is. */
const BELONGS = 0.55, STRAY = 0.2;
/** Most that may be added, as a share of the person: past this the area is not clothing. */
const MOST_ADDED = 0.6;
/** How far around a changed area its edge is drawn anew, in cells. */
const AROUND = 3;

export interface CompletedPerson {
  readonly width: number;
  readonly height: number;
  /** 255 on the person. */
  readonly seed: Uint8Array;
  /** 1 where the edge is drawn anew, 2 well inside an area that belongs, which is solid. */
  readonly changed: Uint8Array;
}

/** The person in `mask` (0 to 255) with its smooth areas whole, or null when they already are. */
export function completePerson(mask: Uint8Array, width: number, height: number, photo: Photo): CompletedPerson | null {
  const scale = Math.min(1, SIDE / Math.max(photo.width, photo.height)), w = Math.max(3, Math.round(photo.width * scale)), h = Math.max(3, Math.round(photo.height * scale)), n = w * h;
  const rgb = new Float32Array(n * 3), count = new Uint32Array(n), on = new Uint8Array(n);
  for (let y = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1) {
    const i = Math.floor(y * h / photo.height) * w + Math.floor(x * w / photo.width), from = (y * photo.width + x) * 4;
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c]! += photo.data[from + c]!;
    count[i]! += 1;
  }
  let person = 0;
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c]! /= Math.max(1, count[i]!);
    const x = i % w;
    on[i] = Number(mask[Math.floor(((i - x) / w + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128);
    person += on[i]!;
  }
  const change = (i: number, j: number): number => Math.max(Math.abs(rgb[i * 3]! - rgb[j * 3]!), Math.abs(rgb[i * 3 + 1]! - rgb[j * 3 + 1]!), Math.abs(rgb[i * 3 + 2]! - rgb[j * 3 + 2]!));
  const area = new Int32Array(n), vote = new Int8Array(n), whole = on.slice();
  let id = 0, added = 0, moved = 0;
  for (let start = 0; start < n; start += 1) {
    if (area[start]) continue;
    id += 1;
    const cells = [start];
    let taken = 0;
    area[start] = id;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w;
      taken += on[i]!;
      for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) if (inside && !area[j] && change(i, j) <= SMOOTH) { area[j] = id; cells.push(j); }
    }
    if (cells.length < n * LEAST_AREA) continue;
    const share = taken / cells.length, to = share >= BELONGS ? 1 : share <= STRAY ? 0 : -1;
    if (to < 0) continue;
    for (const i of cells) { vote[i] = to ? 1 : -1; if (whole[i] !== to) { whole[i] = to; moved += 1; if (to) added += 1; } }
  }
  if (moved < person * 0.004 || added > person * MOST_ADDED) return null;
  // Between two areas lies their soft edge: each cell there goes with the area nearer to it in colour.
  for (let i = 0; i < n; i += 1) {
    if (vote[i]) continue;
    let nearest = Infinity, to = 0, near = false;
    const x = i % w, y = (i - x) / w;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const j = i + dy * w + dx;
      if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || !vote[j]) continue;
      if (whole[j] !== on[j]) near = true;
      const apart = change(i, j);
      if (apart < nearest) { nearest = apart; to = vote[j]!; }
    }
    if (near) whole[i] = Number(to > 0);
  }
  const changed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (whole[i] === on[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (let yy = Math.max(0, y - AROUND); yy <= Math.min(h - 1, y + AROUND); yy += 1) changed.fill(1, yy * w + Math.max(0, x - AROUND), yy * w + Math.min(w, x + AROUND + 1));
  }
  for (let i = w + 1; i < n - w - 1; i += 1) if ([0, -1, 1, -w, w, -w - 1, 1 - w, w - 1, w + 1].every(d => vote[i + d]! > 0)) changed[i] = 2;
  return { width: w, height: h, seed: whole.map(v => v * 255), changed };
}
