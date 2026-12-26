import type { CropRect } from '@/lib/align/sharedCrop';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasSplitCompareSurface,
  type SplitComparePhotoRect,
} from '@/ui/canvas/overlay/CanvasSplitCompareSurface';

import { LINE_UP_PHOTOS_COPY as COPY } from './lineUpPhotosCopy';

export interface LineUpCanvasOverlayProps {
  /** Base photo bitmap shown on the left side of the sliding compare line. */
  readonly baseBitmap: ImageBitmap | null;
  readonly baseLabel: string;
  readonly alignedLabel: string;
  readonly showCompare: boolean;
  /** Shared-area crop rectangle in document pixels, shown as a subtle frame when crop is on. */
  readonly cropRect: CropRect | null;
  readonly showCropGuide: boolean;
}

/**
 * Live canvas overlay for `Line Up Photos`:
 * delegates the sliding compare line to the shared `CanvasSplitCompareSurface` (hosted inside
 * `#canvas-workspace` at `z-[8]`, strictly below the floating dialog) and adds the shared-area
 * crop guide veil.
 */
export function LineUpCanvasOverlay({
  baseBitmap,
  baseLabel,
  alignedLabel,
  showCompare,
  cropRect,
  showCropGuide,
}: LineUpCanvasOverlayProps) {
  const zoom = useEditorStore((state) => state.viewport.zoom);

  const renderCropGuide = showCropGuide && cropRect
    ? (photo: SplitComparePhotoRect) => (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute overflow-hidden"
        data-line-up-crop-guide="true"
        style={{
          left: photo.left,
          top: photo.top,
          width: photo.width,
          height: photo.height,
        }}
      >
        <div
          className="absolute border border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.65),0_0_0_9999px_rgba(0,0,0,0.42)]"
          style={{
            left: cropRect.x * zoom,
            top: cropRect.y * zoom,
            width: cropRect.width * zoom,
            height: cropRect.height * zoom,
          }}
        />
      </div>
    )
    : undefined;

  if (!showCompare && !renderCropGuide) return null;

  return (
    <CanvasSplitCompareSurface
      accentColor="var(--door)"
      afterLabel={alignedLabel}
      beforeHeight={baseBitmap?.height ?? 0}
      beforeImage={showCompare ? baseBitmap : null}
      beforeLabel={baseLabel}
      beforeWidth={baseBitmap?.width ?? 0}
      captureBackdrop
      gripVariant="solid"
      handleLabel={COPY.compareHandle}
      handleTitle={COPY.compareHandleTitle}
      initialFraction={0.5}
      mode="line-up"
      regionLabel={COPY.compareRegion}
      renderOverlay={renderCropGuide}
      showCompare={showCompare}
    />
  );
}
