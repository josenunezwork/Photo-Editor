import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { QuickExportPreset } from '@/lib/export/quickPresets';

export const ASK_PROJECT_COPY = {
  export: 'Export',
  exportTitle: 'Project Export',
  choice: 'Edited versions or originals?', edited: 'Edited versions', originals: 'Originals',
  destination: 'Your browser’s Downloads folder',
  plan: (count: number, preset: QuickExportPreset) => `Export ${countNoun(count, 'photo')} as ${preset.size.kind === 'square' ? `${dimensionText(preset.size.pixels, preset.size.pixels)}, white fill` : preset.size.kind === 'long-edge' ? `${preset.size.pixels} px long edge` : 'full size'} JPEGs to your browser’s Downloads folder.`,
  empty: 'There are no photos in that set. Choose photos or flag your picks first.',
  exported: (count: number) => `Exported ${countNoun(count, 'photo')}`,
  stopped: (exported: number, total: number) => `Stopped after exporting ${exported} of ${countNoun(total, 'photo')}.`,
  exportedWithIssues: (exported: number, toCheck: number) => `Exported ${countNoun(exported, 'photo')}; ${toCheck} ${toCheck === 1 ? 'needs' : 'need'} a look.`,
  exportAgain: 'Export again',
  reveal: 'Show exported files',
  revealMeaning: 'Your browser manages these downloads. Open its Downloads list to reveal files on your device.',
  downloadAgain: 'Download again',
  exportFailed: 'The export could not finish. Review the photos and try again.',
  sourceChanged: 'The project or photo changed. Send the export request again.',
  following: 'Following your project brief',
  noted: 'Noted, not checked',
  labels: 'Label and text colours are protected: colour and tone changes are refused because labels cannot be located reliably on this device.',
  white: 'White-background protection stays on. A draft is refused when the background cannot be protected on this device.',
  briefBlocked: 'This draft conflicts with your project brief. Label and text colours must stay unchanged; colour and tone changes are refused on this device.',
  whiteBlocked: 'This draft cannot preserve the white background on this device. Your project brief keeps white-background protection on.',
  startFresh: 'Start fresh',
  /** The More Options row that clears the project conversation (it no longer sits at the top of the thread). */
  startFreshRow: 'Start Fresh',
  startFreshRowNote: 'Clears this project’s conversation on this device. Your photos stay as they are.',
  /** Still shown for a photo's own conversation; the project thread shows only `askProjectSaveLine`. */
  local: 'Conversation saved on this device',
  notSaved: 'Not saved — this photo isn’t in a project',
  storageFailed: 'This conversation could not be saved on this device.',
  photoUnavailable: 'Photo no longer in this project',
  affected: (count: number) => `${countNoun(count, 'photo')} in this request`,
  /** The pinned project row's "what is left" part. */
  needYou: (count: number) => `${count} need${count === 1 ? 's' : ''} you`,
  backToProject: (project: string) => `Back to “${project}”`,
  /** A kept fix in the project thread: the photo's current name, then the person's own words. */
  keptFix: (photo: string, request: string) => `${photo}: ${request}`,
  /** The same fix as the project thread draws it, with its state word. */
  keptFixLine: (photo: string, request: string) => `${photo}: ${request} · Kept`,
  openKeptPhoto: (photo: string) => `Open “${photo}”`,
};

/**
 * The project thread's save line: nothing while saving works, the failure sentence once it fails. Saving on this
 * device is the default and needs no reminder at the top of every thread.
 */
export const askProjectSaveLine = (storageFailed: boolean): string | null => storageFailed ? ASK_PROJECT_COPY.storageFailed : null;
