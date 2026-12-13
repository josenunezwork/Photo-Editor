import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportPace } from '@/ui/projects/projectBatchExportPace';

/** The export's pace words, so a keep and an export read their time left the same way. */
const timeLeft = (seconds: number) => seconds > 3600 ? 'more than an hour left'
  : seconds < 60 ? 'less than a minute left' : `about ${Math.round(seconds / 60)} min left`;
const paceText = (pace: ExportPace | null) => pace
  ? (pace.perMinute >= 1 ? `about ${Math.round(pace.perMinute)} a minute · ` : '') + timeLeft(pace.secondsLeft)
  : 'Working out the time left…';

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
  noLookNext: 'Next: open Looks… to give these photos one look.',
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
  /** The export scope name when a one-click export leaves only culled rejects out (the dialog's label for the same scope). */
  exportExceptRejectsScope: 'All except rejects',
  exportNowLabel: (button: string, summary: string) => `${button}: ${summary}`,
  /** The import Stop keeps the name the import row's Stop had. */
  stopImport: 'Stop',
  stopExport: 'Stop Export',
  exportProblem: 'The last export needs a look',
  /** The band's line after a clean export when the page has no result line to show. */
  exportFinished: 'Export finished',
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed or new since the last export`,
  lastExport: (when: string, summary: string) => `Last export · ${when} · ${summary}`,
  upToDate: 'Every photo is in the last export',
  /** The same words Review's own button uses, so one action has one name. */
  keepAllReady: (count: number) => `Keep All Ready (${count})`,
  /** The band passes its pace (null while working it out); Review's button passes none and keeps its short form. */
  keeping: (done: number, total: number, pace?: ExportPace | null) =>
    pace === undefined ? `Keeping ${done} of ${total}…` : `Keeping ${done} of ${total} · ${paceText(pace)}`,
  stoppingKeep: 'Stopping after this photo…',
  stopKeep: 'Stop',
  keptSome: (kept: number, requested: number) => `Kept ${kept} of ${countNoun(requested, 'photo')}. Review shows why the rest were not kept.`,
  keptAll: (kept: number) => `Kept ${countNoun(kept, 'photo')}. Export when you are ready.`,
  keepStopped: (kept: number, requested: number) => `Stopped. Kept ${kept} of ${countNoun(requested, 'photo')}; the rest are still ready to keep.`,
  keepStoppedNone: 'Stopped. No photos were kept.',
  keepUnavailable: 'The ready photos could not be kept. Open Review to try again.',
  /** Names the check strip if it fails to load. */
  checksSurface: 'Photo Checks',
  openChecks: (label: string) => `${label}: check them here`,
} as const;
