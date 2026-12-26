import type { CustomPassportSpec, PassportCountryId, PassportSheetPaperId } from '@/lib/export/passportRules';

/** Session memory for Passport or ID Photo choices so repeated photos keep the same country, paper, and format. */
export interface PassportSessionMemory {
  countryId?: PassportCountryId;
  customSpec?: CustomPassportSpec;
  mode?: 'single' | 'sheet';
  paper?: PassportSheetPaperId;
  cutLines?: boolean;
  format?: 'jpeg' | 'png';
}

export const passportSessionMemory: PassportSessionMemory = {};

/** The words of File ▸ Passport or ID Photo. */
export const PASSPORT_COPY = {
  title: 'Passport or ID Photo',
  cancel: 'Cancel',
  savePhoto: 'Save Photo',
  saveSheet: 'Save Print Sheet',
  printSheet: 'Print…',
  preparing: 'Preparing…',
  modeLabel: 'What to make',
  singleTab: 'Single photo',
  sheetTab: 'Print sheet',
  documentSection: 'Document',
  noRetouching: 'Retouching is not allowed. This window only crops, straightens and resizes.',
  framingSection: 'Framing',
  sheetSection: 'Paper',
  formatSection: 'File format',
  checksSection: 'Checks',
  widthMm: 'Width',
  heightMm: 'Height',
  headMm: 'Head',
  straighten: 'Straighten',
  zoom: 'Zoom',
  turn90: 'Rotate 90°',
  resetFraming: 'Reset',
  cutLines: 'Cut marks',
  chinLine: 'Chin',
  previewLabel: 'Passport photo preview',
  sheetPreviewLabel: 'Print sheet preview',
  preparingPreview: 'Reading photo…',
  detectingHead: 'Looking for the head…',
  dragLinesHint: 'Drag the lines or the photo',
  noSubjectHint: 'No head found. Drag the lines into place.',
  sheetPrintHint: 'In the print window, choose no margins and actual size.',
  rulesOf: (source: string) => `Rules: ${source}. Check them before you print.`,
  customCheckBeforePrint: 'Check the size rules before you print.',
  prepareFailed: 'Could not prepare the passport photo. Try again.',
  sheetTooLarge: (paperName: string) => `Too large for ${paperName}. Choose A4 or Letter.`,
  saved: (name: string) => `Saved ${name}`,
  sheetSummary: (count: number, paperName: string, ppi: number) =>
    `${count.toString()} ${count === 1 ? 'photo' : 'photos'} · ${paperName} · ${ppi.toString()} ppi`,
  singleSummary: (wPx: number, hPx: number, ppi: number) => `${wPx.toString()} × ${hPx.toString()} px · ${ppi.toString()} ppi`,
} as const;
