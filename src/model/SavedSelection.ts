import { retainedBufferBytes as sharedRetainedBufferBytes } from '@/lib/retainedBufferBytes';
import { byteSizeText } from '@/lib/shell/byteFormat';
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
 *   4. **capped** — by count per document, by bytes per entry, by bytes per
 *      document, and by bytes across the whole session, so no sequence of saves
 *      can grow unbounded. The session cap is the one that keeps the map inside
 *      a number the live-session memory gate can be reasoned about alongside;
 *      the first three caps left 24 x 64 MiB = 1.5 GiB reachable.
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

/** Canonical absent-key identity for exact target-map and dialog witnesses. */
export const EMPTY_SAVED_SELECTIONS: SavedSelection[] = [];
Object.freeze(EMPTY_SAVED_SELECTIONS);

export const SAVED_SELECTION_ENCODINGS = ['raw8', 'rle8'] as const;
export type SavedSelectionEncoding = (typeof SAVED_SELECTION_ENCODINGS)[number];

/**
 * Count cap per document. Deliberately small: this is a parking lot, not a library.
 *
 * NOT coupled to the tab cap. It shares the value 8 with the historical tab allowance by
 * coincidence only — do not move the two together.
 */
export const MAX_SAVED_SELECTIONS_PER_DOCUMENT = 8;
/**
 * Distinct document keys retained by the live map and reversible metadata, matching `MAX_DOCUMENT_TABS`.
 *
 * Live/open and replay-owned keys are protected by `savedSelectionHistory`;
 * only closed, unreserved cached keys may be pruned to admit another key.
 * `documentTabs.capCoupling.test.ts` pins it.
 */
export const MAX_SAVED_SELECTION_DOCUMENTS = 24;
/** One stored selection may not exceed this. 32 MiB of 8-bit coverage is a 32 MP crop. */
export const MAX_SAVED_SELECTION_BYTES = 32 * 1024 * 1024;
/** All stored selections for one document, summed. */
export const MAX_SAVED_SELECTION_DOCUMENT_BYTES = 64 * 1024 * 1024;
/**
 * Every live or replay-retained stored selection in the session, summed once
 * per distinct backing buffer.
 *
 * **Why this exists.** The per-document cap and the document-count cap were
 * independent: 64 MiB x `MAX_SAVED_SELECTION_DOCUMENTS` permitted 1.5 GiB of
 * stored coverage, which is more than the entire
 * `MAX_DOCUMENT_TABS_SESSION_BYTES` live-session gate, and none of it was
 * visible to that gate. These records cannot simply be added to the tab
 * estimate: the map is keyed by document id, a document's entries survive
 * closing its tab, and no tab owns them. So they get their own aggregate
 * ceiling instead. `@/state/savedSelectionHistory` admits map publication and
 * the compressed records retained by current and parked History together.
 *
 * **The number.** 4x the per-document cap, so the documented single-document
 * allowance stays reachable in full and three more documents can hold theirs
 * alongside it, and 25% of the 1 GiB session gate, so the worst case the two
 * budgets together permit is 1.25 GiB rather than 2.5 GiB. This calibration is
 * flagged to the owner; the mechanism is invariant to the chosen constant.
 */
export const MAX_SAVED_SELECTION_SESSION_BYTES = 256 * 1024 * 1024;
export const MAX_SAVED_SELECTION_NAME_LENGTH = 64;

const MAX_RLE_RUN = 255;

export function isSavedSelectionEncoding(value: unknown): value is SavedSelectionEncoding {
  return (SAVED_SELECTION_ENCODINGS as readonly unknown[]).includes(value);
}

/**
 * Trim, collapse internal whitespace, and clamp to the name cap. Empty input
 * falls back to "Selection" rather than being rejected, so a blank field still
 * produces a usable entry.
 */
export function normalizeSavedSelectionName(value: string): string {
  let clamped = value.trim().replace(/\s+/g, ' ').slice(0, MAX_SAVED_SELECTION_NAME_LENGTH);
  const lastCodeUnit = clamped.length > 0 ? clamped.charCodeAt(clamped.length - 1) : -1;
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    clamped = clamped.slice(0, -1);
  }
  const collapsed = clamped.trim();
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

/**
 * Bytes one record's coverage actually keeps alive.
 *
 * A `Uint8Array` pins its whole `ArrayBuffer`, so the view's `byteLength` is a
 * lower bound, not the retained cost. `validateSavedSelection` copies any view
 * that does not own its buffer outright, which is what normally collapses the
 * two — but a record built elsewhere, or one over a resizable buffer that can
 * still grow after admission, must be billed at the allocation. The charge
 * itself is `retainedBufferBytes` in `@/lib/retainedBufferBytes`.
 */
function retainedBufferBytes(data: Uint8Array): number {
  return sharedRetainedBufferBytes(data.buffer);
}

