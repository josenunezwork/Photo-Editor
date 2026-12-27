import { isKnownFullSelection, type Selection } from '@/model/Selection';

/** Whether a selection edits some pixels and protects some; see `selectionCoverageV1`. */
export type SelectionCoverageV1 = Readonly<{ edited: boolean; protected: boolean }>;
/** The grid sample's pixel budget. */
const SELECTION_COVERAGE_SAMPLE_PIXELS_V1 = 1 << 20;

/**
 * Whether a selection edits some pixels and protects some, the only two facts the Selected Area status reads
 * (`covers-nothing` when nothing is edited, `covers-everything` when nothing is protected). A weight is protected
 * below 0.5/255 (it rounds to alpha 0), edited from there, as `regionMaskSupportV1` counts them. Null when the
 * selection is not the photo's size.
 *
 * This runs on the release frame of photos up to 24 MP, so it never counts every pixel: a grid sample of at most
 * about 1 MP finds both kinds on any ordinary selection, and a kind the sample did not find (an empty, full, tiny or
 * hairline selection) is settled by an exact scan that stops at the first pixel of that kind. A sample only ever
 * proves presence, so the answer is always the exact one; `stats` counts the pixels read.
 */
export function selectionCoverageV1(
  selection: Pick<Selection, 'width' | 'height' | 'data' | 'bounds'>,
  width: number,
  height: number,
  stats?: { sampled: number; scanned: number },
): SelectionCoverageV1 | null {
  const data = selection.data;
  const length = width * height;
  if (selection.width !== width || selection.height !== height || data.length !== length) return null;
  if (isKnownFullSelection(selection)) return Object.freeze({ edited: true, protected: false });
  // Edited when the weight rounds to a nonzero 8-bit alpha; NaN counts as edited, as in the per-pixel count.
  const protects = (value: number) => value * 255 < 0.5;
  let edited = false, protectedFound = false;
  const step = Math.max(1, Math.ceil(Math.sqrt(length / SELECTION_COVERAGE_SAMPLE_PIXELS_V1)));
  let sampled = 0;
  for (let y = step >> 1; y < height && !(edited && protectedFound); y += step) {
    const row = y * width;
    for (let x = step >> 1; x < width; x += step) {
      sampled += 1;
      if (protects(data[row + x]!)) protectedFound = true; else edited = true;
      if (edited && protectedFound) break;
    }
  }
  let scanned = 0;
  if (!edited) {
    // Edited pixels lie inside the selection's bounds when they are kept, so the search starts there and wraps.
    const bounds = selection.bounds;
    const start = bounds ? Math.min(length, Math.max(0, bounds.y * width + bounds.x)) : 0;
    for (let i = start; i < length && !edited; i += 1) { scanned += 1; if (!protects(data[i]!)) edited = true; }
    for (let i = 0; i < start && !edited; i += 1) { scanned += 1; if (!protects(data[i]!)) edited = true; }
  }
  if (!protectedFound) {
    for (let i = 0; i < length && !protectedFound; i += 1) { scanned += 1; if (protects(data[i]!)) protectedFound = true; }
  }
  if (stats) { stats.sampled += sampled; stats.scanned += scanned; }
  return Object.freeze({ edited, protected: protectedFound });
}
