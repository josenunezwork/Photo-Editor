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
  EMPTY_SAVED_SELECTIONS,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionToSelection,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
} from '@/model/SavedSelection';
import type { DocumentTransitionToken } from '@/state/editorStore';
import type { SavedSelectionMetadataKind } from '@/state/savedSelectionHistory';

type SetState<State> = (
  partial: Partial<SavedSelectionSliceState> | ((state: State) => Partial<SavedSelectionSliceState>),
) => void;

export type SavedSelectionDialogMode = 'save' | 'load' | 'delete' | 'manage';

export interface SavedSelectionDialogRequest {
  readonly token: object;
  readonly mode: SavedSelectionDialogMode;
  readonly documentId: string;
  readonly documentReplacementEpoch: number;
  readonly document: WeakRef<Document>;
  readonly entries: WeakRef<SavedSelection[]>;
}

export interface SavedSelectionSliceState {
  document: Document | null;
  documentReplacementEpoch: number;
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
  savedSelectionDialogRequest: SavedSelectionDialogRequest | null;
}

export type SavedSelectionMetadataResult = 'committed' | 'refused' | 'stale' | 'too-large' | 'unconfirmed';
export type SaveSelectionResult = 'saved' | 'no-document' | 'no-selection' | 'full' | Exclude<SavedSelectionMetadataResult, 'committed'>;
export type LoadSavedSelectionResult = 'loaded' | 'no-document' | 'not-found' | 'empty' | 'stale';
export type DeleteSavedSelectionResult = 'deleted' | 'no-document' | 'not-found' | Exclude<SavedSelectionMetadataResult, 'committed'>;
export type RenameSavedSelectionResult = 'renamed' | 'unchanged' | 'empty-name' | 'name-collision' | 'no-document' | 'not-found' | Exclude<SavedSelectionMetadataResult, 'committed'>;
export type AlphaToSelectionResult = 'applied' | 'no-document' | 'no-layer' | 'unavailable' | 'empty';

export interface LoadSavedSelectionOptions {
  /** Apply the stored coverage inverted, Photoshop's Load Selection "Invert" box. */
  invert?: boolean;
  mode?: SelectionCombineMode;
  reviewRequest?: SavedSelectionDialogRequest;
}

export interface SavedSelectionSlice {
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
  savedSelectionDialogRequest: SavedSelectionDialogRequest | null;
  openSavedSelectionDialog(mode: SavedSelectionDialogMode | null, expectedRequest?: SavedSelectionDialogRequest): void;
  saveActiveSelection(name?: string, request?: SavedSelectionDialogRequest): SaveSelectionResult;
  loadSavedSelection(id: string, options?: LoadSavedSelectionOptions): LoadSavedSelectionResult;
  deleteSavedSelection(id: string, request?: SavedSelectionDialogRequest): DeleteSavedSelectionResult;
  renameSavedSelection(id: string, name: string, request?: SavedSelectionDialogRequest): RenameSavedSelectionResult;
  /** Replace one document's stored selections wholesale (project load). */
  hydrateSavedSelections(documentId: string, records: readonly SavedSelection[], transitionToken?: DocumentTransitionToken): void;
  savedSelectionsForDocument(documentId?: string | null): SavedSelection[];
}

export interface SavedSelectionPorts<State extends SavedSelectionSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  applySelection(selection: Selection, mode: SelectionCombineMode, label: string): void;
  admitMetadata(document: Document, entries: SavedSelection[], kind: SavedSelectionMetadataKind, request?: SavedSelectionDialogRequest): 'admitted' | 'refused' | 'stale';
  commitMetadata(document: Document, entries: SavedSelection[], next: SavedSelection[], kind: SavedSelectionMetadataKind, request?: SavedSelectionDialogRequest): SavedSelectionMetadataResult;
  hydrateMetadata(documentId: string, records: readonly SavedSelection[], transitionToken?: DocumentTransitionToken): void;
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

export function savedSelectionRequestIsCurrent(request: SavedSelectionDialogRequest, state: SavedSelectionSliceState): boolean {
  const document = state.document;
  return state.savedSelectionDialogRequest === request && state.savedSelectionDialog === request.mode
    && document !== null && document.id === request.documentId
    && state.documentReplacementEpoch === request.documentReplacementEpoch
    && request.document.deref() === document
    && request.entries.deref() === (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS);
}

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
    savedSelectionDialogRequest: null,
    openSavedSelectionDialog: (mode, expectedRequest) => {
      const state = ports.get();
      if (expectedRequest && state.savedSelectionDialogRequest !== expectedRequest) return;
      const document = state.document;
      const request = mode && document ? Object.freeze({ token: Object.freeze({}), mode,
        documentId: document.id, documentReplacementEpoch: state.documentReplacementEpoch,
        document: new WeakRef(document), entries: new WeakRef(entriesFor(document.id)) }) : null;
      ports.set({ savedSelectionDialog: request?.mode ?? null, savedSelectionDialogRequest: request });
    },
    saveActiveSelection: (name, request) => {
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
      const admission = ports.admitMetadata(document, existing, 'save', request);
      if (admission !== 'admitted') return admission;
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

      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, replacedIndex < 0 ? 'save' : 'replace', request);
      return result === 'committed' ? 'saved' : result;
    },
    loadSavedSelection: (id, options) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      if (options?.reviewRequest && (options.reviewRequest.mode === 'manage'
        || !savedSelectionRequestIsCurrent(options.reviewRequest, state))) return 'stale';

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
      const current = ports.get();
      if (current.document !== document || (options?.reviewRequest && !savedSelectionRequestIsCurrent(options.reviewRequest, current))) return 'stale';
      ports.applySelection(selection, mode, SAVED_SELECTION_LABELS[mode] + (invert ? ' (inverted)' : ''));
      return 'loaded';
    },
    renameSavedSelection: (id, name, request) => {
      const state = ports.get();
      const document = state.document;
      if (!document) return 'no-document';
      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const admission = ports.admitMetadata(document, existing, 'rename', request);
      if (admission !== 'admitted') return admission;
      const index = existing.findIndex((entry) => entry.id === id);
      if (index < 0) return 'not-found';
      if (!name.trim()) return 'empty-name';
      const normalized = normalizeSavedSelectionName(name);
      const record = existing[index];
      if (normalized === record.name) return 'unchanged';
      if (existing.some((entry) => entry.id !== id && entry.name === normalized)) return 'name-collision';
      // Metadata History shares coverage and bounds; Rename never decodes or re-encodes them.
      const renamed = Object.freeze({ ...record, name: normalized });
      const next = existing.map((entry, position) => position === index ? renamed : entry);
      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, 'rename', request);
      return result === 'committed' ? 'renamed' : result;
    },
    deleteSavedSelection: (id, request) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const admission = ports.admitMetadata(document, existing, 'delete', request);
      if (admission !== 'admitted') return admission;

      if (!existing.some((entry) => entry.id === id)) {
        return 'not-found';
      }

      const filtered = existing.filter((entry) => entry.id !== id);
      const next = filtered.length === 0 ? EMPTY_SAVED_SELECTIONS : filtered;
      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, 'delete', request);
      return result === 'committed' ? 'deleted' : result;
    },
    hydrateSavedSelections: (documentId, records, transitionToken) => ports.hydrateMetadata(documentId, records, transitionToken),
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
