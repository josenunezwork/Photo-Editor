import { useCallback, type MutableRefObject } from 'react';
import type { PaintImageEncoding } from '@/engine/Compositor';
import { useEditorStore } from '@/state/editorStore';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import type { PixelRegionRect } from '@/ui/canvas/pixelOps/regionTileHistory';
import { copyDrawableTarget, restoreDrawableTarget } from './useDrawableTarget';

/** Whole-pixel writes to the drawable a gesture edits: its backup, its restore, and an image over all or part of it. */
export function useDrawablePixelWrites(dirtyRef: MutableRefObject<boolean>) {
  const copyTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      copyDrawableTarget(bridge, target, backupId);
    },
    [],
  );

  const restoreTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      restoreDrawableTarget(bridge, target, backupId);
    },
    [],
  );

  const applyImage = useCallback(
    (target: DrawableTarget, pixels: Uint8Array, opacity: number, replace = false, paintEncoding?: PaintImageEncoding) => {
      useEditorStore.getState().resourceBridge?.applyImage(target.layer.id, target.kind, target.width, target.height, pixels, opacity, replace, paintEncoding);
      dirtyRef.current = true;
    },
    [dirtyRef],
  );

  /**
   * Region-scoped variant of {@link applyImage}. `pixels` is the **rect-packed**
   * sub-image (exactly `rect.w * rect.h * 4` bytes — the compositor refuses any
   * other length); only `rect` is uploaded and composited, sampling the
   * pre-gesture `sourceId` snapshot so texels outside the rect keep their exact
   * RGBA16F values instead of being rewritten from the 8-bit buffer. Returns
   * false when the seam is unavailable, so callers fall back to the
   * whole-drawable path. Callers holding a full-drawable buffer pack it with
   * {@link imagePixelsRegion} first; the clone frame fills a rect-sized buffer
   * directly and so never materialises a full-drawable one at all.
   *
   * In composite mode this is also what lets Clone drop its per-sample restore:
   * the shader samples `sourceId` — the pre-gesture backup — rather than the
   * destination, so `region(backup, rect, paint)` equals
   * `restore(backup); applyImage(wholePaint)` restricted to `rect`. Outside the
   * rect the whole-drawable form composites zero alpha over the backup, which
   * is the identity for every pixel the drawable's opening full apply already
   * settled — so the two paths agree byte for byte, frame for frame.
   */
  const applyImageRegion = useCallback(
    (
      target: DrawableTarget,
      sourceId: string,
      rect: PixelRegionRect,
      pixels: Uint8Array,
      opacity: number,
      replace = false,
      paintEncoding?: PaintImageEncoding,
    ) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (!bridge?.applyImageRegion) {
        return false;
      }

      const applied = bridge.applyImageRegion(
        target.layer.id,
        target.kind,
        sourceId,
        target.width,
        target.height,
        rect,
        pixels,
        opacity,
        replace,
        paintEncoding,
      );

      if (applied) {
        dirtyRef.current = true;
      }

      return applied;
    },
    [dirtyRef],
  );

  return { applyImage, applyImageRegion, copyTarget, restoreTarget };
}
