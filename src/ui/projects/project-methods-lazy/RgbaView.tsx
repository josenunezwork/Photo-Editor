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
 * `smooth` is for an "actual" view its parent then scales: nearest-pixel scaling would give a clean outline steps the result does not have.
 * `plane` gives an "actual" view the size of the plane it stands for, when the pixels are a smaller draft of it.
 * `fit` scales the image to its parent's longer side at the image's own aspect, so the canvas box
 * (and any background it carries) covers the picture and never the letterbox around it.
 */
export function RgbaView({ pixels, actual, plane, smooth, fit, label, className }: { readonly pixels: RgbaPixels; readonly actual?: boolean; readonly plane?: { readonly width: number; readonly height: number }; readonly smooth?: boolean; readonly fit?: boolean; readonly label: string; readonly className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { width, height, rgba } = pixels;
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  }, [pixels]);
  return <canvas aria-label={label} className={className} ref={ref} role="img"
    style={actual ? { width: (plane ?? pixels).width, height: (plane ?? pixels).height, imageRendering: smooth ? undefined : 'pixelated' } : fit ? fitStyle(pixels) : undefined} />;
}

function fitStyle({ width, height }: RgbaPixels): CSSProperties {
  const wide = width >= height;
  return { aspectRatio: `${width} / ${height}`, width: wide ? '100%' : 'auto', height: wide ? 'auto' : '100%' };
}

/** A small display copy, so a review grid never retains full-size candidate pixels. */
export function downscaleRgba(pixels: RgbaPixels, maxEdge: number): RgbaPixels {
  const { width: srcWidth, height: srcHeight, rgba: src } = pixels;
  const scale = Math.min(1, maxEdge / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale)), height = Math.max(1, Math.round(srcHeight * scale));
  if (width === srcWidth && height === srcHeight) return pixels;
  const out = new Uint8Array(width * height * 4);
  const srcStride = srcWidth * 4;
  // Box averaging keeps edges honest at review size; point sampling would alias product outlines.
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * srcHeight / height);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * srcHeight / height));
    const dstRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * srcWidth / width);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * srcWidth / width));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        let p = sy * srcStride + x0 * 4;
        const rowEnd = sy * srcStride + x1 * 4;
        for (; p < rowEnd; p += 4) {
          r += src[p]!;
          g += src[p + 1]!;
          b += src[p + 2]!;
          a += src[p + 3]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      const dst = dstRow + x * 4;
      out[dst] = Math.round(r / count);
      out[dst + 1] = Math.round(g / count);
      out[dst + 2] = Math.round(b / count);
      out[dst + 3] = Math.round(a / count);
    }
  }
  return { width, height, rgba: out };
}
