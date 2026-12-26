import { renderTextToPixels } from '@/lib/text/text';
import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';

import type { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';
import {
  BLOCK_SIZE, canChangeVectorTiles, isEmptyTile, keepTile, sameTile, storeDrawn, TILE_SIZE, TILES_PER_BLOCK, VECTOR_BLOCK_BYTES_PER_PIXEL, wholeTile,
  type KeptTile, type TileBridge,
} from './vectorTileChange';

type EditorState = ReturnType<typeof useEditorStore.getState>;

interface TextSourceHistoryOptions {
  layer: Layer;
  /** The layer with its new words, at the size they need. */
  plannedLayer: Layer;
  beforeId: string;
  getState: () => EditorState;
  renderCurrent: (layer: Layer) => void;
  /** Asked before anything is allocated, with every byte kept so far and what the work needs meanwhile. */
  admit: (keptBytes: number, workingBytes: number) => boolean;
  onResourceEntry?: () => void;
  onCleanupFailure: () => void;
}

export interface TextSourceHistory {
  readonly memoryBytes: number | undefined;
  /** Whether `beforeId` names a copy of the layer that goes with the History step. */
  readonly usesGpuBackup: boolean;
  redo(before: Document, after: Document): void;
  undo(before: Document, after: Document): void;
  retire(): void;
}

/** `admit` said no, and the pixels are as they were. */
export class TextMemoryRefusedError extends Error {}

type TextTileBridge = TileBridge & Required<Pick<LayerResourceBridge, 'restoreDrawableTiles'>>;
const canKeepTiles = (bridge: LayerResourceBridge): bridge is TextTileBridge => canChangeVectorTiles(bridge) && bridge.restoreDrawableTiles !== undefined;

/** Whether the canvas can give a text layer pixels of this size. */
export function canSizeTextLayer(bridge: LayerResourceBridge | null, { w, h }: Size): boolean {
  const most = bridge?.maxTextureSize ?? 0;
  return bridge !== null && canKeepTiles(bridge) && w <= most && h <= most;
}

/**
 * The pixels of one text edit, for Undo and Redo. Where memory or the canvas refuses, this throws with nothing changed:
 * mostly here, before there is a History step, and otherwise in its first `redo`.
 */
export function createTextSourceHistory(options: TextSourceHistoryOptions): TextSourceHistory {
  const bridge = options.getState().resourceBridge;
  if (bridge) return canKeepTiles(bridge) ? keepTiles(options, bridge) : keepWholeLayer(options, bridge);
  const draw = (shown: Document) => {
    const layer = findLayerById(shown.layers, options.layer.id);
    if (layer?.text) options.renderCurrent(layer);
  };
  return { memoryBytes: undefined, usesGpuBackup: false, redo: (_before, after) => draw(after), undo: draw, retire: () => undefined };
}

const sameSize = (a: Size, b: Size) => a.w === b.w && a.h === b.h;
/** Nothing an edit was worked out from has changed. */
const sameOwner = (a: EditorState, b: EditorState) => a.document === b.document && a.history === b.history
  && a.documentReplacementEpoch === b.documentReplacementEpoch && a.resourceBridge === b.resourceBridge
  && a.activeLayerId === b.activeLayerId && a.selectedLayerIds === b.selectedLayerIds && a.activeEditTarget === b.activeEditTarget;

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Squares of `side`, and what is left of them at the right and at the foot. */
function squares({ x, y, width, height }: Rect, side: number): Rect[] {
  const parts: Rect[] = [];
  for (let top = y; top < y + height; top += side) {
    for (let left = x; left < x + width; left += side) {
      parts.push({ x: left, y: top, width: Math.min(side, x + width - left), height: Math.min(side, y + height - top) });
    }
  }
  return parts;
}
const blocksOf = ({ w, h }: Size) => squares({ x: 0, y: 0, width: w, height: h }, BLOCK_SIZE);

/** One part of pixels that are `across` wide. */
function cutOut(pixels: Uint8Array, across: number, { x, y, width, height }: Rect): Uint8ClampedArray {
  const part = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * across + x) * 4;
    part.set(pixels.subarray(from, from + width * 4), row * width * 4);
  }
  return part;
}

const readTiles = (bridge: TileBridge, layerId: string, tiles: readonly Rect[]): KeptTile[] => bridge.captureDrawableTiles(layerId, 'layer', layerId,
  tiles.map(({ x, y, width, height }) => ({ x, y, width, height })), { preferHalfFloat: true }).map(keepTile);

/**
 * Writes tiles over whatever is there, a block's worth at a time, and reads each back once: what this costs is reading.
 * On any failure a layer shows again what it showed; a stage nobody sees is not read first.
 */
