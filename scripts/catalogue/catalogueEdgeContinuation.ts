import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';

type Rgb = readonly [number, number, number];
type EdgeSample = { along: number; across: number; low: Rgb; high: Rgb };
type EdgeLine = { at: (along: number) => number; low: Rgb; high: Rgb };

export function continueCatalogueEdges(source: Raster, draft: Raster, mask: Uint8Array, protectedPixels?: Uint8Array) {
  const { width, height } = source;
  if (draft.width !== width || draft.height !== height || mask.length !== width * height
    || (protectedPixels && protectedPixels.length !== mask.length)) {
    throw new Error('Edge continuation requires matching raster and mask grids.');
  }
  const scale = Math.max(1, Math.min(4, Math.round(Math.max(width, height) / 1024)));
  const radius = 4 * scale;
  const estimates = new Map<number, Rgb | null>();
  let spans = 0;
  let confirmed = 0;
  let conflicts = 0;
  const rejected = { wideSpans: 0, protectedReads: 0, transparentReads: 0, disagreeingGeometry: 0, existingEdge: 0 };

  function visible(pixel: number) {
    if (protectedPixels?.[pixel]) {
      rejected.protectedReads++;
      return false;
    }
    if (source.data[4 * pixel + 3] !== 255) {
      rejected.transparentReads++;
      return false;
    }
    return !mask[pixel];
  }

  function observeFlank(base: number, edge: number, direction: number, length: number, step: number, cross: number, gap: number) {
    const depth = Math.max(8 * scale, Math.ceil(gap / 3));
    const samples: EdgeSample[] = [];
    for (let i = 0; i < depth; i++) {
      const along = edge + i * direction;
      if (along < 0 || along >= length) break;
      const center = base + along * step;
      let strongest: number | undefined;
      let strength = 23;
      for (let offset = -radius; offset < radius; offset++) {
        const a = center + offset * cross, b = a + cross;
        if (!visible(a) || !visible(b)) continue;
        const contrast = pixelDistance(source.data, a, source.data, b);
        if (contrast <= strength) continue;
        strongest = offset;
        strength = contrast;
      }
      if (strongest !== undefined) {
        const a = center + strongest * cross;
        samples.push({ along, across: strongest + 0.5, low: colourAt(source, a), high: colourAt(source, a + cross) });
      }
    }
    return fitEdgeLine(samples, gap);
  }

  function scan(length: number, lineCount: number, step: number, cross: number) {
    for (let line = radius; line < lineCount - radius; line++) {
      const base = line * cross;
      for (let end = 0; end < length;) {
        if (!mask[base + end * step]) {
          end++;
          continue;
        }
        const start = end;
        while (end < length && mask[base + end * step]) end++;
        spans++;
        const gap = end - start;
        if (gap > 64 * scale) {
          rejected.wideSpans++;
          continue;
        }
        if (start < 4 || end + 4 > length) continue;
        let opaqueSpan = true;
        for (let p = start; p < end; p++) {
          const pixel = base + p * step;
          if (protectedPixels?.[pixel] || source.data[4 * pixel + 3] !== 255 || draft.data[4 * pixel + 3] !== 255) {
            opaqueSpan = false;
            break;
          }
        }
        if (!opaqueSpan) continue;
        const near = observeFlank(base, start - 1, -1, length, step, cross, gap);
        if (!near) continue;
        const far = observeFlank(base, end, 1, length, step, cross, gap);
        if (!far || distance(near.low, far.low) > 18 || distance(near.high, far.high) > 18) continue;
        // Separate fits must predict the same straight edge across the gap, including its direction.
        const left = near.at(start);
        const right = far.at(end - 1);
        if (Math.abs(left - far.at(start)) > 0.75 || Math.abs(right - near.at(end - 1)) > 0.75) {
          rejected.disagreeingGeometry++;
          continue;
        }
        if (Math.min(left, right) > 1.5 * scale || Math.max(left, right) < -1.5 * scale) continue;
        confirmed++;
        for (let position = start; position < end; position++) {
          const pixel = base + position * step;
          if (pixelDistance(source.data, pixel, draft.data, pixel) === 0) continue;
          const t = (position - start + 1) / (gap + 1);
          const nearAt = near.at(position);
          const crossing = nearAt + t * (far.at(position) - nearAt);
          if (Math.abs(crossing) > 1.5 * scale) continue;
          const low = blendColour(near.low, far.low, t);
          const high = blendColour(near.high, far.high, t);
          // A measured edge near an existing draft edge cannot distinguish subpixel placement.
          if (draftEdgePresent(draft, pixel, cross, crossing, scale, low, high)) {
            rejected.existingEdge++;
            continue;
          }
          const prediction = crossing > 0 ? low : high;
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
    if (!colour || distance(colour, colourAt(draft, pixel)) <= 12) continue;
    data ??= draft.data.slice();
    data.set(colour, 4 * pixel);
    changed++;
  }
  return { raster: data ? { width, height, data } : draft, spans, confirmed, conflicts, changed, rejected };
}

function fitEdgeLine(samples: readonly EdgeSample[], gap: number): EdgeLine | null {
  if (samples.length < 4 || Math.abs(samples[0]!.along - samples.at(-1)!.along) < Math.ceil(gap / 4)) return null;
  const meanAlong = samples.reduce((sum, p) => sum + p.along, 0) / samples.length;
  const meanAcross = samples.reduce((sum, p) => sum + p.across, 0) / samples.length;
  const covariance = samples.reduce((sum, p) => sum + (p.along - meanAlong) * (p.across - meanAcross), 0);
  const variance = samples.reduce((sum, p) => sum + (p.along - meanAlong) ** 2, 0);
  const slope = covariance / variance;
  const at = (along: number) => meanAcross + (along - meanAlong) * slope;
  if (Math.abs(slope) > 0.2 || samples.some(sample => Math.abs(sample.across - at(sample.along)) > 0.75)) return null;
  function meanColour(side: 'low' | 'high'): Rgb {
    const sum = [0, 0, 0];
    for (const sample of samples) {
      for (let i = 0; i < 3; i++) sum[i] = sum[i]! + sample[side][i]!;
    }
    return [sum[0]! / samples.length, sum[1]! / samples.length, sum[2]! / samples.length];
  }
  const low = meanColour('low'), high = meanColour('high');
  if (samples.some(sample => distance(low, sample.low) > 18 || distance(high, sample.high) > 18)) return null;
  return { at, low, high };
}

function colourAt(raster: Raster, pixel: number): Rgb {
  return [raster.data[4 * pixel]!, raster.data[4 * pixel + 1]!, raster.data[4 * pixel + 2]!];
}

function blendColour(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + t * (b[0] - a[0])),
    Math.round(a[1] + t * (b[1] - a[1])),
    Math.round(a[2] + t * (b[2] - a[2])),
  ];
}

function draftEdgePresent(draft: Raster, pixel: number, cross: number, crossing: number, scale: number, low: Rgb, high: Rgb) {
  const predicted = Math.floor(crossing);
  for (let offset = predicted - scale; offset <= predicted + scale; offset++) {
    const a = pixel + offset * cross, b = a + cross;
    if (draft.data[4 * a + 3] !== 255 || draft.data[4 * b + 3] !== 255) continue;
    if (pixelDistance(draft.data, a, draft.data, b) >= 24
      && distance(colourAt(draft, a), low) <= 18 && distance(colourAt(draft, b), high) <= 18) return true;
  }
  return false;
}

function pixelDistance(a: Uint8Array, first: number, b: Uint8Array, second: number) {
  const i = 4 * first, j = 4 * second;
  return Math.max(Math.abs(a[i]! - b[j]!), Math.abs(a[i + 1]! - b[j + 1]!), Math.abs(a[i + 2]! - b[j + 2]!));
}

function distance(a: Rgb, b: Rgb) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}
