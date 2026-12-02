import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import { planGeneralImageFrame, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  compositeBrandMarkChannel, fitBrandMarkToSlot, fitSurfaceArtwork, measureSurfacePanel, paintBrandMark,
} from '@/lib/automation/generalImage/logoPlacement';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { replaceCornerInCrop } from '@/lib/automation/generalImage/operationRaster';
import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

async function resolveAssetRgba(assetId: string, ctx: SourceExecutionContext): Promise<RgbaImage | null> {
  if (ctx.resolveAsset) {
    const resolved = await ctx.resolveAsset(assetId);
    if (resolved) return resolved;
  }
  if (assetId === 'replacement-logo' && ctx.sceneModel) {
    const logo = ctx.sceneModel.getReplacementLogo();
    if (logo) {
      const data = decodeGeneralImagePixels(logo);
      if (data) return { width: logo.width, height: logo.height, data };
    }
  }
  return null;
}

function resolvedCornerAsset(crop: RgbCrop, alpha: Uint8Array, ctx: SourceExecutionContext): RgbCrop | null {
  const scene = ctx.sceneModel;
  const photo = ctx.fullPhoto ?? scene?.source;
  if (!scene || !photo) return null;
  const { roi } = crop;
  const matches = [...scene.getCornerRepairs().values()].filter(({ mark }) => {
    if (!mark) return false;
    const { box, grid } = mark;
    const w = photo.width / grid.width, h = photo.height / grid.height;
    const overlapWidth = Math.min(roi.x + roi.width, (box.x + box.width) * w) - Math.max(roi.x, box.x * w);
    const overlapHeight = Math.min(roi.y + roi.height, (box.y + box.height) * h) - Math.max(roi.y, box.y * h);
    return overlapWidth > 0 && overlapHeight > 0 && overlapWidth * overlapHeight >= roi.width * roi.height * 0.25;
  });
  const repair = matches.length === 1 ? matches[0] : null;
  if (!repair?.mark) return null;
  const prepared = scene.getReplacementLogo();
  const data = prepared && decodeGeneralImagePixels(prepared);
  if (!prepared || !data) throw new SourceUnavailableError('asset', 'The replacement asset has no separable logo ink.');
  if (fitBrandMarkToSlot(prepared, repair.mark.corners).kind === 'aspect-mismatch') {
    throw new SourceUnavailableError('asset', BRAND_MARK_ASPECT_MISMATCH_COPY);
  }

  let measured = 0, nearBackdrop = 0;
  const { box, ink, grid } = repair.mark;
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    if (!ink[y * box.width + x]) continue;
    const sx = Math.floor((box.x + x + 0.5) * photo.width / grid.width);
    const sy = Math.floor((box.y + y + 0.5) * photo.height / grid.height);
    const offset = (sy * photo.width + sx) * 4;
    measured++;
    if (repair.background.every((channel, c) => Math.abs(photo.data[offset + c]! - channel) <= 8)) nearBackdrop++;
  }
  const replaced = replaceCornerInCrop(photo, crop, alpha, { ...prepared, data }, repair.mark, measured > 0 && nearBackdrop === measured);
  if (!replaced) throw new SourceUnavailableError('asset', 'The placement overlaps protected content.');
  return replaced;
}

