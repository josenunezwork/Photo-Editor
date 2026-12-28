/** Smaller than this share of the product, a pale spot is a glint and not an opening a person sees. */
const LEAST_SHARE = 0.003;
/** The product begins this many levels past the backdrop's own spread. Until there it is still the soft edge, or shade in the opening. */
const CONTRAST = 24;
/** Share of the way round that must be product, and the share of what it surrounds that must be the backdrop's plain color. */
const RINGED = 0.9, PLAIN = 0.35;
/** An opening takes up less of the product than this. More is a pale product seen against itself. */
const MOST_SHARE = 0.3;

/** Patches of the backdrop's own color found inside a product. */
export interface BackdropPatches {
  readonly w: number; readonly h: number; readonly threshold: number; readonly productArea: number; readonly reach: number;
  /** Color distance from the backdrop; 255 outside the matte. */
  readonly diff: Uint8Array;
  /** Each pixel's patch, and its steps from that patch: 0 is the patch itself. */
  readonly label: Int32Array; readonly dist: Uint8Array;
  /** Every labelled pixel, `tail` of them, and each patch's first one in reading order. */
  readonly queue: Int32Array; readonly tail: number; readonly seeds: readonly number[];
  readonly ring: Uint32Array; readonly open: Uint32Array; readonly product: Uint32Array; readonly size: Uint32Array;
}

/**
 * Patches of the backdrop's own color that lie in the product behind a soft edge: the handle of a mug that is out of focus.
 * The usual search asks for product a few pixels past the patch, where a blurred edge has hardly begun, and so takes such an
 * opening for the product. Here the patch first grows over everything short of the product. A pale product grows out to its
 * own outline that way and is no opening. A blurred label looks the same as an opening, so the caller holds and clears nothing.
 */
export function findSoftOpenings({ w, h, threshold, productArea, diff, label, dist, seeds, size }: BackdropPatches, isTaken: (patch: number) => boolean): number[] {
  const found: number[] = [], product = threshold + CONTRAST;
  let seen: Uint8Array | null = null;
  for (let l = 1; l < size.length; l += 1) {
    if (size[l]! < productArea * LEAST_SHARE || isTaken(l)) continue;
    seen ??= new Uint8Array(w * h);
    const grown = [seeds[l]!], within = new Map<number, number>();
    if (seen[seeds[l]!]) continue;
    seen[seeds[l]!] = 1;
    let ringed = 0, open = 0;
    for (let head = 0; head < grown.length; head += 1) {
      const i = grown[head]!, x = i % w;
      if (dist[i] === 0) within.set(label[i]!, (within.get(label[i]!) ?? 0) + 1);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < w * h ? i + w : -1]) {
        if (j < 0) { open += 1; continue; }
        if (diff[j] === 255) open += 1;
        else if (diff[j]! > product) ringed += 1;
        else if (!seen[j]) { seen[j] = 1; grown.push(j); }
      }
    }
    let plain = 0;
    for (const count of within.values()) plain += count;
    if (ringed < (ringed + open) * RINGED || plain < grown.length * PLAIN || grown.length > productArea * MOST_SHARE) continue;
    for (const patch of within.keys()) if (!isTaken(patch)) found.push(patch);
  }
  return found;
}
