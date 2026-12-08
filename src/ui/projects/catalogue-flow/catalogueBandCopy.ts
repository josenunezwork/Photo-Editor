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
  /** The no-look line points at the header button by name; the band holds no button of its own for it. */
  noLookNext: 'Next: Make These Consistent gives these photos one look.',
  /** The suggested look sits under the band; the band names it instead of pointing at the header. */
  proposalShowing: 'A suggested look is below. Nothing changes until you use it.',
  showProposal: 'Suggest a Look',
  noLookDetail: 'Try it on a few first; nothing changes until you keep it.',
  settled: (count: number) => `${countNoun(count, 'photo')} finished, not exported yet`,
  exportPhotos: 'Export Photos…',
  exportAgain: 'Export Again…',
  /** One click, the remembered settings; Change… beside it opens the full export dialog. */
  exportNow: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
  exportAgainNow: 'Export Again',
  exportChangedNow: (count: number) => `Export ${count.toString()} Changed`,
  exportChange: 'Change…',
  exportChangeLabel: 'Change export settings',
  exportFormats: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' },
  exportFullSize: 'full size',
  exportLongEdge: (px: number) => `${px.toString()} px long edge`,
  exportSquare: (px: number) => `${px.toString()} px square`,
  exportSummary: (format: string, size: string, zip: boolean) => `${format}, ${size}${zip ? ', as a ZIP' : ''}`,
  /** The export scope name when held or need-a-check photos stay out of a one-click export. */
  exportFinishedScope: 'Finished photos',
  exportNowLabel: (button: string, summary: string) => `${button}: ${summary}`,
  /** The import Stop keeps the name the import row's Stop had. */
  stopImport: 'Stop',
  stopExport: 'Stop Export',
  exportProblem: 'The last export needs a look',
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed or new since the last export`,
  lastExport: (when: string, summary: string) => `Last export · ${when} · ${summary}`,
  upToDate: 'Every photo is in the last export',
  /** The same words Review's own button uses, so one action has one name. */
  keepAllReady: (count: number) => `Keep All Ready (${count})`,
  keeping: (done: number, total: number) => `Keeping ${done} of ${total}…`,
  stoppingKeep: 'Stopping after this photo…',
  stopKeep: 'Stop',
  keptSome: (kept: number, requested: number) => `Kept ${kept} of ${countNoun(requested, 'photo')}. Review shows why the rest were not kept.`,
  keepUnavailable: 'The ready photos could not be kept. Open Review to try again.',
  /** Names the check strip if it fails to load. */
  checksSurface: 'Photo Checks',
  openChecks: (label: string) => `${label}: check them here`,
} as const;
