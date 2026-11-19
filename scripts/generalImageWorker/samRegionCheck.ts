/**
 * How far to trust a SAM 3.1 region, and the name cross-check that repairs a wrong box mask (`.codex/gia-sam-cross-check.md`).
 *
 * Measured on eleven photos (ADR 0098's set): three box prompts returned the backdrop or the shadow with the product. Asking
 * by name as well and comparing caught all three with no false alarm, and the name's answer repaired them. A wrong mask is
 * also scattered: boundary length per square root of area above 30 flagged the same three, against at most 18.7 on the
 * good photos.
 *
 * Every function here is pure and works on full-size alpha8 masks, foreground at alpha >= 128 (as `samMaskCleanup`).
 */

/** Boundary length per square root of area above this marks a region unreliable. */
export const SAM_REGION_UNRELIABLE_ROUGHNESS = 30;
/** A detection joins the name's union at this detector confidence (the native text cut-off). */
export const SAM_NAME_CHECK_MIN_SCORE = 0.5;
/** The name's union is clipped to the prompt box grown by this many pixels on every side. */
export const SAM_NAME_CHECK_BOX_MARGIN_PX = 3;
/** Below this IoU between the top box mask and the clipped union, the box mask is judged wrong and the union replaces it. */
export const SAM_NAME_CHECK_MIN_IOU = 0.85;

export type SamNormalizedBox = readonly [readonly [number, number], readonly [number, number]];

function checkSize(alpha: Uint8Array, width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) throw new RangeError('mask size does not match its dimensions');
}

/**
 * Boundary length per square root of foreground area. Boundary length counts every 4-neighbour pair of pixels inside the
 * image where one is foreground and the other is not; the image border itself is not boundary. This is the measurement's
 * definition (`roughness` in the Lane 6 scripts), so the threshold 30 means the same thing here. A disc scores about
 * 4.5, a square 4; isolated pixels push it up. An empty mask has no roughness: NaN.
 */
export function samMaskRoughness(alpha: Uint8Array, width: number, height: number): number {
  checkSize(alpha, width, height);
  let area = 0; let edges = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const inside = alpha[row + x]! >= 128;
      if (inside) area += 1;
      if (x + 1 < width && inside !== alpha[row + x + 1]! >= 128) edges += 1;
      if (y + 1 < height && inside !== alpha[row + width + x]! >= 128) edges += 1;
    }
  }
  return area === 0 ? Number.NaN : edges / Math.sqrt(area);
}

/**
 * True only for a measured roughness above the threshold; an empty mask is not called unreliable here (it is refused elsewhere).
 * For a multi-instance union (`unionInstances >= 2`), total perimeter / sqrt(area) scales with sqrt(N) across disjoint compact
 * instances, so reliability is evaluated from area-weighted per-component compactness and tiny-speck fraction instead.
 */
export function isUnreliableSamMask(alpha: Uint8Array, width: number, height: number, unionInstances = 1): boolean {
  const totalRoughness = samMaskRoughness(alpha, width, height);
  if (!(totalRoughness > SAM_REGION_UNRELIABLE_ROUGHNESS)) return false;
  if (!Number.isSafeInteger(unionInstances) || unionInstances < 2) return true;
  const count = width * height;
  const visited = new Uint8Array(count);
  const stack = new Int32Array(count);
  let totalArea = 0;
  let weightedRoughness = 0;
  let tinyPixels = 0;
  let componentCount = 0;
  for (let start = 0; start < count; start += 1) {
    if (visited[start] || alpha[start]! < 128) continue;
    componentCount += 1;
    let top = 0;
    visited[start] = 1;
    stack[top++] = start;
    let area = 0;
    let edges = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      area += 1;
      const x = idx % width;
      const y = (idx - x) / width;
      if (x > 0) {
        const left = idx - 1;
        if (alpha[left]! >= 128) {
          if (!visited[left]) { visited[left] = 1; stack[top++] = left; }
        } else edges += 1;
      }
      if (x + 1 < width) {
        const right = idx + 1;
        if (alpha[right]! >= 128) {
          if (!visited[right]) { visited[right] = 1; stack[top++] = right; }
        } else edges += 1;
      }
      if (y > 0) {
        const up = idx - width;
        if (alpha[up]! >= 128) {
          if (!visited[up]) { visited[up] = 1; stack[top++] = up; }
        } else edges += 1;
      }
      if (y + 1 < height) {
        const down = idx + width;
        if (alpha[down]! >= 128) {
          if (!visited[down]) { visited[down] = 1; stack[top++] = down; }
        } else edges += 1;
      }
    }
    totalArea += area;
    weightedRoughness += area * (edges / Math.sqrt(area));
    if (area < 16) tinyPixels += area;
  }
  if (totalArea === 0) return false;
  const meanComponentRoughness = weightedRoughness / totalArea;
  const speckDominated = componentCount > Math.max(unionInstances * 4, 32) && tinyPixels / totalArea > 0.05;
  return meanComponentRoughness > SAM_REGION_UNRELIABLE_ROUGHNESS || speckDominated;
}

