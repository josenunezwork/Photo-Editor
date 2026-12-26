export interface SmudgeOptions {
  size: number;
  hardness: number;
  spacing: number;
  rate: number;
  /** The layer's transparent pixels are locked: colors are dragged, transparency stays. */
  readonly transparencyLocked?: boolean;
}

/** Inclusive pixel bounds of everything a smudge stroke has written. */
export interface SmudgeStrokeBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SmudgeSample {
  x: number;
  y: number;
  pressure: number;
}

const SMUDGE_STREAK_PITCH = 0.02;
const SMUDGE_CONTINUOUS_SPACING = 25;
const SMUDGE_LUT_SIZE = 4096;
const SMUDGE_FAST_MIN_RADIUS = 8;
/** The pickup's alpha is a float mix of bytes; above this it is an opaque 255. */
const SMUDGE_OPAQUE_ALPHA = 255 - 1e-6;

const cachedSmudgeLuts = new Map<number, Float32Array>();

function smudgePressure(pressure: number): number {
  return Math.min(1, Math.max(0.05, pressure || 1));
}

function smudgePitch(size: number, spacing: number, pressure: number): number {
  return Math.max(0.5, size * smudgePressure(pressure) * Math.max(1, spacing) / 100);
}

/**
 * How many dabs stand in for one at the set Spacing so detail smaller than the pitch drags as one streak.
 */
export function smudgeSubdivision(options: SmudgeOptions): number {
  if (options.spacing > SMUDGE_CONTINUOUS_SPACING) return 1;
  const pitch = smudgePitch(options.size, options.spacing, 1);
  return Math.max(1, Math.ceil(pitch / Math.max(1, options.size * SMUDGE_STREAK_PITCH)));
}

export function getSmudgeRadialLut(hardness: number, exponent: number): Float32Array {
  const key = Math.round(hardness * 1e6);
  let lut = cachedSmudgeLuts.get(key);
  if (lut) return lut;
  if (cachedSmudgeLuts.size >= 32) cachedSmudgeLuts.clear();
  lut = new Float32Array(SMUDGE_LUT_SIZE + 1);
  for (let i = 0; i < SMUDGE_LUT_SIZE; i += 1) {
    const d = i / SMUDGE_LUT_SIZE;
    const f = Math.min(1, Math.max(0, d ** exponent));
    lut[i] = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
  }
  lut[SMUDGE_LUT_SIZE] = 0;
  cachedSmudgeLuts.set(key, lut);
  return lut;
}

/** Minimal pixel backing needed to stamp a smudge dab onto a flat RGBA buffer or a custom tile/selection backing. */
export interface SmudgeDabState {
  readonly width: number;
  readonly height: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly pixels: Uint8Array;
  readonly accumulator: Float32Array;
  readonly accumulatorSet: Uint8Array;
  readonly accumulatorSize: number;
  readonly clipCoverage?: ((x: number, y: number) => number) | null;
  readonly loadTile?: ((tx: number, ty: number) => Uint8Array) | null;
  readonly tileShift?: number;
  readonly onRowWrote?: (y: number, x0: number, x1: number) => void;
  readonly onDabBounds?: (x0: number, y0: number, x1: number, y1: number) => void;
}

