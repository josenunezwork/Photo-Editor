import { measureContactShadow } from '@/lib/layer/contactShadow';
import type { Layer } from '@/model/Layer';

interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export interface StandingShadow {
  /** Black ellipses on top of each other, in photo pixels. */
  readonly ellipses: readonly { readonly rect: Rect; readonly alpha: number }[];
  /** Sigma of one blur over them all. */
  readonly blur: number;
  readonly opacity: number;
}

/** Fainter rings round the dark spot; what each adds; how far the last one reaches, as a share of the thing's size. */
const RINGS = 5, RING = 0.2, REACH = 0.26;
/** The ground is seen at an angle. */
const FLAT = 0.5;

/**
 * The shadow of a thing that stands on the ground in soft light: dark where the two touch, and fading round it. Null when
 * the thing hangs high on the wall or its foot is cut off by the photo's edge.
 */
export function standingShadow(layer: Layer, mask: { readonly width: number; readonly height: number; readonly data: Uint8Array }, canvas: { readonly width: number; readonly height: number }): StandingShadow | null {
  const spot = measureContactShadow(layer, mask, null, canvas);
  if (!spot) return null;
  const { blur, rect } = spot, step = Math.sqrt(rect.w * layer.size.h) * REACH / RINGS;
  const rings = Array.from({ length: RINGS }, (_, n) => {
    const out = step * (n + 1);
    return { rect: { x: rect.x - out, y: rect.y - out * FLAT, w: rect.w + out * 2, h: rect.h + out * 2 * FLAT }, alpha: RING };
  });
  // The rings melt into one another from a blur of half their distance on.
  return { ellipses: [...rings.reverse(), { rect, alpha: 1 }], blur: Math.min(300, Math.max(blur, step * 0.6)), opacity: 0.7 };
}
