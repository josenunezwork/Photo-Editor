import { applyHomography, HOMOGRAPHY_MIN_W, invertHomography, type Homography } from '@/lib/homography';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import type { Rect, RgbaImage, Size } from '@/lib/marketplace/types';
import { type ApprovedCropAnchor, type GeneralImageFrameOperation, type GeneralImageFrameTransform, type GeneralImageRetainedFrame, parseGeneralImageFrameTransform } from './framing';
import type { PixelRect } from './layerProgramTypes';
import { decodeGeneralImageBytes } from './pixels';
import { createCropBackdropSampler, type CropExteriorSampler } from './selectiveCropBackdrop';
import { resampleRetainedMask } from './nativeMaskReplay';

function rotationComponents(rotation: number) {
  const radians = rotation * Math.PI / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

export function planGeneralImageFrame(source: Size, output: Size, operation: GeneralImageFrameOperation, subject: Uint8Array | null, native = false): GeneralImageFrameTransform | null {
  if (operation.kind === 'product') {
    const box = subject && alphaBoundingBox(subject, source, 128);
    if (!box) return null;
    const scale = operation.fill * Math.min(output.width / box.width, output.height / box.height);
    return parseGeneralImageFrameTransform({ source, output, centerX: box.x + box.width / 2, centerY: box.y + box.height / 2, scale, rotation: 0 }, native);
  }
  const { cos, sin } = rotationComponents(operation.rotation);
  const spanX = Math.abs(cos) * output.width + Math.abs(sin) * output.height;
  const spanY = Math.abs(sin) * output.width + Math.abs(cos) * output.height;
  const scale = operation.zoom * Math.max(spanX / source.width, spanY / source.height);
  const halfX = spanX / (2 * scale), halfY = spanY / (2 * scale);
  const centerX = Math.max(halfX, Math.min(source.width - halfX, operation.centerX * source.width));
  const centerY = Math.max(halfY, Math.min(source.height - halfY, operation.centerY * source.height));
  return parseGeneralImageFrameTransform({ source, output, centerX, centerY, scale, rotation: operation.rotation }, native);
}

export type CropScaleInterval = Readonly<{ min: number; max: number }>;
export type AnchoredFramePlan =
  | { readonly transform: LayoutTransform; readonly interval: CropScaleInterval }
  | { readonly reason: 'product-margins' | 'padding-not-approved' | 'enlargement' | 'mark-clearance' };

/** Keeps the approved focal point and vertical subject proportion across exports. */
export function planAnchoredProductFrame(input: {
  readonly source: Size;
  readonly output: Size;
  readonly subject: Rect;
  readonly anchor: ApprovedCropAnchor;
  readonly reference: Size;
  readonly margin: number;
  readonly maxEnlargement: number;
  readonly markBox: Rect | null;
}): AnchoredFramePlan {
  const { source, output, subject, anchor, reference, margin, maxEnlargement, markBox } = input;
  const ratio = output.height / reference.height;
  const sourceX = anchor.sourceX * source.width, sourceY = anchor.sourceY * source.height;
  const outputX = anchor.outputX * output.width, outputY = anchor.outputY * output.height;
  const left = (subject.x - sourceX) * ratio, right = (subject.x + subject.width - sourceX) * ratio;
  const top = (subject.y - sourceY) * ratio, bottom = (subject.y + subject.height - sourceY) * ratio;
  const marginX = Math.max(1, margin * output.width), marginY = Math.max(1, margin * output.height);
  const interval = { min: 0, max: Number.MAX_VALUE };
  // Each placed edge is outputAnchor + offset × referenceScale, even when the anchor is outside the subject.
  const restrict = (offset: number, limit: number) => {
    if (offset > 0) interval.max = Math.min(interval.max, limit / offset);
    else if (offset < 0) interval.min = Math.max(interval.min, limit / offset);
    else if (limit < 0) interval.max = -1;
  };
  const approved = () => anchor.scale >= interval.min && anchor.scale <= interval.max;
  restrict(-left, outputX - marginX);
  restrict(right, output.width - marginX - outputX);
  restrict(-top, outputY - marginY);
  restrict(bottom, output.height - marginY - outputY);
  restrict(-subject.width * ratio, -1);
  restrict(-subject.height * ratio, -1);
  if (!approved()) return { reason: 'product-margins' };

  if (!anchor.allowPadding) {
    restrict(-sourceX * ratio, -outputX);
    restrict((sourceX - source.width) * ratio, outputX - output.width);
    restrict(-sourceY * ratio, -outputY);
    restrict((sourceY - source.height) * ratio, outputY - output.height);
    if (!approved()) return { reason: 'padding-not-approved' };
  }
  restrict(ratio, maxEnlargement);
  if (!approved()) return { reason: 'enlargement' };

  if (markBox) {
    const separation = [
      [right, markBox.x - outputX], [-left, outputX - markBox.x - markBox.width],
      [bottom, markBox.y - outputY], [-top, outputY - markBox.y - markBox.height],
    ] as const;
    const clearSide = separation.find(([offset, limit]) => offset * anchor.scale <= limit);
    if (!clearSide) return { reason: 'mark-clearance' };
    restrict(...clearSide);
  }

  const scale = anchor.scale * ratio;
  const translateX = outputX - scale * sourceX, translateY = outputY - scale * sourceY;
  const placedBox = {
    left: outputX + left * anchor.scale, top: outputY + top * anchor.scale,
    right: outputX + right * anchor.scale, bottom: outputY + bottom * anchor.scale,
  };
  return { transform: { scale, translateX, translateY, canvas: output, placedBox, mode: 'centre' }, interval };
}

function inverse(transform: GeneralImageFrameTransform, source: Size, output: Size) {
  const { cos, sin } = rotationComponents(transform.rotation);
  const sx = transform.source.width / source.width, sy = transform.source.height / source.height;
  const ox = transform.output.width / output.width, oy = transform.output.height / output.height;
  return {
    a: cos * ox / (sx * transform.scale), b: sin * oy / (sx * transform.scale),
    c: -sin * ox / (sy * transform.scale), d: cos * oy / (sy * transform.scale),
    x: transform.centerX / sx, y: transform.centerY / sy,
  };
}

/** The same placement renders the draft, its comparison reference, and the native Keep. */
export function renderGeneralImageFrame(
  source: RgbaImage, output: Size, transform: GeneralImageFrameTransform,
  matte: { size: Size; alpha: Uint8Array } | null, strip = { y: 0, height: output.height },
  padding?: readonly [number, number, number], exterior?: CropExteriorSampler,
): Uint8Array {
  if (transform.perspective) {
    if (matte || padding || exterior) throw new Error('Perspective frames sample only the original photo.');
    return renderPerspectiveFrame(source, output, transform.perspective, strip);
  }
  const lin = SRGB8_TO_LINEAR, encode = encodeLinear;
  const result = new Uint8Array(output.width * strip.height * 4);
  const { a, b, c, d, x, y } = inverse(transform, source, output);
  const taps = Math.max(1, Math.min(4, Math.ceil(Math.max(Math.hypot(a, c), Math.hypot(b, d)) - 1e-9)));
  const matteScaleX = matte ? matte.size.width / source.width : 0;
  const matteScaleY = matte ? matte.size.height / source.height : 0;
  const outside = exterior ? new Float64Array(3) : null;
  const srcW = source.width, srcH = source.height, srcData = source.data;
  const maxX = srcW - 1, maxY = srcH - 1;
  const taps2 = taps * taps;
  const halfW = output.width / 2, halfH = output.height / 2;
  const matteAlpha = matte ? matte.alpha : null;
  const matteW = matte ? matte.size.width : 0;
  const padR = padding ? lin[padding[0]!]! : 0;
  const padG = padding ? lin[padding[1]!]! : 0;
  const padB = padding ? lin[padding[2]!]! : 0;
  for (let row = strip.y; row < strip.y + strip.height; row++) {
    for (let col = 0; col < output.width; col++) {
      let t0 = 0, t1 = 0, t2 = 0, t3 = 0;
      for (let ty = 0; ty < taps; ty++) {
        const dy = row + (ty + 0.5) / taps - halfH;
        const by = b * dy, dyy = d * dy;
        for (let tx = 0; tx < taps; tx++) {
          const dx = col + (tx + 0.5) / taps - halfW;
          const u = x + a * dx + by, v = y + c * dx + dyy;
          if (u < 0 || v < 0 || u >= srcW || v >= srcH) {
            if (outside && exterior) {
              exterior(u, v, outside);
              t0 += lin[outside[0]!]!;
              t1 += lin[outside[1]!]!;
              t2 += lin[outside[2]!]!;
              t3 += 1;
            }
            continue;
          }
          const px = Math.max(0, Math.min(maxX, u - 0.5));
          const py = Math.max(0, Math.min(maxY, v - 0.5));
          const left = Math.floor(px), top = Math.floor(py);
          const fx = px - left, fy = py - top;
          const x1 = left < maxX ? left + 1 : maxX, y1 = top < maxY ? top + 1 : maxY;
          for (let j = 0; j < 2; j++) {
            const sy = j === 0 ? top : y1;
            const wy = j === 0 ? 1 - fy : fy;
            for (let i = 0; i < 2; i++) {
              const sx = i === 0 ? left : x1;
              const weight = wy * (i === 0 ? 1 - fx : fx);
              if (weight === 0) continue;
              const p = (sy * srcW + sx) * 4;
              const cover = matteAlpha ? matteAlpha[Math.floor((sy + 0.5) * matteScaleY) * matteW + Math.floor((sx + 0.5) * matteScaleX)]! / 255 : 1;
              const alpha = weight * cover * srcData[p + 3]! / 255;
              t0 += alpha * lin[srcData[p]!]!;
              t1 += alpha * lin[srcData[p + 1]!]!;
              t2 += alpha * lin[srcData[p + 2]!]!;
              t3 += alpha;
            }
          }
        }
      }
      const dst = ((row - strip.y) * output.width + col) * 4;
      const alpha = t3 / taps2;
      const l0 = t0 / taps2, l1 = t1 / taps2, l2 = t2 / taps2;
      if (padding) {
        const rest = 1 - alpha;
        result[dst] = encode(l0 + padR * rest);
        result[dst + 1] = encode(l1 + padG * rest);
        result[dst + 2] = encode(l2 + padB * rest);
        result[dst + 3] = 255;
      } else if (matte) {
        result[dst] = encode(l0 + 1 - alpha);
        result[dst + 1] = encode(l1 + 1 - alpha);
        result[dst + 2] = encode(l2 + 1 - alpha);
        result[dst + 3] = 255;
      } else if (alpha > 0) {
        result[dst] = encode(l0 / alpha);
        result[dst + 1] = encode(l1 / alpha);
        result[dst + 2] = encode(l2 / alpha);
        result[dst + 3] = Math.round(alpha * 255);
      } else {
        result[dst + 3] = Math.round(alpha * 255);
      }
    }
  }
  return result;
}

/** Fill only the area outside the photo, preserving the alpha of pixels inside it. */
export function renderSelectiveCrop(source: RgbaImage, output: Size, crop: NonNullable<GeneralImageRetainedFrame['crop']>): Uint8Array {
  const { transform, padding, backdrop } = crop;
  const { a, d, x, y } = inverse(transform, source, output);
  const left = x - a * output.width / 2;
  const top = y - d * output.height / 2;
  const exterior = backdrop && padding
    ? createCropBackdropSampler(source, backdrop.subject, backdrop.marks, padding,
      { left, top, right: left + a * output.width, bottom: top + d * output.height })
    : padding ? (_x: number, _y: number, rgb: Float64Array) => rgb.set(padding) : undefined;
  if (a !== 1 || d !== 1 || !Number.isInteger(left) || !Number.isInteger(top)) {
    return renderGeneralImageFrame(source, output, transform, null, undefined, undefined, exterior);
  }

  const data = new Uint8Array(output.width * output.height * 4);
  const x0 = Math.max(0, -left);
  const y0 = Math.max(0, -top);
  const x1 = Math.min(output.width, source.width - left);
  const y1 = Math.min(output.height, source.height - top);
  const rgb = new Float64Array(3);
  const fill = (row: number, start: number, end: number) => {
    if (!exterior) return;
    for (let col = start; col < end; col++) {
      exterior(col + left + 0.5, row + top + 0.5, rgb);
      const p = (row * output.width + col) * 4;
      data[p] = rgb[0]!; data[p + 1] = rgb[1]!; data[p + 2] = rgb[2]!; data[p + 3] = 255;
    }
  };
  for (let row = 0; row < output.height; row++) {
    const dst = row * output.width;
    if (row < y0 || row >= y1 || x0 >= x1) {
      fill(row, 0, output.width);
      continue;
    }
    fill(row, 0, x0);
    fill(row, x1, output.width);
    const src = (row + top) * source.width + x0 + left;
    data.set(source.data.subarray(src * 4, (src + x1 - x0) * 4), (dst + x0) * 4);
  }
  return data;
}

function renderPerspectiveFrame(
  source: RgbaImage, output: Size, inverseMap: Homography, strip: { y: number; height: number },
): Uint8Array {
  const [a, b, c, d, e, f, g, h, i] = inverseMap;
  const { width, height } = source;
  const footprint = Math.max(width / output.width, height / output.height);
  const taps = Math.max(1, Math.min(4, Math.ceil(footprint - 1e-9)));
  const result = new Uint8Array(output.width * strip.height * 4);
  const lin = SRGB8_TO_LINEAR, encode = encodeLinear;
  const srcData = source.data;
  const maxX = width - 1, maxY = height - 1;
  const taps2 = taps * taps;
  for (let row = strip.y; row < strip.y + strip.height; row++) {
    for (let col = 0; col < output.width; col++) {
      let t0 = 0, t1 = 0, t2 = 0, t3 = 0;
      for (let ty = 0; ty < taps; ty++) {
        const t = (row + (ty + 0.5) / taps) / output.height;
        const bt = b * t, et = e * t, ht = h * t;
        for (let tx = 0; tx < taps; tx++) {
          const s = (col + (tx + 0.5) / taps) / output.width;
          const w = g * s + ht + i;
          if (w <= HOMOGRAPHY_MIN_W) continue;
          const u = width * (a * s + bt + c) / w, v = height * (d * s + et + f) / w;
          // Samples beyond a full-view source edge contribute transparent coverage.
          if (u < 0 || v < 0 || u >= width || v >= height) continue;
          const x = Math.max(0, Math.min(maxX, u - 0.5)), y = Math.max(0, Math.min(maxY, v - 0.5));
          const left = Math.floor(x), top = Math.floor(y);
          const fx = x - left, fy = y - top;
          const x1 = left < maxX ? left + 1 : maxX, y1 = top < maxY ? top + 1 : maxY;
          const r0 = top * width, r1 = y1 * width;
          const p00 = (r0 + left) * 4, p01 = (r0 + x1) * 4, p10 = (r1 + left) * 4, p11 = (r1 + x1) * 4;
          const gx = 1 - fx, gy = 1 - fy;
          const a00 = gy * gx * srcData[p00 + 3]! / 255, a01 = gy * fx * srcData[p01 + 3]! / 255;
          const a10 = fy * gx * srcData[p10 + 3]! / 255, a11 = fy * fx * srcData[p11 + 3]! / 255;
          t0 += a00 * lin[srcData[p00]!]!; t1 += a00 * lin[srcData[p00 + 1]!]!; t2 += a00 * lin[srcData[p00 + 2]!]!; t3 += a00;
          t0 += a01 * lin[srcData[p01]!]!; t1 += a01 * lin[srcData[p01 + 1]!]!; t2 += a01 * lin[srcData[p01 + 2]!]!; t3 += a01;
          t0 += a10 * lin[srcData[p10]!]!; t1 += a10 * lin[srcData[p10 + 1]!]!; t2 += a10 * lin[srcData[p10 + 2]!]!; t3 += a10;
          t0 += a11 * lin[srcData[p11]!]!; t1 += a11 * lin[srcData[p11 + 1]!]!; t2 += a11 * lin[srcData[p11 + 2]!]!; t3 += a11;
        }
      }
      const dst = ((row - strip.y) * output.width + col) * 4;
      if (t3 > 0) {
        result[dst] = encode(t0 / t3);
        result[dst + 1] = encode(t1 / t3);
        result[dst + 2] = encode(t2 / t3);
      }
      result[dst + 3] = Math.round(t3 * 255 / taps2);
    }
  }
  return result;
}

function projectPerspectiveMask(mask: Uint8Array, source: Size, output: Size, inverseMap: Homography): Uint8Array {
  const out = new Uint8Array(output.width * output.height);
  const [a, b, c, d, e, f, g, h, i] = inverseMap;
  for (let row = 0; row < output.height; row++) {
    const t = (row + 0.5) / output.height;
    for (let col = 0; col < output.width; col++) {
      const s = (col + 0.5) / output.width;
      const w = g * s + h * t + i;
      if (w <= HOMOGRAPHY_MIN_W) continue;
      const x = Math.floor(source.width * (a * s + b * t + c) / w);
      const y = Math.floor(source.height * (d * s + e * t + f) / w);
      if (x >= 0 && y >= 0 && x < source.width && y < source.height) out[row * output.width + col] = mask[y * source.width + x]!;
    }
  }
  return out;
}

export function warpGeneralImageFrameMaskOnto(
  mask: Uint8Array, transform: GeneralImageFrameTransform, source: Size, output: Size, inward = false,
): Uint8Array {
  if (mask.length !== source.width * source.height) throw new Error('The mask does not match the frame source.');
  if (transform.perspective) {
    if (inward) throw new Error('Perspective frames do not admit regional edits.');
    return projectPerspectiveMask(mask, source, output, transform.perspective);
  }
  const out = new Uint8Array(output.width * output.height);
  const { a, b, c, d, x, y } = inverse(transform, source, output);
  const padX = inward ? (Math.abs(a) + Math.abs(b)) / 2 : 0;
  const padY = inward ? (Math.abs(c) + Math.abs(d)) / 2 : 0;
  for (let row = 0; row < output.height; row++) {
    for (let col = 0; col < output.width; col++) {
      const dx = col + 0.5 - output.width / 2, dy = row + 0.5 - output.height / 2;
      const sx = x + a * dx + b * dy, sy = y + c * dx + d * dy;
      if (!inward) {
        const u = Math.floor(sx), v = Math.floor(sy);
        if (u >= 0 && v >= 0 && u < source.width && v < source.height) out[row * output.width + col] = mask[v * source.width + u]!;
        continue;
      }
      const left = Math.floor(sx - padX), top = Math.floor(sy - padY);
      const right = Math.ceil(sx + padX);
      const bottom = Math.ceil(sy + padY);
      if (left < 0 || top < 0 || right > source.width || bottom > source.height) continue;
      let coverage = 255;
      for (let v = top; v < bottom && coverage; v++) {
        for (let u = left; u < right && coverage; u++) coverage = Math.min(coverage, mask[v * source.width + u]!);
      }
      out[row * output.width + col] = coverage;
    }
  }
  return out;
}

export function generalImageFrameExtensionMask(transform: GeneralImageFrameTransform, output = transform.output): Uint8Array {
  const sourceCoverage = warpGeneralImageFrameMaskOnto(
    new Uint8Array(transform.source.width * transform.source.height).fill(255), transform, transform.source, output,
  );
  for (let i = 0; i < sourceCoverage.length; i += 1) sourceCoverage[i] = 255 - sourceCoverage[i]!;
  return sourceCoverage;
}

export function warpRetainedFrameMaskOnto(
  mask: Uint8Array, frame: GeneralImageRetainedFrame, source: Size, output: Size, inward = false,
): Uint8Array {
  if (!frame.resizeSource) return warpGeneralImageFrameMaskOnto(mask, frame.crop?.transform ?? frame.transform, source, output, inward);
  if (mask.length !== source.width * source.height) throw new Error('The mask does not match the resize source.');
  if (!inward) return resampleRetainedMask(mask, source.width, source.height, output.width, output.height);
  const result = new Uint8Array(output.width * output.height);
  for (let y = 0; y < output.height; y += 1) {
    const top = Math.floor(y * source.height / output.height);
    const bottom = Math.ceil((y + 1) * source.height / output.height);
    for (let x = 0; x < output.width; x += 1) {
      const left = Math.floor(x * source.width / output.width);
      const right = Math.ceil((x + 1) * source.width / output.width);
      // Every contributing source pixel must permit a write in the resampled pixel.
      let coverage = 255;
      for (let v = top; v < bottom && coverage; v += 1) {
        for (let u = left; u < right && coverage; u += 1) coverage = Math.min(coverage, mask[v * source.width + u]!);
      }
      result[y * output.width + x] = coverage;
    }
  }
  return result;
}

export function retainedFrameTransform(frame: GeneralImageRetainedFrame, source: Size, output: Size): GeneralImageFrameTransform {
  if (frame.crop) return frame.crop.transform;
  const expand = frame.nativeExpansion;
  if (expand && source.width + expand.left + expand.right === output.width
    && source.height + expand.top + expand.bottom === output.height) {
    return {
      source, output, centerX: output.width / 2 - expand.left, centerY: output.height / 2 - expand.top,
      scale: 1, rotation: 0,
    };
  }
  return frame.transform;
}

export function renderGeneralImageFrameExtension(
  source: RgbaImage,
  output: Size,
  transform: GeneralImageFrameTransform,
  padding: readonly [number, number, number] | null,
): Uint8Array {
  const left = output.width / 2 - transform.centerX;
  const top = output.height / 2 - transform.centerY;
  if (transform.scale === 1 && transform.rotation === 0 && source.width === transform.source.width
    && source.height === transform.source.height && output.width === transform.output.width
    && output.height === transform.output.height && Number.isInteger(left) && Number.isInteger(top)
    && left >= 0 && top >= 0 && left + source.width <= output.width && top + source.height <= output.height) {
    const data = new Uint8Array(output.width * output.height * 4);
    if (padding) {
      const rgba = [...padding, 255];
      for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
    }
    const rowBytes = source.width * 4;
    for (let y = 0; y < source.height; y += 1) {
      data.set(source.data.subarray(y * rowBytes, (y + 1) * rowBytes), ((y + top) * output.width + left) * 4);
    }
    return data;
  }
  const data = renderGeneralImageFrame(source, output, transform, null);
  if (!padding) return data;
  const exterior = generalImageFrameExtensionMask(transform, output);
  const rgba = [...padding, 255];
  for (let i = 0; i < exterior.length; i += 1) {
    if (exterior[i]) data.set(rgba, i * 4);
  }
  return data;
}

export function warpGeneralImageFrameMask(mask: Uint8Array, transform: GeneralImageFrameTransform): { mask: Uint8Array; retained: number } {
  const { source, output, centerX: x, centerY: y } = transform;
  const out = warpGeneralImageFrameMaskOnto(mask, transform, source, output);
  if (transform.perspective) {
    const sourceCoverage = unwarpGeneralImageFrameMask(new Uint8Array(output.width * output.height).fill(255), transform);
    let covered = 0, kept = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      covered++;
      if (sourceCoverage[i]) kept++;
    }
    return { mask: out, retained: covered === 0 ? 1 : kept / covered };
  }
  const { cos, sin } = rotationComponents(transform.rotation);
  let covered = 0, kept = 0;
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) continue;
    covered++;
    const dx = (index % source.width + 0.5 - x) * transform.scale;
    const dy = (Math.floor(index / source.width) + 0.5 - y) * transform.scale;
    const u = cos * dx - sin * dy + output.width / 2, v = sin * dx + cos * dy + output.height / 2;
    if (u >= 0 && v >= 0 && u < output.width && v < output.height) kept++;
  }
  return { mask: out, retained: covered === 0 ? 1 : kept / covered };
}

