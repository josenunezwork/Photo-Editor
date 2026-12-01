import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';

type Rgb = readonly [number, number, number];

export function continueCatalogueEdges(source: Raster, draft: Raster, mask: Uint8Array, protectedPixels?: Uint8Array) {
  const { width, height } = source;
  if (draft.width !== width || draft.height !== height || mask.length !== width * height
    || (protectedPixels && protectedPixels.length !== mask.length)) {
    throw new Error('Edge continuation requires matching raster and mask grids.');
  }
  const scale = Math.max(1, Math.min(4, Math.round(Math.max(width, height) / 1024)));
  const flank = 4 * scale;
  const radius = 2 * scale;
  const estimates = new Map<number, Rgb | null>();
  let spans = 0;
  let confirmed = 0;
  let conflicts = 0;

  function profile(edge: number, step: number, across: number) {
    const samples: Rgb[] = [];
    for (let offset = -radius; offset <= radius; offset++) {
      const low = [255, 255, 255];
      const high = [0, 0, 0];
      const sum = [0, 0, 0];
      for (let distance = 0; distance < flank; distance++) {
        const pixel = edge + offset * across + distance * step;
        if (mask[pixel] || protectedPixels?.[pixel] || source.data[4 * pixel + 3] !== 255) return null;
        for (let channel = 0; channel < 3; channel++) {
          const value = source.data[4 * pixel + channel]!;
          low[channel] = Math.min(low[channel]!, value);
          high[channel] = Math.max(high[channel]!, value);
          sum[channel] = sum[channel]! + value;
        }
      }
      if (high.some((value, channel) => value - low[channel]! > 12)) return null;
      samples.push([sum[0]! / flank, sum[1]! / flank, sum[2]! / flank]);
    }
    return samples;
  }

  function anchoredProfile(base: number, edge: number, direction: number, length: number, step: number, across: number) {
    for (let distance = 0; distance <= flank; distance++) {
      const start = edge + distance * direction;
      const end = start + (flank - 1) * direction;
      if (end < 0 || end >= length) return null;
      const pixel = base + start * step;
      if (mask[pixel] || protectedPixels?.[pixel] || source.data[4 * pixel + 3] !== 255) return null;
      const samples = profile(base + start * step, direction * step, across);
      if (samples) return samples;
    }
    return null;
  }

  function scan(length: number, lineCount: number, step: number, across: number) {
    for (let line = radius; line < lineCount - radius; line++) {
      const base = line * across;
      for (let end = 0; end < length;) {
        if (!mask[base + end * step]) {
          end++;
          continue;
        }
        const start = end;
        while (end < length && mask[base + end * step]) end++;
        spans++;
        const gap = end - start;
        if (gap > 4 * flank || start < flank || end + flank > length) continue;
        let safe = true;
        for (let p = start; p < end; p++) {
          const pixel = base + p * step;
          if (protectedPixels?.[pixel] || source.data[4 * pixel + 3] !== 255 || draft.data[4 * pixel + 3] !== 255) {
            safe = false;
            break;
          }
        }
        if (!safe) continue;
        const near = anchoredProfile(base, start - 1, -1, length, step, across);
        const far = anchoredProfile(base, end, 1, length, step, across);
        if (!near || !far || near.some((rgb, i) => distance(rgb, far[i]!) > 16)) continue;
        // The same signed transition must approach the gap on both sides at its measured offset.
        const sharedEdge = [radius - 1, radius].some(i => near[i]!.some((value, channel) => {
          const a = near[i + 1]![channel]! - value;
          const b = far[i + 1]![channel]! - far[i]![channel]!;
          return (a >= 24 && b >= 24) || (a <= -24 && b <= -24);
        }));
        if (!sharedEdge) continue;
        confirmed++;
        const a = near[radius]!, b = far[radius]!;
        for (let position = start; position < end; position++) {
          const pixel = base + position * step;
          const offset = 4 * pixel;
          if (source.data[offset] === draft.data[offset] && source.data[offset + 1] === draft.data[offset + 1]
            && source.data[offset + 2] === draft.data[offset + 2]) continue;
          const t = (position - start + 1) / (gap + 1);
          const prediction: Rgb = [
            Math.round(a[0] + t * (b[0] - a[0])),
            Math.round(a[1] + t * (b[1] - a[1])),
            Math.round(a[2] + t * (b[2] - a[2])),
          ];
          const existing = estimates.get(pixel);
          if (existing && distance(existing, prediction) > 12) {
            estimates.set(pixel, null);
            conflicts++;
          } else if (existing === undefined) {
            estimates.set(pixel, prediction);
          }
        }
      }
    }
  }

  scan(width, height, 1, width);
  scan(height, width, width, 1);
  let data: Uint8Array | undefined;
  let changed = 0;
  for (const [pixel, colour] of estimates) {
    if (!colour) continue;
    const offset = 4 * pixel;
    if (distance(colour, [draft.data[offset]!, draft.data[offset + 1]!, draft.data[offset + 2]!]) <= 12) continue;
    data ??= draft.data.slice();
    data.set(colour, offset);
    changed++;
  }
  return { raster: data ? { width, height, data } : draft, spans, confirmed, conflicts, changed };
}

function distance(a: Rgb, b: Rgb) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}
