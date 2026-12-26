/**
 * Off-main-thread full-resolution mask finishing for Quiet a Thing:
 * - Outward 2–4 px rim expansion inside the object's bounding box (with soft outer edge) so 100% zoom leaves zero loud rim.
 * - Gentle semi-transparent rim lift (`a^0.6`) and face/overlap subtraction.
 * - Direct Uint8Array bilinear upscale fallback when GPU refinement is unavailable (zero 96 MB Float32Array).
 */

export interface QuietFaceBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly maskW: number;
  readonly maskH: number;
  readonly maskAlpha: Uint8Array;
}

export interface QuietMaskWorkerRequest {
  readonly id: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly sampleWidth: number;
  readonly sampleHeight: number;
  /** Full-res alpha8 from GPU refiner, or null to bilinearly enlarge `seedAlpha8`. */
  readonly fullAlpha8: Uint8Array | null;
  /** Sample-res alpha8 used when `fullAlpha8` is null. */
  readonly seedAlpha8: Uint8Array | null;
  /** Sample-res binary mask (0/1) of previously quieted items to subtract from overlaps. */
  readonly priorSampleMask: Uint8Array | null;
  readonly faces: readonly QuietFaceBox[];
  /** Outward rim expansion in full-res pixels (0 disables). */
  readonly expandPx: number;
}

export type QuietMaskWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly alpha8: Uint8Array }
  | { readonly id: number; readonly ok: false; readonly error: string };

const RIM_LUT = new Uint8Array(256);
for (let i = 1; i < 255; i += 1) RIM_LUT[i] = Math.round(Math.pow(i / 255, 0.6) * 255);
RIM_LUT[255] = 255;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function upscaleSeedAlpha8(seed: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return seed.slice();
  const out = new Uint8Array(dw * dh);
  const sxScale = sw / dw;
  const syScale = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const sy = (y + 0.5) * syScale - 0.5;
    const y0 = clamp(Math.floor(sy), 0, sh - 1);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = clamp(sy - y0, 0, 1);
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    const dstRow = y * dw;
    for (let x = 0; x < dw; x += 1) {
      const sx = (x + 0.5) * sxScale - 0.5;
      const x0 = clamp(Math.floor(sx), 0, sw - 1);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = clamp(sx - x0, 0, 1);
      const top = seed[row0 + x0]! + (seed[row0 + x1]! - seed[row0 + x0]!) * fx;
      const bot = seed[row1 + x0]! + (seed[row1 + x1]! - seed[row1 + x0]!) * fx;
      out[dstRow + x] = Math.round(top + (bot - top) * fy);
    }
  }
  return out;
}

/**
 * Separable outward dilation inside the mask's bounding box, keeping a 1 px feathered transition at the new outer edge.
 * Operates only over the object's bbox so a 24 MP photo finishes in a few tens of milliseconds off-thread.
 */
