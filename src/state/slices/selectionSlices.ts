import { tileRectsForDirtyRect, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize } from '@/model/Layer';
import {
  clamp01,
  createSelectionFromNormalizedMask,
  invertSelection as invertSelectionMask,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import {
  createSavedSelection,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionRetainedBytes,
  savedSelectionToSelection,
  savedSelectionsSessionRetainedBytes,
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_DOCUMENTS,
  MAX_SAVED_SELECTION_SESSION_BYTES,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
} from '@/model/SavedSelection';

type SetState<State> = (
  partial: Partial<SavedSelectionSliceState> | ((state: State) => Partial<SavedSelectionSliceState>),
) => void;

export type SavedSelectionDialogMode = 'save' | 'load' | 'delete';

export interface SavedSelectionSliceState {
  document: Document | null;
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
}

export type SaveSelectionResult = 'saved' | 'no-document' | 'no-selection' | 'full' | 'too-large';
export type LoadSavedSelectionResult = 'loaded' | 'no-document' | 'not-found' | 'empty';
export type DeleteSavedSelectionResult = 'deleted' | 'no-document' | 'not-found';
export type AlphaToSelectionResult = 'applied' | 'no-document' | 'no-layer' | 'unavailable' | 'empty';

export interface LoadSavedSelectionOptions {
  /** Apply the stored coverage inverted, Photoshop's Load Selection "Invert" box. */
  invert?: boolean;
  mode?: SelectionCombineMode;
}

export interface SavedSelectionSlice {
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
  openSavedSelectionDialog(mode: SavedSelectionDialogMode | null): void;
  saveActiveSelection(name?: string): SaveSelectionResult;
  loadSavedSelection(id: string, options?: LoadSavedSelectionOptions): LoadSavedSelectionResult;
  deleteSavedSelection(id: string): DeleteSavedSelectionResult;
  /** Replace one document's stored selections wholesale (project load). */
  hydrateSavedSelections(documentId: string, records: readonly SavedSelection[]): void;
  savedSelectionsForDocument(documentId?: string | null): SavedSelection[];
}

export interface SavedSelectionPorts<State extends SavedSelectionSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  applySelection(selection: Selection, mode: SelectionCombineMode, label: string): void;
}

export interface AlphaSelectionSliceState {
  document: Document | null;
}

export interface AlphaSelectionSlice {
  alphaToSelection(layerId?: string | null, mode?: SelectionCombineMode): AlphaToSelectionResult;
}

export interface AlphaSelectionTileRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlphaSelectionPorts<State extends AlphaSelectionSliceState> {
  get: () => State;
  applySelection(selection: Selection, mode: SelectionCombineMode, label: string): void;
  /**
   * Reads raw source-texture tiles for one layer, or `null` when no compositor
   * is attached (headless tests, a torn-down canvas). The slice never touches
   * WebGL itself; this is the whole of its GPU dependency.
   */
  captureLayerTiles(
    layerId: string,
    rects: readonly AlphaSelectionTileRect[],
  ): RawTextureTileSnapshot[] | null;
}

const EMPTY_SAVED_SELECTIONS: SavedSelection[] = [];

const SAVED_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add saved selection',
  intersect: 'Intersect saved selection',
  replace: 'Load saved selection',
  subtract: 'Subtract saved selection',
};

const ALPHA_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add alpha to selection',
  intersect: 'Intersect alpha with selection',
  replace: 'Alpha to selection',
  subtract: 'Subtract alpha from selection',
};

/**
 * Ceiling on one readback batch. A 256x256 RGBA16F tile reads back as 1 MiB of
 * Float32, so a whole 4000x3000 layer would be a 192 MB transient allocation if
 * it were captured in a single call. Batching keeps the peak bounded while
 * still amortizing the framebuffer setup over many tiles.
 */
const MAX_ALPHA_READBACK_CHUNK_BYTES = 16 * 1024 * 1024;
const WORST_CASE_READBACK_BYTES_PER_PIXEL = 16;