/** Stamps one smudge dab into `state` using the radial LUT and premultiplied pickup accumulator. */
export function stampSmudgeDab(state: SmudgeDabState, sample: SmudgeSample, options: SmudgeOptions): boolean {
  const pressure = smudgePressure(sample.pressure);
  const radius = Math.max(0.5, options.size * pressure * 0.5);
  const radiusX = Math.max(0.5, radius * state.width / Math.max(1, state.displayWidth));
  const radiusY = Math.max(0.5, radius * state.height / Math.max(1, state.displayHeight));
  const hardness = Math.min(1, Math.max(0, options.hardness / 100));
  const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
  const minRadius = Math.min(radiusX, radiusY);
  const edge = 1 / Math.max(0.5, minRadius);
  const useFastRadial = minRadius >= SMUDGE_FAST_MIN_RADIUS;
  const lut = useFastRadial && exponent < 8 ? getSmudgeRadialLut(hardness, exponent) : null;
  const innerOneDistSq = useFastRadial && exponent >= 8 ? Math.pow(0.5 / 65536, 2 / exponent) : -1;
  const smallCoreDistSq = (1 / 64) * (1 / 64);
  const invRadiusX = 1 / radiusX;
  const invRadiusY = 1 / radiusY;
  const minX = Math.max(0, Math.floor(sample.x - radiusX - 1));
  const minY = Math.max(0, Math.floor(sample.y - radiusY - 1));
  const maxX = Math.min(state.width - 1, Math.ceil(sample.x + radiusX + 1));
  const maxY = Math.min(state.height - 1, Math.ceil(sample.y + radiusY + 1));
  const accSize = state.accumulatorSize;
  const gridCenter = (accSize - 1) * 0.5;
  const rate = Math.min(1, Math.max(0, options.rate / 100));
  const oneMinusRate = 1 - rate;
  const clipCoverage = state.clipCoverage ?? null;
  const loadTile = state.loadTile ?? null;
  const tileShift = state.tileShift ?? 8;
  const tileMask = (1 << tileShift) - 1;
  const accumulator = state.accumulator;
  const accumulatorSet = state.accumulatorSet;
  const flatPixels = state.pixels;

  let dabX0 = Infinity, dabY0 = Infinity, dabX1 = -1, dabY1 = -1;

  for (let y = minY; y <= maxY; y += 1) {
    const ny = (y + 0.5 - sample.y) * invRadiusY;
    const nySq = ny * ny;
    if (nySq >= 1) continue;
    const gy = Math.round(gridCenter + ny * radius);
    if (gy < 0 || gy >= accSize) continue;

    const halfChord = Math.sqrt(1 - nySq) * radiusX;
    const rowMinX = useFastRadial ? Math.max(minX, Math.ceil(sample.x - halfChord - 0.5)) : minX;
    const rowMaxX = useFastRadial ? Math.min(maxX, Math.floor(sample.x + halfChord - 0.5)) : maxX;
    if (rowMinX > rowMaxX) continue;

    const gyRow = gy * accSize;
    const ty = y >>> tileShift;
    const localRowBase = (y & tileMask) << tileShift;
    const flatRowBase = y * state.width;
    let cachedTx = -1;
    let cachedTile: Uint8Array | null = null;
    let rowWroteX0 = Infinity;
    let rowWroteX1 = -1;

    for (let x = rowMinX; x <= rowMaxX; x += 1) {
      const nx = (x + 0.5 - sample.x) * invRadiusX;
      const distSq = nx * nx + nySq;
      if (distSq >= 1) continue;
      const gx = Math.round(gridCenter + nx * radius);
      if (gx < 0 || gx >= accSize) continue;

      let mask: number;
      if (!useFastRadial) {
        const distance = Math.sqrt(distSq);
        if (distance >= 1 + edge) continue;
        const f = Math.min(1, Math.max(0, distance ** exponent));
        mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
      } else if (distSq <= innerOneDistSq) {
        mask = 1;
      } else if (lut && distSq >= smallCoreDistSq) {
        const scaled = Math.sqrt(distSq) * SMUDGE_LUT_SIZE;
        const idx = scaled | 0;
        const m0 = lut[idx]!;
        mask = m0 + (lut[idx + 1]! - m0) * (scaled - idx);
      } else {
        const distance = Math.sqrt(distSq);
        const f = Math.min(1, Math.max(0, distance ** exponent));
        mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
      }
      if (mask <= 0) continue;

      let coverage = mask;
      if (clipCoverage) {
        coverage *= clipCoverage(x + 0.5, y + 0.5);
        if (coverage <= 0) continue;
      }

      const accumulatorPixel = gyRow + gx;
      const accumulatorOffset = accumulatorPixel * 4;
      const wasSet = accumulatorSet[accumulatorPixel] !== 0;

      let buffer = flatPixels;
      let target = (flatRowBase + x) * 4;
      if (loadTile) {
        const tx = x >>> tileShift;
        if (tx !== cachedTx) {
          cachedTx = tx;
          cachedTile = loadTile(tx, ty);
        }
        buffer = cachedTile!;
        target = (localRowBase + (x & tileMask)) * 4;
      }
      const c0 = buffer[target]!, c1 = buffer[target + 1]!, c2 = buffer[target + 2]!, c3 = buffer[target + 3]!;
      if (c3 === 255 && (!wasSet || accumulator[accumulatorOffset + 3]! > SMUDGE_OPAQUE_ALPHA)) {
        const p0 = wasSet ? rate * accumulator[accumulatorOffset]! + oneMinusRate * c0 : c0;
        const p1 = wasSet ? rate * accumulator[accumulatorOffset + 1]! + oneMinusRate * c1 : c1;
        const p2 = wasSet ? rate * accumulator[accumulatorOffset + 2]! + oneMinusRate * c2 : c2;
        const p3 = wasSet ? rate * accumulator[accumulatorOffset + 3]! + oneMinusRate * c3 : c3;
        accumulator[accumulatorOffset] = p0;
        accumulator[accumulatorOffset + 1] = p1;
        accumulator[accumulatorOffset + 2] = p2;
        accumulator[accumulatorOffset + 3] = p3;
        buffer[target] = Math.round(c0 + (p0 - c0) * coverage);
        buffer[target + 1] = Math.round(c1 + (p1 - c1) * coverage);
        buffer[target + 2] = Math.round(c2 + (p2 - c2) * coverage);
        buffer[target + 3] = Math.round(c3 + (p3 - c3) * coverage);
      } else {
        const weight = c3 / 255;
        const m0 = c0 * weight, m1 = c1 * weight, m2 = c2 * weight;
        if (!wasSet) {
          accumulator[accumulatorOffset] = m0;
          accumulator[accumulatorOffset + 1] = m1;
          accumulator[accumulatorOffset + 2] = m2;
          accumulator[accumulatorOffset + 3] = c3;
        } else {
          const p0 = rate * accumulator[accumulatorOffset]! + oneMinusRate * m0;
          const p1 = rate * accumulator[accumulatorOffset + 1]! + oneMinusRate * m1;
          const p2 = rate * accumulator[accumulatorOffset + 2]! + oneMinusRate * m2;
          const p3 = rate * accumulator[accumulatorOffset + 3]! + oneMinusRate * c3;
          accumulator[accumulatorOffset] = p0;
          accumulator[accumulatorOffset + 1] = p1;
          accumulator[accumulatorOffset + 2] = p2;
          accumulator[accumulatorOffset + 3] = p3;
          if (options.transparencyLocked) {
            if (c3 > 0 && p3 > 0) {
              const share = coverage * Math.min(1, p3 / c3);
              const unpremultiply = 255 / p3;
              buffer[target] = Math.min(255, Math.round(c0 + (p0 * unpremultiply - c0) * share));
              buffer[target + 1] = Math.min(255, Math.round(c1 + (p1 * unpremultiply - c1) * share));
              buffer[target + 2] = Math.min(255, Math.round(c2 + (p2 * unpremultiply - c2) * share));
            }
          } else {
            const alpha = c3 + (p3 - c3) * coverage;
            const alphaByte = Math.round(alpha);
            buffer[target + 3] = alphaByte;
            if (alphaByte > 0) {
              const unpremultiply = 255 / alpha;
              buffer[target] = Math.min(255, Math.round((m0 + (p0 - m0) * coverage) * unpremultiply));
              buffer[target + 1] = Math.min(255, Math.round((m1 + (p1 - m1) * coverage) * unpremultiply));
              buffer[target + 2] = Math.min(255, Math.round((m2 + (p2 - m2) * coverage) * unpremultiply));
            }
          }
        }
      }

      accumulatorSet[accumulatorPixel] = 1;
      if (buffer[target] === c0 && buffer[target + 1] === c1 && buffer[target + 2] === c2 && buffer[target + 3] === c3) continue;
      if (rowWroteX0 === Infinity) rowWroteX0 = x;
      rowWroteX1 = x;
    }

    if (rowWroteX1 >= 0) {
      state.onRowWrote?.(y, rowWroteX0, rowWroteX1);
      if (rowWroteX0 < dabX0) dabX0 = rowWroteX0;
      if (rowWroteX1 > dabX1) dabX1 = rowWroteX1;
      if (dabY0 === Infinity) dabY0 = y;
      dabY1 = y;
    }
  }

  if (dabY1 >= 0) {
    state.onDabBounds?.(dabX0, dabY0, dabX1, dabY1);
    return true;
  }
  return false;
}

