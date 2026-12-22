/**
 * Pure text builders for the small readouts drawn on the canvas overlay:
 * the Eyedropper sample panel, the Transform rotate angle and the ruler guide
 * position. CanvasView measures and paints them; this file only decides words.
 */
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import type { GuideOrientation } from '@/model/Guide';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';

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

/** The pill beside a guide drag: what letting go would do, else where the guide is and what it caught. */
export function guideDragText(drag: Pick<GuideDragSession, 'discard' | 'guideId' | 'orientation' | 'position' | 'snap'>): string {
  if (drag.discard) return drag.guideId === null ? 'Drag onto the photo' : 'Release to delete';
  return guidePositionText(drag.orientation, drag.position) + (drag.snap ? ' · ' + drag.snap.label : '');
}

/** Shown over an idle ruler while the photo has no guides, keyed by the guide that ruler gives. */
export const RULER_HINT_TEXT: Readonly<Record<GuideOrientation, string>> = {
  horizontal: 'Drag down to add a guide',
  vertical: 'Drag right to add a guide',
};

/** The pixel grid draws from this zoom up; below it the lines would cover the photo. */
export const PIXEL_GRID_MIN_ZOOM = 8;
export const PIXEL_GRID_ZOOM_HINT = 'Pixel grid is on. Zoom to 800% or closer to see it.';

/** How far a layer has been dragged: "→ 24 px · ↓ 10 px", with the axis that has not moved left out. */
export function moveDistanceText({ x, y }: { readonly x: number; readonly y: number }, centered = false): string {
  const part = (value: number, back: string, forward: string) => {
    const size = Math.round(Math.abs(value));
    return size === 0 ? [] : [(value < 0 ? back : forward) + ' ' + size.toString() + ' px'];
  };
  const parts = [...part(x, '←', '→'), ...part(y, '↑', '↓')];
  return [...(parts.length > 0 ? parts : ['0 px']), ...(centered ? ['Centered'] : [])].join(' · ');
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
