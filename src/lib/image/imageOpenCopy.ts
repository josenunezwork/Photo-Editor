import { dimensionText } from '@/lib/shell/copyFormat';

export function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Editing a smaller copy of “${name}” at ${dimensionText(width, height)} so it fits on this device. The ${dimensionText(originalWidth, originalHeight)} original is unchanged.`;
}

/** One sentence each for what the editor could not keep from an image it opened. */
export const imageImportNoteCopy = {
  firstPageOnly: (name: string, pages: number): string => {
    const others = pages - 1;
    return `Only the first page of “${name}” was opened; its other ${others === 1 ? 'page was' : `${others.toString()} pages were`} left out.`;
  },
  cmykApproximated: 'This CMYK image has no color profile, so its colors were converted to RGB approximately.',
  keptAt16Bit: 'Opened in 16 bits per channel, which a .gimpshop file keeps up to 512 MB. Merging, Ask, some filters and projects use 8 bits.',
  reducedTo8Bit: (bits: number, float: boolean): string => `This ${bits.toString()}-bit${float ? ' HDR' : ''} image was reduced to 8 bits per channel for editing.`,
};
