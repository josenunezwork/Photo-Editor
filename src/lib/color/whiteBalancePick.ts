import { lampCouldGive } from './photoNeutral';

export const WHITE_BALANCE_PICK_COPY = {
  button: 'Pick neutral point on photo',
  buttonUnavailable: 'Works on image and adjustment layers once they have loaded',
  help: 'Click a neutral gray or off-white area on the photo to set Temperature and Tint. Esc cancels.',
  strongColour: 'Pick a neutral gray or off-white area — this spot has too strong a color to correct.',
  clipped: 'Pick a mid-tone neutral gray or off-white area — this spot is clipped.',
  dark: 'Pick a mid-tone neutral gray or off-white area — this spot is too dark.',
  transparent: 'Pick a spot on the photo — this area is transparent.',
  outOfBounds: 'Click inside the layer to sample a neutral spot.',
} as const;

export type WhiteBalancePickRejectReason = 'out-of-bounds' | 'transparent' | 'dark' | 'clipped' | 'colourful';

export type WhiteBalancePickResult =
  | {
      readonly ok: true;
      readonly temperature: number;
      readonly tint: number;
      readonly rgb: readonly [number, number, number];
    }
  | {
      readonly ok: false;
      readonly reason: WhiteBalancePickRejectReason;
      readonly message: string;
    };

export interface WhiteBalanceSampleBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

const DARK_MAX_THRESHOLD = 0.04;
const CLIPPED_MIN_THRESHOLD = 0.98;
const PATCH_RADIUS = 2;
const MIN_CHANNEL_FLOOR = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Exact sRGB gain vector from `colorTemperatureFragmentShader` (`src/engine/shaders/ops/color.ts`):
 * `vec3(1 + 0.30*t + 0.06*ti, 1 - 0.12*ti, 1 - 0.30*t + 0.06*ti)`.
 * Notice the three gains always sum to 3, giving an exact closed-form inverse for any RGB triple.
 */
export function colorTemperatureGain(temperature: number, tint: number): readonly [number, number, number] {
  return [
    1 + 0.30 * temperature + 0.06 * tint,
    1 - 0.12 * tint,
    1 - 0.30 * temperature + 0.06 * tint,
  ];
}

/**
 * Solves the exact `(temperature, tint)` parameters in `[-1, 1]` that neutralize an sRGB `(r, g, b)`
 * triple under `colorTemperatureFragmentShader`, rejecting near-black and clipped spots where
 * multiplicative gain cannot recover a meaningful cast.
 */
export function solveWhiteBalanceForRgb(r: number, g: number, b: number): WhiteBalancePickResult {
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return { ok: false, reason: 'dark', message: WHITE_BALANCE_PICK_COPY.dark };
  }
  const maxChannel = Math.max(r, g, b);
  const minChannel = Math.min(r, g, b);
  if (maxChannel < DARK_MAX_THRESHOLD) {
    return { ok: false, reason: 'dark', message: WHITE_BALANCE_PICK_COPY.dark };
  }
  if (minChannel > CLIPPED_MIN_THRESHOLD) {
    return { ok: false, reason: 'clipped', message: WHITE_BALANCE_PICK_COPY.clipped };
  }
  const sr = Math.max(r, MIN_CHANNEL_FLOOR);
  const sg = Math.max(g, MIN_CHANNEL_FLOOR);
  const sb = Math.max(b, MIN_CHANNEL_FLOOR);
  const k = 3 / (1 / sr + 1 / sg + 1 / sb);
  const rawTint = (1 - k / sg) / 0.12;
  const rawTemperature = (k / sr - k / sb) / 0.60;
  const beyond = Math.max(1, Math.abs(rawTint), Math.abs(rawTemperature));
  // A strongly coloured spot is not a cast: clamping would apply an extreme correction. White paper under a lamp is
  // one, and gets as much correction as the sliders have.
  if (beyond > 1 && !lampCouldGive(Math.log(sr / sg), Math.log(sb / sg))) {
    return { ok: false, reason: 'colourful', message: WHITE_BALANCE_PICK_COPY.strongColour };
  }
  const tint = clamp(rawTint / beyond, -1, 1);
  const temperature = clamp(rawTemperature / beyond, -1, 1);
  return {
    ok: true,
    temperature: Object.is(temperature, -0) ? 0 : temperature,
    tint: Object.is(tint, -0) ? 0 : tint,
    rgb: [r, g, b],
  };
}

/**
 * Averages a 5x5 patch centered at normalized `(nx, ny)` in a top-left-origin sRGB RGBA8 sample
 * and returns the neutralizing `(temperature, tint)` pair.
 */
export function sampleWhiteBalancePatch(
  sample: WhiteBalanceSampleBuffer,
  nx: number,
  ny: number,
): WhiteBalancePickResult {
  if (
    sample.width <= 0
    || sample.height <= 0
    || !Number.isFinite(nx)
    || !Number.isFinite(ny)
    || nx < 0
    || ny < 0
    || nx >= 1
    || ny >= 1
  ) {
    return { ok: false, reason: 'out-of-bounds', message: WHITE_BALANCE_PICK_COPY.outOfBounds };
  }

  const cx = Math.min(sample.width - 1, Math.floor(nx * sample.width));
  const cy = Math.min(sample.height - 1, Math.floor(ny * sample.height));
  const centerAlpha = sample.data[(cy * sample.width + cx) * 4 + 3] ?? 0;
  if (centerAlpha === 0) {
    return { ok: false, reason: 'transparent', message: WHITE_BALANCE_PICK_COPY.transparent };
  }

  const minX = Math.max(0, cx - PATCH_RADIUS);
  const maxX = Math.min(sample.width - 1, cx + PATCH_RADIUS);
  const minY = Math.max(0, cy - PATCH_RADIUS);
  const maxY = Math.min(sample.height - 1, cy + PATCH_RADIUS);

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let weightSum = 0;

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const offset = (y * sample.width + x) * 4;
      const alpha = sample.data[offset + 3] ?? 0;
      if (alpha === 0) continue;
      const weight = alpha / 255;
      rSum += (sample.data[offset]! / 255) * weight;
      gSum += (sample.data[offset + 1]! / 255) * weight;
      bSum += (sample.data[offset + 2]! / 255) * weight;
      weightSum += weight;
    }
  }

  if (weightSum <= 0) {
    return { ok: false, reason: 'transparent', message: WHITE_BALANCE_PICK_COPY.transparent };
  }

  return solveWhiteBalanceForRgb(rSum / weightSum, gSum / weightSum, bSum / weightSum);
}
