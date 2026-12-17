import type { RgbaImage } from '@/lib/marketplace/types';
import { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID, type LayerProgramPointCandidate, type LayerProgramWirePart } from './layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from './operationRegistry';
import { renderGeneralImagePreviewFromBytes } from './pixels';
import type { ReviewGroundingTarget } from './layerProgramTypes';
import type { SceneModel, SceneSurfaceDescriptor } from './sceneModelTypes';
import type { GeneralImagePreview } from './types';

export { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID } from './layerProgramContract';

/** High-contrast RGB palette cycled across numbered scene picks (1-based). */
const PICK_PALETTE: readonly (readonly [number, number, number])[] = Object.freeze([
  Object.freeze([230, 57, 70] as const),
  Object.freeze([29, 132, 181] as const),
  Object.freeze([42, 157, 143] as const),
  Object.freeze([233, 140, 22] as const),
  Object.freeze([142, 68, 173] as const),
  Object.freeze([216, 27, 96] as const),
  Object.freeze([0, 137, 123] as const),
  Object.freeze([63, 81, 181] as const),
]);

/** Compact 5x7 bitmap font for ASCII digits '0'..'9' (each row is a 5-bit mask, MSB on left). */
const DIGIT_5X7: Readonly<Record<string, readonly number[]>> = Object.freeze({
  '0': Object.freeze([0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110]),
  '1': Object.freeze([0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110]),
  '2': Object.freeze([0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111]),
  '3': Object.freeze([0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110]),
  '4': Object.freeze([0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010]),
  '5': Object.freeze([0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110]),
  '6': Object.freeze([0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110]),
  '7': Object.freeze([0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000]),
  '8': Object.freeze([0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110]),
  '9': Object.freeze([0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110]),
});

export interface NumberedOverlayItem {
  readonly pick: number;
  readonly box: Readonly<{ left: number; top: number; right: number; bottom: number }>;
  /** Optional working-grid alpha8 mask for drawing true part contours instead of box rectangles only. */
  readonly mask?: Uint8Array | null;
  /** Optional semantic kind (e.g. `'backdrop'` skips full-border stroke clutter while keeping its pick badge). */
  readonly kind?: string;
}

function drawMaskContour(
  data: Uint8Array,
  width: number,
  height: number,
  mask: Uint8Array,
  colour: readonly [number, number, number],
): { readonly anchorX: number; readonly anchorY: number } | null {
  if (mask.length !== width * height) return null;
  let anchorX = -1;
  let anchorY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (mask[idx]! < 128) continue;
      if (anchorY < 0) {
        anchorX = x;
        anchorY = y;
      }
      const isEdge = x === 0 || y === 0 || x === width - 1 || y === height - 1
        || mask[idx - 1]! < 128 || mask[idx + 1]! < 128
        || mask[idx - width]! < 128 || mask[idx + width]! < 128;
      if (!isEdge) continue;
      // 1 px dark halo on exterior neighbor keeps coloured contour readable on bright or dark backdrops.
      if (x > 0 && mask[idx - 1]! < 128) setPixel(data, width, height, x - 1, y, 20, 20, 24, 210);
      if (x + 1 < width && mask[idx + 1]! < 128) setPixel(data, width, height, x + 1, y, 20, 20, 24, 210);
      if (y > 0 && mask[idx - width]! < 128) setPixel(data, width, height, x, y - 1, 20, 20, 24, 210);
      if (y + 1 < height && mask[idx + width]! < 128) setPixel(data, width, height, x, y + 1, 20, 20, 24, 210);
      setPixel(data, width, height, x, y, colour[0], colour[1], colour[2], 245);
    }
  }
  return anchorY >= 0 ? { anchorX, anchorY } : null;
}

