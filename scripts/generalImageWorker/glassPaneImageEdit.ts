import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { components } from './collateralGate';

/** Narrows the already permitted region before either adapter can send it. */
export function prepareSinglePaneImageMask(mask: GeneralImagePixels | null): GeneralImagePixels | null {
  if (!mask) return null;
  const rgba = decodeGeneralImagePixels(mask);
  if (!rgba) return null;
  const { width, height } = mask;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba[i * 4 + 3]!;
  const parts = components(alpha, width, height, 1);
  const pane = parts[0];
  if (parts.length !== 1 || !pane || pane.box.width * pane.box.height > width * height / 4) return null;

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
  return retained > 0 ? encodeGeneralImagePixels(width, height, rgba) : null;
}
