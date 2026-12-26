import type { RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { useEditorStore } from '@/state/editorStore';

import type { DrawableTarget } from './coverage';

export interface KeepCoverageOptions {
  /**
   * True when the tool composited over `before` with plain `srcOver` instead of treating covered pixels as opaque
   * (`paintedUnder`). Restores exact straight RGB `after.rgb * after.a + before.rgb * (1 - after.a)` on
   * half-transparent pixels where `after.a` rose above `before.a`, removing any dark or light edge rim.
   */
  readonly undoSrcOver?: boolean;
}

/** Keeps each readback strip under 2 MP (32 MiB pair in RGBA16F) and its packed atlas under 4096 px on every GPU. */
const MAX_STRIP_PIXELS = 2_097_152;
const MAX_STRIP_SIDE = 2048;

type Float16View = ArrayLike<number> & { [index: number]: number };
type Float16ArrayCtor = new (buffer: ArrayBufferLike, byteOffset: number, length: number) => Float16View;
const Float16Ctor = (globalThis as { readonly Float16Array?: Float16ArrayCtor }).Float16Array;

let halfFloatLut: Float32Array | null = null;
const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

/** Exact IEEE binary16 bits -> float32 number, built lazily only when a half-transparent `srcOver` edge needs unmixing. */
function halfToFloat(bits: number): number {
  if (!halfFloatLut) {
    const table = new Float32Array(65_536);
    for (let h = 0; h < 65_536; h += 1) {
      const sign = (h & 0x8000) !== 0 ? -1 : 1;
      const exp = (h >>> 10) & 0x1f;
      const man = h & 0x3ff;
      table[h] = exp === 0
        ? sign * man * 2 ** -24
        : exp === 0x1f
          ? (man === 0 ? sign * Infinity : Number.NaN)
          : sign * (1 + man / 1024) * 2 ** (exp - 15);
    }
    halfFloatLut = table;
  }
  return halfFloatLut[bits]!;
}

/** Float32 number -> IEEE binary16 bits, round to nearest even (matching `float32BitsToHalfBits`). */
function floatToHalf(value: number): number {
  f32Scratch[0] = value;
  const bits = u32Scratch[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  const man = bits & 0x7f_ffff;
  if (exp === 0xff) {
    if (man === 0) return sign | 0x7c00;
    const payload = man >>> 13;
    return sign | 0x7c00 | (payload === 0 ? 0x200 : payload);
  }
  const halfExp = exp - 112;
  if (halfExp >= 31) return sign | 0x7c00;
  if (halfExp <= 0) {
    if (halfExp < -10) return sign;
    const full = man | 0x80_0000;
    const shift = 14 - halfExp;
    let halfMan = full >>> shift;
    const rem = full & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    if (rem > half || (rem === half && (halfMan & 1) === 1)) halfMan += 1;
    return sign | halfMan;
  }
  let halfMan = man >>> 13;
  const rem = man & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (halfMan & 1) === 1)) halfMan += 1;
  let roundedExp = halfExp;
  if (halfMan === 0x400) {
    halfMan = 0;
    roundedExp += 1;
    if (roundedExp >= 31) return sign | 0x7c00;
  }
  return sign | (roundedExp << 10) | halfMan;
}

/** No coverage, in any raw tile storage: half floats keep a sign bit, so -0 (0x8000) counts too. */
function isClearValue(value: number, half: boolean, float32: boolean): boolean {
  return half ? (value & 0x7fff) === 0 : float32 ? !(value > 0) : value === 0;
}

/**
 * Lock Transparent Pixels for a tool that writes whole pixels: `after` (RGBA, changed in place) takes the coverage of
 * `before` back, bit for bit, and keeps its own color. Where the tool left nothing, or nothing was there, the old pixel
 * stays whole, so what it pulled in from empty surroundings cannot creep in as gray or black.
 *
 * When `options.undoSrcOver` is set (Gradient, CPU Clone), the tool ran plain `srcOver(dst, src, opacity)` instead of
 * treating covered pixels as opaque (`paintedUnder`), which weights `dst.rgb` by `dst.a * (1 - srcA)` and produces a
 * dark or light rim on half-transparent edges. Since `1 - after.a === (1 - dst.a) * (1 - srcA)` identically,
 * `after.rgb * after.a + before.rgb * (1 - after.a)` recovers exact `mix(dst.rgb, src.rgb, srcA)` with no division.
 * Returns whether anything changed.
 */