function walkSmudgeSegment(
  distance: number,
  sinceLast: number,
  pressureStart: number,
  pressureEnd: number,
  pitchFor: (pressure: number) => number,
  stamp: (t: number) => void,
): number {
  const pitch = pitchFor(pressureStart);
  if (pitch === pitchFor(pressureEnd) && sinceLast < pitch) {
    let next = pitch - sinceLast;
    while (next <= distance) {
      stamp(next / distance);
      next += pitch;
    }
    return (sinceLast + distance) % pitch;
  }
  let position = 0, since = sinceLast;
  for (;;) {
    const here = pitchFor(pressureStart + (pressureEnd - pressureStart) * (position / distance));
    if (!(here > 0)) break;
    let step = Math.max(0, here - since);
    if (position + step > distance) break;
    const there = pitchFor(pressureStart + (pressureEnd - pressureStart) * ((position + step) / distance));
    if (there > 0 && there < here) step = Math.max(0, there - since);
    position += step;
    stamp(position / distance);
    since = 0;
  }
  return since + (distance - position);
}

/**
 * Smudges a flat RGBA buffer in place along `samples` (with transparency locked) without layer geometry or tile-cache imports.
 * Self-contained so worker bundles that only import `smudgeFlatPath` tree-shake `stampSmudgeDab` and LUT caches.
 */
