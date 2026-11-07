import { dimensions, LIMITS, type FitPlan, type Target } from './contract';

/** Browser adapter of graphicsPack/render:planFit; the parity test locks scalar placement and work accounting. */
export function planFit(source: { width: number; height: number }, target: Target): FitPlan {
  dimensions(source.width, source.height, 'source'); dimensions(target.width, target.height, 'target');
  const sw = source.width, sh = source.height, dw = target.width, dh = target.height;
  const scale = Math.min(dw / sw, dh / sh);
  if (scale > 1) throw new Error('upscale-required');
  if (Math.min(sw, sh) * scale < 1) throw new Error('projected-frame-below-one-pixel');
  const span = Math.ceil(2 / scale) + 1;
  const weightBytes = 8 * (dw + dh) * span + 12 * (dw + dh);
  const scratchBytes = weightBytes + 32 * sw + sw * sh * 12 + dw * dh * 40 + LIMITS.sourceBytes;
  const activeW = Math.min(dw, Math.ceil(sw * scale) + 1), activeH = Math.min(dh, Math.ceil(sh * scale) + 1);
  const nx = Math.min(sw, span), ny = Math.min(sh, span);
  const work = activeH * ny * sw + activeW * nx * activeH + (dw + dh) * span + 9 * nx * ny;
  if (!Number.isSafeInteger(work) || work > LIMITS.rowWork || weightBytes > LIMITS.weightBytes || scratchBytes > LIMITS.scratchBytes) {
    throw new Error('resample-work-or-memory-limit');
  }
  const translateX = Math.floor(Math.max(0, (dw - sw * scale) / 2));
  const translateY = Math.floor(Math.max(0, (dh - sh * scale) / 2));
  return { scratchBytes, work, transform: {
    scale, translateX, translateY, canvas: { width: dw, height: dh }, mode: 'centre',
    placedBox: { left: translateX, top: translateY, right: translateX + sw * scale, bottom: translateY + sh * scale },
  } };
}