/** Maps a mask from the framed grid back to the original photo for a source-bound worker call. */
export function unwarpGeneralImageFrameMask(
  mask: Uint8Array, transform: GeneralImageFrameTransform, source = transform.source, output = transform.output,
): Uint8Array {
  const { centerX, centerY, scale, rotation } = transform;
  if (transform.perspective) {
    const forward = invertHomography(transform.perspective);
    if (!forward) throw new Error('The perspective transform cannot be inverted.');
    return projectPerspectiveMask(mask, output, source, forward);
  }
  const { cos, sin } = rotationComponents(rotation);
  const sx = transform.source.width / source.width, sy = transform.source.height / source.height;
  const ox = output.width / transform.output.width, oy = output.height / transform.output.height;
  const result = new Uint8Array(source.width * source.height);
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const dx = ((x + 0.5) * sx - centerX) * scale;
      const dy = ((y + 0.5) * sy - centerY) * scale;
      const u = Math.floor((cos * dx - sin * dy) * ox + output.width / 2);
      const v = Math.floor((sin * dx + cos * dy) * oy + output.height / 2);
      if (u >= 0 && u < output.width && v >= 0 && v < output.height) {
        result[y * source.width + x] = mask[v * output.width + u]!;
      }
    }
  }
  return result;
}

