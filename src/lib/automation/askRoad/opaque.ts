import type { Pixels } from '@/lib/automation/askChain/types';

/** Clear parts filled with the picture's average color: an image model sees no transparency, and a black hole would tell it something. */
export function opaque(from: Pixels): Pixels {
  const sum = [0, 0, 0];
  let all = 0, isClear = false;
  for (let at = 0; at < from.data.length; at += 4) { if (from.data[at + 3]! < 255) isClear = true; if (from.data[at + 3]! >= 128) { all += 1; for (let c = 0; c < 3; c += 1) sum[c]! += from.data[at + c]!; } }
  if (!isClear) return from;
  const data = from.data.slice(), mean = sum.map((one) => one / Math.max(1, all));
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! * a + mean[c]! * (1 - a); data[at + 3] = 255; }
  return { width: from.width, height: from.height, data };
}
