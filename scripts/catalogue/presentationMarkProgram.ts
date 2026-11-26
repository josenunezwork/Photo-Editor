import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { PartAtlas, PartRef, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { markPlacement, type MarkResult } from '../studioAssets/pixels/mark';
import { AssetHold, markOptions, raster, VISIBILITY_RULE, type MarkOptions } from '../studioAssets/pixels/contract';

export async function renderPresentationMark(
  image: Raster,
  mark: Raster,
  options: MarkOptions,
  sourceSha256: string,
): Promise<MarkResult> {
  markOptions(options);
  raster(image);
  raster(mark);
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i] !== 255) throw new AssetHold('nonopaque-photo');
  }
  let coveredPixels = 0;
  for (let i = 3; i < mark.data.length; i += 4) if (mark.data[i] !== 0) coveredPixels++;
  if (coveredPixels === 0) throw new AssetHold('empty-mark');
  const placement = markPlacement(image, mark, options);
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
  const template: RoleProgram = {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: 'presentation-mark',
    name: 'Presentation mark',
    description: 'Place the supplied mark at its native size.',
    execution: 'device-local',
    parameters: [],
    pre: [{
      id: 'mark', kind: 'patch', intent: 'Place the supplied mark.',
      where: { role: 'brand-mark-slot' },
      source: { asset: 'presentation-mark', fit: 'native', opacity: options.opacity },
      detail: 'none',
    }],
    reframe: null,
    post: [],
    policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
  };
  const compiled = compileRoleProgramToLayerProgram(template, { sourceSha256, atlas, tier: 'browser-only' });
  if (compiled.missingRequiredRoles.length) throw new Error('Presentation mark placement could not be bound.');
  const result = await executeLayerProgram({
    program: compiled.program,
    atlas,
    cache: createLayerRenderCache(),
    target: 'native-keep',
    workingSource: image,
    resolveMatte,
    runSource: (source, crop, alpha, ring) => runSourceWithContext(source, crop, alpha, ring, {
      resolveAsset: id => id === 'presentation-mark' ? mark : null,
    }),
  });
  let changedPixels = 0;
  let visibleChangedPixels = 0;
  for (let y = 0; y < mark.height; y++) {
    for (let x = 0; x < mark.width; x++) {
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
