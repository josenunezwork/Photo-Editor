/**
 * Per-run frozen standard library (`capability-std-v1`) for deterministic pixel and morphology steps.
 *
 * Every call to `_makeStd` / `createCapabilityStd` builds a brand-new frozen `std` object of fresh
 * frozen wrapper closures (never exposing realm `Math.*` functions directly). Every buffer allocation
 * and `subarray` copy checks the per-run byte ceiling before constructing a TypedArray, and `fill`,
 * `set`, `subarray`, variadic `min`/`max`, and image-wide morphology kernels deduct fuel proportional
 * to the size of their inputs before executing. Transcendental functions including `hypot` are omitted
 * so Chromium V8 and Node produce bit-identical results across engines and platforms.
 *
 * Fail direction: invalid dimensions, non-TypedArray arguments, fuel exhaustion, or an allocation
 * above `budgetBytes` throws immediately before mutating or allocating past the limit.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityWorkerSource.ts` embeds
 * `CAPABILITY_STD_FACTORY_SOURCE` inside both Browser and Node sandboxed realms.
 */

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
  dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array;
  erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array;
  labelComponents(mask: Uint8Array, width: number, height: number): CapabilityComponentTable;
  distanceTransformSq(mask: Uint8Array, width: number, height: number): Int32Array;
}

export const CAPABILITY_STD_MEMBER_NAMES = Object.freeze([
  'u8', 'i32', 'f32', 'f64',
  'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'imul', 'clamp',
  'fill', 'set', 'subarray',
  'dilate', 'erode', 'labelComponents', 'distanceTransformSq',
] as const);

/**
 * Self-contained JS source for `_makeStd(budgetBytes, consumeFuel)`, assuming intrinsic bindings
 * `_Uint8Array`, `_Int32Array`, `_Float32Array`, `_Float64Array`, `_Error`, `_Math`,
 * `_isSafeInteger`, `_freeze`, `_TypedArrayLengthGetter`, `_nativeTypedArrayFill`, and
 * `_nativeTypedArraySet` are captured in the private runtime closure prior to realm lockdown.
 */
