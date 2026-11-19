/**
 * Per-run frozen standard library (`capability-std-v2`, backward-compatible with `capability-std-v1`)
 * for deterministic pixel and morphology steps.
 *
 * Every call to `_makeStd` / `createCapabilityStd` builds a brand-new frozen `std` object of fresh
 * frozen wrapper closures (never exposing realm `Math.*` functions directly). Live allocations and
 * reusable internal scratch buffers (`scratchU8`, `scratchI32`) are charged together against
 * `budgetBytes` (`liveBytes + scratchU8HighWater + scratchI32HighWater <= budgetBytes`), so
 * repeated morphology or filter calls reuse scratch memory without undercounting peak usage.
 * Optional `out` destination buffers allow caller-side buffer reuse while refusing protected input
 * buffers and any unsafe buffer aliasing. Transcendental functions including `hypot` are omitted
 * so Chromium V8 and Node produce bit-identical results across engines and platforms.
 *
 * Fail direction: invalid dimensions, non-TypedArray arguments, unsafe buffer aliasing, fuel
 * exhaustion, or a live+scratch allocation above `budgetBytes` throws immediately before mutating
 * or allocating past the limit.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityWorkerSource.ts` embeds
 * `CAPABILITY_STD_FACTORY_SOURCE` inside both Browser and Node sandboxed realms.
 */

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and member list — Typed-array types, the component table and the standard library member names.
//   2. Exact alignment helpers — Integer-exact ratio comparison used by patch alignment.
//   3. Revision 1 library source — The original standard library source, kept so older programs run unchanged.
//   4. Revision 2 library source — Standard library source with scratch reuse, out buffers, IoU and patch alignment.
//   5. Host-side library — Creates the standard library for host-side tests and runs.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Types and member list ────────────────────────────────────────

export type AllowedCapabilityTypedArray = Uint8Array | Int32Array | Float32Array | Float64Array;

export interface CapabilityComponentTable {
  readonly count: number;
  readonly labels: Int32Array;
  readonly pixels: Int32Array;
  readonly minX: Int32Array;
  readonly minY: Int32Array;
  readonly maxX: Int32Array;
  readonly maxY: Int32Array;
  readonly touchesFrame: Uint8Array;
}

export interface CapabilityStdV1 {
  u8(length: number): Uint8Array;
  i32(length: number): Int32Array;
  f32(length: number): Float32Array;
  f64(length: number): Float64Array;
  min(...values: number[]): number;
  max(...values: number[]): number;
  abs(value: number): number;
  floor(value: number): number;
  ceil(value: number): number;
  round(value: number): number;
  sqrt(value: number): number;
  imul(a: number, b: number): number;
  clamp(value: number, lo: number, hi: number): number;
  fill<T extends AllowedCapabilityTypedArray>(target: T, value: number, start?: number, end?: number): T;
  set(target: AllowedCapabilityTypedArray, source: AllowedCapabilityTypedArray, offset?: number): void;
  subarray<T extends AllowedCapabilityTypedArray>(target: T, begin?: number, end?: number): T;
  dilate(mask: Uint8Array, width: number, height: number, radius: number, out?: Uint8Array): Uint8Array;
  erode(mask: Uint8Array, width: number, height: number, radius: number, out?: Uint8Array): Uint8Array;
  boxFilter(src: Uint8Array, width: number, height: number, radius: number, out?: Uint8Array): Uint8Array;
  rgbToLuma(rgba: Uint8Array, width: number, height: number, out?: Uint8Array): Uint8Array;
  thresholdAbove(src: Uint8Array, threshold: number, out?: Uint8Array): Uint8Array;
  thresholdBelow(src: Uint8Array, threshold: number, out?: Uint8Array): Uint8Array;
  notMask(mask: Uint8Array, out?: Uint8Array): Uint8Array;
  andMask(a: Uint8Array, b: Uint8Array, out?: Uint8Array): Uint8Array;
  orMask(a: Uint8Array, b: Uint8Array, out?: Uint8Array): Uint8Array;
  iouMasks(a: Uint8Array, b: Uint8Array): number;
  /**
   * Aligns `maskA` (`wA x hA`) against `maskB` (`wB x hB`) over integer shifts `[-s, +s]` where
   * `s = min(32, maxShift)` (`maxShift` must be a non-negative safe integer). Ranks shifts by exact
   * unsaturated integer mean-SAD (`sad / overlap`), breaking ties by smallest `|dx| + |dy|`.
   * Returns `Int32Array([bestDx, bestDy, saturatedBestSad, bestOverlap])`, where `saturatedBestSad`
   * saturates at `2_147_483_647` (`INT32_MAX`) when the true SAD exceeds 31-bit signed range.
   */
  alignPatchSad(
    maskA: Uint8Array,
    wA: number,
    hA: number,
    maskB: Uint8Array,
    wB: number,
    hB: number,
    maxShift: number,
  ): Int32Array;
  labelComponents(mask: Uint8Array, width: number, height: number): CapabilityComponentTable;
  distanceTransformSq(mask: Uint8Array, width: number, height: number, out?: Int32Array): Int32Array;
}

export type CapabilityStdV2 = CapabilityStdV1;

export const CAPABILITY_STD_MEMBER_NAMES = Object.freeze([
  'u8', 'i32', 'f32', 'f64',
  'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'imul', 'clamp',
  'fill', 'set', 'subarray',
  'dilate', 'erode', 'boxFilter', 'rgbToLuma',
  'thresholdAbove', 'thresholdBelow', 'notMask', 'andMask', 'orMask',
  'iouMasks', 'alignPatchSad',
  'labelComponents', 'distanceTransformSq',
] as const);

// ── 2. Exact alignment helpers ────────────────────────────────────────

const MAX_LABEL_PROVISIONAL = 131_072;

/**
 * Compares non-negative integer ratios `sadA / overlapA` vs `sadB / overlapB` using exact two-limb
 * base-2^24 cross-multiplication (`sadA * overlapB` vs `sadB * overlapA`), avoiding IEEE-754 double
 * rounding when cross-products exceed `Number.MAX_SAFE_INTEGER`. Returns `-1`, `0`, or `1`.
 */
export function compareSadRatiosExact(
  sadA: number,
  overlapA: number,
  sadB: number,
  overlapB: number,
): -1 | 0 | 1 {
  const BASE = 16_777_216;
  const aHi = Math.floor(sadA / BASE);
  const aLo = sadA - aHi * BASE;
  const lhsLoRaw = aLo * overlapB;
  const lhsCarry = Math.floor(lhsLoRaw / BASE);
  const lhsLo = lhsLoRaw - lhsCarry * BASE;
  const lhsHi = aHi * overlapB + lhsCarry;

  const bHi = Math.floor(sadB / BASE);
  const bLo = sadB - bHi * BASE;
  const rhsLoRaw = bLo * overlapA;
  const rhsCarry = Math.floor(rhsLoRaw / BASE);
  const rhsLo = rhsLoRaw - rhsCarry * BASE;
  const rhsHi = bHi * overlapA + rhsCarry;

  if (lhsHi !== rhsHi) return lhsHi < rhsHi ? -1 : 1;
  if (lhsLo !== rhsLo) return lhsLo < rhsLo ? -1 : 1;
  return 0;
}

// ── 3. Revision 1 library source ────────────────────────────────────────

/**
 * Exact `capability-std-v1` JS source matching `main`'s revision-1 allocations, BFS
 * `labelComponents`, and member table so revision-1 definitions preserve byte- and budget-exact
 * execution under their declared limits.
 */