function setPixel(
  data: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha = 255,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const off = (y * width + x) * 4;
  if (alpha >= 255) {
    data[off] = r;
    data[off + 1] = g;
    data[off + 2] = b;
    data[off + 3] = 255;
    return;
  }
  const t = alpha / 255;
  const inv = 1 - t;
  data[off] = Math.round(data[off]! * inv + r * t);
  data[off + 1] = Math.round(data[off + 1]! * inv + g * t);
  data[off + 2] = Math.round(data[off + 2]! * inv + b * t);
  data[off + 3] = 255;
}

function fillRect(
  data: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: readonly [number, number, number],
  alpha = 255,
): void {
  const left = Math.max(0, x0);
  const top = Math.max(0, y0);
  const right = Math.min(width - 1, x1);
  const bottom = Math.min(height - 1, y1);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      setPixel(data, width, height, x, y, rgb[0], rgb[1], rgb[2], alpha);
    }
  }
}

function strokeRect(
  data: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  rgb: readonly [number, number, number],
): void {
  const t = Math.max(1, thickness);
  // Top and bottom edges.
  fillRect(data, width, height, x0, y0, x1, Math.min(y1, y0 + t - 1), rgb);
  fillRect(data, width, height, x0, Math.max(y0, y1 - t + 1), x1, y1, rgb);
  // Left and right edges.
  fillRect(data, width, height, x0, y0, Math.min(x1, x0 + t - 1), y1, rgb);
  fillRect(data, width, height, Math.max(x0, x1 - t + 1), y0, x1, y1, rgb);
}

function drawDigits(
  data: Uint8Array,
  width: number,
  height: number,
  text: string,
  originX: number,
  originY: number,
  scale: number,
  rgb: readonly [number, number, number],
): void {
  const stepX = (5 + 1) * scale;
  for (let i = 0; i < text.length; i += 1) {
    const glyph = DIGIT_5X7[text[i]!];
    if (!glyph) continue;
    const gx = originX + i * stepX;
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row]!;
      for (let col = 0; col < 5; col += 1) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        fillRect(
          data,
          width,
          height,
          gx + col * scale,
          originY + row * scale,
          gx + (col + 1) * scale - 1,
          originY + (row + 1) * scale - 1,
          rgb,
        );
      }
    }
  }
}

/**
 * Renders numbered bounding boxes and pill badges onto a copy of `source` in pure RGBA.
 * Used on Plan and Point turns so the model sees numbered scene picks directly on the photo.
 */