export const CAPABILITY_STD_FACTORY_SOURCE = `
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

/** Direct host-side factory matching the sandboxed `capability-std-v1` implementation for unit tests. */
export function createCapabilityStd(
  budgetBytes: number,
  consumeFuel: (steps: number) => void,
): { readonly std: CapabilityStdV1; readonly getUsedBytes: () => number } {
  let usedBytes = 0;
  const alloc = <T extends AllowedCapabilityTypedArray>(
    Ctor: new (length: number) => T,
    elemBytes: number,
    n: number,
  ): T => {
    if (!Number.isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - usedBytes) {
      throw new Error('capability-memory-limit');
    }
    const bytes = n * elemBytes;
    consumeFuel(1 + Math.floor(bytes / 64));
    usedBytes += bytes;
    return new Ctor(n);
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

  const u8 = Object.freeze((n: number) => alloc(Uint8Array, 1, n));
  const i32 = Object.freeze((n: number) => alloc(Int32Array, 4, n));
  const f32 = Object.freeze((n: number) => alloc(Float32Array, 4, n));
  const f64 = Object.freeze((n: number) => alloc(Float64Array, 8, n));

  const dilateImpl = (mask: Uint8Array, width: number, height: number, radius: number): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    if (r === 0) {
      const copy = alloc(Uint8Array, 1, n);
      copy.set(mask);
      return copy;
    }
    const horiz = alloc(Uint8Array, 1, n);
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
    const out = alloc(Uint8Array, 1, n);
    for (let x = 0; x < width; x += 1) {
      let run = 0;
      for (let y = 0; y <= r && y < height; y += 1) if (horiz[y * width + x]! > 0) run += 1;
      for (let y = 0; y < height; y += 1) {
        out[y * width + x] = run > 0 ? 255 : 0;
        const addY = y + r + 1;
        if (addY < height && horiz[addY * width + x]! > 0) run += 1;
        const remY = y - r;
        if (remY >= 0 && horiz[remY * width + x]! > 0) run -= 1;
      }
    }
    return out;
  };

  const erodeImpl = (mask: Uint8Array, width: number, height: number, radius: number): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    if (r === 0) {
      const copy = alloc(Uint8Array, 1, n);
      copy.set(mask);
      return copy;
    }
    const inv = alloc(Uint8Array, 1, n);
    for (let i = 0; i < n; i += 1) inv[i] = mask[i]! > 0 ? 0 : 255;
    const dil = dilateImpl(inv, width, height, r);
    for (let i = 0; i < n; i += 1) dil[i] = dil[i]! > 0 ? 0 : 255;
    return dil;
  };

  const labelComponentsImpl = (mask: Uint8Array, width: number, height: number): CapabilityComponentTable => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 3);
    const labels = alloc(Int32Array, 4, n);
    const queue = alloc(Int32Array, 4, n);
    const maxComps = Math.min(Math.ceil(n / 2) + 2, 16384);
    const pixels = alloc(Int32Array, 4, maxComps);
    const minX = alloc(Int32Array, 4, maxComps);
    const minY = alloc(Int32Array, 4, maxComps);
    const maxX = alloc(Int32Array, 4, maxComps);
    const maxY = alloc(Int32Array, 4, maxComps);
    const touchesFrame = alloc(Uint8Array, 1, maxComps);
    let count = 0;
    for (let i = 0; i < n; i += 1) {
      if (mask[i] === 0 || labels[i] !== 0) continue;
      if (count + 1 >= maxComps) break;
      count += 1;
      const id = count;
      labels[i] = id;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      let px = 0;
      let x0 = width;
      let y0 = height;
      let x1 = 0;
      let y1 = 0;
      let tf = 0;
      while (head < tail) {
        const cur = queue[head++]!;
        const cx = cur % width;
        const cy = (cur - cx) / width;
        px += 1;
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
        if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) tf = 1;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          const nrow = ny * width;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = nrow + nx;
            if (mask[ni]! > 0 && labels[ni] === 0) {
              labels[ni] = id;
              queue[tail++] = ni;
            }
          }
        }
      }
      pixels[id] = px;
      minX[id] = x0;
      minY[id] = y0;
      maxX[id] = x1;
      maxY[id] = y1;
      touchesFrame[id] = tf;
    }
    return Object.freeze({ count, labels, pixels, minX, minY, maxX, maxY, touchesFrame });
  };

  const distanceTransformSqImpl = (mask: Uint8Array, width: number, height: number): Int32Array => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 4);
    const inf = 1073741823;
    const g = alloc(Int32Array, 4, n);
    for (let x = 0; x < width; x += 1) {
      let d = mask[x] === 0 ? 0 : inf;
      g[x] = d;
      for (let y = 1; y < height; y += 1) {
        const i = y * width + x;
        d = mask[i] === 0 ? 0 : (d < inf ? d + 1 : inf);
        g[i] = d;
      }
      for (let y = height - 2; y >= 0; y -= 1) {
        const i = y * width + x;
        if (g[(y + 1) * width + x]! + 1 < g[i]!) g[i] = g[(y + 1) * width + x]! + 1;
      }
    }
    const out = alloc(Int32Array, 4, n);
    const s = alloc(Int32Array, 4, width);
    const t = alloc(Int32Array, 4, width);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let q = 0;
      s[0] = 0;
      t[0] = 0;
      const f = (x: number, i: number) => (x - i) * (x - i) + g[row + i]! * g[row + i]!;
      for (let u = 1; u < width; u += 1) {
        while (q >= 0 && f(t[q]!, s[q]!) > f(t[q]!, u)) q -= 1;
        if (q < 0) {
          q = 0;
          s[0] = u;
        } else {
          const i = s[q]!;
          const num = (u * u - i * i) + (g[row + u]! * g[row + u]! - g[row + i]! * g[row + i]!);
          const w = 1 + Math.floor(num / (2 * (u - i)));
          if (w < width) {
            q += 1;
            s[q] = u;
            t[q] = Math.max(0, w);
          }
        }
      }
      for (let u = width - 1; u >= 0; u -= 1) {
        const d2 = f(u, s[q]!);
        out[row + u] = d2 > inf ? inf : d2;
        if (u === t[q]) q -= 1;
      }
    }
    return out;
  };

  const std: CapabilityStdV1 = Object.freeze({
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
    labelComponents: Object.freeze(labelComponentsImpl),
    distanceTransformSq: Object.freeze(distanceTransformSqImpl),
  });

  return { std, getUsedBytes: () => usedBytes };
}
