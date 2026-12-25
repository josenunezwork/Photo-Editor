import { APP_NAME } from '@/lib/brand';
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
  : `${job.visibility ? 'Choose supplied dark/light artwork; place the qualifying original' : `Place “${logoName}”`} at ${job.anchor.replace('-', ' ')} with ${job.inset} px inset and ${job.opacity}% opacity, at native scale.`;
export const logoText = (logo: NonNullable<Report['logo']>): string =>
  `Supplied logo: ${dimensionText(logo.width, logo.height)}; ${countNoun(logo.nonzeroAlphaPixels, 'visible-alpha pixel')}; SHA-256 ${logo.sha256}.`;

export const COPY = {
  title: 'Studio Asset Proof',
  intro: `Local production review for ${APP_NAME}. Only the deliverables folder contains production images. Review every image before release.`,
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
npm run studio:assets -- mark --input FOLDER --logo DARK.png --light-logo LIGHT.png --critical-regions '[{"name":"wordmark","x":0,"y":0,"width":64,"height":32}]' --min-visibility 1.6 --anchor bottom-right --inset 24 --opacity 65 --out NEW [--assume-srgb] [--allow-held]
npm run studio:assets -- verify --out NEW
npm run studio:assets -- --verify --out NEW`,
} as const;

export const VISIBILITY_COPY = {
  title: 'Supplied Mark Visibility',
  domain: 'Whole critical-region luminance contrast at native placement, measured against the opaque source after output byte quantization. This is not accessibility or general legibility certification. Inspect native lettering and placement before release.',
  reasons: {
    'strongest-eligible-critical-region-score': 'Selected the supplied artwork with the strongest qualifying worst-region score.',
    'both-below-minimum': 'Neither supplied artwork qualifies. Review the failing critical regions and supply suitable approved artwork or explicitly revise the job.',
    'insufficient-visible-change': 'A candidate meets the regional ratio but fails the existing visible-change coverage floor. Review the supplied artwork’s full alpha coverage; every candidate must satisfy both checks.',
    'contrast-tie': 'Both supplied artworks qualify within the 0.03 tie band. Choose artwork explicitly after native review using a single-logo job.',
    'insufficient-core-support': 'A critical region has fewer than 128 pixels with original alpha at least 230. Supply sufficiently opaque native artwork and whole critical rectangles.',
    'nonopaque-photo': 'The source contains transparency. Supply an explicitly prepared opaque photograph; no background is assumed.',
    'placement-out-of-bounds': 'The native logo does not fit. Review the approved placement or supply suitable native artwork; the job never resizes it.',
  } as Record<string, string>,
};
export const visibilityRuleText = (minimum: number): string => `Required ratio ${minimum}:1 in every region; alpha ≥ 230; at least 128 core pixels; nearest-rank 10th percentile; eligible tie band ≤ 0.03.`;
export const visibilityCandidateText = (candidate: import('./pixels/visibility').CandidateScore): string =>
  `${candidate.variant}: “${candidate.name}”; SHA-256 ${candidate.sha256}; worst region ${candidate.score === null ? 'unqualified support' : candidate.score.toFixed(9) + ':1'}; ${candidate.eligible ? 'qualifies' : candidate.reason}.`;
export const visibilityRegionText = (region: import('./pixels/visibility').RegionScore): string =>
  `“${region.name}”: ${boxText(region.rect)}; ${countNoun(region.corePixels, 'core pixel')}; P10 ${region.p10Ratio === null ? 'unmeasurable' : region.p10Ratio.toFixed(9) + ':1'}; ${region.passes ? 'passes' : 'holds'}.`;
export const selectedArtworkText = (selected: import('./pixels/visibility').ArtworkIdentity | null): string => selected
  ? `Chosen original: ${selected.variant}, “${selected.name}”; SHA-256 ${selected.sha256}.` : 'No artwork selected; no production image is published for this row.';