export function keepPixelCoverage(
  before: ArrayLike<number>,
  after: RawTextureTileSnapshot['data'],
  options?: KeepCoverageOptions,
): boolean {
  const half = after instanceof Uint16Array;
  const float32 = after instanceof Float32Array;
  const undoSrcOver = options?.undoSrcOver === true;
  const beforeF16 = half && undoSrcOver && Float16Ctor && before instanceof Uint16Array
    ? new Float16Ctor(before.buffer, before.byteOffset, before.length)
    : null;
  const afterF16 = beforeF16 && Float16Ctor
    ? new Float16Ctor(after.buffer, after.byteOffset, after.length)
    : null;
  let changed = false;
  for (let i = 0; i + 3 < after.length; i += 4) {
    const alpha = i + 3;
    const bA = before[alpha]!;
    const aA = after[alpha]!;
    if (isClearValue(bA, half, float32) || isClearValue(aA, half, float32)) {
      if (after[i] !== before[i]) { after[i] = before[i]!; changed = true; }
      if (after[i + 1] !== before[i + 1]) { after[i + 1] = before[i + 1]!; changed = true; }
      if (after[i + 2] !== before[i + 2]) { after[i + 2] = before[i + 2]!; changed = true; }
      if (aA !== bA) { after[alpha] = bA; changed = true; }
    } else if (aA !== bA) {
      if (undoSrcOver) {
        if (beforeF16 && afterF16) {
          const bfA = beforeF16[alpha]!;
          const afA = afterF16[alpha]!;
          const rem = 1 - afA;
          if (bfA < 1 && afA > bfA && rem > 0) {
            afterF16[i] = afterF16[i]! * afA + beforeF16[i]! * rem;
            afterF16[i + 1] = afterF16[i + 1]! * afA + beforeF16[i + 1]! * rem;
            afterF16[i + 2] = afterF16[i + 2]! * afA + beforeF16[i + 2]! * rem;
          }
        } else if (half) {
          const bfA = halfToFloat(bA);
          const afA = halfToFloat(aA);
          const rem = 1 - afA;
          if (bfA < 1 && afA > bfA && rem > 0) {
            for (let c = i; c < alpha; c += 1) {
              after[c] = floatToHalf(halfToFloat(after[c]!) * afA + halfToFloat(before[c]!) * rem);
            }
          }
        } else if (float32) {
          const rem = 1 - aA;
          if (bA < 1 && aA > bA && rem > 0) {
            for (let c = i; c < alpha; c += 1) {
              after[c] = after[c]! * aA + before[c]! * rem;
            }
          }
        } else if (bA < 255 && aA > bA) {
          const k = aA / 255;
          const rem = 1 - k;
          for (let c = i; c < alpha; c += 1) {
            after[c] = Math.round(after[c]! * k + before[c]! * rem);
          }
        }
      }
      after[alpha] = bA;
      changed = true;
    }
  }
  return changed;
}

/** Fast read-only pre-scan so unchanged opaque tiles skip allocating a copy. */
function tileNeedsCoverageFix(before: ArrayLike<number>, after: RawTextureTileSnapshot['data']): boolean {
  const half = after instanceof Uint16Array;
  const float32 = after instanceof Float32Array;
  for (let i = 0; i + 3 < after.length; i += 4) {
    const alpha = i + 3;
    const bA = before[alpha]!;
    if (after[alpha] !== bA) return true;
    if (isClearValue(bA, half, float32)
      && (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2])) {
      return true;
    }
  }
  return false;
}

/** {@link keepPixelCoverage} for one captured tile; null when nothing changes. */
export function keepTileCoverage(
  before: RawTextureTileSnapshot,
  after: RawTextureTileSnapshot,
  options?: KeepCoverageOptions,
): RawTextureTileSnapshot | null {
  if (before.storage !== after.storage || before.data.length !== after.data.length) return null;
  if (!tileNeedsCoverageFix(before.data, after.data)) return null;
  const data = after.data.slice();
  return keepPixelCoverage(before.data, data, options) ? { ...after, data } : null;
}

/** Partition `rect` (clamped to the drawable) into wide, bounded strips for one GPU readback each. */
function coverageStripRects(
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  width: number,
  height: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(width, Math.ceil(rect.x + rect.w));
  const bottom = Math.min(height, Math.ceil(rect.y + rect.h));
  const totalW = right - left;
  const totalH = bottom - top;
  if (totalW <= 0 || totalH <= 0) return [];
  const cols = Math.ceil(totalW / MAX_STRIP_SIDE);
  const baseBlockW = Math.ceil(totalW / cols);
  // Even width lets the GPU half-packer read back directly with zero per-row unpack copies.
  const blockW = cols > 1 ? ((baseBlockW + 1) & ~1) : totalW;
  const stripH = Math.max(1, Math.min(MAX_STRIP_SIDE, totalH, Math.floor(MAX_STRIP_PIXELS / blockW)));
  const strips: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (let y = top; y < bottom; y += stripH) {
    const h = Math.min(stripH, bottom - y);
    for (let x = left; x < right; x += blockW) {
      strips.push({ x, y, width: Math.min(blockW, right - x), height: h });
    }
  }
  return strips;
}

/**
 * Puts the coverage of `backupId` back into `target` inside `rect` (the whole drawable when null), in bounded strips
 * so a large photo never holds more than one pair strip at a time. Run it after a tool's work and before its History is
 * planned, so History records what the person sees. Returns true when any pixels were restored (caller must redraw).
 */
export function keepCoverageFromBackup(
  target: DrawableTarget,
  backupId: string,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
  options?: KeepCoverageOptions,
): boolean {
  const bridge = useEditorStore.getState().resourceBridge;
  if (target.kind !== 'layer' || !bridge?.captureDrawableTilePair || !bridge.restoreDrawableTiles) return false;
  const strips = coverageStripRects(rect ?? { x: 0, y: 0, w: target.width, h: target.height }, target.width, target.height);
  let restored = false;
  for (const strip of strips) {
    const { before, after } = bridge.captureDrawableTilePair(
      target.layer.id, 'layer', backupId, target.layer.id, [strip], { preferHalfFloat: true },
    );
    const b = before[0];
    const a = after[0];
    // `captureDrawableTilePair` returns fresh per-call buffers: mutate `a.data` in place to avoid cloning large strips.
    if (b && a && b.storage === a.storage && b.data.length === a.data.length && keepPixelCoverage(b.data, a.data, options)) {
      bridge.restoreDrawableTiles(target.layer.id, 'layer', [a]);
      restored = true;
    }
  }
  return restored;
}