function writeTiles(bridge: TextTileBridge, id: string, tiles: readonly KeptTile[], isStage: boolean): void {
  const replaced: KeptTile[][] = [];
  const write = (block: readonly KeptTile[]) => {
    bridge.restoreDrawableTiles(id, 'layer', block.map(wholeTile));
    if (!readTiles(bridge, id, block.map(({ tile }) => tile)).every((tile, at) => sameTile(tile, block[at]!))) {
      throw new Error('Text pixels did not arrive whole.');
    }
  };
  try {
    for (let at = 0; at < tiles.length; at += TILES_PER_BLOCK) {
      const block = tiles.slice(at, at + TILES_PER_BLOCK);
      if (!isStage) replaced.push(readTiles(bridge, id, block.map(({ tile }) => tile)));
      write(block);
    }
  } catch (error) {
    for (const block of replaced.reverse()) write(block);
    throw error;
  }
}

/**
 * Keeps only what an edit changes: the tiles that differ or, where the words need a layer of another size, every tile
 * with something on it. Undo and Redo hold one block at a time, so they are never refused for memory.
 */
function keepTiles({ layer, plannedLayer, beforeId, getState, admit, onResourceEntry, onCleanupFailure }: TextSourceHistoryOptions, bridge: TileBridge): TextSourceHistory {
  const found = getState();
  const size = layerSourceSize(layer), nextSize = layerSourceSize(plannedLayer);
  const resized = !sameSize(size, nextSize);
  const stageId = `${beforeId}-stage`;
  const area = nextSize.w * nextSize.h;
  // One block with its tiles, and for every pixel of the layer the canvas the words are painted on (4) and what is read
  // from it (4). For another size the canvas is gone by the time the new layer (8) and the copy that goes in (8) are there.
  const workingBytes = area * (resized ? 4 + 8 + 8 : 4 + 4) + Math.min(BLOCK_SIZE ** 2, Math.max(area, size.w * size.h)) * VECTOR_BLOCK_BYTES_PER_PIXEL;
  const sides: Record<'before' | 'after', KeptTile[]> = { before: [], after: [] };
  let memoryBytes = 0;
  let retired = false;
  let ran = false;
  const keep = (side: keyof typeof sides, tile: KeptTile) => {
    sides[side].push(tile);
    memoryBytes += tile.words.byteLength;
  };
  const ask = () => { if (!admit(memoryBytes, workingBytes)) throw new TextMemoryRefusedError(); };

  ask();
  for (const block of resized ? blocksOf(size) : []) {
    for (const tile of readTiles(bridge, layer.id, squares(block, TILE_SIZE))) if (!isEmptyTile(tile)) keep('before', tile);
    ask();
  }
  const painted = renderTextToPixels(plannedLayer.text!, nextSize.w, nextSize.h);
  if (painted.byteLength !== area * 4) throw new Error('Text pixels do not match the source size.');
  for (const block of blocksOf(nextSize)) {
    const tiles = squares(block, TILE_SIZE);
    const drawn = storeDrawn(bridge, plannedLayer, stageId, cutOut(painted, nextSize.w, block), block, tiles, nextSize.h);
    const live = resized ? [] : readTiles(bridge, layer.id, tiles);
    drawn.forEach((tile, at) => {
      if (resized ? isEmptyTile(tile) : sameTile(live[at]!, tile)) return;
      if (!resized) keep('before', live[at]!);
      keep('after', tile);
    });
    ask();
  }
  if (!sameOwner(getState(), found)) throw new Error('Text source history lost its owner while it drew.');

  const show = (side: keyof typeof sides, expected: Document) => {
    const state = getState();
    const live = findLayerById(state.document?.layers, layer.id), named = findLayerById(expected.layers, layer.id);
    const canvas = state.resourceBridge;
    // The words and the size, not the layer itself: showing or hiding it makes a new one without a History step.
    if (retired || state.document?.id !== expected.id || !live?.text || live.text !== named?.text || !sameSize(layerSourceSize(live), layerSourceSize(named))
      || !canvas || !canKeepTiles(canvas) || (!ran && !sameOwner(state, found))) {
      throw new Error('Text source history owner is unavailable.');
    }
    if (!resized) {
      onResourceEntry?.();
      writeTiles(canvas, layer.id, sides[side], false);
    } else {
      // Drawn whole beside the layer, which then changes in one go or not at all.
      try {
        canvas.createLayer({ ...(side === 'after' ? plannedLayer : layer), id: stageId });
        writeTiles(canvas, stageId, sides[side], true);
        if (!sameOwner(getState(), state)) throw new Error('Text source history lost its resource owner.');
        onResourceEntry?.();
        canvas.replaceLayer(stageId, layer.id);
      } finally {
        try { canvas.disposeBackup(stageId); } catch { onCleanupFailure(); }
      }
    }
    if (!sameOwner(getState(), state)) throw new Error('Text source history lost its resource owner.');
    ran = true;
  };

  return {
    memoryBytes,
    usesGpuBackup: false,
    redo: (before) => show('after', before),
    undo: (_before, after) => show('before', after),
    retire: () => {
      retired = true;
      sides.before = [];
      sides.after = [];
    },
  };
}

