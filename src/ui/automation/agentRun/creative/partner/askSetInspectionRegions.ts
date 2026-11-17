import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { planLayout } from '@/lib/marketplace/layout';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';

export interface AskSetInspectionRegion { readonly x: number; readonly top: number; readonly bottom: number }

/** Use the matte's outer extent and the renderer's framing transform, rather than a fixed interior sample. */
export function askSetInspectionRegions(cutout: AskSetWorkingCutoutSeed | null, fill: AskSetBackgroundFillIntent | null) {
  if (!cutout) return {};
  const size = { width: cutout.workingWidth, height: cutout.workingHeight };
  const bounds = wholeProductBounds(cutout.workingAlpha, size);
  if (!bounds) return {};
  const beforeRegion: AskSetInspectionRegion = { x: (bounds.x + bounds.width / 2) / size.width,
    top: bounds.y / size.height, bottom: (bounds.y + bounds.height) / size.height };
  if (!fill?.frameSubject || cutout.hasFace || cutout.sourceBorderContact > 0.025) return { beforeRegion, afterRegion: beforeRegion };
  const targetFill = 1 - 2 * fill.margin;
  const transform = planLayout(bounds, size,
    { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill }, exportCanvas: size },
    { mode: 'centre', canvas: size, targetFill });
  return { beforeRegion, afterRegion: { x: 0.5,
    top: (bounds.y * transform.scale + transform.translateY) / size.height,
    bottom: ((bounds.y + bounds.height) * transform.scale + transform.translateY) / size.height } };
}
