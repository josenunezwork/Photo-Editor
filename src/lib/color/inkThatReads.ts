import { colorContrastRatio } from './colorContrast';

/** White or near black, whichever reads on `ground`. */
export const inkThatReadsOn = (ground: string): string => (colorContrastRatio(ground, '#ffffff') >= 3.6 ? '#ffffff' : '#161616');
