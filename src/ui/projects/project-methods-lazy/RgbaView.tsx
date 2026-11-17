import { useEffect, useRef } from 'react';

export interface RgbaPixels { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface RgbaCrop { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Displays exact result pixels for inspection; a crop is shown one image pixel per CSS pixel. */
export function RgbaView({ pixels, crop, label, className }: { readonly pixels: RgbaPixels; readonly crop?: RgbaCrop | null; readonly label: string; readonly className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const area = crop ?? { x: 0, y: 0, width: pixels.width, height: pixels.height };
    const x0 = Math.max(0, Math.min(pixels.width - 1, Math.round(area.x))), y0 = Math.max(0, Math.min(pixels.height - 1, Math.round(area.y)));
    const width = Math.max(1, Math.min(pixels.width - x0, Math.round(area.width))), height = Math.max(1, Math.min(pixels.height - y0, Math.round(area.height)));
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) data.set(pixels.rgba.subarray(((y0 + y) * pixels.width + x0) * 4, ((y0 + y) * pixels.width + x0 + width) * 4), y * width * 4);
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(data, width, height), 0, 0);
  }, [pixels, crop]);
  return <canvas aria-label={label} className={className} ref={ref} role="img"
    style={crop ? { width: Math.round(crop.width), height: Math.round(crop.height), imageRendering: 'pixelated' } : undefined} />;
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
