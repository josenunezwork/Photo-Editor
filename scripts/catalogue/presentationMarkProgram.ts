import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { PartAtlas, PartRef, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { markPlacement, type MarkResult } from '../studioAssets/pixels/mark';
import { AssetHold, markOptions, raster, VISIBILITY_RULE, type MarkOptions } from '../studioAssets/pixels/contract';
import { relativeMarkVariant, type PresentationFrameContinuation } from './presentationFrameProgram';

export async function renderPresentationMark(
  image: Raster,
  mark: Raster,
  options: MarkOptions,
  assetSha256: string,
  continuation: PresentationFrameContinuation,
  outputName: string,
): Promise<MarkResult> {
  markOptions(options);
  const binding = continuation.mark;
  const layer = continuation.program.post[0];
  const output = binding?.outputs.find(size => size.name === outputName);
  const relative = relativeMarkVariant(binding, outputName);
  if (!binding || binding.sha256 !== assetSha256 || binding.options.anchor !== options.anchor
    || (binding.relative ? relative?.insetPx !== options.inset
      || binding.artwork.width !== mark.width || binding.artwork.height !== mark.height : binding.options.inset !== options.inset)
    || binding.options.opacity !== options.opacity
    || !output || output.width !== image.width || output.height !== image.height
    || continuation.program.post.length !== 1 || layer?.kind !== 'patch' || !('asset' in layer.source)
    || layer.source.asset !== `mark:${assetSha256}` || layer.source.fit !== 'native' || layer.source.opacity !== options.opacity) {
    throw new Error('Presentation mark does not match its planned binding.');
  }
  raster(image);
  raster(mark);
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i] !== 255) throw new AssetHold('nonopaque-photo');
  }
  const relativePlacement = relative?.placement;
  if (relative && !relativePlacement) throw new AssetHold('placement-out-of-bounds');
  const ink = relativePlacement && (mark.width !== relativePlacement.width || mark.height !== relativePlacement.height)
    ? resampleRgbaCatmullRom(mark, relativePlacement.width, relativePlacement.height) : mark;
  let coveredPixels = 0;
  for (let i = 3; i < ink.data.length; i += 4) if (ink.data[i] !== 0) coveredPixels++;
  if (coveredPixels === 0) throw new AssetHold('empty-mark');
  const placement = relativePlacement ?? markPlacement(image, mark, options);
  const size = { width: image.width, height: image.height };
  const mask = new Uint8Array(size.width * size.height);
  for (let y = placement.y; y < placement.y + placement.height; y++) {
    mask.fill(255, y * size.width + placement.x, y * size.width + placement.x + placement.width);
  }
  const atlas: PartAtlas = {
    workingSize: size,
    nativeSize: size,
    listParts: () => ['brand-mark-slot'],
    listPicks: () => [],
    isReliable: () => true,
    getMask(ref: PartRef, _grid, roi?: PixelRect) {
      if (!('part' in ref) || ref.part !== 'brand-mark-slot') return null;
      if (!roi) return mask;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * size.width + roi.x;
        crop.set(mask.subarray(start, start + roi.width), y * roi.width);
      }
      return crop;
    },
  };
  const result = await executeLayerProgram({
    program: { ...continuation.program, pre: continuation.program.post, reframe: null, post: [] },
    atlas,
    cache: createLayerRenderCache(),
    target: 'native-keep',
    workingSource: image,
    resolveMatte,
    runSource: (source, crop, alpha, ring) => runSourceWithContext(source, crop, alpha, ring, {
      resolveAsset: id => id === `mark:${assetSha256}` ? ink : null,
    }),
  });
  let changedPixels = 0;
  let visibleChangedPixels = 0;
  for (let y = 0; y < ink.height; y++) {
    for (let x = 0; x < ink.width; x++) {
      const offset = ((placement.y + y) * image.width + placement.x + x) * 4;
      let delta = 0;
      for (let channel = 0; channel < 3; channel++) {
        delta = Math.max(delta, Math.abs(result.raster.data[offset + channel]! - image.data[offset + channel]!));
      }
      if (delta > 0) changedPixels++;
      if (delta >= VISIBILITY_RULE.channelDelta) visibleChangedPixels++;
    }
  }
  if (changedPixels === 0) throw new AssetHold('no-realized-change');
  if (visibleChangedPixels < Math.max(1, Math.ceil(coveredPixels * VISIBILITY_RULE.coverageFraction))) {
    throw new AssetHold('insufficient-visible-change');
  }
  return { image: result.raster, placement, visibleChangedPixels };
}
