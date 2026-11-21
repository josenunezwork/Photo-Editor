import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImagePixels } from './types';

/** Admits one bounded pane with an interior that stays clear of its frame and hardware. */
export function prepareGeneralImageSinglePanePixels(mask: GeneralImagePixels): Uint8Array | null {
  const rgba = decodeGeneralImagePixels(mask);
  if (!rgba) return null;
  const { width, height } = mask;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba[i * 4 + 3]!;
  const { components } = labelComponents(alpha, width, height);
  const pane = components[0];
  if (components.length !== 1 || !pane || pane.box.width * pane.box.height > width * height / 4) return null;

  // Leave the narrow antialias band against the frame and hardware intact.
  let retained = 0;
  for (let y = pane.box.y; y < pane.box.y + pane.box.height; y += 1) {
    for (let x = pane.box.x; x < pane.box.x + pane.box.width; x += 1) {
      const i = y * width + x;
      const inside = x > 0 && x + 1 < width && y > 0 && y + 1 < height
        && !!alpha[i] && !!alpha[i - 1] && !!alpha[i + 1] && !!alpha[i - width] && !!alpha[i + width];
      if (inside) retained += 1;
      else rgba[i * 4 + 3] = 0;
    }
  }
  return retained > 0 ? rgba : null;
}
