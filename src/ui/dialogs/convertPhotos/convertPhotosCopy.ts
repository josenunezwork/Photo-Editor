import { exportLimitText, formatExportBytes } from '@/lib/export/exportByteText';
import { countNoun, countText } from '@/lib/shell/copyFormat';

const NAMES_SHOWN = 3;

export const CONVERT_PHOTOS_COPY = {
  title: 'Convert Photos',
  subtitle: 'Your originals stay as they are, and nothing is uploaded.',
  drop: 'Drop photos or folders here',
  choose: 'Choose Photos…',
  add: 'Add Photos…',
  openPhotos: (count: number) => `Use ${countNoun(count, 'Open Photo', 'Open Photos')}`,
  addOpen: (count: number) => `Add ${countNoun(count, 'Open Photo', 'Open Photos')}`,
  reading: 'Reading…',
  readingOpen: (current: number, total: number) => `Reading ${countText(current)} of ${countText(total)}…`,
  stoppedReading: (added: number, total: number) => added > 0
    ? `Stopped. ${countText(added)} of ${countNoun(total, 'open photo', 'open photos')} were added.`
    : 'Stopped before any open photos were added.',
  openPhotoSource: 'Open photo',
  list: 'Photos',
  remove: (name: string) => `Remove ${name}`,
  leftOut: (names: readonly string[]) => `${countNoun(names.length, 'file')} left out: ${names.slice(0, NAMES_SHOWN).join(', ')}${
    names.length > NAMES_SHOWN ? ` and ${countText(names.length - NAMES_SHOWN)} more` : ''}.`,
  foldersNotRead: (count: number) => `${countNoun(count, 'folder')} not read.`,
  folderCut: (most: number) => `Only the first ${countNoun(most, 'photo')} of a folder are added.`,
  emptyFolder: 'There are no photos in that folder.',

  settings: 'Settings',
  format: 'Format',
  pdfFiles: 'PDF files',
  onePdf: 'One file',
  eachPdf: 'One each',
  size: 'Size',
  original: 'Original',
  longEdge: 'Long edge',
  longEdgeHint: 'Smaller photos stay at their original size and are not enlarged.',
  notEnlarged: 'not enlarged',
  percent: 'Percent',
  quality: 'Quality',
  limitHint: 'A photo that is larger gets a lower quality, and only then fewer pixels.',
  names: 'Names',
  name: 'Name',
  ending: 'Ending',
  numbered: 'Numbered',
  cameraData: 'Keep place and camera data',
  noCameraData: 'Only JPEG, PNG and WebP files can hold it.',
  noCameraDataOpenTabs: 'Open photos do not carry place or camera data.',

  whiteBackground: 'white background',
  shrunk: 'made smaller to fit',
  over: (maxBytes: number) => `cannot fit in ${exportLimitText(maxBytes)}`,
  cameraDataLeftOut: 'without its camera data',
  offline: 'needs an internet connection the first time',

  back: 'All Photos',
  before: 'Before',
  after: 'After',
  previous: 'Previous Photo',
  next: 'Next Photo',
  converting: 'Converting…',
  noOriginal: 'The original cannot be shown.',

  progress: (done: number, total: number) => `${countText(done)} of ${countText(total)}`,
  total: (before: number, after: number) => `${formatExportBytes(before)} → ${formatExportBytes(after)}`,
  unread: (count: number) => `${countText(count)} could not be read`,
  folder: 'Save to Folder…',
  zip: 'Save as ZIP',
  zipName: 'converted-photos.zip',
  savePhoto: 'Save Photo',
  savePdf: 'Save PDF',
  nothing: 'None of these could be read.',
  stop: 'Stop',
  saving: (saved: number, total: number) => `Saving ${countText(saved)} of ${countText(total)}…`,
  packing: 'Saving…',
  leaveUnsaved: (count: number) => (count === 1 ? 'The converted file has not been saved yet.' : 'The converted files have not been saved yet.'),
  savedTo: (count: number, folder: string) => `${countNoun(count, 'file')} saved to “${folder}”.`,
  saved: (name: string) => `Saved “${name}”.`,
  stopped: (saved: number, total: number) => saved > 0 ? `Stopped. ${countText(saved)} of ${countText(total)} were saved.` : 'Stopped before anything was saved.',
  failed: (saved: number, total: number) => saved > 0
    ? `The folder stopped taking files. ${countText(saved)} of ${countText(total)} were saved.` : 'Nothing was saved. Try again.',
  folderRefused: (folder: string, saved: number, total: number) => {
    const place = folder ? `“${folder}”` : 'that folder';
    if (saved > 0) return `${countText(saved)} of ${countText(total)} saved to ${place}; ${countText(total - saved)} couldn’t be written. Choose another folder or save as a ZIP.`;
    return `Couldn’t write to ${place}. Choose another folder or save as a ZIP.`;
  },
} as const;

/** `−93%`, or `+40%` for a photo that grew. Nothing where the size is about the same. */
export function changeText(before: number, after: number): string {
  const percent = Math.round((after / before - 1) * 100);
  return percent === 0 || !Number.isFinite(percent) ? '' : `${percent < 0 ? '−' : '+'}${countText(Math.abs(percent))}%`;
}
