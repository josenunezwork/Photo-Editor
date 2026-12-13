import { countNoun } from '@/lib/shell/copyFormat';

/** Every user-visible string of the pixel provenance dialog, in plain words. */
export const PIXEL_PROVENANCE_COPY = {
  title: 'Pixel provenance',
  description: "Each row shows this pixel's color after one step, top to bottom in the order they apply.",
  fullSize: 'Measured at full size',
  atPixel: 'Measured at this pixel',
  noChange: 'No step visibly changed this pixel.',
  noLayer: 'No visible layer contributed at this coordinate.',
  disabled: 'Off',
  maskUnavailable: 'Mask unavailable',
  headerStep: 'Step',
  headerContribution: 'Change',
  headerOutput: 'Result',
  failedTitle: 'Pixel provenance unavailable',
  failedDescription: 'The inspector could not load. Close it and try again; your edits are safe.',
  failedBody: 'Pixel provenance could not be shown. Your document is still open.',
  contributionTitle: (deltaE: string): string => `Change in color, ΔE ${deltaE}`,
  tableLabel: (layer: string): string => `Pixel provenance for ${layer}`,
  tableCaption: (layer: string): string => `Color after each step for ${layer}`,
  quietRun: (count: number): string => `${countNoun(count, 'step')}, no visible change (ΔE below 1.00)`,
  stageCap: (evaluated: number, planned: number): string =>
    `Step limit reached: ${evaluated} of ${countNoun(planned, 'step')} were checked. The rest were not ranked.`,
  headline: (label: string, layer: string, deltaE: string): string =>
    `${label} on “${layer}” moved this pixel most (ΔE ${deltaE}).`,
  layerCount: (count: number): string => countNoun(count, 'step'),
  agentPlace: (marker: string, stage: string, layer: string): string => `${marker} made “${stage}” on “${layer}”.`,
} as const;