export function createSavedSelectionSlice<State extends SavedSelectionSliceState>(
  ports: SavedSelectionPorts<State>,
): SavedSelectionSlice {
  const entriesFor = (documentId: string | null | undefined): SavedSelection[] => (
    documentId ? ports.get().savedSelections[documentId] ?? EMPTY_SAVED_SELECTIONS : EMPTY_SAVED_SELECTIONS
  );

  return {
    savedSelections: {},
    savedSelectionDialog: null,
    openSavedSelectionDialog: (mode) => {
      ports.set({ savedSelectionDialog: mode });
    },
    saveActiveSelection: (name) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const selection = document.selection;

      if (!selection?.bounds) {
        return 'no-selection';
      }

      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const requestedName = name?.trim()
        ? normalizeSavedSelectionName(name)
        : nextSavedSelectionName(existing);
      // Saving over a name the user already used replaces that entry, exactly
      // like re-saving a file. Otherwise a repeated "Save Selection" with the
      // same name would silently exhaust the count cap with duplicates.
      const replacedIndex = existing.findIndex((entry) => entry.name === requestedName);

      if (replacedIndex < 0 && existing.length >= MAX_SAVED_SELECTIONS_PER_DOCUMENT) {
        return 'full';
      }

      const record = createSavedSelection({
        id: ports.createId('saved-selection'),
        name: requestedName,
        selection,
      });

      if (!record) {
        return 'too-large';
      }

      const next = replacedIndex < 0
        ? [...existing, record]
        : existing.map((entry, index) => (index === replacedIndex ? record : entry));

      // Both caps are measured on the post-write set, deduplicated by backing
      // buffer: a record that shares an allocation with one already stored is
      // charged once, not twice.
      if (savedSelectionRetainedBytes(next) > MAX_SAVED_SELECTION_DOCUMENT_BYTES) {
        return 'too-large';
      }

      // The map is what the session cap bounds, and `withDocumentEntries` may
      // evict another document as part of this write — so the aggregate is
      // measured on the map this write would actually produce.
      if (savedSelectionsSessionRetainedBytes(withDocumentEntries(state.savedSelections, document.id, next))
        > MAX_SAVED_SELECTION_SESSION_BYTES) {
        return 'too-large';
      }

      ports.set((current) => ({
        savedSelections: withDocumentEntries(current.savedSelections, document.id, next),
      }));
      return 'saved';
    },
    loadSavedSelection: (id, options) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const record = (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS)
        .find((entry) => entry.id === id);

      if (!record) {
        return 'not-found';
      }

      const restored = savedSelectionToSelection(record, document.width, document.height);

      if (!restored) {
        return 'empty';
      }

      const invert = options?.invert === true;
      const selection = invert
        ? invertSelectionMask(restored, document.width, document.height)
        : restored;

      if (!selection.bounds) {
        return 'empty';
      }

      const mode = options?.mode ?? 'replace';
      ports.applySelection(selection, mode, SAVED_SELECTION_LABELS[mode] + (invert ? ' (inverted)' : ''));
      return 'loaded';
    },
    deleteSavedSelection: (id) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;

      if (!existing.some((entry) => entry.id === id)) {
        return 'not-found';
      }

      const next = existing.filter((entry) => entry.id !== id);
      ports.set((current) => ({
        savedSelections: withDocumentEntries(current.savedSelections, document.id, next),
      }));
      return 'deleted';
    },
    hydrateSavedSelections: (documentId, records) => {
      if (!documentId) {
        return;
      }

      const map = ports.get().savedSelections;
      const retained: SavedSelection[] = [];

      for (const record of records) {
        if (retained.length >= MAX_SAVED_SELECTIONS_PER_DOCUMENT) {
          break;
        }

        const candidate = [...retained, record];

        // Deduplicated per candidate set rather than accumulated per record:
        // an archive whose rows share one backing buffer retains it once, and a
        // record that is a window onto a larger allocation is charged for the
        // allocation. Both checks stop admitting at the first record that would
        // exceed a cap, exactly as the count cap does.
        if (savedSelectionRetainedBytes(candidate) > MAX_SAVED_SELECTION_DOCUMENT_BYTES) {
          break;
        }

        if (savedSelectionsSessionRetainedBytes(withDocumentEntries(map, documentId, candidate))
          > MAX_SAVED_SELECTION_SESSION_BYTES) {
          break;
        }

        retained.push(record);
      }

      ports.set((current) => ({
        savedSelections: withDocumentEntries(current.savedSelections, documentId, retained),
      }));
    },
    savedSelectionsForDocument: (documentId) => (
      entriesFor(documentId === undefined ? ports.get().document?.id ?? null : documentId)
    ),
  };
}

