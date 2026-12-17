/**
 * The recorder's backdrop (rec-bgplace): which part of a photo is "the background", found with the detector the
 * editor's own Select Background uses on a plain backdrop (`plainBackgroundCutout`, the studio-sweep and paper
 * cutout of `computeSubjectCutout`), so a light-grey, beige or coloured studio backdrop is the background to a
 * recorded step, to Try on and to the per-photo run alike, not only a near-white one.
 *
 * The near-white path (`recordedRoleAtlasFromPixelsV1`, `analyseLightBackground`) runs first and, when it finds a
 * backdrop, its atlas is returned as is, so those photos bind byte-identically. Only a photo it finds no backdrop on
 * asks the plain-background cutout; that module is loaded on use. A photo neither finds keeps the whole frame only.
 */

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  recordedDominantSubjectV1,
  recordedRoleAtlasFromMasksV1,
  recordedRoleAtlasFromPixelsV1,
  type RecordedRoleSampleV1,
} from './recordedRoleAtlas';

/**
 * The not-backdrop mask of a plain-backdrop photo by the editor's Select Background detector; null when it finds no
 * plain backdrop, or when nothing (or everything) is left after it.
 */
export async function recordedPlainBackdropSubjectV1(sample: RecordedRoleSampleV1): Promise<Uint8Array | null> {
  const { width, height } = sample;
  if (!(width > 0) || !(height > 0) || sample.data.length !== width * height * 4) return null;
  const { plainBackgroundCutout } = await import('@/lib/marketplace/plainBackgroundCutout');
  const alpha = plainBackgroundCutout({ width, height, data: sample.data });
  if (!alpha || alpha.length !== width * height) return null;
  let covered = 0;
  for (const value of alpha) if (value >= 128) covered += 1;
  return covered > 0 && covered < alpha.length ? alpha : null;
}

/**
 * The role atlas of one photo: the light-backdrop atlas when it has a background (unchanged), else the whole frame,
 * the product and the background by the editor's plain-background detector, else the whole frame only.
 */
export async function recordedRoleAtlasV1(sample: RecordedRoleSampleV1): Promise<PartAtlas> {
  const light = recordedRoleAtlasFromPixelsV1(sample);
  if (light.listParts().includes('backdrop')) return light;
  const notBackdrop = await recordedPlainBackdropSubjectV1(sample);
  if (!notBackdrop) return light;
  const { width, height } = sample;
  return recordedRoleAtlasFromMasksV1(width, height, [
    { id: 'whole-photo', alpha: new Uint8Array(width * height).fill(255), reliable: true },
    { id: 'subject', alpha: recordedDominantSubjectV1(notBackdrop, width, height), reliable: true },
    // As the light path: the backdrop is the detector's own complement; a crumb is neither product nor backdrop.
    { id: 'backdrop', alpha: notBackdrop.map((value) => 255 - value), reliable: true },
  ]);
}
