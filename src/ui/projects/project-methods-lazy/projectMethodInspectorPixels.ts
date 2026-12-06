import type { RgbaCrop, RgbaPixels } from './RgbaView';

export interface InspectorPoint { readonly x: number; readonly y: number }
export interface InspectorSize { readonly width: number; readonly height: number }
export interface InspectorTransform { readonly scale: number; readonly translateX: number; readonly translateY: number }
export interface InspectorPanCandidate extends InspectorSize {
  readonly source?: InspectorSize | null;
  readonly transform?: InspectorTransform | null;
}
const validSize = (size: InspectorSize) => Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;

export function outputToSourcePoint(point: InspectorPoint, transform: InspectorTransform): InspectorPoint | null {
  const { scale, translateX, translateY } = transform;
  if (![point.x, point.y, scale, translateX, translateY].every(Number.isFinite) || scale <= 0) return null;
  return { x: (point.x - translateX) / scale, y: (point.y - translateY) / scale };
}

export function detailOutputWindow(output: InspectorSize, preview: InspectorSize, center: InspectorPoint) {
  if (!validSize(output) || !validSize(preview) || ![center.x, center.y].every(Number.isFinite)) return null;
  const qx = preview.width / output.width, qy = preview.height / output.height;
  const width = Math.min(240, preview.width), height = Math.min(240, preview.height);
  const x = Math.round(Math.max(0, Math.min(preview.width - width, center.x * qx - width / 2)));
  const y = Math.round(Math.max(0, Math.min(preview.height - height, center.y * qy - height / 2)));
  return { preview: { x, y, width, height }, output: { x: x / qx, y: y / qy, width: width / qx, height: height / qy } };
}

/** Samples only a bounded display copy; transparent padding keeps the two output grids registered. */
export function sampleBeforeWindow(source: RgbaPixels, window: RgbaCrop, display: InspectorSize, transform: InspectorTransform): RgbaPixels | null {
  const start = outputToSourcePoint(window, transform);
  if (!start || !validSize(source) || !validSize(window) || !validSize(display)
    || !Number.isInteger(display.width) || !Number.isInteger(display.height) || display.width > 240 || display.height > 240) return null;
  const dx = window.width / display.width / transform.scale, dy = window.height / display.height / transform.scale;
  const rgba = new Uint8Array(display.width * display.height * 4);
  for (let y = 0; y < display.height; y++) for (let x = 0; x < display.width; x++) {
    const x0 = start.x + x * dx, y0 = start.y + y * dy;
    const offset = (y * display.width + x) * 4;
    if (dx <= 1 && dy <= 1) {
      const sx = Math.floor(x0 + dx / 2), sy = Math.floor(y0 + dy / 2);
      if (sx >= 0 && sx < source.width && sy >= 0 && sy < source.height) rgba.set(source.rgba.subarray((sy * source.width + sx) * 4, (sy * source.width + sx) * 4 + 4), offset);
    } else {
      const x1 = x0 + dx, y1 = y0 + dy;
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let sy = Math.max(0, Math.floor(y0)); sy < Math.min(source.height, Math.ceil(y1)); sy++) {
          const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
          for (let sx = Math.max(0, Math.floor(x0)); sx < Math.min(source.width, Math.ceil(x1)); sx++) {
            const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
            sum += source.rgba[(sy * source.width + sx) * 4 + c]! * wx * wy;
          }
        }
        rgba[offset + c] = Math.round(sum / (dx * dy));
      }
    }
  }
  return { ...display, rgba };
}

export function clampInspectorPan(pan: InspectorPoint, output: InspectorSize, viewport: InspectorSize, zoom: number): InspectorPoint {
  const axis = (p: number, d: number, v: number) => d * zoom <= v ? (v - d * zoom) / 2 : Math.min(0, Math.max(v - d * zoom, p));
  return { x: axis(pan.x, output.width, viewport.width), y: axis(pan.y, output.height, viewport.height) };
}

/** Centres the viewport on the transformed source box clipped to the output, falling back to the output centre. */
export function initialInspectorPan(candidate: InspectorPanCandidate, viewport: InspectorSize, zoom: number): InspectorPoint {
  if (!validSize(candidate) || !validSize(viewport) || !Number.isFinite(zoom) || zoom <= 0) return { x: 0, y: 0 };
  let centerX = candidate.width / 2;
  let centerY = candidate.height / 2;
  const { source, transform } = candidate;
  if (source && validSize(source) && transform
    && [transform.scale, transform.translateX, transform.translateY].every(Number.isFinite)
    && transform.scale > 0) {
    const left = Math.max(0, Math.min(candidate.width, transform.translateX));
    const right = Math.max(0, Math.min(candidate.width, transform.translateX + source.width * transform.scale));
    const top = Math.max(0, Math.min(candidate.height, transform.translateY));
    const bottom = Math.max(0, Math.min(candidate.height, transform.translateY + source.height * transform.scale));
    if (right > left && bottom > top) {
      centerX = (left + right) / 2;
      centerY = (top + bottom) / 2;
    }
  }
  return clampInspectorPan(
    { x: viewport.width / 2 - centerX * zoom, y: viewport.height / 2 - centerY * zoom },
    candidate,
    viewport,
    zoom,
  );
}

export function visibleOutputWindow(pan: InspectorPoint, output: InspectorSize, viewport: InspectorSize, zoom: number): RgbaCrop {
  const x = Math.max(0, -pan.x / zoom), y = Math.max(0, -pan.y / zoom);
  return { x, y, width: Math.max(0, Math.min(output.width, (viewport.width - pan.x) / zoom) - x),
    height: Math.max(0, Math.min(output.height, (viewport.height - pan.y) / zoom) - y) };
}