/** Intersection over union of two masks' foregrounds; two empty masks agree (1). */
export function samMaskIou(left: Uint8Array, right: Uint8Array): number {
  if (left.length !== right.length) throw new RangeError('masks differ in size');
  let intersection = 0; let union = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]! >= 128; const b = right[index]! >= 128;
    if (a && b) intersection += 1;
    if (a || b) union += 1;
  }
  return union === 0 ? 1 : intersection / union;
}

/**
 * The pixel rectangle a normalized box covers, grown by `margin` and kept inside the image: columns `x0..x1-1`, rows
 * `y0..y1-1`. Corners truncate toward zero as the measurement did (`int(x * width)`).
 */
export function samBoxPixels(box: SamNormalizedBox, width: number, height: number, margin = SAM_NAME_CHECK_BOX_MARGIN_PX): Readonly<{ x0: number; y0: number; x1: number; y1: number }> {
  return {
    x0: Math.max(0, Math.floor(box[0][0] * width) - margin), y0: Math.max(0, Math.floor(box[0][1] * height) - margin),
    x1: Math.min(width, Math.floor(box[1][0] * width) + margin), y1: Math.min(height, Math.floor(box[1][1] * height) + margin),
  };
}

export interface SamDetection { readonly alpha: Uint8Array; readonly score: number }
export interface SamNameUnion {
  /** 0/255 union of every admitted detection, clipped to the grown box. */
  readonly alpha: Uint8Array;
  /** Detections that scored at least SAM_NAME_CHECK_MIN_SCORE and left foreground inside the box. */
  readonly instances: number;
  /** The lowest detector confidence among them: the union is only as sure as its weakest member. */
  readonly score: number;
}

/** The name's answer inside the box: null when no admitted detection leaves foreground there. */
export function samNameUnion(detections: readonly SamDetection[], width: number, height: number, box: SamNormalizedBox): SamNameUnion | null {
  const { x0, y0, x1, y1 } = samBoxPixels(box, width, height);
  const union = new Uint8Array(width * height);
  let instances = 0; let score = 1;
  for (const detection of detections) {
    checkSize(detection.alpha, width, height);
    if (!(detection.score >= SAM_NAME_CHECK_MIN_SCORE)) continue;
    let contributes = false;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const index = y * width + x;
      if (detection.alpha[index]! >= 128) { union[index] = 255; contributes = true; }
    }
    if (contributes) { instances += 1; score = Math.min(score, detection.score); }
  }
  return instances === 0 ? null : { alpha: union, instances, score };
}

/** The union of every detection with no clip: what "all of them" means for a text answer. Null when there is none. */
export function samDetectionUnion(detections: readonly SamDetection[], width: number, height: number): SamNameUnion | null {
  return samNameUnion(detections, width, height, [[0, 0], [1, 1]]);
}

export interface SamNameCheck {
  /** IoU between the top box mask and the clipped name union; null when the name found nothing in the box. */
  readonly iou: number | null;
  /** The union to return instead of the box mask, or null to keep the box mask. */
  readonly replacement: SamNameUnion | null;
}

/** Compares the top box mask with the name's union inside the box; replaces it only below SAM_NAME_CHECK_MIN_IOU. */
export function samNameCheck(boxTop: Uint8Array, detections: readonly SamDetection[], width: number, height: number, box: SamNormalizedBox): SamNameCheck {
  checkSize(boxTop, width, height);
  const union = samNameUnion(detections, width, height, box);
  if (!union) return { iou: null, replacement: null };
  const iou = samMaskIou(boxTop, union.alpha);
  return { iou, replacement: iou < SAM_NAME_CHECK_MIN_IOU ? union : null };
}
