import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import type { Rect, RgbaImage, Size } from '@/lib/marketplace/types';
import { type ApprovedCropAnchor, type GeneralImageFrameOperation, type GeneralImageFrameTransform, type GeneralImageRetainedFrame, parseGeneralImageFrameTransform } from './framing';
import { decodeGeneralImageBytes } from './pixels';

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

/** Keeps the approved focal point and scale relative to the long edge of each export. */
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
  const ratio = Math.max(output.width, output.height) / Math.max(reference.width, reference.height);
  const sourceX = anchor.sourceX * source.width, sourceY = anchor.sourceY * source.height;
  const outputX = anchor.outputX * output.width, outputY = anchor.outputY * output.height;
  const left = (subject.x - sourceX) * ratio, right = (subject.x + subject.width - sourceX) * ratio;
  const top = (subject.y - sourceY) * ratio, bottom = (subject.y + subject.height - sourceY) * ratio;
  const marginX = Math.max(1, margin * output.width), marginY = Math.max(1, margin * output.height);
  let interval = { min: 0, max: Number.MAX_VALUE };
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
export function renderGeneralImageFrame(source: RgbaImage, output: Size, transform: GeneralImageFrameTransform, matte: { size: Size; alpha: Uint8Array } | null, strip = { y: 0, height: output.height }, padding?: readonly [number, number, number]): Uint8Array {
  const result = new Uint8Array(output.width * strip.height * 4);
  const { a, b, c, d, x, y } = inverse(transform, source, output);
  const taps = Math.max(1, Math.min(4, Math.ceil(Math.max(Math.hypot(a, c), Math.hypot(b, d)) - 1e-9)));
  const matteScaleX = matte ? matte.size.width / source.width : 0;
  const matteScaleY = matte ? matte.size.height / source.height : 0;
  const totals = new Float64Array(4);
  for (let row = strip.y; row < strip.y + strip.height; row++) {
    for (let col = 0; col < output.width; col++) {
      totals.fill(0);
      for (let ty = 0; ty < taps; ty++) {
        for (let tx = 0; tx < taps; tx++) {
          const dx = col + (tx + 0.5) / taps - output.width / 2;
          const dy = row + (ty + 0.5) / taps - output.height / 2;
          const u = x + a * dx + b * dy, v = y + c * dx + d * dy;
          if (u < 0 || v < 0 || u >= source.width || v >= source.height) continue;
          const px = Math.max(0, Math.min(source.width - 1, u - 0.5));
          const py = Math.max(0, Math.min(source.height - 1, v - 0.5));
          const left = Math.floor(px), top = Math.floor(py);
          for (let j = 0; j < 2; j++) {
            const sy = Math.min(source.height - 1, top + j);
            const wy = j === 0 ? 1 - (py - top) : py - top;
            for (let i = 0; i < 2; i++) {
              const sx = Math.min(source.width - 1, left + i);
              const weight = wy * (i === 0 ? 1 - (px - left) : px - left);
              if (weight === 0) continue;
              const p = (sy * source.width + sx) * 4;
              const cover = matte ? matte.alpha[Math.floor((sy + 0.5) * matteScaleY) * matte.size.width + Math.floor((sx + 0.5) * matteScaleX)]! / 255 : 1;
              const alpha = weight * cover * source.data[p + 3]! / 255;
              totals[0]! += alpha * SRGB8_TO_LINEAR[source.data[p]!]!;
              totals[1]! += alpha * SRGB8_TO_LINEAR[source.data[p + 1]!]!;
              totals[2]! += alpha * SRGB8_TO_LINEAR[source.data[p + 2]!]!;
              totals[3]! += alpha;
            }
          }
        }
      }
      const dst = ((row - strip.y) * output.width + col) * 4;
      const alpha = totals[3]! / (taps * taps);
      for (let channel = 0; channel < 3; channel++) {
        const linear = totals[channel]! / (taps * taps);
        result[dst + channel] = encodeLinear(padding ? linear + SRGB8_TO_LINEAR[padding[channel]!]! * (1 - alpha) : matte ? linear + 1 - alpha : alpha > 0 ? linear / alpha : 0);
      }
      result[dst + 3] = matte || padding ? 255 : Math.round(alpha * 255);
    }
  }
  return result;
}

export function warpGeneralImageFrameMaskOnto(
  mask: Uint8Array, transform: GeneralImageFrameTransform, source: Size, output: Size, inward = false,
): Uint8Array {
  if (mask.length !== source.width * source.height) throw new Error('The mask does not match the frame source.');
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

export function retainedExpansionTransform(frame: GeneralImageRetainedFrame, source: Size, output: Size): GeneralImageFrameTransform {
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
export function unwarpGeneralImageFrameMask(mask: Uint8Array, transform: GeneralImageFrameTransform): Uint8Array {
  const { source, output, centerX, centerY, scale, rotation } = transform;
  const { cos, sin } = rotationComponents(rotation);
  const result = new Uint8Array(source.width * source.height);
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const dx = (x + 0.5 - centerX) * scale;
      const dy = (y + 0.5 - centerY) * scale;
      const u = Math.floor(cos * dx - sin * dy + output.width / 2);
      const v = Math.floor(sin * dx + cos * dy + output.height / 2);
      if (u >= 0 && u < output.width && v >= 0 && v < output.height) {
        result[y * source.width + x] = mask[v * output.width + u]!;
      }
    }
  }
  return result;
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
