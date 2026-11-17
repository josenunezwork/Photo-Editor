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
  local: 'Conversation saved on this device',
  notSaved: 'Not saved — this photo isn’t in a project',
  storageFailed: 'This conversation could not be saved on this device.',
  photoUnavailable: 'Photo no longer in this project',
  affected: (count: number) => `${countNoun(count, 'photo')} in this request`,
};