export const CAPABILITY_STD_V1_FACTORY_SOURCE = `
  function _makeStd(budgetBytes, consumeFuel) {
    let usedBytes = 0;
    const alloc = (Ctor, elemBytes, n) => {
      if (!_isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - usedBytes) {
        throw new _Error('capability-memory-limit');
      }
      const bytes = n * elemBytes;
      consumeFuel(1 + _Math.floor(bytes / 64));
      usedBytes += bytes;
      return new Ctor(n);
    };
    const classifyTypedArray = (arr) => {
      if (arr instanceof _Uint8Array) return [_Uint8Array, 1];
      if (arr instanceof _Int32Array) return [_Int32Array, 4];
      if (arr instanceof _Float32Array) return [_Float32Array, 4];
      if (arr instanceof _Float64Array) return [_Float64Array, 8];
      throw new _Error('capability-std-invalid-args');
    };
    const clampSliceIndex = (raw, len, fallback) => {
      if (raw === undefined) return fallback;
      const v = _Math.trunc(+raw);
      if (v !== v) return 0;
      return v < 0 ? _Math.max(len + v, 0) : _Math.min(v, len);
    };
    const fillArray = (arr, value, start, end) => {
      classifyTypedArray(arr);
      const len = _TypedArrayLengthGetter.call(arr);
      const k = clampSliceIndex(start, len, 0);
      const fin = clampSliceIndex(end, len, len);
      const count = _Math.max(0, fin - k);
      consumeFuel(_Math.max(1, count));
      if (count > 0) {
        _nativeTypedArrayFill.call(arr, +value, k, fin);
      }
      return arr;
    };
    const setArray = (dst, src, offset) => {
      classifyTypedArray(dst);
      classifyTypedArray(src);
      const srcLen = _TypedArrayLengthGetter.call(src);
      consumeFuel(_Math.max(1, srcLen));
      const off = offset === undefined ? 0 : _Math.trunc(+offset) || 0;
      _nativeTypedArraySet.call(dst, src, off);
    };
    const subarrayCopy = (arr, begin, end) => {
      const info = classifyTypedArray(arr);
      const len = _TypedArrayLengthGetter.call(arr);
      const k = clampSliceIndex(begin, len, 0);
      const fin = clampSliceIndex(end, len, len);
      const count = _Math.max(0, fin - k);
      consumeFuel(_Math.max(1, count));
      const out = alloc(info[0], info[1], count);
      for (let i = 0; i < count; i++) {
        out[i] = arr[k + i];
      }
      return out;
    };
    const checkMask = (mask, width, height) => {
      if (
        !(mask instanceof _Uint8Array)
        || !_isSafeInteger(width)
        || !_isSafeInteger(height)
        || width <= 0
        || height <= 0
        || width > 16384
        || height > 16384
        || _TypedArrayLengthGetter.call(mask) !== width * height
      ) {
        throw new _Error('capability-std-invalid-args');
      }
      return width * height;
    };
    const u8 = _freeze((n) => alloc(_Uint8Array, 1, n));
    const i32 = _freeze((n) => alloc(_Int32Array, 4, n));
    const f32 = _freeze((n) => alloc(_Float32Array, 4, n));
    const f64 = _freeze((n) => alloc(_Float64Array, 8, n));

    function dilateImpl(mask, width, height, radius) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      if (r === 0) {
        const copy = alloc(_Uint8Array, 1, n);
        _nativeTypedArraySet.call(copy, mask, 0);
        return copy;
      }
      const horiz = alloc(_Uint8Array, 1, n);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let run = 0;
        for (let x = 0; x <= r && x < width; x++) if (mask[row + x] > 0) run++;
        for (let x = 0; x < width; x++) {
          horiz[row + x] = run > 0 ? 255 : 0;
          const addX = x + r + 1;
          if (addX < width && mask[row + addX] > 0) run++;
          const remX = x - r;
          if (remX >= 0 && mask[row + remX] > 0) run--;
        }
      }
      const out = alloc(_Uint8Array, 1, n);
      for (let x = 0; x < width; x++) {
        let run = 0;
        for (let y = 0; y <= r && y < height; y++) if (horiz[y * width + x] > 0) run++;
        for (let y = 0; y < height; y++) {
          out[y * width + x] = run > 0 ? 255 : 0;
          const addY = y + r + 1;
          if (addY < height && horiz[addY * width + x] > 0) run++;
          const remY = y - r;
          if (remY >= 0 && horiz[remY * width + x] > 0) run--;
        }
      }
      return out;
    }

    function erodeImpl(mask, width, height, radius) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      if (r === 0) {
        const copy = alloc(_Uint8Array, 1, n);
        _nativeTypedArraySet.call(copy, mask, 0);
        return copy;
      }
      const inv = alloc(_Uint8Array, 1, n);
      for (let i = 0; i < n; i++) inv[i] = mask[i] > 0 ? 0 : 255;
      const dil = dilateImpl(inv, width, height, r);
      for (let i = 0; i < n; i++) dil[i] = dil[i] > 0 ? 0 : 255;
      return dil;
    }

    function labelComponentsImpl(mask, width, height) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 3);
      const labels = alloc(_Int32Array, 4, n);
      const queue = alloc(_Int32Array, 4, n);
      const maxComps = _Math.min(_Math.ceil(n / 2) + 2, 16384);
      const pixels = alloc(_Int32Array, 4, maxComps);
      const minX = alloc(_Int32Array, 4, maxComps);
      const minY = alloc(_Int32Array, 4, maxComps);
      const maxX = alloc(_Int32Array, 4, maxComps);
      const maxY = alloc(_Int32Array, 4, maxComps);
      const touchesFrame = alloc(_Uint8Array, 1, maxComps);
      let count = 0;
      for (let i = 0; i < n; i++) {
        if (mask[i] === 0 || labels[i] !== 0) continue;
        if (count + 1 >= maxComps) break;
        count++;
        const id = count;
        labels[i] = id;
        let head = 0, tail = 0;
        queue[tail++] = i;
        let px = 0, x0 = width, y0 = height, x1 = 0, y1 = 0, tf = 0;
        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % width;
          const cy = (cur - cx) / width;
          px++;
          if (cx < x0) x0 = cx;
          if (cx > x1) x1 = cx;
          if (cy < y0) y0 = cy;
          if (cy > y1) y1 = cy;
          if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) tf = 1;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= height) continue;
            const nrow = ny * width;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= width) continue;
              const ni = nrow + nx;
              if (mask[ni] > 0 && labels[ni] === 0) {
                labels[ni] = id;
                queue[tail++] = ni;
              }
            }
          }
        }
        pixels[id] = px;
        minX[id] = x0; minY[id] = y0; maxX[id] = x1; maxY[id] = y1;
        touchesFrame[id] = tf;
      }
      return _freeze({ count, labels, pixels, minX, minY, maxX, maxY, touchesFrame });
    }

    function distanceTransformSqImpl(mask, width, height) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 4);
      const inf = 1073741823;
      const g = alloc(_Int32Array, 4, n);
      for (let x = 0; x < width; x++) {
        let d = mask[x] === 0 ? 0 : inf;
        g[x] = d;
        for (let y = 1; y < height; y++) {
          const i = y * width + x;
          d = mask[i] === 0 ? 0 : (d < inf ? d + 1 : inf);
          g[i] = d;
        }
        for (let y = height - 2; y >= 0; y--) {
          const i = y * width + x;
          if (g[(y + 1) * width + x] + 1 < g[i]) g[i] = g[(y + 1) * width + x] + 1;
        }
      }
      const out = alloc(_Int32Array, 4, n);
      const s = alloc(_Int32Array, 4, width);
      const t = alloc(_Int32Array, 4, width);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let q = 0;
        s[0] = 0; t[0] = 0;
        const f = (x, i) => (x - i) * (x - i) + g[row + i] * g[row + i];
        for (let u = 1; u < width; u++) {
          while (q >= 0 && f(t[q], s[q]) > f(t[q], u)) q--;
          if (q < 0) { q = 0; s[0] = u; }
          else {
            const i = s[q];
            const num = (u * u - i * i) + (g[row + u] * g[row + u] - g[row + i] * g[row + i]);
            const w = 1 + _Math.floor(num / (2 * (u - i)));
            if (w < width) { q++; s[q] = u; t[q] = _Math.max(0, w); }
          }
        }
        for (let u = width - 1; u >= 0; u--) {
          const d2 = f(u, s[q]);
          out[row + u] = d2 > inf ? inf : d2;
          if (u === t[q]) q--;
        }
      }
      return out;
    }

    const minFn = _freeze((...values) => {
      if (values.length > 2) consumeFuel(values.length);
      return _Math.min(...values);
    });
    const maxFn = _freeze((...values) => {
      if (values.length > 2) consumeFuel(values.length);
      return _Math.max(...values);
    });
    const absFn = _freeze((v) => _Math.abs(v));
    const floorFn = _freeze((v) => _Math.floor(v));
    const ceilFn = _freeze((v) => _Math.ceil(v));
    const roundFn = _freeze((v) => _Math.round(v));
    const sqrtFn = _freeze((v) => _Math.sqrt(v));
    const imulFn = _freeze((a, b) => _Math.imul(a, b));
    const clampFn = _freeze((v, lo, hi) => (v < lo ? lo : v > hi ? hi : v));
    const fillFn = _freeze((arr, value, start, end) => fillArray(arr, value, start, end));
    const setFn = _freeze((dst, src, offset) => setArray(dst, src, offset));
    const subarrayFn = _freeze((arr, begin, end) => subarrayCopy(arr, begin, end));
    const dilateFn = _freeze((mask, width, height, radius) => dilateImpl(mask, width, height, radius));
    const erodeFn = _freeze((mask, width, height, radius) => erodeImpl(mask, width, height, radius));
    const labelComponentsFn = _freeze((mask, width, height) => labelComponentsImpl(mask, width, height));
    const distanceTransformSqFn = _freeze((mask, width, height) => distanceTransformSqImpl(mask, width, height));

    const std = _freeze({
      u8, i32, f32, f64,
      min: minFn, max: maxFn, abs: absFn,
      floor: floorFn, ceil: ceilFn, round: roundFn,
      sqrt: sqrtFn, imul: imulFn, clamp: clampFn,
      fill: fillFn, set: setFn, subarray: subarrayFn,
      dilate: dilateFn, erode: erodeFn,
      labelComponents: labelComponentsFn,
      distanceTransformSq: distanceTransformSqFn,
    });
    return { std, fillArray, setArray, subarrayCopy, getUsedBytes: () => usedBytes };
  }
`;

// ── 4. Revision 2 library source ────────────────────────────────────────

/**
 * Self-contained JS source for `_makeStd(budgetBytes, consumeFuel, protectedBuffers)`, assuming
 * intrinsic bindings `_Uint8Array`, `_Int32Array`, `_Float32Array`, `_Float64Array`, `_Error`,
 * `_Math`, `_isSafeInteger`, `_freeze`, `_TypedArrayBufferGetter`, `_TypedArrayLengthGetter`,
 * `_TypedArrayByteLengthGetter`, `_TypedArrayByteOffsetGetter`, `_nativeTypedArrayFill`, and
 * `_nativeTypedArraySet` are captured in the private runtime closure prior to realm lockdown.
 */
