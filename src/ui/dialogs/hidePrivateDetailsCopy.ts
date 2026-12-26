/** The words of Edit ▸ Hide Private Details. */

const count = (number: number, one: string, many: string): string[] => (number > 0 ? [`${number.toString()} ${number === 1 ? one : many}`] : []);

export const HIDE_PRIVATE_COPY = {
  title: 'Hide Private Details',
  subtitle: (hidden: number, suggested: number): string => (
    [...count(hidden, 'area hidden', 'areas hidden'), ...count(suggested, 'suggestion to check', 'suggestions to check')].join(' · ')
  ),
  stageHintIdle: 'Click a thing to hide it, or drag a box',
  stageHintHidden: 'Click a hidden area to show it again',
  findSection: 'Find on this device',
  findButton: 'Find',
  hideAllButton: 'Hide All',
  clearButton: 'Clear',
  checkYourself: 'Look for yourself. It can miss some.',
  found: (faces: number, plates: number, lines: number): string => {
    const things = [...count(faces, 'face', 'faces'), ...count(plates, 'number plate', 'number plates'), ...count(lines, 'line of writing', 'lines of writing')];
    return things.length > 0 ? `Found ${things.join(', ')}.` : 'Nothing found.';
  },
  noFaceFinder: 'Faces could not be looked for.',
  downloadingObjectFinder: (loadedMb: string, totalMb: string): string => (
    totalMb ? `Loading object finder (${loadedMb} / ${totalMb} MB)…` : 'Loading object finder…'
  ),
  styleSection: 'Style',
  styleBlocks: 'Blocks',
  styleBlur: 'Blur',
  styleSolid: 'Solid',
  keepBelowLabel: 'Keep the Photo Underneath',
  goneNote: 'What you hide is cut from the photo too. Undo brings it back.',
  keptBelowNote: 'Anyone with the project file could uncover it.',
  privacyFooter: 'Nothing leaves this computer. Finds where faces are, never whose.',
  zoomLabel: 'Preview zoom',
  fitView: 'Fit',
  actualView: '100%',
  zoomView: 'Zoom',
  cancel: 'Cancel',
  keep: 'Keep',
  keepDisabledReason: 'Click or drag over something to hide first',
  loadingPhoto: 'Reading photo…',
  finding: 'Looking…',
  hiding: 'Hiding…',
  noPhoto: 'Open a photo first.',
  findFailed: 'Could not look through the photo.',
  commitFailed: 'Could not hide the details.',
  keptToast: (hidden: number): string => `Hid ${count(hidden, 'area', 'areas').join('')}`,
} as const;
