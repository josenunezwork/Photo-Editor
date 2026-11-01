import { buildGeneralImageContactSheet, type GeneralImageContactSheetSource } from './contactSheet';
import { GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS, type GeneralImageCohortSelectionSheet } from './cohortSelectionTypes';
import { digestGeneralImageCohortSelectionSheet } from './cohortSelectionProtocol';

export type GeneralImageCohortContactSheetSource = GeneralImageContactSheetSource;
export interface GeneralImageCohortContactSheet {
  readonly identity: GeneralImageCohortSelectionSheet;
  readonly sheetDigest: string;
  readonly png: Uint8Array;
}

/** The cohort wrapper retains its original identity schema and digest domain. */
export async function buildGeneralImageCohortContactSheet(sources: readonly GeneralImageCohortContactSheetSource[], options: Readonly<{ signal?: AbortSignal; isCurrent: () => boolean }>): Promise<GeneralImageCohortContactSheet> {
  if (options.signal?.aborted || !options.isCurrent()) throw new DOMException('Contact sheet inputs are no longer current.', 'AbortError');
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 12) throw new Error('Invalid contact sheet members.');
  if (new Set(sources.map(source => source.sourcePixelDigest)).size !== sources.length) throw new Error('Invalid contact sheet membership.');
  const result = await buildGeneralImageContactSheet(sources, options, GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS);
  let transferred = false;
  try {
    const identity: GeneralImageCohortSelectionSheet = Object.freeze({ version: 'general-image-cohort-contact-sheet-v1', ...result.identity });
    const sheetDigest = await digestGeneralImageCohortSelectionSheet(identity);
    if (options.signal?.aborted || !options.isCurrent()) throw new DOMException('Contact sheet inputs are no longer current.', 'AbortError');
    transferred = true;
    return { identity, sheetDigest, png: result.png };
  } finally { if (!transferred) result.png.fill(0); }
}
