import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import { planGeneralImageFrame, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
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
          for (let channel = 0; channel < 3; channel++) {
            const foreground = srgbToLinearChannel(asset.data[sourceOffset + channel]! / 255);
            const background = srgbToLinearChannel(out[targetOffset + channel]! / 255);
            out[targetOffset + channel] = Math.round(255 * linearToSrgbChannel(foreground * weight + background * (1 - weight)));
          }
        }
      }
      return { ...rgbCrop, data: out };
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