export const CAPABILITY_STD_FACTORY_SOURCE = `
  function _makeStd(budgetBytes, consumeFuel, protectedBuffers) {
    let liveBytes = 0;
    let scratchU8 = null;
    let scratchU8Cap = 0;
    let scratchI32 = null;
    let scratchI32Cap = 0;
    const _protected = protectedBuffers || [];
    const getUsedBytes = () => liveBytes;
    const alloc = (Ctor, elemBytes, n) => {
      if (!_isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - liveBytes) {
        throw new _Error('capability-memory-limit');
      }
      const bytes = n * elemBytes;
      consumeFuel(1 + _Math.floor(bytes / 64));
      liveBytes += bytes;
      return new Ctor(n);
    };
    const allocReply = (Ctor, elemBytes, n) => {
      if (!_isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - liveBytes) {
        throw new _Error('capability-memory-limit');
      }
      const bytes = n * elemBytes;
      liveBytes += bytes;
      return new Ctor(n);
    };
    const acquireScratchU8 = (n) => {
      if (!_isSafeInteger(n) || n < 0) {
        throw new _Error('capability-std-invalid-args');
      }
      if (!scratchU8 || n > scratchU8Cap) {
        if (n > budgetBytes - liveBytes) {
          throw new _Error('capability-memory-limit');
        }
        consumeFuel(1 + _Math.floor(n / 64));
        liveBytes += n;
        scratchU8 = new _Uint8Array(n);
        scratchU8Cap = n;
      }
      return scratchU8;
    };
    const acquireScratchI32 = (n) => {
      if (!_isSafeInteger(n) || n < 0) {
        throw new _Error('capability-std-invalid-args');
      }
      const neededBytes = n * 4;
      if (!scratchI32 || neededBytes > scratchI32Cap) {
        if (neededBytes > budgetBytes - liveBytes) {
          throw new _Error('capability-memory-limit');
        }
        consumeFuel(1 + _Math.floor(neededBytes / 64));
        liveBytes += neededBytes;
        scratchI32 = new _Int32Array(n);
        scratchI32Cap = neededBytes;
      }
      return scratchI32;
    };
    const buffersOverlap = (a, b) => {
      if (_TypedArrayBufferGetter.call(a) !== _TypedArrayBufferGetter.call(b)) return false;
      const a0 = _TypedArrayByteOffsetGetter.call(a);
      const a1 = a0 + _TypedArrayByteLengthGetter.call(a);
      const b0 = _TypedArrayByteOffsetGetter.call(b);
      const b1 = b0 + _TypedArrayByteLengthGetter.call(b);
      return a0 < b1 && b0 < a1;
    };
    const isProtected = (arr) => {
      for (let i = 0; i < _protected.length; i++) {
        if (_protected[i] && buffersOverlap(arr, _protected[i])) return true;
      }
      return false;
    };
    const resolveOutU8 = (out, expectedLen, inPlaceInputs, nonInPlaceInputs) => {
      if (out === undefined) return alloc(_Uint8Array, 1, expectedLen);
      if (!(out instanceof _Uint8Array) || _TypedArrayLengthGetter.call(out) !== expectedLen) {
        throw new _Error('capability-std-invalid-args');
      }
      if (isProtected(out)) {
        throw new _Error('capability-std-invalid-args');
      }
      for (let i = 0; i < nonInPlaceInputs.length; i++) {
        if (buffersOverlap(out, nonInPlaceInputs[i])) {
          throw new _Error('capability-std-invalid-args');
        }
      }
      for (let i = 0; i < inPlaceInputs.length; i++) {
        const inp = inPlaceInputs[i];
        if (buffersOverlap(out, inp) && out !== inp) {
          throw new _Error('capability-std-invalid-args');
        }
      }
      return out;
    };
    const resolveOutI32 = (out, expectedLen, nonInPlaceInputs) => {
      if (out === undefined) return alloc(_Int32Array, 4, expectedLen);
      if (!(out instanceof _Int32Array) || _TypedArrayLengthGetter.call(out) !== expectedLen) {
        throw new _Error('capability-std-invalid-args');
      }
      if (isProtected(out)) {
        throw new _Error('capability-std-invalid-args');
      }
      for (let i = 0; i < nonInPlaceInputs.length; i++) {
        if (buffersOverlap(out, nonInPlaceInputs[i])) {
          throw new _Error('capability-std-invalid-args');
        }
      }
      return out;
    };
    const classifyTypedArray = (arr) => {
      if (arr instanceof _Uint8Array) return [_Uint8Array, 1];
      if (arr instanceof _Int32Array) return [_Int32Array, 4];
      if (arr instanceof _Float32Array) return [_Float32Array, 4];
      if (arr instanceof _Float64Array) return [_Float64Array, 8];
      throw new _Error('capability-std-invalid-args');
    };
    const clampSliceIndex = (raw, len, fallback) => {
      if (raw === undefined) return fallback;
      const v = _Math.trunc(+raw);
      if (v !== v) return 0;
      return v < 0 ? _Math.max(len + v, 0) : _Math.min(v, len);
    };
    const fillArray = (arr, value, start, end) => {
      classifyTypedArray(arr);
      const len = _TypedArrayLengthGetter.call(arr);
      const k = clampSliceIndex(start, len, 0);
      const fin = clampSliceIndex(end, len, len);
      const count = _Math.max(0, fin - k);
      consumeFuel(_Math.max(1, count));
      if (count > 0) {
        _nativeTypedArrayFill.call(arr, +value, k, fin);
      }
      return arr;
    };
    const setArray = (dst, src, offset) => {
      classifyTypedArray(dst);
      classifyTypedArray(src);
      const srcLen = _TypedArrayLengthGetter.call(src);
      consumeFuel(_Math.max(1, srcLen));
      const off = offset === undefined ? 0 : _Math.trunc(+offset) || 0;
      _nativeTypedArraySet.call(dst, src, off);
    };
    const subarrayCopy = (arr, begin, end) => {
      const info = classifyTypedArray(arr);
      const len = _TypedArrayLengthGetter.call(arr);
      const k = clampSliceIndex(begin, len, 0);
      const fin = clampSliceIndex(end, len, len);
      const count = _Math.max(0, fin - k);
      consumeFuel(_Math.max(1, count));
      const out = alloc(info[0], info[1], count);
      for (let i = 0; i < count; i++) {
        out[i] = arr[k + i];
      }
      return out;
    };
    const checkMask = (mask, width, height) => {
      if (
        !(mask instanceof _Uint8Array)
        || !_isSafeInteger(width)
        || !_isSafeInteger(height)
        || width <= 0
        || height <= 0
        || width > 16384
        || height > 16384
        || _TypedArrayLengthGetter.call(mask) !== width * height
      ) {
        throw new _Error('capability-std-invalid-args');
      }
      return width * height;
    };
    const checkRgba = (rgba, width, height) => {
      if (
        !(rgba instanceof _Uint8Array)
        || !_isSafeInteger(width)
        || !_isSafeInteger(height)
        || width <= 0
        || height <= 0
        || width > 16384
        || height > 16384
        || _TypedArrayLengthGetter.call(rgba) !== width * height * 4
      ) {
        throw new _Error('capability-std-invalid-args');
      }
      return width * height;
    };
    const checkU8Vector = (arr) => {
      if (!(arr instanceof _Uint8Array)) {
        throw new _Error('capability-std-invalid-args');
      }
      return _TypedArrayLengthGetter.call(arr);
    };
    const u8 = _freeze((n) => alloc(_Uint8Array, 1, n));
    const i32 = _freeze((n) => alloc(_Int32Array, 4, n));
    const f32 = _freeze((n) => alloc(_Float32Array, 4, n));
    const f64 = _freeze((n) => alloc(_Float64Array, 8, n));

    function dilateImpl(mask, width, height, radius, out) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      const dst = resolveOutU8(out, n, [mask], []);
      if (r === 0) {
        if (dst !== mask) _nativeTypedArraySet.call(dst, mask, 0);
        return dst;
      }
      const horiz = acquireScratchU8(n);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let run = 0;
        for (let x = 0; x <= r && x < width; x++) if (mask[row + x] > 0) run++;
        for (let x = 0; x < width; x++) {
          horiz[row + x] = run > 0 ? 255 : 0;
          const addX = x + r + 1;
          if (addX < width && mask[row + addX] > 0) run++;
          const remX = x - r;
          if (remX >= 0 && mask[row + remX] > 0) run--;
        }
      }
      for (let x = 0; x < width; x++) {
        let run = 0;
        for (let y = 0; y <= r && y < height; y++) if (horiz[y * width + x] > 0) run++;
        for (let y = 0; y < height; y++) {
          dst[y * width + x] = run > 0 ? 255 : 0;
          const addY = y + r + 1;
          if (addY < height && horiz[addY * width + x] > 0) run++;
          const remY = y - r;
          if (remY >= 0 && horiz[remY * width + x] > 0) run--;
        }
      }
      return dst;
    }

    function erodeImpl(mask, width, height, radius, out) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      const dst = resolveOutU8(out, n, [mask], []);
      if (r === 0) {
        if (dst !== mask) _nativeTypedArraySet.call(dst, mask, 0);
        return dst;
      }
      const horiz = acquireScratchU8(n);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let zeros = 0;
        for (let x = 0; x <= r && x < width; x++) if (mask[row + x] === 0) zeros++;
        for (let x = 0; x < width; x++) {
          horiz[row + x] = zeros === 0 ? 255 : 0;
          const addX = x + r + 1;
          if (addX < width && mask[row + addX] === 0) zeros++;
          const remX = x - r;
          if (remX >= 0 && mask[row + remX] === 0) zeros--;
        }
      }
      for (let x = 0; x < width; x++) {
        let zeros = 0;
        for (let y = 0; y <= r && y < height; y++) if (horiz[y * width + x] === 0) zeros++;
        for (let y = 0; y < height; y++) {
          dst[y * width + x] = zeros === 0 ? 255 : 0;
          const addY = y + r + 1;
          if (addY < height && horiz[addY * width + x] === 0) zeros++;
          const remY = y - r;
          if (remY >= 0 && horiz[remY * width + x] === 0) zeros--;
        }
      }
      return dst;
    }

    function boxFilterImpl(src, width, height, radius, out) {
      const n = checkMask(src, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      const dst = resolveOutU8(out, n, [src], []);
      if (r === 0) {
        if (dst !== src) _nativeTypedArraySet.call(dst, src, 0);
        return dst;
      }
      const horiz = acquireScratchU8(n);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        let sum = 0;
        let cnt = 0;
        for (let x = 0; x <= r && x < width; x++) { sum += src[row + x]; cnt++; }
        for (let x = 0; x < width; x++) {
          horiz[row + x] = _Math.round(sum / cnt);
          const addX = x + r + 1;
          if (addX < width) { sum += src[row + addX]; cnt++; }
          const remX = x - r;
          if (remX >= 0) { sum -= src[row + remX]; cnt--; }
        }
      }
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let cnt = 0;
        for (let y = 0; y <= r && y < height; y++) { sum += horiz[y * width + x]; cnt++; }
        for (let y = 0; y < height; y++) {
          dst[y * width + x] = _Math.round(sum / cnt);
          const addY = y + r + 1;
          if (addY < height) { sum += horiz[addY * width + x]; cnt++; }
          const remY = y - r;
          if (remY >= 0) { sum -= horiz[remY * width + x]; cnt--; }
        }
      }
      return dst;
    }

    function rgbToLumaImpl(rgba, width, height, out) {
      const n = checkRgba(rgba, width, height);
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [], [rgba]);
      for (let i = 0; i < n; i++) {
        const p = i * 4;
        dst[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2] + 128) >> 8;
      }
      return dst;
    }

    function thresholdAboveImpl(src, threshold, out) {
      const n = checkU8Vector(src);
      if (typeof threshold !== 'number' || threshold !== threshold) {
        throw new _Error('capability-std-invalid-args');
      }
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [src], []);
      for (let i = 0; i < n; i++) {
        dst[i] = src[i] > threshold ? 255 : 0;
      }
      return dst;
    }

    function thresholdBelowImpl(src, threshold, out) {
      const n = checkU8Vector(src);
      if (typeof threshold !== 'number' || threshold !== threshold) {
        throw new _Error('capability-std-invalid-args');
      }
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [src], []);
      for (let i = 0; i < n; i++) {
        dst[i] = src[i] < threshold ? 255 : 0;
      }
      return dst;
    }

    function notMaskImpl(mask, out) {
      const n = checkU8Vector(mask);
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [mask], []);
      for (let i = 0; i < n; i++) {
        dst[i] = mask[i] > 0 ? 0 : 255;
      }
      return dst;
    }

    function andMaskImpl(a, b, out) {
      const n = checkU8Vector(a);
      if (checkU8Vector(b) !== n) {
        throw new _Error('capability-std-invalid-args');
      }
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [a, b], []);
      for (let i = 0; i < n; i++) {
        dst[i] = (a[i] > 0 && b[i] > 0) ? 255 : 0;
      }
      return dst;
    }

    function orMaskImpl(a, b, out) {
      const n = checkU8Vector(a);
      if (checkU8Vector(b) !== n) {
        throw new _Error('capability-std-invalid-args');
      }
      consumeFuel(_Math.max(1, n));
      const dst = resolveOutU8(out, n, [a, b], []);
      for (let i = 0; i < n; i++) {
        dst[i] = (a[i] > 0 || b[i] > 0) ? 255 : 0;
      }
      return dst;
    }

    function iouMasksImpl(a, b) {
      const n = checkU8Vector(a);
      if (checkU8Vector(b) !== n) {
        throw new _Error('capability-std-invalid-args');
      }
      consumeFuel(_Math.max(1, n));
      let inter = 0;
      let uni = 0;
      for (let i = 0; i < n; i++) {
        const av = a[i] > 0;
        const bv = b[i] > 0;
        if (av || bv) {
          uni++;
          if (av && bv) inter++;
        }
      }
      return uni === 0 ? 1 : inter / uni;
    }

    function alignPatchSadImpl(maskA, wA, hA, maskB, wB, hB, maxShift) {
      checkMask(maskA, wA, hA);
      checkMask(maskB, wB, hB);
      if (typeof maxShift !== 'number' || !_isSafeInteger(maxShift) || maxShift < 0) {
        throw new _Error('capability-std-invalid-args');
      }
      const s = _Math.min(32, maxShift);
      const shifts = (2 * s + 1) * (2 * s + 1);
      const overlapBound = _Math.min(wA, wB) * _Math.min(hA, hB);
      consumeFuel(_Math.max(1, shifts * overlapBound));
      const out = alloc(_Int32Array, 4, 4);
      const BASE = 16777216;
      let bestDx = 0;
      let bestDy = 0;
      let bestSad = 0;
      let bestOverlap = 0;
      let hasBest = false;
      for (let dy = -s; dy <= s; dy++) {
        const y0 = dy < 0 ? -dy : 0;
        const y1 = _Math.min(hA, hB - dy);
        if (y0 >= y1) continue;
        for (let dx = -s; dx <= s; dx++) {
          const x0 = dx < 0 ? -dx : 0;
          const x1 = _Math.min(wA, wB - dx);
          if (x0 >= x1) continue;
          const overlap = (x1 - x0) * (y1 - y0);
          let sad = 0;
          for (let y = y0; y < y1; y++) {
            const rowA = y * wA;
            const rowB = (y + dy) * wB + dx;
            for (let x = x0; x < x1; x++) {
              const d = maskA[rowA + x] - maskB[rowB + x];
              sad += d < 0 ? -d : d;
            }
          }
          let better = false;
          if (!hasBest) {
            better = true;
          } else {
            const aHi = _Math.floor(sad / BASE);
            const aLo = sad - aHi * BASE;
            const lhsLoRaw = aLo * bestOverlap;
            const lhsCarry = _Math.floor(lhsLoRaw / BASE);
            const lhsLo = lhsLoRaw - lhsCarry * BASE;
            const lhsHi = aHi * bestOverlap + lhsCarry;

            const bHi = _Math.floor(bestSad / BASE);
            const bLo = bestSad - bHi * BASE;
            const rhsLoRaw = bLo * overlap;
            const rhsCarry = _Math.floor(rhsLoRaw / BASE);
            const rhsLo = rhsLoRaw - rhsCarry * BASE;
            const rhsHi = bHi * overlap + rhsCarry;

            if (lhsHi < rhsHi || (lhsHi === rhsHi && lhsLo < rhsLo)) {
              better = true;
            } else if (lhsHi === rhsHi && lhsLo === rhsLo) {
              const mag = _Math.abs(dx) + _Math.abs(dy);
              const bestMag = _Math.abs(bestDx) + _Math.abs(bestDy);
              if (mag < bestMag) better = true;
            }
          }
          if (better) {
            hasBest = true;
            bestDx = dx;
            bestDy = dy;
            bestSad = sad;
            bestOverlap = overlap;
          }
        }
      }
      out[0] = bestDx;
      out[1] = bestDy;
      out[2] = bestSad > 2147483647 ? 2147483647 : bestSad;
      out[3] = bestOverlap;
      return out;
    }

    function labelComponentsImpl(mask, width, height) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 3);
      const maxComps = _Math.min(_Math.ceil(n / 2) + 2, 16384);
      const cap = _Math.min(_Math.ceil(n / 2) + 2, ${MAX_LABEL_PROVISIONAL});
      const scratch = acquireScratchI32(cap * 2);
      const labels = alloc(_Int32Array, 4, n);
      const pixels = alloc(_Int32Array, 4, maxComps);
      const minX = alloc(_Int32Array, 4, maxComps);
      const minY = alloc(_Int32Array, 4, maxComps);
      const maxX = alloc(_Int32Array, 4, maxComps);
      const maxY = alloc(_Int32Array, 4, maxComps);
      const touchesFrame = alloc(_Uint8Array, 1, maxComps);

      const findRoot = (x) => {
        let r = x;
        while (scratch[r] !== r) r = scratch[r];
        let c = x;
        while (c !== r) {
          const p = scratch[c];
          scratch[c] = r;
          c = p;
        }
        return r;
      };
      const unionRoots = (a, b) => {
        const ra = findRoot(a);
        const rb = findRoot(b);
        if (ra === rb) return ra;
        if (ra < rb) { scratch[rb] = ra; return ra; }
        scratch[ra] = rb;
        return rb;
      };

      scratch[0] = 0;
      let nextLabel = 0;
      let pass1Done = false;

      for (let y = 0; y < height && !pass1Done; y++) {
        const row = y * width;
        const prevRow = row - width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          if (mask[i] === 0) continue;
          let lbl = 0;
          if (y > 0) {
            if (x > 0) {
              const tl = labels[prevRow + x - 1];
              if (tl !== 0) lbl = findRoot(tl);
            }
            const t = labels[prevRow + x];
            if (t !== 0) lbl = lbl === 0 ? findRoot(t) : unionRoots(lbl, t);
            if (x + 1 < width) {
              const tr = labels[prevRow + x + 1];
              if (tr !== 0) lbl = lbl === 0 ? findRoot(tr) : unionRoots(lbl, tr);
            }
          }
          if (x > 0) {
            const l = labels[i - 1];
            if (l !== 0) lbl = lbl === 0 ? findRoot(l) : unionRoots(lbl, l);
          }
          if (lbl !== 0) {
            labels[i] = lbl;
            continue;
          }
          if (nextLabel + 1 >= cap) {
            consumeFuel(_Math.max(1, i));
            for (let k = 1; k <= nextLabel; k++) scratch[k] = findRoot(k);
            for (let k = 0; k <= nextLabel; k++) scratch[cap + k] = 0;
            let minActiveRoot = nextLabel + 1;
            if (y > 0) {
              for (let fx = 0; fx < width; fx++) {
                const fl = labels[prevRow + fx];
                if (fl !== 0) {
                  const fr = scratch[fl];
                  scratch[cap + fr] = -1;
                  if (fr < minActiveRoot) minActiveRoot = fr;
                }
              }
            }
            for (let fx = 0; fx < x; fx++) {
              const fl = labels[row + fx];
              if (fl !== 0) {
                const fr = scratch[fl];
                scratch[cap + fr] = -1;
                if (fr < minActiveRoot) minActiveRoot = fr;
              }
            }
            let newNext = 0;
            let finishedKept = 0;
            let finishedBeforeActive = 0;
            for (let r = 1; r <= nextLabel; r++) {
              if (scratch[r] !== r) continue;
              if (scratch[cap + r] === -1) {
                newNext++;
                scratch[cap + r] = newNext;
              } else {
                if (r < minActiveRoot) finishedBeforeActive++;
                if (finishedKept < maxComps - 1) {
                  finishedKept++;
                  newNext++;
                  scratch[cap + r] = newNext;
                } else {
                  scratch[cap + r] = 0;
                }
              }
            }
            for (let k = 0; k < i; k++) {
              const oldL = labels[k];
              if (oldL !== 0) labels[k] = scratch[cap + scratch[oldL]];
            }
            for (let k = 1; k <= newNext; k++) scratch[k] = k;
            nextLabel = newNext;
            if (finishedBeforeActive >= maxComps - 1) {
              pass1Done = true;
              break;
            }
          }
          nextLabel++;
          scratch[nextLabel] = nextLabel;
          labels[i] = nextLabel;
        }
      }

      for (let k = 1; k <= nextLabel; k++) scratch[k] = findRoot(k);
      for (let k = 0; k <= nextLabel; k++) scratch[cap + k] = 0;
      let count = 0;
      for (let y = 0; y < height; y++) {
        const row = y * width;
        const edgeY = (y === 0 || y === height - 1) ? 1 : 0;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          const raw = labels[i];
          if (raw === 0) continue;
          const r = scratch[raw];
          let id = scratch[cap + r];
          if (id === 0) {
            if (count + 1 >= maxComps) {
              scratch[cap + r] = -1;
              labels[i] = 0;
              continue;
            }
            count++;
            id = count;
            scratch[cap + r] = id;
            minX[id] = x;
            maxX[id] = x;
            minY[id] = y;
            maxY[id] = y;
          } else if (id < 0) {
            labels[i] = 0;
            continue;
          }
          labels[i] = id;
          pixels[id]++;
          if (x < minX[id]) minX[id] = x;
          if (x > maxX[id]) maxX[id] = x;
          if (y < minY[id]) minY[id] = y;
          if (y > maxY[id]) maxY[id] = y;
          if (edgeY !== 0 || x === 0 || x === width - 1) touchesFrame[id] = 1;
        }
      }
      return _freeze({ count, labels, pixels, minX, minY, maxX, maxY, touchesFrame });
    }

    function distanceTransformSqImpl(mask, width, height, out) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 4);
      const dst = resolveOutI32(out, n, [mask]);
      const scratch = acquireScratchI32(width * 3);
      const sOff = 0;
      const tOff = width;
      const rowGOff = width * 2;
      const inf = 1073741823;
      for (let x = 0; x < width; x++) {
        let d = mask[x] === 0 ? 0 : inf;
        dst[x] = d;
        for (let y = 1; y < height; y++) {
          const i = y * width + x;
          d = mask[i] === 0 ? 0 : (d < inf ? d + 1 : inf);
          dst[i] = d;
        }
        for (let y = height - 2; y >= 0; y--) {
          const i = y * width + x;
          const below = dst[(y + 1) * width + x] + 1;
          if (below < dst[i]) dst[i] = below;
        }
      }
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) scratch[rowGOff + x] = dst[row + x];
        let q = 0;
        scratch[sOff] = 0;
        scratch[tOff] = 0;
        const f = (x, i) => {
          const gi = scratch[rowGOff + i];
          return (x - i) * (x - i) + gi * gi;
        };
        for (let u = 1; u < width; u++) {
          while (q >= 0 && f(scratch[tOff + q], scratch[sOff + q]) > f(scratch[tOff + q], u)) q--;
          if (q < 0) { q = 0; scratch[sOff] = u; }
          else {
            const i = scratch[sOff + q];
            const gu = scratch[rowGOff + u];
            const gi = scratch[rowGOff + i];
            const num = (u * u - i * i) + (gu * gu - gi * gi);
            const w = 1 + _Math.floor(num / (2 * (u - i)));
            if (w < width) { q++; scratch[sOff + q] = u; scratch[tOff + q] = _Math.max(0, w); }
          }
        }
        for (let u = width - 1; u >= 0; u--) {
          const d2 = f(u, scratch[sOff + q]);
          dst[row + u] = d2 > inf ? inf : d2;
          if (u === scratch[tOff + q]) q--;
        }
      }
      return dst;
    }

    const minFn = _freeze((...values) => {
      if (values.length > 2) consumeFuel(values.length);
      return _Math.min(...values);
    });
    const maxFn = _freeze((...values) => {
      if (values.length > 2) consumeFuel(values.length);
      return _Math.max(...values);
    });
    const absFn = _freeze((v) => _Math.abs(v));
    const floorFn = _freeze((v) => _Math.floor(v));
    const ceilFn = _freeze((v) => _Math.ceil(v));
    const roundFn = _freeze((v) => _Math.round(v));
    const sqrtFn = _freeze((v) => _Math.sqrt(v));
    const imulFn = _freeze((a, b) => _Math.imul(a, b));
    const clampFn = _freeze((v, lo, hi) => (v < lo ? lo : v > hi ? hi : v));
    const fillFn = _freeze((arr, value, start, end) => fillArray(arr, value, start, end));
    const setFn = _freeze((dst, src, offset) => setArray(dst, src, offset));
    const subarrayFn = _freeze((arr, begin, end) => subarrayCopy(arr, begin, end));
    const dilateFn = _freeze((mask, width, height, radius, out) => dilateImpl(mask, width, height, radius, out));
    const erodeFn = _freeze((mask, width, height, radius, out) => erodeImpl(mask, width, height, radius, out));
    const boxFilterFn = _freeze((src, width, height, radius, out) => boxFilterImpl(src, width, height, radius, out));
    const rgbToLumaFn = _freeze((rgba, width, height, out) => rgbToLumaImpl(rgba, width, height, out));
    const thresholdAboveFn = _freeze((src, threshold, out) => thresholdAboveImpl(src, threshold, out));
    const thresholdBelowFn = _freeze((src, threshold, out) => thresholdBelowImpl(src, threshold, out));
    const notMaskFn = _freeze((mask, out) => notMaskImpl(mask, out));
    const andMaskFn = _freeze((a, b, out) => andMaskImpl(a, b, out));
    const orMaskFn = _freeze((a, b, out) => orMaskImpl(a, b, out));
    const iouMasksFn = _freeze((a, b) => iouMasksImpl(a, b));
    const alignPatchSadFn = _freeze((maskA, wA, hA, maskB, wB, hB, maxShift) => alignPatchSadImpl(maskA, wA, hA, maskB, wB, hB, maxShift));
    const labelComponentsFn = _freeze((mask, width, height) => labelComponentsImpl(mask, width, height));
    const distanceTransformSqFn = _freeze((mask, width, height, out) => distanceTransformSqImpl(mask, width, height, out));

    const std = _freeze({
      u8, i32, f32, f64,
      min: minFn, max: maxFn, abs: absFn,
      floor: floorFn, ceil: ceilFn, round: roundFn,
      sqrt: sqrtFn, imul: imulFn, clamp: clampFn,
      fill: fillFn, set: setFn, subarray: subarrayFn,
      dilate: dilateFn, erode: erodeFn, boxFilter: boxFilterFn, rgbToLuma: rgbToLumaFn,
      thresholdAbove: thresholdAboveFn, thresholdBelow: thresholdBelowFn,
      notMask: notMaskFn, andMask: andMaskFn, orMask: orMaskFn,
      iouMasks: iouMasksFn, alignPatchSad: alignPatchSadFn,
      labelComponents: labelComponentsFn,
      distanceTransformSq: distanceTransformSqFn,
    });
    return { std, fillArray, setArray, subarrayCopy, allocReply, getUsedBytes };
  }
`;

