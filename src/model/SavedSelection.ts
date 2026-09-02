import {
  clamp01,
  createSelectionFromNormalizedMask,
  type Selection,
  type SelectionBounds,
} from '@/model/Selection';

/**
 * A named selection the user parked for later, GIMP's "channel" / Photoshop's
 * "Save Selection" in storage terms.
 *
 * **Why this is not a `Selection`.** A live {@link Selection} is a
 * full-document `Float32Array`: 4 B/px, which is 33.7 MB for one selection at
 * the Print preset and would blow the 512 MB per-tab / 1 GB per-session byte
 * budgets in `src/lib/document/documentTabs.ts` after a handful of saves. A stored
 * selection is therefore
 *
 *   1. **bounds-cropped** — only the covered rectangle is retained, so the
 *      common case (a subject cut out of a large frame) costs a fraction of the
 *      document;
 *   2. **8-bit** — coverage is quantized to a byte, a 4x cut with no visible
 *      cost for a mask that is displayed as marching ants and multiplied into
 *      paint/filters;
 *   3. **run-length encoded when that is smaller** — hard-edged selections
 *      (marquee, wand, alpha) collapse to a few hundred bytes; feathered ones
 *      keep the raw bytes rather than paying RLE's worst case;
 *   4. **capped** — by count per document, by bytes per entry, and by bytes per
 *      document, so no sequence of saves can grow unbounded.
 *
 * The round-trip is lossy only in the 8-bit quantization step; bounds, feather
 * radius, and document dimensions survive exactly.
 */
export interface SavedSelection {
  readonly id: string;
  readonly name: string;
  /** Document width when the selection was saved. */
  readonly width: number;
  /** Document height when the selection was saved. */
  readonly height: number;
  /** The covered rectangle inside `width` x `height`; never empty. */
  readonly bounds: SelectionBounds;
  readonly feather: number;
  readonly encoding: SavedSelectionEncoding;
  /**
   * `raw8`: `bounds.w * bounds.h` coverage bytes, row-major from `bounds`'s
   * top-left. `rle8`: `[value, runLength]` byte pairs over that same sequence,
   * each run 1..255 long.
   */
  readonly data: Uint8Array;
}

export const SAVED_SELECTION_ENCODINGS = ['raw8', 'rle8'] as const;
export type SavedSelectionEncoding = (typeof SAVED_SELECTION_ENCODINGS)[number];

/**
 * Count cap per document. Deliberately small: this is a parking lot, not a library.
 *
 * NOT coupled to the tab cap. It shares the value 8 with `MAX_SAVED_SELECTION_DOCUMENTS` by
 * coincidence only — do not move the two together.
 */
export const MAX_SAVED_SELECTIONS_PER_DOCUMENT = 8;
/**
 * Documents retained in the store's saved-selection map, matching `MAX_DOCUMENT_TABS`.
 *
 * This coupling is load-bearing and the failure is silent: the eviction in `selectionSlices`
 * DELETES the oldest document's stored selections once the map exceeds this, so a value below the
 * tab cap destroys saved selections belonging to tabs the user still has open.
 * `documentTabs.capCoupling.test.ts` pins it.
 */
export const MAX_SAVED_SELECTION_DOCUMENTS = 24;
/** One stored selection may not exceed this. 32 MiB of 8-bit coverage is a 32 MP crop. */
export const MAX_SAVED_SELECTION_BYTES = 32 * 1024 * 1024;
/** All stored selections for one document, summed. */
export const MAX_SAVED_SELECTION_DOCUMENT_BYTES = 64 * 1024 * 1024;
export const MAX_SAVED_SELECTION_NAME_LENGTH = 64;

const MAX_RLE_RUN = 255;

export function isSavedSelectionEncoding(value: unknown): value is SavedSelectionEncoding {
  return value === 'raw8' || value === 'rle8';
}

/**
 * Trim, collapse internal whitespace, and clamp to the name cap. Empty input
 * falls back to "Selection" rather than being rejected, so a blank field still
 * produces a usable entry.
 */
export function normalizeSavedSelectionName(value: string): string {
  const collapsed = value.trim().replace(/\s+/g, ' ').slice(0, MAX_SAVED_SELECTION_NAME_LENGTH).trim();
  return collapsed.length > 0 ? collapsed : 'Selection';
}

