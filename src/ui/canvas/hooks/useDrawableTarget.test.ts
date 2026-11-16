import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';

import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import {
  copyDrawableTarget,
  restoreDrawableTarget,
  type DrawableBackupPort,
} from './useDrawableTarget';

function target(kind: DrawableTarget['kind']): DrawableTarget {
  const layer = createRasterLayer({
    id: 'layer-7',
    name: 'Drawable',
    width: 12,
    height: 8,
    offset: { x: 3, y: 4 },
  });
  return { layer, kind, width: 12, height: 8, offset: layer.offset };
}

function recordingBridge(): DrawableBackupPort {
  return {
    copyLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreLayer: vi.fn(),
    restoreMask: vi.fn(),
  };
}

describe('drawable backup dispatchers', () => {
  it('copies layer and mask targets through their matching bridge operations', () => {
    const bridge = recordingBridge();

    copyDrawableTarget(bridge, target('layer'), 'backup-layer');
    copyDrawableTarget(bridge, target('mask'), 'backup-mask');

    expect(bridge.copyLayer).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-layer');
    expect(bridge.copyMask).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-mask');
    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    expect(bridge.restoreMask).not.toHaveBeenCalled();
  });

  it('restores layer and mask targets with backup id before destination layer id', () => {
    const bridge = recordingBridge();

    restoreDrawableTarget(bridge, target('layer'), 'backup-layer');
    restoreDrawableTarget(bridge, target('mask'), 'backup-mask');

    expect(bridge.restoreLayer).toHaveBeenCalledExactlyOnceWith('backup-layer', 'layer-7');
    expect(bridge.restoreMask).toHaveBeenCalledExactlyOnceWith('backup-mask', 'layer-7');
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.copyMask).not.toHaveBeenCalled();
  });

  it('prefers stageLayerBackup for layer targets when provided', () => {
    const stageLayerBackup = vi.fn();
    const bridge: DrawableBackupPort = {
      ...recordingBridge(),
      stageLayerBackup,
    };

    copyDrawableTarget(bridge, target('layer'), 'backup-layer');
    copyDrawableTarget(bridge, target('mask'), 'backup-mask');

    expect(stageLayerBackup).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-layer');
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.copyMask).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-mask');
  });

  it('prefers beginLazyLayerBackup and beginLazyMaskBackup when provided', () => {
    const beginLazyLayerBackup = vi.fn();
    const beginLazyMaskBackup = vi.fn();
    const bridge: DrawableBackupPort = {
      ...recordingBridge(),
      beginLazyLayerBackup,
      beginLazyMaskBackup,
    };

    copyDrawableTarget(bridge, target('layer'), 'backup-layer');
    copyDrawableTarget(bridge, target('mask'), 'backup-mask');

    expect(beginLazyLayerBackup).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-layer');
    expect(beginLazyMaskBackup).toHaveBeenCalledExactlyOnceWith('layer-7', 'backup-mask');
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.copyMask).not.toHaveBeenCalled();
  });

  it('treats a missing resource bridge as an explicit no-op', () => {
    expect(copyDrawableTarget(null, target('layer'), 'unused')).toBeUndefined();
    expect(copyDrawableTarget(undefined, target('mask'), 'unused')).toBeUndefined();
    expect(restoreDrawableTarget(null, target('layer'), 'unused')).toBeUndefined();
    expect(restoreDrawableTarget(undefined, target('mask'), 'unused')).toBeUndefined();
  });
});
