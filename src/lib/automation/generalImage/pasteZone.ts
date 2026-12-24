/**
 * `pasteZone`: what a paid removal's reply may do to each pixel of the photo, sent by the app to its own local worker
 * beside the mask. It is read after the reply has arrived, with one exception: a request that has no soft-zone picture may
 * have its tagged mask narrowed to the target and its measured shadow, when there is one (worker, pasteZonePlanes.ts), so the model is not told to paint over what stands beside them. It never moves the crop.
 *
 * It is a list of runs and not a picture, so it is exact and a few kilobytes at any photo size. The older soft-zone
 * picture is as large as the photo, and above a third of the request's pixel limit (about 2.8 megapixels) there is no
 * room for it beside the photo and the mask.
 */

/** What one pixel is, as a sum of these. A protected pixel is never written, whatever else it is. */
export const PASTE_ZONE = Object.freeze({
  /** The removed object itself: always replaced. */
  target: 1,
  /** Product, people, other layers' targets, places the person did not allow. */
  protected: 2,
  /** The reply may be written here. */
  write: 4,
  /** The reply may be written here only where it lifted the target's own cast shadow (worker, followShadow.ts). */
  follow: 8,
});
/**
 * The target's cast shadow, measured by the app: written like any `write` pixel, and it has to go with the target. `write`
 * and `follow` never meet otherwise, so a worker from before this label reads it as `write`. A zone with none of these
 * says the app measured no shadow, not that the photo has none. A plain number: reading the table here would keep both in
 * every bundle that only parses requests.
 */
export const PASTE_ZONE_SHADOW = 12;
const LABELS = 16;
/** Hard caps, several times what the busiest saved zone needs at the largest photo the app accepts. */
export const PASTE_ZONE_MAX_RUNS = 65_536;
export const PASTE_ZONE_MAX_BYTES = 524_288;
/** Sent in place of a zone over the caps, so the paid receipt says why the reply was pasted into the sent mask alone. */
export const PASTE_ZONE_TOO_COMPLEX = 'too-complex';

export interface GeneralImagePasteZone {
  readonly width: number;
  readonly height: number;
  /** Label, length, label, length ... in reading order over the whole photo; the lengths add up to its pixels. */
  readonly runs: readonly number[];
}

/** Characters `runs` takes in the request's JSON. */
const runBytes = (runs: readonly number[]) => runs.reduce((sum, value) => sum + String(value).length + 1, 1);

/** Null when the labels need more runs or bytes than a request may carry. */
export function encodePasteZone(labels: Uint8Array, width: number, height: number): GeneralImagePasteZone | null {
  if (labels.length !== width * height) throw new Error('The paste zone does not match the photo.');
  const runs: number[] = [];
  for (let i = 0; i < labels.length;) {
    const label = labels[i]!, start = i;
    while (i < labels.length && labels[i] === label) i++;
    runs.push(label, i - start);
    if (runs.length > 2 * PASTE_ZONE_MAX_RUNS) return null;
  }
  return runBytes(runs) > PASTE_ZONE_MAX_BYTES ? null : { width, height, runs };
}

/** The zone when `value` is one for a photo of this size, else null. */
export function parsePasteZone(value: unknown, width: number, height: number): GeneralImagePasteZone | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 3 || record.width !== width || record.height !== height || !Array.isArray(record.runs)) return null;
  const runs = record.runs as readonly unknown[];
  if (!runs.length || runs.length % 2 || runs.length > 2 * PASTE_ZONE_MAX_RUNS) return null;
  let covered = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const label = runs[i], length = runs[i + 1];
    if (!Number.isInteger(label) || (label as number) < 0 || (label as number) >= LABELS
      || !Number.isSafeInteger(length) || (length as number) < 1) return null;
    covered += length as number;
  }
  return covered === width * height && runBytes(runs as number[]) <= PASTE_ZONE_MAX_BYTES ? { width, height, runs: runs.slice() as number[] } : null;
}

/** One label per pixel of `rect` (the whole photo when omitted). */
export function pasteZoneLabels(
  zone: GeneralImagePasteZone, rect: Readonly<{ x: number; y: number; width: number; height: number }> = { x: 0, y: 0, width: zone.width, height: zone.height },
): Uint8Array {
  const all = new Uint8Array(zone.width * zone.height);
  for (let i = 0, at = 0; i < zone.runs.length; i += 2) { all.fill(zone.runs[i]!, at, at + zone.runs[i + 1]!); at += zone.runs[i + 1]!; }
  if (rect.x === 0 && rect.y === 0 && rect.width === zone.width && rect.height === zone.height) return all;
  const out = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) out.set(all.subarray((rect.y + y) * zone.width + rect.x, (rect.y + y) * zone.width + rect.x + rect.width), y * rect.width);
  return out;
}
