import { arrowText, countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { Box } from './pixels/index';
import type { Report, Row } from './produce';
import type { Job } from './contract';

export const boxText = (box: Box): string => `x ${box.x}, y ${box.y}; ${dimensionText(box.width, box.height)}`;
export const dimensionsText = (source: { width: number; height: number }, output: { width: number; height: number }): string =>
  arrowText(`Source ${dimensionText(source.width, source.height)}`, `output ${dimensionText(output.width, output.height)}`) + '.';
export const placementText = (mode: string, placement: Box, source: Box | null): string => mode === 'trim'
  ? `Retained source crop: ${boxText(source!)}. Output placement: ${boxText(placement)}.` : `Native logo placement: ${boxText(placement)}.`;
export const alphaText = (alpha: NonNullable<Row['alpha']>): string =>
  `${countNoun(alpha.nonzeroAlphaPixels, 'nonzero-alpha pixel')}; ${countNoun(alpha.partialAlphaPixels, 'partial-alpha pixel')}.`;
export const inspectionText = (box: Box, placement: Box, count: number): string =>
  `Inspection crop in original coordinates: ${boxText(box)}. Logo: ${boxText(placement)}. ${countNoun(count, 'visible changed pixel')}.`;
export const discardedText = (row: Row): string =>
  `Discarded ${countNoun(row.discardedTransparentPixels, 'exterior transparent pixel')}; ${countNoun(row.discardedHiddenRgbPixels, 'pixel')} with hidden RGB. Retained rectangle RGBA is byte-exact; new padding is transparent zero.`;
export const summaryText = (report: Report): string => `${report.status.toUpperCase()} · ${report.delivered} delivered · ${report.held} held · ${report.skipped} skipped`;
export const assumptionText = (assumed: boolean): string => `Explicit sRGB assumption: ${assumed ? 'yes' : 'no'}.`;
export const operationText = (job: Job, logoName?: string): string => job.mode === 'trim'
  ? `Trim with ${job.padding} px padding${job.canvas ? ` on a ${dimensionText(job.canvas.width, job.canvas.height)} artboard` : ''}.`
  : `Place “${logoName}” at ${job.anchor.replace('-', ' ')} with ${job.inset} px inset and ${job.opacity}% opacity, at native scale.`;
export const logoText = (logo: NonNullable<Report['logo']>): string =>
  `Supplied logo: ${dimensionText(logo.width, logo.height)}; ${countNoun(logo.nonzeroAlphaPixels, 'visible-alpha pixel')}; SHA-256 ${logo.sha256}.`;

export const COPY = {
  title: 'Studio Asset Proof',
  intro: 'Local production review for GIMPshop Web. Only the deliverables folder contains production images. Review every image before release.',
  method: 'Native pixels are never resized. Overviews are sampled for navigation only; gold outlines locate the source crop or logo placement. Coordinates use the top-left origin and half-open pixel rectangles. Transparent areas use a dark checkerboard.',
  colour: 'Colour is treated as sRGB. The receipt records explicit sRGB tags or the operator’s sRGB assumption; unsupported profiles and orientation metadata are held.',
  visibility: 'The mark visibility count measures RGB changes of at least 8 byte levels. It does not establish legibility, taste, subject clearance or client approval.',
  incomplete: 'A delivery is complete only when COMPLETE.json exists and current verification succeeds. A partial delivery omits every held image.',
  before: 'Before', after: 'After', native: 'Open Native Output', crops: 'Inspect Native Mark Area',
  magnify: 'Inspect Mark Area at 2×', receipt: 'Production Receipt',
  nativeArtwork: 'Inspect Native Artwork on Checkerboard',
  sourceHash: 'Source SHA-256',
  usage: `npm run studio:assets -- trim --input FOLDER --padding 12 [--canvas 256x256] --out NEW [--assume-srgb] [--allow-held]
npm run studio:assets -- mark --input FOLDER --logo PATH.png --anchor bottom-right --inset 12 --opacity 75 --out NEW [--assume-srgb] [--allow-held]
npm run studio:assets -- verify --out NEW
npm run studio:assets -- --verify --out NEW`,
} as const;
