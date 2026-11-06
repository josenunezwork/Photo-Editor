/**
 * Synthetic scenes for the marketplace tests: anti-aliased disks and rings
 * on a flat background, with the exact coverage as the matte.
 */
import { alphaExtent, planLayout, type LayoutOptions, type LayoutTransform } from './layout';
import type { MarketplaceProfile } from './profiles';
import { resampleComposite, resampleSourceOpaque } from './resample';
import type { RgbaImage } from './types';

export type Rgb = readonly [number, number, number];

export interface SceneShape {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  /** Inner radius of a ring (0 for a solid disk). */
  readonly hole?: number;
}

const SUPERSAMPLE = 4;

/** Coverage of one shape at a pixel, 4×4 supersampled. */
function coverage(shape: SceneShape, x: number, y: number): number {
  let inside = 0;
  for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
    for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
      const px = x + (sx + 0.5) / SUPERSAMPLE - shape.cx, py = y + (sy + 0.5) / SUPERSAMPLE - shape.cy;
      const d2 = px * px + py * py;
      if (d2 <= shape.radius * shape.radius && d2 >= (shape.hole ?? 0) ** 2) inside += 1;
    }
  }
  return inside / (SUPERSAMPLE * SUPERSAMPLE);
}

export interface Scene {
  readonly source: RgbaImage;
  readonly alpha: Float32Array;
}

/**
 * A scene of `shapes` in `colour` over `background`. The source pixels are
 * the sRGB-space blend (what a camera file of a crisp edge roughly holds); the
 * foreground handed to the composite is the pure subject colour.
 */
export function scene(width: number, height: number, shapes: readonly SceneShape[], colour: Rgb, background: Rgb = [255, 255, 255]): Scene & { readonly foreground: RgbaImage } {
  const data = new Uint8Array(width * height * 4), fg = new Uint8Array(width * height * 4), alpha = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let a = 0;
      for (const shape of shapes) a = Math.max(a, coverage(shape, x, y));
      const i = y * width + x, p = i * 4;
      alpha[i] = a;
      for (let c = 0; c < 3; c += 1) {
        data[p + c] = Math.round(a * colour[c]! + (1 - a) * background[c]!);
        fg[p + c] = colour[c]!;
      }
      data[p + 3] = 255; fg[p + 3] = 255;
    }
  }
  return { source: { width, height, data }, foreground: { width, height, data: fg }, alpha };
}

export interface Rendered {
  readonly transform: LayoutTransform;
  readonly output: RgbaImage;
  readonly alpha: Float32Array;
  readonly resampledSource: Uint8Array;
}

/** Layout (from the sub-pixel alpha extent) + composite + drift reference. */
export function render(input: Scene & { readonly foreground: RgbaImage }, profile: Pick<MarketplaceProfile, 'fill' | 'exportCanvas'>, options: LayoutOptions = {}): Rendered {
  const extent = alphaExtent(input.alpha, input.source);
  if (!extent) throw new Error('Scene has no subject.');
  const transform = planLayout(extent, input.source, profile, options);
  const composite = resampleComposite({ foreground: input.foreground, alpha: input.alpha, transform });
  return {
    transform,
    output: { width: composite.size.width, height: composite.size.height, data: composite.rgba },
    alpha: composite.alpha,
    resampledSource: resampleSourceOpaque(input.source, transform),
  };
}