// ── 5. Host-side library ────────────────────────────────────────

/** Direct host-side factory matching the sandboxed `capability-std-v2` implementation for unit tests. */
export function createCapabilityStd(
  budgetBytes: number,
  consumeFuel: (steps: number) => void,
  protectedBuffers: readonly AllowedCapabilityTypedArray[] = [],
): { readonly std: CapabilityStdV2; readonly getUsedBytes: () => number } {
  let liveBytes = 0;
  let scratchU8: Uint8Array | null = null;
  let scratchU8Cap = 0;
  let scratchI32: Int32Array | null = null;
  let scratchI32Cap = 0;

  const getUsedBytes = (): number => liveBytes;

  const alloc = <T extends AllowedCapabilityTypedArray>(
    Ctor: new (length: number) => T,
    elemBytes: number,
    n: number,
  ): T => {
    if (!Number.isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - liveBytes) {
      throw new Error('capability-memory-limit');
    }
    const bytes = n * elemBytes;
    consumeFuel(1 + Math.floor(bytes / 64));
    liveBytes += bytes;
    return new Ctor(n);
  };

  const acquireScratchU8 = (n: number): Uint8Array => {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error('capability-std-invalid-args');
    }
    if (!scratchU8 || n > scratchU8Cap) {
      if (n > budgetBytes - liveBytes) {
        throw new Error('capability-memory-limit');
      }
      consumeFuel(1 + Math.floor(n / 64));
      liveBytes += n;
      scratchU8 = new Uint8Array(n);
      scratchU8Cap = n;
    }
    return scratchU8;
  };

  const acquireScratchI32 = (n: number): Int32Array => {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error('capability-std-invalid-args');
    }
    const neededBytes = n * 4;
    if (!scratchI32 || neededBytes > scratchI32Cap) {
      if (neededBytes > budgetBytes - liveBytes) {
        throw new Error('capability-memory-limit');
      }
      consumeFuel(1 + Math.floor(neededBytes / 64));
      liveBytes += neededBytes;
      scratchI32 = new Int32Array(n);
      scratchI32Cap = neededBytes;
    }
    return scratchI32;
  };

  const buffersOverlap = (a: AllowedCapabilityTypedArray, b: AllowedCapabilityTypedArray): boolean => {
    if (a.buffer !== b.buffer) return false;
    const a0 = a.byteOffset;
    const a1 = a0 + a.byteLength;
    const b0 = b.byteOffset;
    const b1 = b0 + b.byteLength;
    return a0 < b1 && b0 < a1;
  };

  const isProtected = (arr: AllowedCapabilityTypedArray): boolean => {
    for (let i = 0; i < protectedBuffers.length; i += 1) {
      const p = protectedBuffers[i];
      if (p && buffersOverlap(arr, p)) return true;
    }
    return false;
  };

  const resolveOutU8 = (
    out: Uint8Array | undefined,
    expectedLen: number,
    inPlaceInputs: readonly Uint8Array[],
    nonInPlaceInputs: readonly AllowedCapabilityTypedArray[],
  ): Uint8Array => {
    if (out === undefined) return alloc(Uint8Array, 1, expectedLen);
    if (!(out instanceof Uint8Array) || out.length !== expectedLen) {
      throw new Error('capability-std-invalid-args');
    }
    if (isProtected(out)) {
      throw new Error('capability-std-invalid-args');
    }
    for (let i = 0; i < nonInPlaceInputs.length; i += 1) {
      if (buffersOverlap(out, nonInPlaceInputs[i]!)) {
        throw new Error('capability-std-invalid-args');
      }
    }
    for (let i = 0; i < inPlaceInputs.length; i += 1) {
      const inp = inPlaceInputs[i]!;
      if (buffersOverlap(out, inp) && out !== inp) {
        throw new Error('capability-std-invalid-args');
      }
    }
    return out;
  };

  const resolveOutI32 = (
    out: Int32Array | undefined,
    expectedLen: number,
    nonInPlaceInputs: readonly AllowedCapabilityTypedArray[],
  ): Int32Array => {
    if (out === undefined) return alloc(Int32Array, 4, expectedLen);
    if (!(out instanceof Int32Array) || out.length !== expectedLen) {
      throw new Error('capability-std-invalid-args');
    }
    if (isProtected(out)) {
      throw new Error('capability-std-invalid-args');
    }
    for (let i = 0; i < nonInPlaceInputs.length; i += 1) {
      if (buffersOverlap(out, nonInPlaceInputs[i]!)) {
        throw new Error('capability-std-invalid-args');
      }
    }
    return out;
  };

  const classifyTypedArray = (
    arr: unknown,
  ): readonly [new (length: number) => AllowedCapabilityTypedArray, number] => {
    if (arr instanceof Uint8Array) return [Uint8Array, 1];
    if (arr instanceof Int32Array) return [Int32Array, 4];
    if (arr instanceof Float32Array) return [Float32Array, 4];
    if (arr instanceof Float64Array) return [Float64Array, 8];
    throw new Error('capability-std-invalid-args');
  };

  const clampSliceIndex = (raw: number | undefined, len: number, fallback: number): number => {
    if (raw === undefined) return fallback;
    const v = Math.trunc(Number(raw));
    if (Number.isNaN(v)) return 0;
    return v < 0 ? Math.max(len + v, 0) : Math.min(v, len);
  };

  const fillArray = <T extends AllowedCapabilityTypedArray>(
    arr: T,
    value: number,
    start?: number,
    end?: number,
  ): T => {
    classifyTypedArray(arr);
    const len = arr.length;
    const k = clampSliceIndex(start, len, 0);
    const fin = clampSliceIndex(end, len, len);
    const count = Math.max(0, fin - k);
    consumeFuel(Math.max(1, count));
    if (count > 0) {
      arr.fill(Number(value), k, fin);
    }
    return arr;
  };

  const setArray = (
    dst: AllowedCapabilityTypedArray,
    src: AllowedCapabilityTypedArray,
    offset?: number,
  ): void => {
    classifyTypedArray(dst);
    classifyTypedArray(src);
    consumeFuel(Math.max(1, src.length));
    const off = offset === undefined ? 0 : Math.trunc(Number(offset)) || 0;
    dst.set(src, off);
  };

  const subarrayCopy = <T extends AllowedCapabilityTypedArray>(
    arr: T,
    begin?: number,
    end?: number,
  ): T => {
    const [Ctor, elemBytes] = classifyTypedArray(arr);
    const len = arr.length;
    const k = clampSliceIndex(begin, len, 0);
    const fin = clampSliceIndex(end, len, len);
    const count = Math.max(0, fin - k);
    consumeFuel(Math.max(1, count));
    const out = alloc(Ctor, elemBytes, count) as T;
    for (let i = 0; i < count; i += 1) {
      out[i] = arr[k + i]!;
    }
    return out;
  };

  const checkMask = (mask: Uint8Array, width: number, height: number): number => {
    if (
      !(mask instanceof Uint8Array)
      || !Number.isSafeInteger(width)
      || !Number.isSafeInteger(height)
      || width <= 0
      || height <= 0
      || width > 16384
      || height > 16384
      || mask.length !== width * height
    ) {
      throw new Error('capability-std-invalid-args');
    }
    return width * height;
  };

  const checkRgba = (rgba: Uint8Array, width: number, height: number): number => {
    if (
      !(rgba instanceof Uint8Array)
      || !Number.isSafeInteger(width)
      || !Number.isSafeInteger(height)
      || width <= 0
      || height <= 0
      || width > 16384
      || height > 16384
      || rgba.length !== width * height * 4
    ) {
      throw new Error('capability-std-invalid-args');
    }
    return width * height;
  };

  const checkU8Vector = (arr: Uint8Array): number => {
    if (!(arr instanceof Uint8Array)) {
      throw new Error('capability-std-invalid-args');
    }
    return arr.length;
  };

  const u8 = Object.freeze((n: number) => alloc(Uint8Array, 1, n));
  const i32 = Object.freeze((n: number) => alloc(Int32Array, 4, n));
  const f32 = Object.freeze((n: number) => alloc(Float32Array, 4, n));
  const f64 = Object.freeze((n: number) => alloc(Float64Array, 8, n));

  const dilateImpl = (
    mask: Uint8Array,
    width: number,
    height: number,
    radius: number,
    out?: Uint8Array,
  ): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    const dst = resolveOutU8(out, n, [mask], []);
    if (r === 0) {
      if (dst !== mask) dst.set(mask);
      return dst;
    }
    const horiz = acquireScratchU8(n);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let run = 0;
      for (let x = 0; x <= r && x < width; x += 1) if (mask[row + x]! > 0) run += 1;
      for (let x = 0; x < width; x += 1) {
        horiz[row + x] = run > 0 ? 255 : 0;
        const addX = x + r + 1;
        if (addX < width && mask[row + addX]! > 0) run += 1;
        const remX = x - r;
        if (remX >= 0 && mask[row + remX]! > 0) run -= 1;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let run = 0;
      for (let y = 0; y <= r && y < height; y += 1) if (horiz[y * width + x]! > 0) run += 1;
      for (let y = 0; y < height; y += 1) {
        dst[y * width + x] = run > 0 ? 255 : 0;
        const addY = y + r + 1;
        if (addY < height && horiz[addY * width + x]! > 0) run += 1;
        const remY = y - r;
        if (remY >= 0 && horiz[remY * width + x]! > 0) run -= 1;
      }
    }
    return dst;
  };

  const erodeImpl = (
    mask: Uint8Array,
    width: number,
    height: number,
    radius: number,
    out?: Uint8Array,
  ): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    const dst = resolveOutU8(out, n, [mask], []);
    if (r === 0) {
      if (dst !== mask) dst.set(mask);
      return dst;
    }
    const horiz = acquireScratchU8(n);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let zeros = 0;
      for (let x = 0; x <= r && x < width; x += 1) if (mask[row + x] === 0) zeros += 1;
      for (let x = 0; x < width; x += 1) {
        horiz[row + x] = zeros === 0 ? 255 : 0;
        const addX = x + r + 1;
        if (addX < width && mask[row + addX] === 0) zeros += 1;
        const remX = x - r;
        if (remX >= 0 && mask[row + remX] === 0) zeros -= 1;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let zeros = 0;
      for (let y = 0; y <= r && y < height; y += 1) if (horiz[y * width + x] === 0) zeros += 1;
      for (let y = 0; y < height; y += 1) {
        dst[y * width + x] = zeros === 0 ? 255 : 0;
        const addY = y + r + 1;
        if (addY < height && horiz[addY * width + x] === 0) zeros += 1;
        const remY = y - r;
        if (remY >= 0 && horiz[remY * width + x] === 0) zeros -= 1;
      }
    }
    return dst;
  };

  const boxFilterImpl = (
    src: Uint8Array,
    width: number,
    height: number,
    radius: number,
    out?: Uint8Array,
  ): Uint8Array => {
    const n = checkMask(src, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    const dst = resolveOutU8(out, n, [src], []);
    if (r === 0) {
      if (dst !== src) dst.set(src);
      return dst;
    }
    const horiz = acquireScratchU8(n);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let sum = 0;
      let cnt = 0;
      for (let x = 0; x <= r && x < width; x += 1) { sum += src[row + x]!; cnt += 1; }
      for (let x = 0; x < width; x += 1) {
        horiz[row + x] = Math.round(sum / cnt);
        const addX = x + r + 1;
        if (addX < width) { sum += src[row + addX]!; cnt += 1; }
        const remX = x - r;
        if (remX >= 0) { sum -= src[row + remX]!; cnt -= 1; }
      }
    }
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let cnt = 0;
      for (let y = 0; y <= r && y < height; y += 1) { sum += horiz[y * width + x]!; cnt += 1; }
      for (let y = 0; y < height; y += 1) {
        dst[y * width + x] = Math.round(sum / cnt);
        const addY = y + r + 1;
        if (addY < height) { sum += horiz[addY * width + x]!; cnt += 1; }
        const remY = y - r;
        if (remY >= 0) { sum -= horiz[remY * width + x]!; cnt -= 1; }
      }
    }
    return dst;
  };

  const rgbToLumaImpl = (rgba: Uint8Array, width: number, height: number, out?: Uint8Array): Uint8Array => {
    const n = checkRgba(rgba, width, height);
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [], [rgba]);
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      dst[i] = (77 * rgba[p]! + 150 * rgba[p + 1]! + 29 * rgba[p + 2]! + 128) >> 8;
    }
    return dst;
  };

  const thresholdAboveImpl = (src: Uint8Array, threshold: number, out?: Uint8Array): Uint8Array => {
    const n = checkU8Vector(src);
    if (typeof threshold !== 'number' || Number.isNaN(threshold)) {
      throw new Error('capability-std-invalid-args');
    }
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [src], []);
    for (let i = 0; i < n; i += 1) {
      dst[i] = src[i]! > threshold ? 255 : 0;
    }
    return dst;
  };

  const thresholdBelowImpl = (src: Uint8Array, threshold: number, out?: Uint8Array): Uint8Array => {
    const n = checkU8Vector(src);
    if (typeof threshold !== 'number' || Number.isNaN(threshold)) {
      throw new Error('capability-std-invalid-args');
    }
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [src], []);
    for (let i = 0; i < n; i += 1) {
      dst[i] = src[i]! < threshold ? 255 : 0;
    }
    return dst;
  };

  const notMaskImpl = (mask: Uint8Array, out?: Uint8Array): Uint8Array => {
    const n = checkU8Vector(mask);
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [mask], []);
    for (let i = 0; i < n; i += 1) {
      dst[i] = mask[i]! > 0 ? 0 : 255;
    }
    return dst;
  };

  const andMaskImpl = (a: Uint8Array, b: Uint8Array, out?: Uint8Array): Uint8Array => {
    const n = checkU8Vector(a);
    if (checkU8Vector(b) !== n) {
      throw new Error('capability-std-invalid-args');
    }
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [a, b], []);
    for (let i = 0; i < n; i += 1) {
      dst[i] = (a[i]! > 0 && b[i]! > 0) ? 255 : 0;
    }
    return dst;
  };

  const orMaskImpl = (a: Uint8Array, b: Uint8Array, out?: Uint8Array): Uint8Array => {
    const n = checkU8Vector(a);
    if (checkU8Vector(b) !== n) {
      throw new Error('capability-std-invalid-args');
    }
    consumeFuel(Math.max(1, n));
    const dst = resolveOutU8(out, n, [a, b], []);
    for (let i = 0; i < n; i += 1) {
      dst[i] = (a[i]! > 0 || b[i]! > 0) ? 255 : 0;
    }
    return dst;
  };

  const iouMasksImpl = (a: Uint8Array, b: Uint8Array): number => {
    const n = checkU8Vector(a);
    if (checkU8Vector(b) !== n) {
      throw new Error('capability-std-invalid-args');
    }
    consumeFuel(Math.max(1, n));
    let inter = 0;
    let uni = 0;
    for (let i = 0; i < n; i += 1) {
      const av = a[i]! > 0;
      const bv = b[i]! > 0;
      if (av || bv) {
        uni += 1;
        if (av && bv) inter += 1;
      }
    }
    return uni === 0 ? 1 : inter / uni;
  };

  const alignPatchSadImpl = (
    maskA: Uint8Array,
    wA: number,
    hA: number,
    maskB: Uint8Array,
    wB: number,
    hB: number,
    maxShift: number,
  ): Int32Array => {
    checkMask(maskA, wA, hA);
    checkMask(maskB, wB, hB);
    if (typeof maxShift !== 'number' || !Number.isSafeInteger(maxShift) || maxShift < 0) {
      throw new Error('capability-std-invalid-args');
    }
    const s = Math.min(32, maxShift);
    const shifts = (2 * s + 1) * (2 * s + 1);
    const overlapBound = Math.min(wA, wB) * Math.min(hA, hB);
    consumeFuel(Math.max(1, shifts * overlapBound));
    const out = alloc(Int32Array, 4, 4);
    let bestDx = 0;
    let bestDy = 0;
    let bestSad = 0;
    let bestOverlap = 0;
    let hasBest = false;
    for (let dy = -s; dy <= s; dy += 1) {
      const y0 = dy < 0 ? -dy : 0;
      const y1 = Math.min(hA, hB - dy);
      if (y0 >= y1) continue;
      for (let dx = -s; dx <= s; dx += 1) {
        const x0 = dx < 0 ? -dx : 0;
        const x1 = Math.min(wA, wB - dx);
        if (x0 >= x1) continue;
        const overlap = (x1 - x0) * (y1 - y0);
        let sad = 0;
        for (let y = y0; y < y1; y += 1) {
          const rowA = y * wA;
          const rowB = (y + dy) * wB + dx;
          for (let x = x0; x < x1; x += 1) {
            const d = maskA[rowA + x]! - maskB[rowB + x]!;
            sad += d < 0 ? -d : d;
          }
        }
        let better = false;
        if (!hasBest) {
          better = true;
        } else {
          const cmp = compareSadRatiosExact(sad, overlap, bestSad, bestOverlap);
          if (cmp < 0) {
            better = true;
          } else if (cmp === 0) {
            const mag = Math.abs(dx) + Math.abs(dy);
            const bestMag = Math.abs(bestDx) + Math.abs(bestDy);
            if (mag < bestMag) better = true;
          }
        }
        if (better) {
          hasBest = true;
          bestDx = dx;
          bestDy = dy;
          bestSad = sad;
          bestOverlap = overlap;
        }
      }
    }
    out[0] = bestDx;
    out[1] = bestDy;
    out[2] = bestSad > 2147483647 ? 2147483647 : bestSad;
    out[3] = bestOverlap;
    return out;
  };

  const labelComponentsImpl = (mask: Uint8Array, width: number, height: number): CapabilityComponentTable => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 3);
    const maxComps = Math.min(Math.ceil(n / 2) + 2, 16384);
    const cap = Math.min(Math.ceil(n / 2) + 2, MAX_LABEL_PROVISIONAL);
    const scratch = acquireScratchI32(cap * 2);
    const labels = alloc(Int32Array, 4, n);
    const pixels = alloc(Int32Array, 4, maxComps);
    const minX = alloc(Int32Array, 4, maxComps);
    const minY = alloc(Int32Array, 4, maxComps);
    const maxX = alloc(Int32Array, 4, maxComps);
    const maxY = alloc(Int32Array, 4, maxComps);
    const touchesFrame = alloc(Uint8Array, 1, maxComps);

    const findRoot = (x: number): number => {
      let r = x;
      while (scratch[r] !== r) r = scratch[r]!;
      let c = x;
      while (c !== r) {
        const p = scratch[c]!;
        scratch[c] = r;
        c = p;
      }
      return r;
    };
    const unionRoots = (a: number, b: number): number => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra === rb) return ra;
      if (ra < rb) { scratch[rb] = ra; return ra; }
      scratch[ra] = rb;
      return rb;
    };

    scratch[0] = 0;
    let nextLabel = 0;
    let pass1Done = false;

    for (let y = 0; y < height && !pass1Done; y += 1) {
      const row = y * width;
      const prevRow = row - width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (mask[i] === 0) continue;
        let lbl = 0;
        if (y > 0) {
          if (x > 0) {
            const tl = labels[prevRow + x - 1]!;
            if (tl !== 0) lbl = findRoot(tl);
          }
          const t = labels[prevRow + x]!;
          if (t !== 0) lbl = lbl === 0 ? findRoot(t) : unionRoots(lbl, t);
          if (x + 1 < width) {
            const tr = labels[prevRow + x + 1]!;
            if (tr !== 0) lbl = lbl === 0 ? findRoot(tr) : unionRoots(lbl, tr);
          }
        }
        if (x > 0) {
          const l = labels[i - 1]!;
          if (l !== 0) lbl = lbl === 0 ? findRoot(l) : unionRoots(lbl, l);
        }
        if (lbl !== 0) {
          labels[i] = lbl;
          continue;
        }
        if (nextLabel + 1 >= cap) {
          consumeFuel(Math.max(1, i));
          for (let k = 1; k <= nextLabel; k += 1) scratch[k] = findRoot(k);
          for (let k = 0; k <= nextLabel; k += 1) scratch[cap + k] = 0;
          let minActiveRoot = nextLabel + 1;
          if (y > 0) {
            for (let fx = 0; fx < width; fx += 1) {
              const fl = labels[prevRow + fx]!;
              if (fl !== 0) {
                const fr = scratch[fl]!;
                scratch[cap + fr] = -1;
                if (fr < minActiveRoot) minActiveRoot = fr;
              }
            }
          }
          for (let fx = 0; fx < x; fx += 1) {
            const fl = labels[row + fx]!;
            if (fl !== 0) {
              const fr = scratch[fl]!;
              scratch[cap + fr] = -1;
              if (fr < minActiveRoot) minActiveRoot = fr;
            }
          }
          let newNext = 0;
          let finishedKept = 0;
          let finishedBeforeActive = 0;
          for (let r = 1; r <= nextLabel; r += 1) {
            if (scratch[r] !== r) continue;
            if (scratch[cap + r] === -1) {
              newNext += 1;
              scratch[cap + r] = newNext;
            } else {
              if (r < minActiveRoot) finishedBeforeActive += 1;
              if (finishedKept < maxComps - 1) {
                finishedKept += 1;
                newNext += 1;
                scratch[cap + r] = newNext;
              } else {
                scratch[cap + r] = 0;
              }
            }
          }
          for (let k = 0; k < i; k += 1) {
            const oldL = labels[k]!;
            if (oldL !== 0) labels[k] = scratch[cap + scratch[oldL]!]!;
          }
          for (let k = 1; k <= newNext; k += 1) scratch[k] = k;
          nextLabel = newNext;
          if (finishedBeforeActive >= maxComps - 1) {
            pass1Done = true;
            break;
          }
        }
        nextLabel += 1;
        scratch[nextLabel] = nextLabel;
        labels[i] = nextLabel;
      }
    }

    for (let k = 1; k <= nextLabel; k += 1) scratch[k] = findRoot(k);
    for (let k = 0; k <= nextLabel; k += 1) scratch[cap + k] = 0;
    let count = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const edgeY = (y === 0 || y === height - 1) ? 1 : 0;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        const raw = labels[i]!;
        if (raw === 0) continue;
        const r = scratch[raw]!;
        let id = scratch[cap + r]!;
        if (id === 0) {
          if (count + 1 >= maxComps) {
            scratch[cap + r] = -1;
            labels[i] = 0;
            continue;
          }
          count += 1;
          id = count;
          scratch[cap + r] = id;
          minX[id] = x;
          maxX[id] = x;
          minY[id] = y;
          maxY[id] = y;
        } else if (id < 0) {
          labels[i] = 0;
          continue;
        }
        labels[i] = id;
        pixels[id] = pixels[id]! + 1;
        if (x < minX[id]!) minX[id] = x;
        if (x > maxX[id]!) maxX[id] = x;
        if (y < minY[id]!) minY[id] = y;
        if (y > maxY[id]!) maxY[id] = y;
        if (edgeY !== 0 || x === 0 || x === width - 1) touchesFrame[id] = 1;
      }
    }
    return Object.freeze({ count, labels, pixels, minX, minY, maxX, maxY, touchesFrame });
  };

  const distanceTransformSqImpl = (
    mask: Uint8Array,
    width: number,
    height: number,
    out?: Int32Array,
  ): Int32Array => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 4);
    const dst = resolveOutI32(out, n, [mask]);
    const scratch = acquireScratchI32(width * 3);
    const sOff = 0;
    const tOff = width;
    const rowGOff = width * 2;
    const inf = 1073741823;
    for (let x = 0; x < width; x += 1) {
      let d = mask[x] === 0 ? 0 : inf;
      dst[x] = d;
      for (let y = 1; y < height; y += 1) {
        const i = y * width + x;
        d = mask[i] === 0 ? 0 : (d < inf ? d + 1 : inf);
        dst[i] = d;
      }
      for (let y = height - 2; y >= 0; y -= 1) {
        const i = y * width + x;
        const below = dst[(y + 1) * width + x]! + 1;
        if (below < dst[i]!) dst[i] = below;
      }
    }
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) scratch[rowGOff + x] = dst[row + x]!;
      let q = 0;
      scratch[sOff] = 0;
      scratch[tOff] = 0;
      const f = (x: number, i: number) => {
        const gi = scratch[rowGOff + i]!;
        return (x - i) * (x - i) + gi * gi;
      };
      for (let u = 1; u < width; u += 1) {
        while (q >= 0 && f(scratch[tOff + q]!, scratch[sOff + q]!) > f(scratch[tOff + q]!, u)) q -= 1;
        if (q < 0) {
          q = 0;
          scratch[sOff] = u;
        } else {
          const i = scratch[sOff + q]!;
          const gu = scratch[rowGOff + u]!;
          const gi = scratch[rowGOff + i]!;
          const num = (u * u - i * i) + (gu * gu - gi * gi);
          const w = 1 + Math.floor(num / (2 * (u - i)));
          if (w < width) {
            q += 1;
            scratch[sOff + q] = u;
            scratch[tOff + q] = Math.max(0, w);
          }
        }
      }
      for (let u = width - 1; u >= 0; u -= 1) {
        const d2 = f(u, scratch[sOff + q]!);
        dst[row + u] = d2 > inf ? inf : d2;
        if (u === scratch[tOff + q]) q -= 1;
      }
    }
    return dst;
  };

  const std: CapabilityStdV2 = Object.freeze({
    u8,
    i32,
    f32,
    f64,
    min: Object.freeze((...values: number[]) => {
      if (values.length > 2) consumeFuel(values.length);
      return Math.min(...values);
    }),
    max: Object.freeze((...values: number[]) => {
      if (values.length > 2) consumeFuel(values.length);
      return Math.max(...values);
    }),
    abs: Object.freeze((v: number) => Math.abs(v)),
    floor: Object.freeze((v: number) => Math.floor(v)),
    ceil: Object.freeze((v: number) => Math.ceil(v)),
    round: Object.freeze((v: number) => Math.round(v)),
    sqrt: Object.freeze((v: number) => Math.sqrt(v)),
    imul: Object.freeze((a: number, b: number) => Math.imul(a, b)),
    clamp: Object.freeze((v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)),
    fill: Object.freeze(fillArray),
    set: Object.freeze(setArray),
    subarray: Object.freeze(subarrayCopy),
    dilate: Object.freeze(dilateImpl),
    erode: Object.freeze(erodeImpl),
    boxFilter: Object.freeze(boxFilterImpl),
    rgbToLuma: Object.freeze(rgbToLumaImpl),
    thresholdAbove: Object.freeze(thresholdAboveImpl),
    thresholdBelow: Object.freeze(thresholdBelowImpl),
    notMask: Object.freeze(notMaskImpl),
    andMask: Object.freeze(andMaskImpl),
    orMask: Object.freeze(orMaskImpl),
    iouMasks: Object.freeze(iouMasksImpl),
    alignPatchSad: Object.freeze(alignPatchSadImpl),
    labelComponents: Object.freeze(labelComponentsImpl),
    distanceTransformSq: Object.freeze(distanceTransformSqImpl),
  });

  return { std, getUsedBytes };
}