export function smudgeFlatPath(
  pixels: Uint8Array,
  width: number,
  height: number,
  samples: readonly SmudgeSample[],
  options: SmudgeOptions,
): boolean {
  if (!samples.length || width <= 0 || height <= 0) return false;
  const accSize = Math.max(3, Math.ceil(options.size) + 4), gridCenter = (accSize - 1) * 0.5;
  const acc = new Float32Array(accSize * accSize * 4), accSet = new Uint8Array(accSize * accSize);
  const h = Math.min(1, Math.max(0, options.hardness / 100)), exp = 1 - h < 4e-7 ? 1e6 : 0.4 / (1 - h);
  const rate = Math.min(1, Math.max(0, options.rate / 100)), invRate = 1 - rate;
  let touched = false;
  const stamp = (sx: number, sy: number, pressure: number): void => {
    const r = Math.max(0.5, options.size * smudgePressure(pressure) * 0.5), invR = 1 / r;
    for (let y = Math.max(0, Math.floor(sy - r - 1)); y <= Math.min(height - 1, Math.ceil(sy + r + 1)); y += 1) {
      const ny = (y + 0.5 - sy) * invR, nySq = ny * ny, gy = Math.round(gridCenter + ny * r);
      if (nySq >= 1 || gy < 0 || gy >= accSize) continue;
      const chord = Math.sqrt(1 - nySq) * r;
      for (let x = Math.max(0, Math.ceil(sx - chord - 0.5)); x <= Math.min(width - 1, Math.floor(sx + chord - 0.5)); x += 1) {
        const nx = (x + 0.5 - sx) * invR, d2 = nx * nx + nySq, gx = Math.round(gridCenter + nx * r);
        if (d2 >= 1 || gx < 0 || gx >= accSize) continue;
        const f = Math.min(1, Math.max(0, Math.sqrt(d2) ** exp)), cov = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
        if (!(cov > 0)) continue;
        const aIdx = gy * accSize + gx, aOff = aIdx * 4, was = accSet[aIdx] !== 0, t = (y * width + x) * 4;
        const c3 = pixels[t + 3]!, w = c3 / 255;
        for (let c = 0; c < 4; c += 1) {
          const m = c < 3 ? pixels[t + c]! * w : c3;
          acc[aOff + c] = was ? rate * acc[aOff + c]! + invRate * m : m;
        }
        accSet[aIdx] = 1;
        if (!was || !(c3 > 0)) continue;
        const p3 = acc[aOff + 3]!;
        if (!(p3 > 0)) continue;
        const share = cov * Math.min(1, p3 / c3), un = 255 / p3;
        for (let c = 0; c < 3; c += 1) {
          const next = Math.min(255, Math.round(pixels[t + c]! + (acc[aOff + c]! * un - pixels[t + c]!) * share));
          if (next !== pixels[t + c]) { pixels[t + c] = next; touched = true; }
        }
      }
    }
  };
  let last = samples[0]!, since = 0;
  stamp(last.x, last.y, last.pressure);
  const sub = smudgeSubdivision(options);
  for (let i = 1; i < samples.length; i += 1) {
    const s = samples[i]!, dx = s.x - last.x, dy = s.y - last.y, dist = Math.hypot(dx, dy);
    if (dist <= 0.0001) continue;
    let pos = 0;
    for (;;) {
      const step = Math.max(0, smudgePitch(options.size, options.spacing, last.pressure + (s.pressure - last.pressure) * (pos / dist)) / sub - since);
      if (pos + step > dist) break;
      pos += step;
      const t = pos / dist;
      stamp(last.x + dx * t, last.y + dy * t, last.pressure + (s.pressure - last.pressure) * t);
      since = 0;
    }
    since += dist - pos;
    last = s;
  }
  return touched;
}