/** For a host without tile access (none in the app itself): a copy of the layer for Undo, and what was drawn for Redo. */
function keepWholeLayer({ layer, plannedLayer, beforeId, getState, admit, onResourceEntry, onCleanupFailure }: TextSourceHistoryOptions, initialBridge: LayerResourceBridge): TextSourceHistory {
  const initialOwner = getState();
  const size = layerSourceSize(layer);
  const area = size.w * size.h;
  const memoryBytes = area * 12;
  let retained = false;
  let afterPixels: Uint8Array | null = null;
  if (!sameSize(size, layerSourceSize(plannedLayer))) throw new Error('Text source dimensions changed.');

  const ask = (keptBytes: number, workingBytes: number) => { if (!admit(keptBytes, workingBytes)) throw new TextMemoryRefusedError(); };
  const ownerFor = (expected: Document) => {
    const state = getState();
    const current = findLayerById(state.document?.layers, layer.id);
    const bridge = state.resourceBridge;
    if (!state.document || state.document.id !== expected.id || !current?.text || current.text !== findLayerById(expected.layers, layer.id)?.text
      || !bridge?.restoreLayerChecked || (!retained && !bridge.copyLayerChecked) || (!bridge.replaceLayerPixelsChecked && !bridge.installLayerPixelsChecked)
      || (!retained && (bridge !== initialBridge || !sameOwner(state, initialOwner)))) {
      throw new Error('Text source history owner is unavailable.');
    }
    const assertOwner = () => {
      if (!sameOwner(getState(), state)) throw new Error('Text source history lost its resource owner.');
    };
    return { bridge, restore: bridge.restoreLayerChecked, assertOwner };
  };

  const disposeBackup = (bridge: LayerResourceBridge, id: string) => {
    try { bridge.disposeBackup(id); } catch { onCleanupFailure(); }
  };
  const installAfter = ({ bridge, restore, assertOwner }: ReturnType<typeof ownerFor>, pixels: Uint8Array) => {
    if (bridge.replaceLayerPixelsChecked) {
      if (!bridge.replaceLayerPixelsChecked(plannedLayer, size.w, size.h, pixels)) throw new Error('Text pixels could not be installed atomically.');
      return;
    }
    const stageId = `${beforeId}-stage`;
    try {
      if (!bridge.installLayerPixelsChecked?.({ ...plannedLayer, id: stageId }, size.w, size.h, pixels)) throw new Error('Text pixels could not be staged atomically.');
      assertOwner();
      if (!restore.call(bridge, stageId, layer.id)) throw new Error('Text pixels could not be installed atomically.');
    } finally {
      disposeBackup(bridge, stageId);
    }
  };

  return {
    memoryBytes,
    usesGpuBackup: true,
    redo(before) {
      const owner = ownerFor(before);
      const { bridge, assertOwner } = owner;
      const replaces = bridge.replaceLayerPixelsChecked !== undefined;
      ask(retained ? 0 : memoryBytes, area * (retained ? (replaces ? 24 : 64) : (replaces ? 84 : 124)));
      if (retained) {
        if (!afterPixels) throw new Error('Text history pixels have been retired.');
        installAfter(owner, afterPixels);
        assertOwner();
        return;
      }
      try {
        if (!bridge.copyLayerChecked!(layer.id, beforeId)) throw new Error('Text source could not be retained exactly.');
        assertOwner();
        const rendered = renderTextToPixels(plannedLayer.text!, size.w, size.h);
        if (rendered.byteLength !== area * 4) throw new Error('Text pixels do not match the source size.');
        afterPixels = rendered.slice();
        assertOwner();
        onResourceEntry?.();
        installAfter(owner, afterPixels);
        assertOwner();
        retained = true;
      } catch (error) {
        afterPixels = null;
        disposeBackup(bridge, beforeId);
        throw error;
      }
    },
    undo(_before, after) {
      const { bridge, restore, assertOwner } = ownerFor(after);
      ask(0, area * 40);
      if (!retained || !restore.call(bridge, beforeId, layer.id)) throw new Error('Text source could not be restored exactly.');
      assertOwner();
    },
    retire() { afterPixels = null; },
  };
}
