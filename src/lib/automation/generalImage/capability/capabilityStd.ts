/**
 * Frozen standard library (`capability-std-v1`) for deterministic pixel and morphology steps.
 *
 * Every typed-array allocation inside `capability-std-v1` checks the per-call byte ceiling before
 * constructing a buffer, and every image-wide kernel deducts `O(width * height)` loop fuel before
 * running. Only integer and basic IEEE-754 operations (`min`, `max`, `abs`, `floor`, `ceil`,
 * `round`, `sqrt`, `hypot`, `imul`, `clamp`) are exposed so Chromium V8 and Node `worker_threads`
 * produce bit-identical results without transcendental rounding drift.
 *
 * Fail direction: invalid dimensions, non-`Uint8Array` masks, fuel exhaustion, or an allocation
 * above `budgetBytes` throws immediately before mutating or allocating past the limit.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityWorkerSource.ts` embeds
 * `CAPABILITY_STD_FACTORY_SOURCE` verbatim inside both Browser and Node Worker realms.
 */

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
  hypot(...values: number[]): number;
  imul(a: number, b: number): number;
  clamp(value: number, lo: number, hi: number): number;
  dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array;
  erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array;
  labelComponents(mask: Uint8Array, width: number, height: number): CapabilityComponentTable;
  distanceTransformSq(mask: Uint8Array, width: number, height: number): Int32Array;
}

export const CAPABILITY_STD_MEMBER_NAMES = Object.freeze([
  'u8', 'i32', 'f32', 'f64',
  'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'hypot', 'imul', 'clamp',
  'dilate', 'erode', 'labelComponents', 'distanceTransformSq',
] as const);

/**
 * Self-contained JS source for `_makeStd(budgetBytes, consumeFuel)`, assuming intrinsic bindings
 * `_Uint8Array`, `_Int32Array`, `_Float32Array`, `_Float64Array`, `_Error`, `_Math`,
 * `_isSafeInteger`, and `_freeze` are captured in the enclosing Worker closure prior to lockdown.
 */
export const CAPABILITY_STD_FACTORY_SOURCE = `
  function _makeStd(budgetBytes, consumeFuel) {
    let usedBytes = 0;
    const alloc = (Ctor, elemBytes, n) => {
      if (!_isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - usedBytes) {
        throw new _Error('capability-memory-limit');
      }
      usedBytes += n * elemBytes;
      return new Ctor(n);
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
        || mask.length !== width * height
      ) {
        throw new _Error('capability-std-invalid-args');
      }
      return width * height;
    };
    const u8 = (n) => alloc(_Uint8Array, 1, n);
    const i32 = (n) => alloc(_Int32Array, 4, n);
    const f32 = (n) => alloc(_Float32Array, 4, n);
    const f64 = (n) => alloc(_Float64Array, 8, n);

    function dilate(mask, width, height, radius) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      if (r === 0) { const copy = u8(n); copy.set(mask); return copy; }
      const horiz = u8(n);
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
      const out = u8(n);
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

    function erode(mask, width, height, radius) {
      const n = checkMask(mask, width, height);
      const r = _Math.max(0, _Math.min(32, radius | 0));
      consumeFuel(n * 2);
      if (r === 0) { const copy = u8(n); copy.set(mask); return copy; }
      const inv = u8(n);
      for (let i = 0; i < n; i++) inv[i] = mask[i] > 0 ? 0 : 255;
      const dil = dilate(inv, width, height, r);
      for (let i = 0; i < n; i++) dil[i] = dil[i] > 0 ? 0 : 255;
      return dil;
    }

    function labelComponents(mask, width, height) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 3);
      const labels = i32(n);
      const queue = i32(n);
      const maxComps = _Math.min(_Math.ceil(n / 2) + 2, 16384);
      const pixels = i32(maxComps);
      const minX = i32(maxComps);
      const minY = i32(maxComps);
      const maxX = i32(maxComps);
      const maxY = i32(maxComps);
      const touchesFrame = u8(maxComps);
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

    function distanceTransformSq(mask, width, height) {
      const n = checkMask(mask, width, height);
      consumeFuel(n * 4);
      const inf = 1073741823;
      const g = i32(n);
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
      const out = i32(n);
      const s = i32(width);
      const t = i32(width);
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

    const std = _freeze({
      u8, i32, f32, f64,
      min: _Math.min, max: _Math.max, abs: _Math.abs,
      floor: _Math.floor, ceil: _Math.ceil, round: _Math.round,
      sqrt: _Math.sqrt, hypot: _Math.hypot, imul: _Math.imul,
      clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
      dilate, erode, labelComponents, distanceTransformSq,
    });
    return { std, getUsedBytes: () => usedBytes };
  }
`;

