import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';

/** The Export window's own formats that carry a photo to another program or a web page; the rest stay with the window. */
export const EXPORT_COMMAND_FORMATS = ['jpeg', 'png', 'webp', 'avif', 'tiff'] as const;
/** What the file says about the photo: all of it, all but where it was taken, or nothing. */
export const EXPORT_COMMAND_PHOTO_DATA = ['all', 'without-place', 'none'] as const;

const optionalWhole = (name: string, min: number, max: number, about: string): EditorCommandParamSpec => ({ about, integer: true, kind: 'number', max, min, name, optional: true });

/** What saving a file and going to another open photo take instead of their windows. `fileCommandRun.ts` runs them. */
export const FILE_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = {
  'editor.file.export-as': [
    { kind: 'enum', name: 'format', options: EXPORT_COMMAND_FORMATS },
    { about: 'the name of the file, without a folder; left out, it is the photo\'s name', kind: 'text', maxLength: 120, minLength: 1, multiline: false, name: 'name', optional: true },
    optionalWhole('width', 1, MAX_PROJECT_DIMENSION, 'pixels of the saved file; the height follows and the open photo keeps its size; left out, full size; for another shape crop first'),
    optionalWhole('quality', 1, 100, 'for jpeg, webp and avif; left out, 92'),
    optionalWhole('maxKilobytes', 1, 1_000_000, 'the file gets the best quality that stays under this many times 1000 bytes'),
    { about: 'what the file says about the photo; without-place leaves out where it was taken', default: 'without-place', kind: 'enum', name: 'photoData', options: EXPORT_COMMAND_PHOTO_DATA },
  ],
  // Numbers as in the status. The clipboard a person filled is neither read nor changed.
  'editor.edit.paste-adjustments-to-other-photos': [
    { about: 'the number of the open photo whose adjustments the others get, from the status', integer: true, kind: 'number', max: 1000, min: 1, name: 'from' },
    { about: 'the numbers of the open photos that get them, with commas, or all', kind: 'text', maxLength: 400, minLength: 1, multiline: false, name: 'to' },
  ],
  // The photo's place in the row of tabs, from the left, as the status lists it under `openPhotos`.
  'editor.window.open-documents': [{ about: 'the number of the open photo to bring to the front, from the status', integer: true, kind: 'number', max: 1000, min: 1, name: 'photo' }],
};
