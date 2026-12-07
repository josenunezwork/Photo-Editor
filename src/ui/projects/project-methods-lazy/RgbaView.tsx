import { useEffect, useRef, type CSSProperties } from 'react';

export interface RgbaPixels { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface RgbaCrop { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export function cropRgba(pixels: RgbaPixels, area: RgbaCrop): RgbaPixels {
  const x = Math.max(0, Math.round(area.x)), y = Math.max(0, Math.round(area.y));
  const { width, height } = area;
  const rgba = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * pixels.width + x) * 4;
    rgba.set(pixels.rgba.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, rgba };
}

/**
 * Displays exact result pixels for inspection, with one image pixel per CSS pixel at 100%.
 * `fit` scales the image to its parent's longer side at the image's own aspect, so the canvas box
 * (and any background it carries) covers the picture and never the letterbox around it.
 */
export function RgbaView({ pixels, actual, fit, label, className }: { readonly pixels: RgbaPixels; readonly actual?: boolean; readonly fit?: boolean; readonly label: string; readonly className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { width, height, rgba } = pixels;
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  }, [pixels]);
  return <canvas aria-label={label} className={className} ref={ref} role="img"
    style={actual ? { width: pixels.width, height: pixels.height, imageRendering: 'pixelated' } : fit ? rgbaFitStyle(pixels) : undefined} />;
}

export function rgbaFitStyle({ width, height }: { readonly width: number; readonly height: number }): CSSProperties {
  const wide = width >= height;
  return { aspectRatio: `${width} / ${height}`, width: wide ? '100%' : 'auto', height: wide ? 'auto' : '100%' };
}

/** A small display copy, so a review grid never retains full-size candidate pixels. */
export function downscaleRgba(pixels: RgbaPixels, maxEdge: number): RgbaPixels {
  const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale));
  if (width === pixels.width && height === pixels.height) return pixels;
  const out = new Uint8Array(width * height * 4);
  // Box averaging keeps edges honest at review size; point sampling would alias product outlines.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * pixels.width / width), x1 = Math.max(x0 + 1, Math.floor((x + 1) * pixels.width / width));
    const y0 = Math.floor(y * pixels.height / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * pixels.height / height));
    const sum = [0, 0, 0, 0];
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) for (let c = 0; c < 4; c++) sum[c]! += pixels.rgba[(sy * pixels.width + sx) * 4 + c]!;
    const count = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 4; c++) out[(y * width + x) * 4 + c] = Math.round(sum[c]! / count);
  }
  return { width, height, rgba: out };
}
