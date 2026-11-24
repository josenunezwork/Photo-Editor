import { trimStudioWhiteMatteSpill } from '@/lib/marketplace/cutoutDetails';
import { dilate, erode, labelComponents, nearestSiteIndex } from '@/lib/marketplace/morphology';
import { sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import type { RgbaImage } from '@/lib/marketplace/types';

interface FramingSubject {
  readonly alpha: Uint8Array;
  readonly castShadow: Uint8Array;
}

/** Keep connected product parts together. Comparable-size disconnected objects still count toward the frame. */
export function framingProductMatte(alpha: Uint8Array, source: RgbaImage, opaque: boolean): Uint8Array {
  const { width, height } = source;
  let solid = Uint8Array.from(alpha, value => Number(value >= 128));
  let labelled = labelComponents(solid, width, height, 8);
  if (labelled.components.length === 1 && opaque) {
    // A softened studio matte can join nearby ink and the product across paper
    // that is visibly connected to the backdrop. Check that paper before grouping.
    const trimmed = trimStudioWhiteMatteSpill(source, alpha);
    if (trimmed !== alpha) {
      solid = Uint8Array.from(trimmed, value => Number(value >= 128));
      labelled = labelComponents(solid, width, height, 8);
    }
  }
  const { components, labels } = labelled;
  if (components.length < 2) return alpha;
  const largest = components.reduce((max, part) => Math.max(max, part.pixels), 0);
  const included = new Set(components.filter(part => part.pixels >= largest * 0.2).map(part => part.id));
  if (included.size === components.length) return alpha;
  const nearest = nearestSiteIndex(solid, width, height, 4);
  return Uint8Array.from(alpha, (value, i) => {
    const core = labels[i] || (nearest[i]! >= 0 ? labels[nearest[i]!] : 0);
    return core && included.has(core) ? value : 0;
  });
}

function supportedSpan(axis: Uint32Array): readonly [number, number] {
  const threshold = Math.max(2, Math.ceil(axis.reduce((peak, count) => Math.max(peak, count), 0) * 0.14));
  const first = axis.findIndex(count => count >= threshold);
  let end = axis.length;
  while (end > 0 && axis[end - 1]! < threshold) end--;
  return [first, end];
}

/** A cast shadow darkens a plain backdrop. Deep shadows can pick up some colour from reflected light. */
export function separateFramingCastShadow(
  source: RgbaImage, alpha: Uint8Array, sweep: StudioSweepField | null, borderRgb: ArrayLike<number> | null,
): FramingSubject | null {
  if (!sweep && !borderRgb) return null;
  const { width, height, data } = source;
  const backdrop = new Float64Array(borderRgb ?? [0, 0, 0]);
  const core = new Uint8Array(alpha.length);
  const dark = new Uint8Array(alpha.length);
  const attenuated = new Uint8Array(alpha.length);
  let total = 0, supported = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (alpha[i]! < 31) continue;
      total++;
      if (sweep) sampleStudioSweepAt(sweep, x, y, backdrop);
      const p = i * 4;
      const r = data[p]! / Math.max(1, backdrop[0]!);
      const g = data[p + 1]! / Math.max(1, backdrop[1]!);
      const b = data[p + 2]! / Math.max(1, backdrop[2]!);
      const high = Math.max(r, g, b), low = Math.min(r, g, b);
      if (high <= 0.95) attenuated[i] = 1;
      if (high <= 0.95 && high - low <= 0.07 + (1 - high) * 0.23) {
        dark[i] = 1;
      } else if (high > 1.04 || low < 0.93) {
        core[i] = alpha[i]!;
        supported++;
      }
    }
  }
  // A mostly neutral product can resemble its own shadow. Retain the full outline
  // unless the backdrop-independent colour supports most of the admitted matte.
  if (supported < total * 0.5) return null;
  // Narrow colour fringes on a hard shadow edge can run the length of the object.
  // Require support with some thickness so those fringes cannot set the bounds.
  const radius = Math.max(1, Math.min(3, Math.round(Math.min(width, height) / 320)));
  const coherent = dilate(erode(Uint8Array.from(core, value => Number(value >= 31)), width, height, radius), width, height, radius);
  const xSupport = new Uint32Array(width), ySupport = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!coherent[y * width + x]) continue;
      xSupport[x]!++;
      ySupport[y]!++;
    }
  }
  const [left, right] = supportedSpan(xSupport);
  const [top, bottom] = supportedSpan(ySupport);
  if (left < 0 || top < 0) return null;
  const inside = (x: number, y: number) => x >= left && x < right && y >= top && y < bottom;
  for (let y = top; y < bottom; y++) dark.fill(0, y * width + left, y * width + right);
  const { components, labels } = labelComponents(dark, width, height, 8);
  const attached = new Uint32Array(components.length + 1);
  const interiorEdges = new Uint32Array(components.length + 1);
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x, id = labels[i]!;
      if (!id || labels[i + 1] !== id || labels[i + width] !== id) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        const v = data[p + c]!;
        if (Math.abs(v - data[p + 4 + c]!) <= 10 && Math.abs(v - data[p + width * 4 + c]!) <= 10) continue;
        interiorEdges[id]!++;
        break;
      }
    }
  }
  for (let y = Math.max(1, top - 1); y < Math.min(height - 1, bottom + 1); y++) {
    for (let x = Math.max(1, left - 1); x < Math.min(width - 1, right + 1); x++) {
      const i = y * width + x, id = labels[i]!;
      if (id && (core[i - 1] || core[i + 1] || core[i - width] || core[i + width])) attached[id]!++;
    }
  }
  const verified = new Set(components.filter(part => part.pixels >= Math.max(16, total * 0.025)
    && attached[part.id]! >= Math.max(3, Math.min(right - left, bottom - top) * 0.15)
    && interiorEdges[part.id]! <= part.pixels * 0.12).map(part => part.id));
  if (!verified.size) return null;
  let removed = 0, outside = 0, unsupported = 0, head = 0, tail = 0;
  const foreground = alpha.slice();
  const castShadow = new Uint8Array(alpha.length);
  const queue = new Uint32Array(alpha.length);
  const include = (i: number) => {
    castShadow[i] = alpha[i]!;
    queue[tail++] = i;
  };
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (inside(x, y)) continue;
      const i = y * width + x;
      if (alpha[i]! < 31) continue;
      outside++;
      if (verified.has(labels[i]!)) {
        include(i);
        removed++;
      } else if (core[i]) {
        unsupported++;
      }
    }
  }
  if (removed < outside * 0.8 || unsupported > total * 0.0075) return null;
  // Colour compatibility finds the seed. Follow continuous darkening in the same
  // exterior region to retain coloured reflections and antialiasing in its penumbra.
  while (head < tail) {
    const i = queue[head++]!, x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || inside(nx, ny)) continue;
        const next = ny * width + nx;
        if (!castShadow[next] && attenuated[next]) include(next);
      }
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    if (y < top || y >= bottom) foreground.fill(0, row, row + width);
    else {
      foreground.fill(0, row, row + left);
      foreground.fill(0, row + right, row + width);
    }
  }
  return { alpha: foreground, castShadow };
}