function chargeRetained(retained: Map<ArrayBufferLike, number>, records: readonly SavedSelection[]): void {
  for (const record of records) {
    const buffer = record.data.buffer;
    // One entry per distinct allocation: two records that are views over the
    // same buffer retain it once between them, so the charge is the largest
    // claim on that buffer, never the sum of the views. Summing views would
    // replace an undercount with an overcount and refuse work that fits.
    retained.set(buffer, Math.max(retained.get(buffer) ?? 0, retainedBufferBytes(record.data)));
  }
}

function totalRetained(retained: Map<ArrayBufferLike, number>): number {
  let total = 0;

  for (const bytes of retained.values()) {
    total += bytes;

    if (!Number.isSafeInteger(total)) {
      return Number.MAX_SAFE_INTEGER;
    }
  }

  return total;
}

/**
 * Retained bytes of one document's stored selections, deduplicated by backing
 * buffer. This is what the per-document cap is measured against.
 */
export function savedSelectionRetainedBytes(records: readonly SavedSelection[]): number {
  const retained = new Map<ArrayBufferLike, number>();
  chargeRetained(retained, records);
  return totalRetained(retained);
}

/** Separate compressed-allocation descriptors preserve selection-mask billing. */
export function savedSelectionBuffers(records: readonly SavedSelection[]): readonly { readonly buffer: ArrayBufferLike; readonly byteLength: number }[] {
  const retained = new Map<ArrayBufferLike, number>();
  chargeRetained(retained, records);
  return [...retained].map(([buffer, byteLength]) => ({ buffer, byteLength }));
}

/**
 * Retained bytes of the whole saved-selection map, deduplicated across
 * documents as well as within them — hydrating the same record into several
 * documents (which the store permits) shares one allocation and is charged
 * once. This is what `MAX_SAVED_SELECTION_SESSION_BYTES` is measured against.
 */
export function savedSelectionsSessionRetainedBytes(
  map: Readonly<Record<string, readonly SavedSelection[]>>,
  replayBuffers: readonly { readonly buffer: ArrayBufferLike; readonly byteLength: number }[] = [],
): number {
  const retained = new Map<ArrayBufferLike, number>();

  for (const records of Object.values(map)) {
    chargeRetained(retained, records);
  }

  for (const descriptor of replayBuffers) {
    const bytes = Number.isSafeInteger(descriptor.byteLength) && descriptor.byteLength >= 0
      ? Math.max(descriptor.byteLength, sharedRetainedBufferBytes(descriptor.buffer)) : Number.MAX_SAFE_INTEGER;
    retained.set(descriptor.buffer, Math.max(retained.get(descriptor.buffer) ?? 0, bytes));
  }

  return totalRetained(retained);
}

/**
 * Coverage bytes that own their allocation outright.
 *
 * A validated candidate arrives as an untrusted view — a `.gimpshop` asset, an
 * automation payload — and may be a window onto a much larger buffer (a whole
 * archive) or onto a resizable one. Storing that view would retain the larger
 * allocation for as long as the record lives and would make every byte figure
 * downstream a fiction. Copying once, here, is what lets the caps be measured
 * in the units they are written in. A view that already owns exactly its own
 * fixed buffer is passed through untouched, so the common path copies nothing.
 */
function ownedCoverage(data: Uint8Array): Uint8Array {
  return data.byteOffset === 0 && retainedBufferBytes(data) === data.byteLength ? data : data.slice();
}

/** A saved selection that covers nothing in the photo as it is now: it keeps its name, and loading it says so. */
export function withoutCoverage(record: SavedSelection, width: number, height: number): SavedSelection {
  // No file can hold an empty box, so it is one pixel of nothing.
  return Object.freeze({ ...record, width, height, bounds: { x: 0, y: 0, w: 1, h: 1 }, encoding: 'raw8' as const, data: new Uint8Array(1) });
}

/** What a list says of such a one in place of a size. */
export const SAVED_SELECTION_EMPTY = 'Empty';

export const savedSelectionIsEmpty = ({ bounds, data, encoding }: SavedSelection): boolean =>
  bounds.w === 1 && bounds.h === 1 && data[encoding === 'rle8' ? 1 : 0] === 0;

