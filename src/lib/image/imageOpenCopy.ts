import { dimensionText } from '@/lib/shell/copyFormat';

import { imageSubject, quotedFileName } from './imageSubject';

export function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Editing a smaller copy of ${quotedFileName(name)} at ${dimensionText(width, height)} so it fits on this device. The ${dimensionText(originalWidth, originalHeight)} original is unchanged.`;
}

/** One sentence each for what the editor could not keep from an image it opened. */
export const imageImportNoteCopy = {
  firstPageOnly: (name: string, pages: number): string => {
    const others = pages - 1;
    return `Only the first page of ${quotedFileName(name)} was opened; its other ${others === 1 ? 'page was' : `${others.toString()} pages were`} left out.`;
  },
  firstFrameOnly: (name: string): string => `${imageSubject(name)} is animated. Only its first frame was opened.`,
  withoutLayers: (name: string): string => `The Photoshop layers in ${quotedFileName(name)} could not be read. Only its finished picture was opened.`,
  rawDeveloped: 'This camera RAW was developed to 8 bits per channel with the camera’s own white balance.',
  cmykApproximated: 'This CMYK image has no color profile, so its colors were converted to RGB approximately.',
  hdrLeftOut: 'This photo is HDR. It opens, and exports, in normal brightness.',
  keptAt16Bit: 'Opened in 16 bits per channel, which a .gates file keeps up to 512 MB. Merging, Ask, some filters and projects use 8 bits.',
  reducedTo8Bit: (bits: number, float: boolean): string => `This ${bits.toString()}-bit${float ? ' HDR' : ''} image was reduced to 8 bits per channel for editing.`,
};

/** Why one image did not open and what to do, short enough for one line of a notice. */
export const imageOpenProblemCopy = {
  empty: (name: string): string => `${imageSubject(name)} is empty (0 bytes). Copy or download it again.`,
  tooLarge: (name: string, size: { readonly width: number; readonly height: number } | null): string =>
    `${imageSubject(name)} is ${size ? `${dimensionText(size.width, size.height)}, ` : ''}too large for this browser. Save a smaller copy and open that.`,
  tooManyPasses: (name: string): string => `${imageSubject(name)} is saved in far more passes than a photo needs. Save it again as a JPEG or PNG.`,
  bigTiff: (name: string): string => `${imageSubject(name)} is a BigTIFF. Save it as a standard TIFF, PNG or JPEG and open that.`,
  webPage: (name: string): string => `${imageSubject(name)} is a web page, not an image. Download the image again.`,
  video: (name: string): string => `${imageSubject(name)} is a video, not an image. Save a frame of it as JPEG or PNG.`,
  noImage: (name: string): string => `${imageSubject(name)} holds no image this app can read. Open the original photo instead.`,
  damaged: (name: string): string => `${imageSubject(name)} is damaged. Copy or download it again.`,
};
