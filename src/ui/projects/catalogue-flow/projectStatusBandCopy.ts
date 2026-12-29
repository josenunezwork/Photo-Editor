import { countNoun, countText } from '@/lib/shell/copyFormat';
import { timeLeftText } from '@/lib/shell/timeFormat';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import type { ExportPace } from '@/ui/projects/projectBatchExportPace';
import type { ExportSplit } from '@/ui/projects/projectExportPlan';
import { PROJECT_LOOKS_LAUNCH } from '@/ui/projects/projectMethodsRequest';

const paceText = (pace: ExportPace | null) => pace
  ? (pace.perMinute >= 1 ? `about ${Math.round(pace.perMinute)} a minute · ` : '') + timeLeftText(pace.secondsLeft * 1000)
  : 'Working out the time left…';
/** "1 needs you", "2 need you": one form for the band, the live split, the grid's heading and Details. */
const needsYou = (count: number) => `${countText(count)} need${count === 1 ? 's' : ''} you`;
/** The results line's tail: what was set aside, then who needs you, each only when there is one. */
const rest = (needYou: number, setAside: number) =>
  `${setAside > 0 ? ` · ${countText(setAside)} set aside` : ''}${needYou > 0 ? ` · ${needsYou(needYou)}` : ''}`;

/** The one band above a project's photos: what stage the catalogue is in and its one next step. */
export const PROJECT_STATUS_BAND_COPY = {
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
  noLookYet: 'No look yet',
  /** In place of "no look yet" once the person has edited photos themselves; all of them, then some. */
  editedAll: (count: number) => `${countNoun(count, 'photo')} edited, not exported yet`,
  editedSome: (count: number, all: number) => `${countText(count)} of ${countNoun(all, 'photo')} edited`,
  /** The band's step before any look: the header button's own name, since it opens the same dialog. */
  openLooks: PROJECT_LOOKS_LAUNCH,
  showProposal: 'Suggest a Look',
  noLookDetail: 'Try it on a few first; nothing changes until you keep it.',
  /** Results the person set aside, beside the band's other counts; the results line says it the same way. */
  setAside: (count: number) => `${countText(count)} set aside`,
  /** Photos kept with a look, in Details' own word for them. */
  settled: (kept: number) => `${countNoun(kept, 'photo')} kept, not exported yet`,
  exportPhotos: 'Export Photos…',
  exportAgain: 'Export Again…',
  /** One click, the remembered settings; Change… beside it opens the full export dialog. */
  exportNow: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
  /** With its number: the last export may have been two changed photos, and this sends them all. */
  exportAgainNow: (count: number) => `Export ${countText(count)} Again`,
  exportChangedNow: (count: number) => `Export ${countText(count)} Changed`,
  exportChange: 'Change…',
  exportChangeLabel: 'Change export settings',
  exportFormats: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' },
  exportFullSize: 'full size',
  exportLongEdge: (px: number) => `${px.toString()} px long edge`,
  exportSquare: (px: number) => `${px.toString()} px square`,
  exportSummary: (format: string, size: string, zip: boolean) => `${format}, ${size}${zip ? ', as a ZIP' : ''}`,
  exportPresetsSummary: (count: number) => `${countText(count)} presets, as a ZIP`,
  /** The export scope name when held or need-a-check photos stay out of a one-click export. */
  exportFinishedScope: 'Finished photos',
  exportNowLabel: (button: string, summary: string) => `${button}: ${summary}`,
  /** The import Stop keeps the name the import row's Stop had. */
  stopImport: 'Stop',
  stopExport: 'Stop Export',
  exportProblem: 'The last export needs a look',
  /** The band's line after a clean export when the page has no result line to show. */
  exportFinished: 'Export finished',
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed or new since the last export`,
  /** Shorter form paired with `stillToDo` so both counts fit on one line at 1280 px. */
  changedSinceShort: (count: number) => `${countNoun(count, 'photo')} changed since export`,
  /** Untouched photos left out on purpose when the last export sent finished photos. */
  stillToDoPhotos: (count: number) => `${countNoun(count, 'photo')} still to do`,
  stillToDo: (count: number) => `${countText(count)} still to do`,
  showThem: 'Show Them',
  /** In its place when every one is an original the person chose that no export has sent: nothing about them changed. */
  originalsToSend: (count: number) => `${countNoun(count, 'original')} you chose, not exported yet`,
  /** After it when only some are. */
  originalsAmong: (count: number) => count === 1 ? '1 is an original you chose' : `${countText(count)} are originals you chose`,
  lastExport: (when: string, summary: string) => `Last export · ${when} · ${summary}`,
  /** Beside the last-export line: opens the list of files that export wrote, kept on this device. */
  showFiles: 'Show Files',
  /** Beside the changed-since-export line: narrows the project grid to those photos, or returns to all photos. */
  showChanged: 'Show Changed',
  showAll: 'Show All',
  /** Not "every photo": rejects and photos still waiting for the person were never in it. */
  upToDate: 'No changes since',
  /** In its place while a photo open in the editor holds changes the project does not have yet. */
  unsavedSince: (count: number) => `${countNoun(count, 'photo')} changed, not saved yet`,
  unsavedToo: (count: number) => `${countText(count)} more not saved yet`,
  /** In its place when a folder written before the last export holds photos changed since. */
  folderBehind: (folder: string, count: number) => `${countText(count)} out of date in “${folder}”`,
  /** In its place when files went to a folder, and which one is not known (an export of an earlier version). */
  foldersUnknown: 'No changes since. Earlier folders not compared',
  /** The band's one primary once a run's results are on the grid; Keep means what Keep All Ready means. */
  keepReady: (count: number) => `Keep ${countText(count)}`,
  /** The band's line over a finished run's results: what is ready, what the person set aside and how many wait on them. */
  results: (ready: number, needYou: number, setAside = 0) => `${countText(ready)} ${ready === 1 ? 'draft' : 'drafts'} ready${rest(needYou, setAside)}`,
  /** The results line while ready drafts are still being measured at full size; Keep takes only the measured ones. */
  measuring: (drafts: number, measured: number, needYou: number, setAside = 0) =>
    `${countNoun(drafts, 'draft')} · ${countText(measured)} checked at full size${rest(needYou, setAside)}`,
  /**
   * Either line above, when drafts of an earlier run wait too (`all` is every ready draft on the grid): Keep takes the
   * last run's, then the band offers the others.
   */
  resultsInAll: ({ line, ready, measured, needYou, setAside }: { readonly line: string; readonly ready: number; readonly measured: number | null; readonly needYou: number; readonly setAside: number }, all: number) =>
    all <= ready ? line : `${countText(ready)} of ${countNoun(all, 'draft')}${measured === null ? ' ready' : ''}, from the last run${
      measured === null ? '' : ` · ${countText(measured)} checked at full size`}${rest(needYou, setAside)}`,
  /** The band's first button after a spot check was changed while ready results not yet looked at remain. */
  lookThroughRest: 'Look Through the Rest',
  spotChecksSection: 'Your spot checks',
  awaySection: 'While you were away',
  /**
   * Under an export button while some photos are left out of the look, so none goes out without the band saying so.
   * Details' "This run" counts them in the same words.
   */
  leftAlone: (count: number) => `${countText(count)} left as they were`,
  /**
   * The same, when the Export beside it sends them all: the line then adds up to the Export's count. `asOriginals`
   * only while none of them has edits of its own; otherwise they go "without the look".
   */
  leftAloneExported: (count: number, asOriginals: boolean) => `${countText(count)} left as they were, exported ${
    asOriginals ? `as ${count === 1 ? 'the original' : 'originals'}` : 'without the look'}`,
  /**
   * What one Export sends when it is not only results: the band, Ask and the export sheet say it in these words.
   * Null when there is nothing to tell apart.
   */
  exportSplit: ({ results, originals, withoutLook }: ExportSplit): string | null => {
    const parts = [countNoun(results, 'result'), originals > 0 ? countNoun(originals, 'original') : '',
      withoutLook > 0 ? `${countText(withoutLook)} without the look` : ''].filter(Boolean);
    return results > 0 && parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}` : null;
  },
  /** Muted beside the results line, about its drafts only: the project may hold edits the person saved before. */
  draftsNotKept: 'not kept yet',
  /** Muted beside ready / need-you counts once at least one photo has been kept. */
  keptSoFar: (count: number) => `${countText(count)} kept so far`,
  /** Headline when every photo in the project is settled (kept, sent as the original, or left out). */
  allSettled: (total: number) => `All ${countText(total)} settled`,
  /** After "All N settled" when no photo has a kept result: what an export would send. */
  settledWithoutResults: (originals: number) => originals > 0 ? countNoun(originals, 'original') : 'all left out',
  /** The Keep button's tooltip when the full-size pass could not load on this page: Keep measures each draft itself. */
  checkedWhenKept: 'Keep measures each one at full size',
  /** Review stays reachable from Details, no longer from the band itself. */
  fullReview: 'Full Review…',
  openInFullReview: 'Open in Full Review…',
  fullReviewSection: 'Review',
  /** The band passes its pace (null while working it out); Review's button passes none and keeps its short form. */
  keeping: (done: number, total: number, pace?: ExportPace | null) =>
    pace === undefined || done >= total ? `Keeping ${countText(done)} of ${countText(total)}…` : `Keeping ${countText(done)} of ${countText(total)} · ${paceText(pace)}`,
  undoingKeep: (done: number, total: number) => `Undoing Keep, ${countText(done)} of ${countText(total)}…`,
  /** The live run's count, with the split beside it; the grid under the band shows the photos themselves. */
  runCount: (done: number, total: number) => `${countText(done)} of ${countNoun(total, 'photo')}`,
  /** The live run's line says what the count is of, in the project card's own word for it. */
  runLive: (done: number, total: number) => `Preparing ${countText(done)} of ${countNoun(total, 'photo')}`,
  runSplit: (ready: number, held: number) => [ready > 0 ? `${countText(ready)} ready` : '', held > 0 ? needsYou(held) : '']
    .filter(Boolean).join(' · '),
  pauseRun: 'Pause',
  pausingRun: 'Pausing…',
  stopRun: 'Stop',
  stoppingRun: 'Stopping…',
  /** The two Details sections about a run's results: each one's heading, and its name if it fails to load. */
  runSection: 'This run',
  notLookedAfterSection: 'Not looked after by the app',
  stoppingKeep: 'Stopping after this photo…',
  stopKeep: 'Stop',
  keptSome: (kept: number, requested: number) => `Kept ${countText(kept)} of ${countNoun(requested, 'photo')}. Review shows why the rest were not kept.`,
  keptAll: (kept: number) => `Kept ${countNoun(kept, 'photo')}. Export when you are ready.`,
  /**
   * A Keep that left out drafts made with an earlier saved version of the look: changed since, or run on purpose. What
   * was kept, how many were left, and the way back (the look runs its newest version).
   */
  keptWithEarlierLook: (kept: number, earlier: number) => `${kept > 0 ? `Kept ${countText(kept)}.` : 'Nothing was kept.'} ${earlier === 1
    ? '1 was made with an earlier version of the look. Use the look on it again.'
    : `${countText(earlier)} were made with an earlier version of the look. Use the look on them again.`}`,
  /** A Keep that left out drafts this editor no longer makes the same way: the look is tried on samples again first. */
  keptWithEarlierEditor: (kept: number, earlier: number) => `${kept > 0 ? `Kept ${countText(kept)}.` : 'Nothing was kept.'} ${earlier === 1
    ? '1 was made with an earlier version of the editor.' : `${countText(earlier)} were made with an earlier version of the editor.`} Try the look on samples again, then use it on them.`,
  keepStopped: (kept: number, requested: number) => `Stopped. Kept ${countText(kept)} of ${countNoun(requested, 'photo')}; the rest are still ready to keep.`,
  keepStoppedNone: 'Stopped. No photos were kept.',
  keepUnavailable: 'The ready photos could not be kept. Open Review to try again.',
  /** Names the need-you strip if it fails to load. */
  checksSurface: 'Photos that need you',
  openChecks: (label: string) => `${label}: see them here`,
} as const;

/** The project grid once a run's results are on it: the pinned row and the Before hold. */
export const RESULT_GRID_COPY = {
  /** The pinned row's small heading. */
  needYou: needsYou,
  needYouRegion: 'Photos that need you',
  /** Held (pointer or B), the whole grid shows the originals; the same gesture as the result bar on one photo. */
  before: 'Before',
  beforeHint: `${BEFORE_COPY.tip} (B)`,
} as const;