/** Human-readable coverage line for the dialog list ("1024 × 768 · RLE · 12 KB"). */
export function savedSelectionSummary(record: SavedSelection): string {
  if (savedSelectionIsEmpty(record)) return SAVED_SELECTION_EMPTY;
  return record.bounds.w.toString()
    + ' × ' + record.bounds.h.toString()
    + ' · ' + (record.encoding === 'rle8' ? 'RLE' : 'raw')
    + ' · ' + byteSizeText(record.data.byteLength);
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
// Cap optimistic RLE so soft/noisy masks switch to raw8 after <= 512 KB instead of growing to 48+ MB.
const OPTIMISTIC_RLE_CAP_BYTES = 524288;

export function encodeSelectionCoverage(selection: Selection): EncodedCoverage | null {
  const bounds = selection.bounds;

  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const { x: bx, y: by, w, h } = bounds;
  const total = w * h;
  const src = selection.data;
  const srcWidth = selection.width;
  const cap = Math.min((total - 1) & ~1, OPTIMISTIC_RLE_CAP_BYTES);
  let rle = new Uint8Array(total > 2 ? Math.min(cap, 65536) : 0);
  let rleCursor = 0;
  let run = 0;
  let prev = -1;
  let bailed = total <= 2;
  let bailRow = 0;
  let bailIdx = by * srcWidth + bx;

  if (total > 2) {
    for (let row = 0; row < h && !bailed; row += 1) {
      const rowEnd = (by + row) * srcWidth + bx + w;
      for (let i = rowEnd - w; i < rowEnd; ) {
        const v = src[i];
        const start = i;
        let byte: number;
        let span: number;
        if (v === 1 || v === 0) {
          byte = v === 1 ? 255 : 0;
          while (i < rowEnd && src[i] === v) i += 1;
          span = i - start;
        } else {
          byte = Math.round(clamp01(v ?? 0) * 255) & 255;
          span = 1;
          i += 1;
        }
        if (byte === prev && run + span <= MAX_RLE_RUN) {
          run += span;
          continue;
        }
        let rem = span;
        if (byte === prev) rem -= MAX_RLE_RUN - run;
        const needed = rleCursor + ((run > 0 ? 2 : 1) + Math.floor((rem - 1) / MAX_RLE_RUN)) * 2;
        if (needed > cap) {
          bailed = true;
          bailRow = row;
          bailIdx = start;
          break;
        }
        if (needed > rle.length) {
          let nextSize = rle.length;
          while (nextSize < needed) nextSize = Math.min(cap, nextSize * 2);
          const grown = new Uint8Array(nextSize);
          grown.set(rle);
          rle = grown;
        }
        if (run > 0) {
          rle[rleCursor] = prev;
          rle[rleCursor + 1] = byte === prev ? MAX_RLE_RUN : run;
          rleCursor += 2;
        }
        while (rem > MAX_RLE_RUN) {
          rle[rleCursor] = byte;
          rle[rleCursor + 1] = MAX_RLE_RUN;
          rleCursor += 2;
          rem -= MAX_RLE_RUN;
        }
        prev = byte;
        run = rem;
      }
    }
    if (!bailed) {
      const length = rleCursor + 2;
      rle[rleCursor] = prev;
      rle[rleCursor + 1] = run;
      const data = length === rle.length ? rle : rle.slice(0, length);
      return { bounds: { ...bounds }, data, encoding: 'rle8' };
    }
  }

  const raw = new Uint8Array(total);
  let out = 0;
  let runs = (rleCursor >>> 1) + (run > 0 ? 1 : 0);
  if (total > 2) {
    for (let j = 0; j < rleCursor; ) {
      const val = rle[j]!;
      let count = rle[j + 1]!;
      j += 2;
      while (j < rleCursor && rle[j] === val) {
        count += rle[j + 1]!;
        j += 2;
      }
      if (count === 1) {
        raw[out] = val;
      } else if (val !== 0) {
        raw.fill(val, out, out + count);
      }
      out += count;
    }
    if (run > 0) {
      if (prev !== 0) raw.fill(prev, out, out + run);
      out += run;
    }
  }

  for (let row = bailRow; row < h; row += 1) {
    const rowStart = (by + row) * srcWidth + bx;
    const rowEnd = rowStart + w;
    let i = row === bailRow ? bailIdx : rowStart;
    if (runs * 2 >= total) {
      for (; i < rowEnd; i += 1) {
        raw[out] = Math.round(clamp01(src[i] ?? 0) * 255);
        out += 1;
      }
    } else {
      for (; i < rowEnd; i += 1) {
        const byte = Math.round(clamp01(src[i] ?? 0) * 255) & 255;
        raw[out] = byte;
        out += 1;
        if (byte === prev && run < MAX_RLE_RUN) {
          run += 1;
        } else {
          runs += 1;
          run = 1;
          prev = byte;
        }
      }
    }
  }

  if (runs * 2 < total) {
    return { bounds: { ...bounds }, data: encodeRle8(raw, runs), encoding: 'rle8' };
  }

  return { bounds: { ...bounds }, data: raw, encoding: 'raw8' };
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
  maxBytes = MAX_SAVED_SELECTION_BYTES,
}: {
  id: string;
  name: string;
  selection: Selection;
  /** The encoded coverage never exceeds one byte per covered pixel, whatever this allows. */
  maxBytes?: number;
}): SavedSelection | null {
  const encoded = encodeSelectionCoverage(selection);

  if (!encoded || encoded.data.byteLength > maxBytes) {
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
}, maxBytes = MAX_SAVED_SELECTION_BYTES): SavedSelection | null {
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
    || candidate.data.byteLength > maxBytes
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
    data: ownedCoverage(candidate.data),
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