export function unwarpRetainedFrameMask(mask: Uint8Array, frame: GeneralImageRetainedFrame): Uint8Array {
  if (frame.resizeSource) {
    const { output, source } = frame.transform;
    return resampleRetainedMask(mask, output.width, output.height, source.width, source.height);
  }
  return frame.crop
    ? unwarpGeneralImageFrameMask(mask, frame.crop.transform, frame.transform.source, frame.transform.output)
    : unwarpGeneralImageFrameMask(mask, frame.transform);
}

/** Locates a source-grid finding in the visible draft without rendering a second frame. */
export function projectFramePixelRect(
  rect: PixelRect, transform: GeneralImageFrameTransform, source: Size, output: Size,
): PixelRect | null {
  const { centerX, centerY, scale, rotation, perspective } = transform;
  const forward = perspective && invertHomography(perspective);
  if (perspective && !forward) return null;
  const { cos, sin } = rotationComponents(rotation);
  const right = rect.x + rect.width, bottom = rect.y + rect.height;
  const corners = [[rect.x, rect.y], [right, rect.y], [right, bottom], [rect.x, bottom]] as const;
  const points = corners.map(([x, y]) => {
    if (forward) {
      const point = applyHomography(forward, { x: x / source.width, y: y / source.height });
      return point && { x: point.x * output.width, y: point.y * output.height };
    }
    const dx = (x * transform.source.width / source.width - centerX) * scale;
    const dy = (y * transform.source.height / source.height - centerY) * scale;
    return {
      x: (cos * dx - sin * dy) * output.width / transform.output.width + output.width / 2,
      y: (sin * dx + cos * dy) * output.height / transform.output.height + output.height / 2,
    };
  }).filter(point => point !== null);
  if (points.length !== corners.length) return null;
  const x = Math.max(0, Math.floor(Math.min(...points.map(point => point.x))));
  const y = Math.max(0, Math.floor(Math.min(...points.map(point => point.y))));
  const x1 = Math.min(output.width, Math.ceil(Math.max(...points.map(point => point.x))));
  const y1 = Math.min(output.height, Math.ceil(Math.max(...points.map(point => point.y))));
  return x < x1 && y < y1 ? { x, y, width: x1 - x, height: y1 - y } : null;
}

export function measureGeneralImageFramingMargins(subject: Uint8Array, transform: GeneralImageFrameTransform): Record<string, number> {
  const box = alphaBoundingBox(warpGeneralImageFrameMask(subject, transform).mask, transform.output, 128);
  return box ? { leftMargin: box.x, topMargin: box.y, rightMargin: transform.output.width - box.x - box.width, bottomMargin: transform.output.height - box.y - box.height } : {};
}

export function generalImageRetainedFrameMatte(frame: GeneralImageRetainedFrame) {
  const { subjectMask } = frame;
  if (!subjectMask) return null;
  const alpha = decodeGeneralImageBytes(subjectMask.alpha8Base64, subjectMask.width * subjectMask.height);
  if (!alpha) throw new Error('The retained framing mask is invalid.');
  return { size: subjectMask, alpha };
}
