import { useCallback } from 'react';

import { rgbaToHex, type RgbaColor } from '@/lib/color/color';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { samplePixels } from '@/ui/canvas/pixelOps/coverage';
import { pickableColor, pickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';

import type { CanvasInteractionPorts } from './canvasInteractionPorts';
import { PICKER_NO_PIXEL_LAYER, pickerSampleLayer } from './gesturePolicies';
import { PICKER_PATCH_SIZE, pickerPatch, type PickerPatch, type PickerSurfacePoint } from './pickerLoupe';

/** What the Color Picker reads from the photo: the color a click picks, and the pixels its loupe shows. */
export function useColorPickerSample({
  compositorRef, recordPickedColor, setBackgroundColor, setForegroundColor, showToast, toolOptions,
}: Pick<CanvasInteractionPorts, 'compositorRef' | 'recordPickedColor' | 'setBackgroundColor' | 'setForegroundColor' | 'showToast' | 'toolOptions'>) {
  /**
   * The Color Picker's sample at a document point: the clamped sample box of
   * the merged composite or the active layer, as the click picks it. Null where
   * there is nothing to pick: off the pixels, or fully see-through ones.
   */
  const samplePickerColor = useCallback(
    (docPoint: LocalPoint, report?: ShowNotification): RgbaColor | null => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return null;
      }

      let color: RgbaColor | null = null;

      try {
        if (toolOptions.pickerSampleMerged) {
          // Read back only the clamped sample box. A full-composite readback
          // costs 256 MB at 8k² and hard-fails past ~11,585 px, for at most 25
          // texels; `captureCompositeRectSample` is texel-exact at this size
          // (25 <= its 65,536-pixel cap, so it never downscales).
          const sampleWindow = pickerSampleWindow(
            currentDocument.width,
            currentDocument.height,
            docPoint.x,
            docPoint.y,
            toolOptions.pickerSampleSize,
          );

          if (!sampleWindow) {
            return null;
          }

          color = samplePixels(
            compositor.captureCompositeRectSample(currentDocument, sampleWindow.rect),
            sampleWindow.x,
            sampleWindow.y,
            toolOptions.pickerSampleSize,
          );
        } else {
          // Reading pixels needs no unlocked layer, unlike `activeRasterLayer`.
          const layer = pickerSampleLayer(currentDocument);

          if (!layer) {
            report?.(PICKER_NO_PIXEL_LAYER, 'refused');
            return null;
          }

          // Same bound as the merged branch above, in the layer's SOURCE space:
          // a scaled layer's source size is not its display size, and
          // `readTextureRegionSrgb` validates the rect against the texture's
          // own dimensions. `pickerSampleWindow` clamps exactly as
          // `samplePixels` does, so the averaged texel set — and the picked
          // colour — is identical to the full readback at every position.
          // Measured on a 4096x4096 layer in headless Chromium: 67,108,864
          // bytes and 83.5 ms for the whole layer, 100 bytes and 2.2 ms for
          // the rect. Above ~11,585 px square the full readback did not just
          // stall, it threw `MAX_RGBA8_BUFFER_BYTES`.
          const layerPoint = documentToSourcePoint(layer, docPoint);
          const source = layerSourceSize(layer);
          const sampleWindow = pickerSampleWindow(
            source.w,
            source.h,
            layerPoint.x,
            layerPoint.y,
            toolOptions.pickerSampleSize,
          );

          if (!sampleWindow) {
            // Off the layer (including `documentToSourcePoint`'s off-quad
            // sentinel). `samplePixels` returned null here too, so this stays a
            // silent no-pick rather than a toast.
            return null;
          }

          // `pickerSampleWindow` speaks `{width,height}`; the regional readback
          // speaks `{w,h}`. Build the rect explicitly.
          const region = compositor.readLayerRegionPixelsSrgb(layer, {
            x: sampleWindow.rect.x,
            y: sampleWindow.rect.y,
            w: sampleWindow.rect.width,
            h: sampleWindow.rect.height,
          });

          if (region) {
            color = samplePixels(region, sampleWindow.x, sampleWindow.y, toolOptions.pickerSampleSize);
          } else {
            // A transformed quadrilateral layer has no truthful source-space
            // rect, so the regional read refuses it by design; those still need
            // the full readback.
            const pixels = compositor.readLayerPixelsSrgb(layer);

            if (!pixels) {
              report?.(EDITOR_ERROR.sample, 'error');
              return null;
            }

            color = samplePixels(pixels, layerPoint.x, layerPoint.y, toolOptions.pickerSampleSize);
          }
        }
      } catch {
        report?.(EDITOR_ERROR.sample, 'error');
        return null;
      }

      return color && pickableColor(color);
    },
    [compositorRef, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  /** Where a pick at a document point reads, in the merged photo's pixels or the active layer's own; null off them. */
  const pickerSurfacePoint = useCallback((docPoint: LocalPoint): PickerSurfacePoint | null => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) return null;
    let point = docPoint;
    let size = { w: currentDocument.width, h: currentDocument.height };
    if (!toolOptions.pickerSampleMerged) {
      // A quad layer has no source-space rectangle, so it gets no loupe.
      const layer = pickerSampleLayer(currentDocument);
      if (!layer || layer.quad) return null;
      point = documentToSourcePoint(layer, docPoint);
      size = layerSourceSize(layer);
    }
    const x = Math.floor(point.x), y = Math.floor(point.y);
    return x >= 0 && y >= 0 && x < size.w && y < size.h ? { x, y, width: size.w, height: size.h } : null;
  }, [toolOptions.pickerSampleMerged]);

  /**
   * The loupe's read of the pixels around a pick, through the fenced PBO
   * readbacks instead of a synchronous readPixels that drains the GPU on a
   * pointer move. Both region reads run the region-sample shader (texelFetch +
   * linear_to_srgb), the same conversion the click's read applies texel for
   * texel, so the loupe shows what a click picks; the click itself stays on
   * the synchronous read.
   */
  const readPickerPatch = useCallback(
    async (at: PickerSurfacePoint): Promise<PickerPatch | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const patch = pickerSampleWindow(at.width, at.height, at.x, at.y, PICKER_PATCH_SIZE);
      if (!compositor || !currentDocument || !patch) return null;
      const rect = { x: patch.rect.x, y: patch.rect.y, w: patch.rect.width, h: patch.rect.height };
      try {
        const layer = toolOptions.pickerSampleMerged ? null : pickerSampleLayer(currentDocument);
        const pixels = toolOptions.pickerSampleMerged
          ? await compositor.readCompositeRegionPixelsSrgbAsync(currentDocument, rect)
          : layer && await compositor.readLayerRegionPixelsSrgbAsync(layer, rect);
        return pixels ? pickerPatch(pixels, patch) : null;
      } catch {
        return null;
      }
    },
    [compositorRef, toolOptions.pickerSampleMerged],
  );

  const runPicker = useCallback(
    (docPoint: LocalPoint, background: boolean, report: ShowNotification | undefined = showToast): boolean => {
      const color = samplePickerColor(docPoint, report);

      if (!color) {
        return false;
      }

      const hex = rgbaToHex(color);

      if (background) {
        setBackgroundColor(hex);
      } else {
        setForegroundColor(hex);
      }

      recordPickedColor({
        hex,
        target: background ? 'background' : 'foreground',
        source: toolOptions.pickerSampleMerged ? 'merged' : 'layer',
        sampleSize: toolOptions.pickerSampleSize,
        x: Math.floor(docPoint.x),
        y: Math.floor(docPoint.y),
      });
      return true;
    },
    [recordPickedColor, samplePickerColor, setBackgroundColor, setForegroundColor, showToast, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  return { samplePickerColor, pickerSurfacePoint, readPickerPatch, runPicker };
}