export const assetSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:asset',
  canHandle(source: Source): boolean {
    return 'asset' in source;
  },
  async execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, ctx: SourceExecutionContext) {
    if (!('asset' in source)) throw new TypeError('assetSourcePlugin received a non-asset Source.');
    const asset = await resolveAssetRgba(source.asset, ctx);
    if (!asset) {
      throw new SourceUnavailableError('asset', `Asset "${source.asset}" could not be resolved.`);
    }
    const box = maskBoundingBox(alpha, rgbCrop.width, rgbCrop.height, 1);
    if (!box) return { ...rgbCrop, data: rgbCrop.data.slice() };

    if (source.fit === 'native') {
      if (box.width !== asset.width || box.height !== asset.height) {
        throw new SourceUnavailableError('asset', 'The native asset does not fit its bound placement.');
      }
      const out = rgbCrop.data.slice();
      for (let y = 0; y < asset.height; y++) {
        for (let x = 0; x < asset.width; x++) {
          const sourceOffset = (y * asset.width + x) * 4;
          const targetOffset = ((box.y + y) * rgbCrop.width + box.x + x) * 4;
          const weight = asset.data[sourceOffset + 3]! / 255 * source.opacity / 100;
          if (weight === 0) continue;
          if (ctx.strictAssetPlacement && alpha[targetOffset / 4] !== 255) {
            throw new SourceUnavailableError('asset', 'Protected pixels overlap the replacement mark.');
          }
          for (let channel = 0; channel < 3; channel++) {
            out[targetOffset + channel] = compositeBrandMarkChannel(out[targetOffset + channel]!, asset.data[sourceOffset + channel]!, weight);
          }
        }
      }
      return { ...rgbCrop, data: out };
    }

    if (ctx.sceneModel && (source.asset === 'logo' || source.asset === 'replacement-logo')) {
      const replacement = resolvedCornerAsset(rgbCrop, alpha, ctx);
      if (replacement) return replacement;
      if (source.asset === 'replacement-logo') throw new SourceUnavailableError('asset', 'The replacement mark has no grounded corner.');
    }

    if (source.fit === 'contain') {
      const panel = measureSurfacePanel(rgbCrop, alpha, box);
      if (panel) {
        // The rasterized panel edge can be half a pixel from the fitted line.
        const corners = fitSurfaceArtwork(asset, panel, 2);
        if (!corners) {
          throw new SourceUnavailableError('asset', 'The graphic does not fit on the measured surface.');
        }
        const finish = source.finish ?? 'print';
        const surface = paintBrandMark(rgbCrop, asset, { kind: 'surface-quad', corners }, {
          allowed: alpha, surface: { finish, panel: box },
        });
        if (!surface) throw new SourceUnavailableError('asset', 'The graphic overlaps protected pixels or has no visible ink.');
        return {
          ...rgbCrop,
          data: surface.data,
          surfaceAsset: {
            asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
            finish,
            insetPx: 2,
          },
        };
      }
    }

    // Match the clean backdrop inside the matte before placing the transparent asset in linear light.
    const base = fillMatchRing(rgbCrop, alpha, ring);
    const insetFrac = source.fit === 'corner-inset' ? 0.06 : 0;
    const padX = Math.floor(box.width * insetFrac);
    const padY = Math.floor(box.height * insetFrac);
    const availW = Math.max(1, box.width - padX * 2);
    const availH = Math.max(1, box.height - padY * 2);
    const scale = Math.min(availW / asset.width, availH / asset.height);
    const dstW = Math.max(1, Math.floor(asset.width * scale));
    const dstH = Math.max(1, Math.floor(asset.height * scale));
    const transform = planGeneralImageFrame(
      { width: asset.width, height: asset.height },
      { width: dstW, height: dstH },
      { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 },
      null,
    );
    if (!transform) return base;
    const rendered = renderGeneralImageFrame(asset, { width: dstW, height: dstH }, transform, null);
    const dstX = box.x + Math.floor((box.width - dstW) / 2);
    const dstY = box.y + Math.floor((box.height - dstH) / 2);
    const out = base.data.slice();

    for (let y = 0; y < dstH; y++) {
      const cy = dstY + y;
      if (cy < 0 || cy >= rgbCrop.height) continue;
      for (let x = 0; x < dstW; x++) {
        const cx = dstX + x;
        if (cx < 0 || cx >= rgbCrop.width) continue;
        if (alpha[cy * rgbCrop.width + cx]! === 0) continue;
        const srcOff = (y * dstW + x) * 4;
        const a = rendered[srcOff + 3]! / 255;
        if (a <= 0) continue;
        const dstOff = (cy * rgbCrop.width + cx) * 4;
        for (let ch = 0; ch < 3; ch++) {
          out[dstOff + ch] = encodeLinear(
            SRGB8_TO_LINEAR[rendered[srcOff + ch]!]! * a + SRGB8_TO_LINEAR[out[dstOff + ch]!]! * (1 - a),
          );
        }
        out[dstOff + 3] = 255;
      }
    }
    return { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: out };
  },
});
