import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, imageServiceSupportsApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { OnePictureLaunch } from './onePictureLaunch';

/**
 * The attachments a Start sends as approved references. Start builds its input from this and the paid line beside
 * Start reads it too, so the line counts the graphic print's retry exactly when the turn can make it.
 */
export function approvedReferencesForStart(assets: readonly GeneralImageAsset[], approvedIds: ReadonlySet<string>, allowImageServices: boolean,
  imageService: Parameters<typeof imageServiceSupportsApprovedReferences>[0]) {
  return allowImageServices && imageServiceSupportsApprovedReferences(imageService)
    ? assets
        .filter(asset => asset.role === 'reference' && approvedIds.has(asset.id))
        .map(asset => Object.freeze({
          assetId: asset.id,
          purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
          disclosed: true as const,
        }))
    : [];
}

/** The captured selection and an imported mask independently narrow one task edit area. */
export function taskAssetsForCapture(assets: readonly GeneralImageAsset[], capture: GeneralImageCapture): readonly GeneralImageAsset[] | null {
  const source = assets.find(asset => asset.role === 'source');
  const imported = assets.find(asset => asset.role === 'mask');
  const selection = capture.selectionMask;
  if (!source) return null;
  const importedPixels = imported ? decodeGeneralImagePixels(imported) : null;
  if (imported && (imported.width !== source.width || imported.height !== source.height || !importedPixels)) return null;
  let mask = imported;
  if (selection) {
    if (selection.role !== 'mask' || selection.width !== source.width || selection.height !== source.height) return null;
    const selectedPixels = decodeGeneralImagePixels(selection);
    if (!selectedPixels) return null;
    if (imported) {
      if (!importedPixels || importedPixels.length !== selectedPixels.length) return null;
      for (let offset = 3; offset < selectedPixels.length; offset += 4) {
        selectedPixels[offset] = Math.round(selectedPixels[offset]! * importedPixels[offset]! / 255);
      }
      const combined = encodeGeneralImagePixels(source.width, source.height, selectedPixels);
      if (!combined) return null;
      mask = { ...imported, ...combined };
    } else mask = selection;
  }
  return [source, ...(mask ? [mask] : []), ...assets.filter(asset => asset.role === 'reference')];
}

/** Pixels of the attached images, which share the request's limit with the photo. */
export const attachedPixels = (assets: readonly GeneralImageAsset[]): number => assets.reduce((sum, asset) => asset.role === 'reference' ? sum + asset.width * asset.height : sum, 0);

/** The last arguments of `captureCurrentPhoto`: only what differs from a plain capture is named. */
export const captureRoom = (allowImageServices: boolean, attached: number, onePicture: OnePictureLaunch | null = null): [undefined?, boolean?, number?, OnePictureLaunch?] =>
  onePicture ? [undefined, allowImageServices, attached, onePicture]
    : attached > 0 ? [undefined, allowImageServices, attached] : allowImageServices ? [undefined, true] : [];
