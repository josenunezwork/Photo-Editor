import { dimensionText } from '@/lib/shell/copyFormat';

import { imageSubject } from './imageSubject';

export function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Editing a smaller copy of “${name}” at ${dimensionText(width, height)} so it fits on this device. The ${dimensionText(originalWidth, originalHeight)} original is unchanged.`;
}

/** One sentence each for what the editor could not keep from an image it opened. */
export const imageImportNoteCopy = {
  firstPageOnly: (name: string, pages: number): string => {
    const others = pages - 1;
    return `Only the first page of “${name}” was opened; its other ${others === 1 ? 'page was' : `${others.toString()} pages were`} left out.`;
  },
  firstFrameOnly: (name: string): string => `${imageSubject(name)} is animated. Only its first frame was opened.`,
  withoutLayers: (name: string): string => `The Photoshop layers in “${name}” could not be read. Only its finished picture was opened.`,
  rawDeveloped: 'This camera RAW was developed to 8 bits per channel with the camera’s own white balance.',
  cmykApproximated: 'This CMYK image has no color profile, so its colors were converted to RGB approximately.',
  gainMapLeftOut: 'This photo has an HDR gain map. Only its standard-range picture was opened.',
  keptAt16Bit: 'Opened in 16 bits per channel, which a .gimpshop file keeps up to 512 MB. Merging, Ask, some filters and projects use 8 bits.',
  reducedTo8Bit: (bits: number, float: boolean): string => `This ${bits.toString()}-bit${float ? ' HDR' : ''} image was reduced to 8 bits per channel for editing.`,
};

/** Why one image did not open: what is wrong with it, that it is unchanged, and one thing to do. */
export const imageOpenProblemCopy = {
  empty: (name: string): string => `${imageSubject(name)} is empty (0 bytes), so there is nothing to open. Copy or download it again, then open that copy.`,
  tooLarge: (name: string, size: { readonly width: number; readonly height: number } | null): string =>
    `${imageSubject(name)} is ${size ? `${dimensionText(size.width, size.height)}, which is ` : ''}too large for this browser to open. The file is unchanged. Save a smaller copy, then open that.`,
  tooManyPasses: (name: string): string => `${imageSubject(name)} asks to be drawn in far more passes than a photo needs, which could freeze the editor. The file is unchanged. Export it again as JPEG or PNG, then open that copy.`,
  bigTiff: (name: string): string => `${imageSubject(name)} is a BigTIFF, which the editor can’t read. The file is unchanged. Save it as a standard TIFF, PNG or JPEG, then open that copy.`,
  webPage: (name: string): string => `${imageSubject(name)} is a web page saved under an image name. The file is unchanged. Download the image again, then open it.`,
  video: (name: string): string => `${imageSubject(name)} is a video, not an image. The file is unchanged. Save a frame as JPEG or PNG, then open that.`,
  noImage: (name: string): string => `${imageSubject(name)} holds nothing the editor recognizes as an image, whatever its name says. The file is unchanged. Find the original image, then open that.`,
  damaged: (name: string): string => `${imageSubject(name)} is damaged or only partly downloaded, so it could not be opened. The file is unchanged. Copy or download it again, then open that copy.`,
};
