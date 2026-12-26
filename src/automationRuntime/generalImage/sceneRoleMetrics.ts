import type { PartAtlas, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import { partToSymbolicRole, srgbLumaToLinear } from '@/lib/automation/generalImage/roleProgram';
import type { RoleName } from '@/lib/automation/generalImage/roleProgramTypes';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModel';

function measureMaskMeanLinearLuminance(
  raster: Readonly<{ width: number; height: number; data: Uint8Array }>,
  mask: Uint8Array | null,
): number | null {
  const total = raster.width * raster.height;
  if (mask && mask.length !== total) return null;
  const stride = Math.max(1, Math.floor(Math.sqrt(total / 16_384)));
  let sum = 0;
  let count = 0;
  for (let y = 0; y < raster.height; y += stride) {
    for (let x = 0; x < raster.width; x += stride) {
      const idx = y * raster.width + x;
      if (mask && (mask[idx] ?? 0) < 128) continue;
      const o = idx * 4;
      if ((raster.data[o + 3] ?? 0) < 128) continue;
      const luma = 0.2126 * raster.data[o]! + 0.7152 * raster.data[o + 1]! + 0.0722 * raster.data[o + 2]!;
      sum += srgbLumaToLinear(luma);
      count += 1;
    }
  }
  return count > 0 ? Math.max(0.005, Math.min(1, sum / count)) : null;
}

/** How light each named part of the photo is, and the color of its backdrop, for the programs that aim at them. */
export function measureSceneRoleMetrics(
  sceneModel: SceneModel | null,
  raster: Readonly<{ width: number; height: number; data: Uint8Array }>,
  atlas: PartAtlas,
): Readonly<{ partLuminanceByRole: Readonly<Partial<Record<RoleName, number>>>; backdropRgb: Rgb | null }> {
  const luma: Partial<Record<RoleName, number>> = {};
  let backdropRgb: Rgb | null = null;
  if (sceneModel) {
    if (sceneModel.geometry.backdropRgb) {
      backdropRgb = Object.freeze([
        sceneModel.geometry.backdropRgb[0],
        sceneModel.geometry.backdropRgb[1],
        sceneModel.geometry.backdropRgb[2],
      ] as const);
    }
    for (const part of sceneModel.listParts()) {
      const role = partToSymbolicRole(part.name, part.kind);
      if (role && luma[role] === undefined && Number.isFinite(part.surface.meanLuma)) {
        luma[role] = Math.max(0.005, srgbLumaToLinear(part.surface.meanLuma));
      }
    }
  }
  for (const partId of atlas.listParts()) {
    const role = partToSymbolicRole(partId);
    if (!role || luma[role] !== undefined) continue;
    const mask = atlas.getMask({ part: partId }, 'working');
    const measured = measureMaskMeanLinearLuminance(raster, mask);
    if (measured !== null) luma[role] = measured;
  }
  if (luma['full-frame'] === undefined) {
    const whole = measureMaskMeanLinearLuminance(raster, null);
    if (whole !== null) luma['full-frame'] = whole;
  }
  return Object.freeze({ partLuminanceByRole: Object.freeze(luma), backdropRgb });
}