export function renderNumberedPartsOverlayRaster(
  source: RgbaImage,
  items: readonly NumberedOverlayItem[],
): RgbaImage | null {
  if (items.length === 0 || source.width < 8 || source.height < 8) return null;
  const { width, height } = source;
  const out = new Uint8Array(source.data);
  const stroke = Math.max(1, Math.min(3, Math.round(Math.min(width, height) / 180)));
  const fontScale = Math.min(width, height) >= 320 ? 2 : 1;
  const placedPills: { x0: number; y0: number; x1: number; y1: number }[] = [];

  for (const item of items) {
    if (!Number.isSafeInteger(item.pick) || item.pick < 1) continue;
    const x0 = Math.max(0, Math.min(width - 1, Math.round((item.box.left / 10_000) * (width - 1))));
    const y0 = Math.max(0, Math.min(height - 1, Math.round((item.box.top / 10_000) * (height - 1))));
    const x1 = Math.max(x0, Math.min(width - 1, Math.round((item.box.right / 10_000) * (width - 1))));
    const y1 = Math.max(y0, Math.min(height - 1, Math.round((item.box.bottom / 10_000) * (height - 1))));
    const colour = PICK_PALETTE[(item.pick - 1) % PICK_PALETTE.length]!;
    const isFullFrameBackdrop = item.kind === 'backdrop'
      && item.box.left <= 50 && item.box.top <= 50 && item.box.right >= 9950 && item.box.bottom >= 9950;

    let badgeAnchorX = x0;
    let badgeAnchorY = y0;
    if (item.mask && item.mask.length === width * height && !isFullFrameBackdrop) {
      const contourAnchor = drawMaskContour(out, width, height, item.mask, colour);
      if (contourAnchor) {
        badgeAnchorX = contourAnchor.anchorX;
        badgeAnchorY = contourAnchor.anchorY;
      } else {
        strokeRect(out, width, height, x0 - 1, y0 - 1, x1 + 1, y1 + 1, 1, [20, 20, 24]);
        strokeRect(out, width, height, x0, y0, x1, y1, stroke, colour);
      }
    } else if (!isFullFrameBackdrop) {
      // Dark hairline halo around the box keeps coloured strokes legible on bright studio sweeps.
      strokeRect(out, width, height, x0 - 1, y0 - 1, x1 + 1, y1 + 1, 1, [20, 20, 24]);
      strokeRect(out, width, height, x0, y0, x1, y1, stroke, colour);
    }

    const label = String(item.pick);
    const padX = 2 * fontScale;
    const padY = 2 * fontScale;
    const glyphW = (label.length * 6 - 1) * fontScale;
    const glyphH = 7 * fontScale;
    const pillW = glyphW + padX * 2;
    const pillH = glyphH + padY * 2;
    let px0 = Math.max(0, Math.min(width - pillW, badgeAnchorX));
    let py0 = Math.max(0, Math.min(height - pillH, badgeAnchorY));
    // Nudge downward then rightward so overlapping part corners never stack numbered pills on top of each other.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const overlaps = placedPills.some(
        p => !(px0 + pillW - 1 < p.x0 || px0 > p.x1 || py0 + pillH - 1 < p.y0 || py0 > p.y1),
      );
      if (!overlaps) break;
      if (attempt < 4 && py0 + pillH + 2 <= height - pillH) {
        py0 = Math.min(height - pillH, py0 + pillH + 2);
      } else {
        px0 = Math.min(width - pillW, px0 + pillW + 2);
      }
    }
    const px1 = Math.min(width - 1, px0 + pillW - 1);
    const py1 = Math.min(height - 1, py0 + pillH - 1);
    placedPills.push({ x0: px0, y0: py0, x1: px1, y1: py1 });

    fillRect(out, width, height, px0, py0, px1, py1, colour, 235);
    strokeRect(out, width, height, px0, py0, px1, py1, 1, [20, 20, 24]);
    drawDigits(out, width, height, label, px0 + padX, py0 + padY, fontScale, [255, 255, 255]);
  }

  return Object.freeze({ width, height, data: out });
}

/**
 * Part kinds whose measured mean colour is not a tone target: small printed content (the mean mixes ink and ground) and
 * see-through parts (the mean is whatever lies behind). They carry no surface facts; nor does a transparent surface.
 */
const SURFACE_FACTLESS_KINDS: ReadonlySet<string> = new Set(['text', 'mark', 'label', 'logo', 'interior-hole', 'glass-pane']);

/**
 * Compact read-only facts the scene model measured on one part, for the planner's tone and exposure numbers: `luma`
 * (0..255 integer) and `rgb` (mean), plus `periodic` / `reflective` only when set, so plain parts pay nothing for them.
 */
export function wirePartSurfaceFacts(
  kind: string,
  surface: SceneSurfaceDescriptor,
): Pick<LayerProgramWirePart, 'luma' | 'rgb' | 'periodic' | 'reflective'> {
  if (SURFACE_FACTLESS_KINDS.has(kind) || surface.kind === 'transparent') return {};
  const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  return {
    luma: byte(surface.meanLuma),
    rgb: Object.freeze([byte(surface.dominantRgb[0]), byte(surface.dominantRgb[1]), byte(surface.dominantRgb[2])] as const),
    ...(surface.periodicity.isPeriodic ? { periodic: true as const } : {}),
    ...(surface.reflectivity.isReflective ? { reflective: true as const } : {}),
  };
}

