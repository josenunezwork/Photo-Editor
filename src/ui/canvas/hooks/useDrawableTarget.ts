import { lumaSrgb, rgbaToLinearTuple, type RgbaColor } from '@/lib/color/color';
import { maskGeometry, maskStoredValue } from '@/lib/layer/maskProperties';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { useCallback } from 'react';

import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import type { Document } from '@/model/Document';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { useEditorStore, type ActiveEditTarget } from '@/state/editorStore';
import { graphicsMemoryNotice, RedoCopyMissingError } from '@/state/graphicsMemoryNotice';

import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { warmRegionTileCodec } from '@/ui/canvas/pixelOps/regionTileCodec';

export interface DrawableTargetPorts {
  readonly document: Document | null;
  readonly activeEditTarget: ActiveEditTarget | null;
}

/** Resolves the one drawable that raster gestures are allowed to mutate. */
export function useDrawableTarget(ports: DrawableTargetPorts): () => DrawableTarget | null {
  return useCallback((): DrawableTarget | null => {
    const layer = activeLayerOf(ports.document);
    // A layer inside a locked group is protected like a locked layer.
    if (!ports.document || !layer || layerHasLockedAncestry(ports.document, layer)) return null;
    const kind = ports.activeEditTarget?.layerId === layer.id
      && ports.activeEditTarget.kind === 'mask'
      && layer.hasMask
      ? 'mask'
      : 'layer';
    if (kind === 'layer' && layer.type !== 'raster') return null;
    const sourceSize = layerSourceSize(layer);
    const drawable = kind === 'mask' ? maskGeometry(layer) : layer;
    return { layer: drawable, kind, width: sourceSize.w, height: sourceSize.h, offset: drawable.offset };
  }, [ports]);
}

/** What a stroke or fill writes: linear colour on a layer; on a mask the colour's grey, or black when it erases. */
export function drawablePaintColor(target: DrawableTarget, color: RgbaColor, erase = false): readonly [number, number, number, number] {
  if (target.kind !== 'mask') return rgbaToLinearTuple(color);
  const value = maskStoredValue(target.layer, erase ? 0 : lumaSrgb(color));
  return [value, value, value, 1];
}

export interface DrawableBackupPort {
  readonly copyLayer: (layerId: string, backupId: string) => void;
  readonly stageLayerBackup?: (layerId: string, backupId: string) => void;
  readonly beginLazyLayerBackup?: (layerId: string, backupId: string) => void;
  readonly beginLazyMaskBackup?: (layerId: string, backupId: string) => void;
  readonly copyMask: (layerId: string, backupId: string) => void;
  readonly restoreLayer: (backupId: string, layerId: string) => void;
  readonly restoreMask: (backupId: string, layerId: string) => void;
}

/**
 * Keeps what a gesture is about to change. When the graphics card has no room for that, the person is told and this
 * throws, so the gesture must take its copy before it writes a pixel.
 */
export function copyDrawableTarget(bridge: DrawableBackupPort | null | undefined, target: DrawableTarget, backupId: string): void {
  try {
    if (target.kind === 'mask') {
      // A mask gesture is starting: its undo tiles are stored deflated, so fetch the codec now.
      warmRegionTileCodec();
      if (bridge?.beginLazyMaskBackup) bridge.beginLazyMaskBackup(target.layer.id, backupId);
      else bridge?.copyMask(target.layer.id, backupId);
    } else if (bridge?.beginLazyLayerBackup) bridge.beginLazyLayerBackup(target.layer.id, backupId);
    else if (bridge?.stageLayerBackup) bridge.stageLayerBackup(target.layer.id, backupId);
    else bridge?.copyLayer(target.layer.id, backupId);
  } catch (error) {
    const historyMemoryWarning = copyingForRedo ? null : graphicsMemoryNotice(error, 'edit');
    if (historyMemoryWarning) useEditorStore.setState({ historyMemoryWarning });
    throw error;
  }
}

let copyingForRedo = false;

/**
 * Runs the copy Redo needs of an edit that is already made. Without room for it only Redo is lost; Undo has its own copy.
 * False when there was no room.
 */
export function copyForRedo(copy: () => void): boolean {
  copyingForRedo = true;
  try {
    copy();
    return true;
  } catch (error) {
    if (!(error instanceof TextureRefusedError)) throw error;
    return false;
  } finally {
    copyingForRedo = false;
  }
}

/** The Redo of an edit that is already made, or one that says why there is none: never a step that only looks redone. */
export function redoFromCopy(copy: () => void, restore: () => void): () => void {
  return copyForRedo(copy) ? restore : redoWithoutCopy;
}

export function redoWithoutCopy(): never {
  throw new RedoCopyMissingError('Redo has no copy of this edit.');
}

export function restoreDrawableTarget(bridge: DrawableBackupPort | null | undefined, target: DrawableTarget, backupId: string): void {
  if (target.kind === 'mask') bridge?.restoreMask(backupId, target.layer.id);
  else bridge?.restoreLayer(backupId, target.layer.id);
}