/** Direct host-side factory matching the Worker's `capability-std-v1` implementation for unit tests. */
export function createCapabilityStd(
  budgetBytes: number,
  consumeFuel: (steps: number) => void,
): { readonly std: CapabilityStdV1; readonly getUsedBytes: () => number } {
  let usedBytes = 0;
  const alloc = <T extends Uint8Array | Int32Array | Float32Array | Float64Array>(
    Ctor: new (length: number) => T,
    elemBytes: number,
    n: number,
  ): T => {
    if (!Number.isSafeInteger(n) || n < 0 || n * elemBytes > budgetBytes - usedBytes) {
      throw new Error('capability-memory-limit');
    }
    usedBytes += n * elemBytes;
    return new Ctor(n);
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

  const u8 = (n: number) => alloc(Uint8Array, 1, n);
  const i32 = (n: number) => alloc(Int32Array, 4, n);
  const f32 = (n: number) => alloc(Float32Array, 4, n);
  const f64 = (n: number) => alloc(Float64Array, 8, n);

  const dilate = (mask: Uint8Array, width: number, height: number, radius: number): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    if (r === 0) {
      const copy = u8(n);
      copy.set(mask);
      return copy;
    }
    const horiz = u8(n);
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
    const out = u8(n);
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

  const erode = (mask: Uint8Array, width: number, height: number, radius: number): Uint8Array => {
    const n = checkMask(mask, width, height);
    const r = Math.max(0, Math.min(32, radius | 0));
    consumeFuel(n * 2);
    if (r === 0) {
      const copy = u8(n);
      copy.set(mask);
      return copy;
    }
    const inv = u8(n);
    for (let i = 0; i < n; i += 1) inv[i] = mask[i]! > 0 ? 0 : 255;
    const dil = dilate(inv, width, height, r);
    for (let i = 0; i < n; i += 1) dil[i] = dil[i]! > 0 ? 0 : 255;
    return dil;
  };

  const labelComponents = (mask: Uint8Array, width: number, height: number): CapabilityComponentTable => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 3);
    const labels = i32(n);
    const queue = i32(n);
    const maxComps = Math.min(Math.ceil(n / 2) + 2, 16384);
    const pixels = i32(maxComps);
    const minX = i32(maxComps);
    const minY = i32(maxComps);
    const maxX = i32(maxComps);
    const maxY = i32(maxComps);
    const touchesFrame = u8(maxComps);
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

  const distanceTransformSq = (mask: Uint8Array, width: number, height: number): Int32Array => {
    const n = checkMask(mask, width, height);
    consumeFuel(n * 4);
    const inf = 1073741823;
    const g = i32(n);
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
    const out = i32(n);
    const s = i32(width);
    const t = i32(width);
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
    min: Math.min,
    max: Math.max,
    abs: Math.abs,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    sqrt: Math.sqrt,
    hypot: Math.hypot,
    imul: Math.imul,
    clamp: (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v),
    dilate,
    erode,
    labelComponents,
    distanceTransformSq,
  });

  return { std, getUsedBytes: () => usedBytes };
}
