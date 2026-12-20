import { maskGeometry } from '@/lib/layer/maskProperties';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { useCallback } from 'react';

import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { ActiveEditTarget } from '@/state/editorStore';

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

export interface DrawableBackupPort {
  readonly copyLayer: (layerId: string, backupId: string) => void;
  readonly stageLayerBackup?: (layerId: string, backupId: string) => void;
  readonly beginLazyLayerBackup?: (layerId: string, backupId: string) => void;
  readonly beginLazyMaskBackup?: (layerId: string, backupId: string) => void;
  readonly copyMask: (layerId: string, backupId: string) => void;
  readonly restoreLayer: (backupId: string, layerId: string) => void;
  readonly restoreMask: (backupId: string, layerId: string) => void;
}

export function copyDrawableTarget(bridge: DrawableBackupPort | null | undefined, target: DrawableTarget, backupId: string): void {
  if (target.kind === 'mask') {
    // A mask gesture is starting: its undo tiles are stored deflated, so fetch the codec now.
    warmRegionTileCodec();
    if (bridge?.beginLazyMaskBackup) bridge.beginLazyMaskBackup(target.layer.id, backupId);
    else bridge?.copyMask(target.layer.id, backupId);
  } else if (bridge?.beginLazyLayerBackup) bridge.beginLazyLayerBackup(target.layer.id, backupId);
  else if (bridge?.stageLayerBackup) bridge.stageLayerBackup(target.layer.id, backupId);
  else bridge?.copyLayer(target.layer.id, backupId);
}

export function restoreDrawableTarget(bridge: DrawableBackupPort | null | undefined, target: DrawableTarget, backupId: string): void {
  if (target.kind === 'mask') bridge?.restoreMask(backupId, target.layer.id);
  else bridge?.restoreLayer(backupId, target.layer.id);
}