export function finishQuietMaskAlpha8(req: QuietMaskWorkerRequest): Uint8Array {
  const { docWidth: w, docHeight: h, sampleWidth: sw, sampleHeight: sh, priorSampleMask, faces, expandPx } = req;
  const alpha8 = req.fullAlpha8 && req.fullAlpha8.length === w * h
    ? req.fullAlpha8
    : upscaleSeedAlpha8(req.seedAlpha8 ?? new Uint8Array(sw * sh), sw, sh, w, h);

  // Locate tight bounding box of non-zero pixels.
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (alpha8[row + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return alpha8;

  // Outward dilation + smooth outer feather inside padded bbox so Cut Out's inward pull leaves zero bright rim at 100%.
  const r = clamp(Math.round(expandPx), 0, 6);
  const bx0 = Math.max(0, minX - r - 1);
  const by0 = Math.max(0, minY - r - 1);
  const bx1 = Math.min(w - 1, maxX + r + 1);
  const by1 = Math.min(h - 1, maxY + r + 1);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;

  if (r > 0) {
    const horiz = new Uint8Array(bw * bh);
    const dilated = new Uint8Array(bw * bh);
    // Horizontal max over [-r, +r] with gentle decay on the outermost pixel for anti-aliased smoothness.
    for (let y = 0; y < bh; y += 1) {
      const srcRow = (by0 + y) * w + bx0;
      const dstRow = y * bw;
      for (let x = 0; x < bw; x += 1) {
        let best = alpha8[srcRow + x]!;
        if (best < 255) {
          const xLo = Math.max(0, x - r);
          const xHi = Math.min(bw - 1, x + r);
          for (let kx = xLo; kx <= xHi; kx += 1) {
            const v = alpha8[srcRow + kx]!;
            if (v > best) {
              const dist = Math.abs(kx - x);
              const scaled = dist === r && r >= 2 ? (v * 204) >> 8 : v;
              if (scaled > best) best = scaled;
            }
          }
        }
        horiz[dstRow + x] = best;
      }
    }
    // Vertical max over [-r, +r].
    for (let y = 0; y < bh; y += 1) {
      const dstRow = y * bw;
      const yLo = Math.max(0, y - r);
      const yHi = Math.min(bh - 1, y + r);
      for (let x = 0; x < bw; x += 1) {
        let best = horiz[dstRow + x]!;
        if (best < 255) {
          for (let ky = yLo; ky <= yHi; ky += 1) {
            const v = horiz[ky * bw + x]!;
            if (v > best) {
              const dist = Math.abs(ky - y);
              const scaled = dist === r && r >= 2 ? (v * 204) >> 8 : v;
              if (scaled > best) best = scaled;
            }
          }
        }
        dilated[dstRow + x] = best;
      }
    }
    // Write back dilated + lifted rim LUT (only inside bbox).
    for (let y = 0; y < bh; y += 1) {
      const dstRow = (by0 + y) * w + bx0;
      const srcRow = y * bw;
      for (let x = 0; x < bw; x += 1) {
        const v = dilated[srcRow + x]!;
        if (v > 0) alpha8[dstRow + x] = RIM_LUT[v]!;
      }
    }
  } else {
    for (let y = by0; y <= by1; y += 1) {
      const row = y * w;
      for (let x = bx0; x <= bx1; x += 1) {
        const v = alpha8[row + x]!;
        if (v > 0 && v < 255) alpha8[row + x] = RIM_LUT[v]!;
      }
    }
  }

  // Subtract previously quieted items so overlapping/adjacent things never double-apply.
  if (priorSampleMask && priorSampleMask.length === sw * sh) {
    const sxScale = sw / w;
    const syScale = sh / h;
    for (let y = by0; y <= by1; y += 1) {
      const sy = clamp(Math.floor((y + 0.5) * syScale), 0, sh - 1) * sw;
      const row = y * w;
      for (let x = bx0; x <= bx1; x += 1) {
        if (alpha8[row + x]! === 0) continue;
        const sx = clamp(Math.floor((x + 0.5) * sxScale), 0, sw - 1);
        if (priorSampleMask[sy + sx]!) alpha8[row + x] = 0;
      }
    }
  }

  // Subtract detected faces AFTER dilation so faces are never touched.
  for (const face of faces) {
    const x0 = clamp(Math.floor(face.x) - 2, 0, w - 1);
    const y0 = clamp(Math.floor(face.y) - 2, 0, h - 1);
    const x1 = clamp(Math.ceil(face.x + face.w) + 2, 0, w);
    const y1 = clamp(Math.ceil(face.y + face.h) + 2, 0, h);
    for (let py = y0; py < y1; py += 1) {
      const my = clamp(Math.floor(((py - face.y) / Math.max(1, face.h)) * face.maskH), 0, face.maskH - 1);
      const mRow = my * face.maskW;
      const dRow = py * w;
      for (let px = x0; px < x1; px += 1) {
        const f = face.maskAlpha[mRow + clamp(Math.floor(((px - face.x) / Math.max(1, face.w)) * face.maskW), 0, face.maskW - 1)] ?? 0;
        if (f >= 32) {
          const keep = Math.max(0, 1 - f / 128);
          alpha8[dRow + px] = Math.round(alpha8[dRow + px]! * keep);
        }
      }
    }
  }

  return alpha8;
}

if (typeof self !== 'undefined' && typeof (self as unknown as Worker).postMessage === 'function') {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.onmessage = (event: MessageEvent<QuietMaskWorkerRequest>) => {
    const req = event.data;
    try {
      const alpha8 = finishQuietMaskAlpha8(req);
      const response: QuietMaskWorkerResponse = { id: req.id, ok: true, alpha8 };
      scope.postMessage(response, [alpha8.buffer]);
    } catch (error) {
      const response: QuietMaskWorkerResponse = {
        id: req.id,
        ok: false,
        error: error instanceof Error ? error.message : 'mask-finish-failed',
      };
      scope.postMessage(response);
    }
  };
}
