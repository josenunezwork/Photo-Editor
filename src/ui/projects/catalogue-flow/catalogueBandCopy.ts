import { countNoun } from '@/lib/shell/copyFormat';

/** The one band above a project's photos: what stage the catalogue is in and its one next step. */
export const CATALOGUE_BAND_COPY = {
  region: 'Project status',
  details: 'Details',
  detailsLabel: 'Project status details',
  importing: 'Adding photos…',
  importNeedsLook: 'Some files were not added',
  importSection: 'Import',
  exportSection: 'Export',
  lastExportSection: 'Last export',
  alsoWaitingSection: 'Also waiting',
  noLook: (count: number) => `${countNoun(count, 'photo')} · no look yet`,
  chooseLook: 'Choose a Look…',
  settled: (count: number) => `${countNoun(count, 'photo')} finished, not exported yet`,
  exportPhotos: 'Export Photos…',
  exportAgain: 'Export Again…',
  /** The import Stop keeps the name the import row's Stop had. */
  stopImport: 'Stop',
  stopExport: 'Stop Export',
  exportProblem: 'The last export needs a look',
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed or new since the last export`,
  lastExport: (when: string, summary: string) => `Last export · ${when} · ${summary}`,
  upToDate: 'Every photo is in the last export',
} as const;