/** Projects a `SceneModel`'s current numbered parts (Tier-0 + lazily grounded Tier-1) into wire parts. */
export function buildWirePartsFromSceneModel(sceneModel: SceneModel): readonly LayerProgramWirePart[] {
  return Object.freeze(
    sceneModel.listNumberedParts().map(({ pick, part }) =>
      Object.freeze({
        pick,
        id: part.name,
        kind: part.kind,
        label: part.label,
        box: Object.freeze({
          left: part.bounds.normalized.left,
          top: part.bounds.normalized.top,
          right: part.bounds.normalized.right,
          bottom: part.bounds.normalized.bottom,
        }),
        reliable: !part.unreliable,
        surfaceKind: part.surface.kind,
        ...wirePartSurfaceFacts(part.kind, part.surface),
      }),
    ),
  );
}

/** Builds the numbered-parts PNG preview attached to planning and grounding turns (with contours when SceneModel is supplied). */
export function renderNumberedPartsOverlayPreview(
  source: RgbaImage,
  parts: readonly (LayerProgramWirePart | LayerProgramPointCandidate)[],
  options?: { readonly sceneModel?: SceneModel | null },
): GeneralImagePreview | null {
  const sceneModel = options?.sceneModel ?? null;
  const numbered: NumberedOverlayItem[] = [];
  for (const part of parts) {
    if (typeof part.pick === 'number' && Number.isSafeInteger(part.pick) && part.pick >= 1) {
      const scenePart = sceneModel?.getPartByPick(part.pick) ?? null;
      const mask = scenePart && scenePart.mask.workingWidth === source.width && scenePart.mask.workingHeight === source.height
        ? scenePart.mask.resolveWorkingMask()
        : null;
      const kind = 'kind' in part ? part.kind : scenePart?.kind;
      numbered.push({ pick: part.pick, box: part.box, ...(mask ? { mask } : {}), ...(kind ? { kind } : {}) });
    }
  }
  if (numbered.length === 0) return null;
  // When only a full-frame fallback (`0..10000`) is present, skip adding a redundant second full-frame preview.
  if (
    numbered.length === 1
    && numbered[0]!.box.left === 0
    && numbered[0]!.box.top === 0
    && numbered[0]!.box.right === 10_000
    && numbered[0]!.box.bottom === 10_000
  ) {
    return null;
  }
  const raster = renderNumberedPartsOverlayRaster(source, numbered);
  if (!raster) return null;
  return renderGeneralImagePreviewFromBytes(
    raster.width,
    raster.height,
    raster.data,
    GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID,
    'source',
    GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
  );
}


/** Outlines the effective edit mattes on the same grids the critic uses to compare the draft. */
export function renderReviewGroundingOverlay(
  source: RgbaImage,
  targets: readonly ReviewGroundingTarget[],
  grid: ReviewGroundingTarget['grid'],
): { readonly preview: GeneralImagePreview; readonly labels: string } | null {
  const matching = targets.filter(target => target.grid === grid);
  const items = matching.map(({ matte: { alpha, roi } }, index) => {
    const mask = new Uint8Array(source.width * source.height);
    for (let y = 0; y < roi.height; y++) {
      mask.set(alpha.subarray(y * roi.width, (y + 1) * roi.width), (roi.y + y) * source.width + roi.x);
    }
    return {
      pick: index + 1,
      mask,
      box: {
        left: Math.round(roi.x / source.width * 10000),
        top: Math.round(roi.y / source.height * 10000),
        right: Math.round((roi.x + roi.width) / source.width * 10000),
        bottom: Math.round((roi.y + roi.height) / source.height * 10000),
      },
    };
  });
  const outlined = renderNumberedPartsOverlayRaster(source, items);
  if (!outlined) return null;
  const preview = renderGeneralImagePreviewFromBytes(outlined.width, outlined.height, outlined.data,
    `unconfirmed-${grid}-targets`, 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE);
  return { preview, labels: matching.map(({ layerId }, i) => `${i + 1} = ${layerId}`).join(', ') };
}