export function createAlphaSelectionSlice<State extends AlphaSelectionSliceState>(
  ports: AlphaSelectionPorts<State>,
): AlphaSelectionSlice {
  return {
    alphaToSelection: (layerId, mode = 'replace') => {
      const document = ports.get().document;

      if (!document) {
        return 'no-document';
      }

      const targetId = layerId ?? document.activeLayerId ?? null;
      const layer = findLayerById(document.layers, targetId) ?? null;

      // Only raster layers own a source texture with meaningful alpha; groups
      // and adjustment layers are composited, not stored.
      if (!targetId || layer?.type !== 'raster') {
        return 'no-layer';
      }

      const size = layerSourceSize(layer);

      if (size.w <= 0 || size.h <= 0) {
        return 'no-layer';
      }

      const coverage = new Float32Array(size.w * size.h);
      const rects = tileRectsForDirtyRect({ x: 0, y: 0, w: size.w, h: size.h }, size.w, size.h);

      if (rects.length === 0) {
        return 'no-layer';
      }

      let chunk: AlphaSelectionTileRect[] = [];
      let chunkBytes = 0;

      for (const rect of rects) {
        const rectBytes = rect.width * rect.height * WORST_CASE_READBACK_BYTES_PER_PIXEL;

        if (chunk.length > 0 && chunkBytes + rectBytes > MAX_ALPHA_READBACK_CHUNK_BYTES) {
          const tiles = ports.captureLayerTiles(targetId, chunk);

          if (!tiles) {
            return 'unavailable';
          }

          writeTileAlphaCoverage(coverage, size.w, size.h, tiles);
          chunk = [];
          chunkBytes = 0;
        }

        chunk.push(rect);
        chunkBytes += rectBytes;
      }

      if (chunk.length > 0) {
        const tiles = ports.captureLayerTiles(targetId, chunk);

        if (!tiles) {
          return 'unavailable';
        }

        writeTileAlphaCoverage(coverage, size.w, size.h, tiles);
      }

      const localSelection = createSelectionFromNormalizedMask(size.w, size.h, coverage);

      if (!localSelection.bounds) {
        return 'empty';
      }

      const selection = sourceSelectionToDocument(localSelection, layer, document);

      if (!selection.bounds) {
        return 'empty';
      }

      ports.applySelection(selection, mode, ALPHA_SELECTION_LABELS[mode]);
      return 'applied';
    },
  };
}

/**
 * Scatter the alpha channel of raw texture tiles into a source-space coverage
 * buffer.
 *
 * Two conversions matter here. WebGL `readPixels` returns rows bottom-up, so a
 * tile's first row is its *last* editor row — hence the `tile.height - 1 - row`
 * flip. And the layer model stores non-premultiplied alpha (AGENTS.md), so the
 * alpha channel is already the coverage the selection wants, with no divide by
 * the color channels. Single-channel tiles (`r8`/`r16f-half` masks) carry no
 * alpha and are skipped rather than misread as coverage.
 */
export function writeTileAlphaCoverage(
  coverage: Float32Array,
  width: number,
  height: number,
  tiles: readonly RawTextureTileSnapshot[],
): void {
  for (const tile of tiles) {
    if (tile.storage === 'r8' || tile.storage === 'r16f-half') {
      continue;
    }

    const scale = tile.storage === 'rgba8' ? 1 / 255 : 1;
    const data = tile.data;

    for (let row = 0; row < tile.height; row += 1) {
      const targetY = tile.y + tile.height - 1 - row;

      if (targetY < 0 || targetY >= height) {
        continue;
      }

      const sourceRow = row * tile.width * 4;
      const targetRow = targetY * width;

      for (let column = 0; column < tile.width; column += 1) {
        const x = tile.x + column;

        if (x < 0 || x >= width) {
          continue;
        }

        coverage[targetRow + x] = clamp01((data[sourceRow + column * 4 + 3] ?? 0) * scale);
      }
    }
  }
}

/**
 * Write one document's entries, dropping the empty key and evicting the oldest
 * *other* documents once the map exceeds its cap. Insertion order is the LRU
 * proxy: re-writing an existing key keeps its position, a new key appends.
 */
function withDocumentEntries(
  current: Record<string, SavedSelection[]>,
  documentId: string,
  entries: readonly SavedSelection[],
): Record<string, SavedSelection[]> {
  const next: Record<string, SavedSelection[]> = { ...current };

  if (entries.length === 0) {
    delete next[documentId];
  } else {
    next[documentId] = [...entries];
  }

  for (const key of Object.keys(next)) {
    if (Object.keys(next).length <= MAX_SAVED_SELECTION_DOCUMENTS) {
      break;
    }

    if (key !== documentId) {
      delete next[key];
    }
  }

  return next;
}
