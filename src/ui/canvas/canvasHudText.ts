/**
 * Pure text builders for the small readouts drawn on the canvas overlay:
 * the Eyedropper sample panel, the Transform rotate angle and the ruler guide
 * position. CanvasView measures and paints them; this file only decides words.
 */
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import { guidePositionInBounds, type GuideBounds } from '@/lib/shell/guides';
import type { GuideOrientation } from '@/model/Guide';

export function pickedColorTargetText(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'Foreground' : 'Background';
}

export function pickedColorSourceText(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'all layers' : 'this layer';
}

export function pickedColorSampleText(sampleSize: PickedColorReadout['sampleSize']): string {
  return sampleSize === 1 ? '1 px' : sampleSize.toString() + '×' + sampleSize.toString() + ' px';
}

/** "Foreground · this layer · 1 px" */
export function pickedColorDetailText(readout: Pick<PickedColorReadout, 'target' | 'source' | 'sampleSize'>): string {
  return pickedColorTargetText(readout.target)
    + ' · ' + pickedColorSourceText(readout.source)
    + ' · ' + pickedColorSampleText(readout.sampleSize);
}

/** Degrees in (-180, 180] with one decimal, from an angle in radians: "37.5°". */
export function rotationAngleText(radians: number): string {
  if (!Number.isFinite(radians)) {
    return '0.0°';
  }

  const tenths = Math.round((radians * 180 / Math.PI) * 10);
  let normalised = ((tenths % 3600) + 3600) % 3600;
  if (normalised > 1800) {
    normalised -= 3600;
  }

  return (normalised / 10).toFixed(1) + '°';
}

/** "240 px · 45.0°": a line's length and its slope, counted up from the horizontal although canvas y runs down. */
export function lineMeasureText(dx: number, dy: number): string {
  return Math.round(Math.hypot(dx, dy)).toString() + ' px · ' + rotationAngleText(Math.atan2(-dy, dx));
}

/** "x 120 · y 48 px": where a dragged anchor is on the photo. */
export function anchorPositionText(point: { x: number; y: number }): string {
  // `+ 0` turns a rounded -0 into 0.
  return 'x ' + (Math.round(point.x) + 0).toString() + ' · y ' + (Math.round(point.y) + 0).toString() + ' px';
}

/** "x 412 px" for a vertical guide, "y 120 px" for a horizontal one. Rulers count pixels. */
export function guidePositionText(orientation: GuideOrientation, position: number): string {
  const axis = orientation === 'vertical' ? 'x' : 'y';
  const rounded = Math.round(position);

  return axis + ' ' + (Object.is(rounded, -0) ? 0 : rounded).toString() + ' px';
}

/** The pill beside a dragged guide: its position, or what letting go off the photo will do. */
export function guideDragHudText(
  drag: { readonly guideId: string | null; readonly orientation: GuideOrientation; readonly position: number },
  bounds: GuideBounds,
): string {
  if (guidePositionInBounds(drag.orientation, drag.position, bounds)) {
    return guidePositionText(drag.orientation, drag.position);
  }

  return drag.guideId === null ? 'Release to cancel' : 'Release to delete guide';
}

/**
 * Width of a HUD panel that fits its widest line plus padding, never narrower
 * than `minWidth` and never wider than the canvas less a 6 px margin each side.
 */
export function hudPanelWidth(textWidths: readonly number[], padding: number, canvasWidth: number, minWidth = 0): number {
  const widest = textWidths.reduce((max, width) => (Number.isFinite(width) ? Math.max(max, width) : max), 0);
  const wanted = Math.max(minWidth, Math.ceil(widest + padding));
  const available = Math.max(0, canvasWidth - 12);

  return Math.min(wanted, available);
}