/** Auto-name for an unnamed save: "Selection 1", "Selection 2", … skipping taken names. */
export function nextSavedSelectionName(existing: readonly { readonly name: string }[]): string {
  const taken = new Set(existing.map((entry) => entry.name));

  for (let index = 1; index <= existing.length + 1; index += 1) {
    const candidate = 'Selection ' + index.toString();

    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  return 'Selection';
}

export function savedSelectionByteLength(record: SavedSelection): number {
  return record.data.byteLength;
}

export function savedSelectionsByteLength(records: readonly SavedSelection[]): number {
  return records.reduce((total, record) => total + record.data.byteLength, 0);
}

/** Human-readable coverage line for the dialog list ("1024 x 768 · RLE · 12 KB"). */
export function savedSelectionSummary(record: SavedSelection): string {
  const kilobytes = Math.max(1, Math.round(record.data.byteLength / 1024));
  return record.bounds.w.toString()
    + ' × ' + record.bounds.h.toString()
    + ' · ' + (record.encoding === 'rle8' ? 'RLE' : 'raw')
    + ' · ' + kilobytes.toString() + ' KB';
}

interface EncodedCoverage {
  readonly bounds: SelectionBounds;
  readonly data: Uint8Array;
  readonly encoding: SavedSelectionEncoding;
}

/**
 * Crop to the selection's bounds, quantize to 8-bit, and pick whichever of raw
 * or RLE is smaller. Returns `null` for an empty selection: there is nothing
 * worth storing and every downstream consumer wants a non-empty rectangle.
 */
export function encodeSelectionCoverage(selection: Selection): EncodedCoverage | null {
  const bounds = selection.bounds;

  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const raw = new Uint8Array(bounds.w * bounds.h);

  for (let row = 0; row < bounds.h; row += 1) {
    const sourceRow = (bounds.y + row) * selection.width + bounds.x;
    const targetRow = row * bounds.w;

    for (let column = 0; column < bounds.w; column += 1) {
      raw[targetRow + column] = Math.round(clamp01(selection.data[sourceRow + column] ?? 0) * 255);
    }
  }

  const runs = countRuns(raw);
  const rleBytes = runs * 2;

  if (rleBytes >= raw.byteLength) {
    return { bounds: { ...bounds }, data: raw, encoding: 'raw8' };
  }

  return { bounds: { ...bounds }, data: encodeRle8(raw, runs), encoding: 'rle8' };
}

/**
 * Build a stored record from a live selection. Returns `null` when the
 * selection is empty or when the encoded bytes exceed the per-entry cap — the
 * caller turns that into a user-facing refusal, never a silent truncation.
 */
export function createSavedSelection({
  id,
  name,
  selection,
}: {
  id: string;
  name: string;
  selection: Selection;
}): SavedSelection | null {
  const encoded = encodeSelectionCoverage(selection);

  if (!encoded || encoded.data.byteLength > MAX_SAVED_SELECTION_BYTES) {
    return null;
  }

  return {
    id,
    name: normalizeSavedSelectionName(name),
    width: selection.width,
    height: selection.height,
    bounds: encoded.bounds,
    feather: Number.isFinite(selection.feather) ? Math.max(0, selection.feather) : 0,
    encoding: encoded.encoding,
    data: encoded.data,
  };
}

/**
 * Validate an untrusted candidate (a `.gimpshop` manifest row plus its asset
 * bytes) into a stored record, or `null`. Every field is checked against the
 * others: a record whose byte length disagrees with its bounds, or whose RLE
 * runs do not decode to exactly the cropped area, is rejected rather than
 * repaired.
 */
export function validateSavedSelection(candidate: {
  bounds: SelectionBounds | null;
  data: Uint8Array;
  encoding: unknown;
  feather: unknown;
  height: unknown;
  id: unknown;
  name: unknown;
  width: unknown;
}): SavedSelection | null {
  const width = positiveInteger(candidate.width);
  const height = positiveInteger(candidate.height);
  const bounds = candidate.bounds;

  if (
    width === null
    || height === null
    || !bounds
    || !isSavedSelectionEncoding(candidate.encoding)
    || typeof candidate.id !== 'string'
    || candidate.id.length === 0
    || typeof candidate.name !== 'string'
    || !Number.isInteger(bounds.x)
    || !Number.isInteger(bounds.y)
    || !Number.isInteger(bounds.w)
    || !Number.isInteger(bounds.h)
    || bounds.x < 0
    || bounds.y < 0
    || bounds.w <= 0
    || bounds.h <= 0
    || bounds.x + bounds.w > width
    || bounds.y + bounds.h > height
    || candidate.data.byteLength > MAX_SAVED_SELECTION_BYTES
  ) {
    return null;
  }

  const area = bounds.w * bounds.h;

  if (candidate.encoding === 'raw8') {
    if (candidate.data.byteLength !== area) {
      return null;
    }
  } else if (candidate.data.byteLength % 2 !== 0 || decodedRunLength(candidate.data) !== area) {
    return null;
  }

  return {
    id: candidate.id,
    name: normalizeSavedSelectionName(candidate.name),
    width,
    height,
    bounds: { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h },
    feather: typeof candidate.feather === 'number' && Number.isFinite(candidate.feather)
      ? Math.max(0, candidate.feather)
      : 0,
    encoding: candidate.encoding,
    data: candidate.data,
  };
}

/** Expand a stored record back to its cropped 0..1 coverage, or `null` if malformed. */
export function decodeSavedSelectionCoverage(record: SavedSelection): Float32Array | null {
  const area = record.bounds.w * record.bounds.h;
  const coverage = new Float32Array(area);

  if (record.encoding === 'raw8') {
    if (record.data.byteLength !== area) {
      return null;
    }

    for (let index = 0; index < area; index += 1) {
      coverage[index] = (record.data[index] ?? 0) / 255;
    }

    return coverage;
  }

  if (record.data.byteLength % 2 !== 0) {
    return null;
  }

  let cursor = 0;

  for (let pair = 0; pair < record.data.byteLength; pair += 2) {
    const value = (record.data[pair] ?? 0) / 255;
    const run = record.data[pair + 1] ?? 0;

    if (run === 0 || cursor + run > area) {
      return null;
    }

    coverage.fill(value, cursor, cursor + run);
    cursor += run;
  }

  return cursor === area ? coverage : null;
}

/**
 * Rehydrate a stored record into a live document-space selection.
 *
 * The document may have been resized since the save, so the cropped rectangle
 * is placed at its recorded origin and clipped to the current canvas rather
 * than rescaled — the same "keep the pixels where they were" rule canvas resize
 * already applies to layers. Returns `null` when the record is malformed or
 * lands entirely outside the current canvas.
 */
export function savedSelectionToSelection(
  record: SavedSelection,
  width: number,
  height: number,
): Selection | null {
  const coverage = decodeSavedSelectionCoverage(record);

  if (!coverage || width <= 0 || height <= 0) {
    return null;
  }

  const data = new Float32Array(width * height);
  const rowStart = Math.max(0, -record.bounds.y);
  const rowEnd = Math.min(record.bounds.h, height - record.bounds.y);
  const columnStart = Math.max(0, -record.bounds.x);
  const columnEnd = Math.min(record.bounds.w, width - record.bounds.x);

  if (rowEnd <= rowStart || columnEnd <= columnStart) {
    return null;
  }

  for (let row = rowStart; row < rowEnd; row += 1) {
    const sourceRow = row * record.bounds.w;
    const targetRow = (record.bounds.y + row) * width + record.bounds.x;

    for (let column = columnStart; column < columnEnd; column += 1) {
      data[targetRow + column] = coverage[sourceRow + column] ?? 0;
    }
  }

  const selection = createSelectionFromNormalizedMask(width, height, data, record.feather);
  return selection.bounds ? selection : null;
}

function countRuns(raw: Uint8Array): number {
  if (raw.byteLength === 0) {
    return 0;
  }

  let runs = 1;
  let run = 1;
  let previous = raw[0] ?? 0;

  for (let index = 1; index < raw.byteLength; index += 1) {
    const value = raw[index] ?? 0;

    if (value === previous && run < MAX_RLE_RUN) {
      run += 1;
      continue;
    }

    runs += 1;
    run = 1;
    previous = value;
  }

  return runs;
}

function encodeRle8(raw: Uint8Array, runs: number): Uint8Array {
  const encoded = new Uint8Array(runs * 2);
  let cursor = 0;
  let run = 1;
  let previous = raw[0] ?? 0;

  for (let index = 1; index < raw.byteLength; index += 1) {
    const value = raw[index] ?? 0;

    if (value === previous && run < MAX_RLE_RUN) {
      run += 1;
      continue;
    }

    encoded[cursor] = previous;
    encoded[cursor + 1] = run;
    cursor += 2;
    run = 1;
    previous = value;
  }

  encoded[cursor] = previous;
  encoded[cursor + 1] = run;
  return encoded;
}

function decodedRunLength(data: Uint8Array): number {
  let total = 0;

  for (let pair = 1; pair < data.byteLength; pair += 2) {
    const run = data[pair] ?? 0;

    if (run === 0) {
      return -1;
    }

    total += run;
  }

  return total;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}
