/** The words of Edit ▸ Hide Private Details. */

const count = (number: number, one: string, many: string): string[] => (number > 0 ? [`${number.toString()} ${number === 1 ? one : many}`] : []);

export const HIDE_PRIVATE_COPY = {
  title: 'Hide Private Details',
  subtitle: (hidden: number, suggested: number): string => (
    [...count(hidden, 'area hidden', 'areas hidden'), ...count(suggested, 'suggestion to check', 'suggestions to check')].join(' · ')
  ),
  stageHintIdle: 'Click a thing to hide it, or drag a box',
  stageHintSuggested: 'Click a dashed box to hide it, or press Hide All',
  stageHintUnsure: 'Click a dashed box to hide it',
  stageHintHidden: 'Click a hidden area to show it again',
  nothingThere: 'Nothing found there. Drag a box over it.',
  findSection: 'Find on this device',
  findButton: 'Find',
  hideAllButton: 'Hide All',
  clearButton: 'Clear',
  checkYourself: 'Look for yourself. It can miss some.',
  found: (faces: number, plates: number, lines: number, toCheck = 0, checkedHidden = 0): string => {
    const things = [...count(faces, 'face', 'faces'), ...count(plates, 'number plate', 'number plates'), ...count(lines, 'line of writing', 'lines of writing')];
    const check = count(toCheck, 'place to check', 'places to check')[0];
    if (things.length > 0 && check) return `Found ${things.join(', ')}. ${check}.`;
    if (things.length > 0) return `Found ${things.join(', ')}.`;
    if (check) return `${check}.`;
    if (checkedHidden > 0) return `${count(checkedHidden, 'place hidden', 'places hidden')[0]!}.`;
    return 'Nothing found.';
  },
  noFaceFinder: 'Faces could not be checked automatically — drag a box over any faces.',
  styleSection: 'Style',
  styleBlocks: 'Blocks',
  styleBlur: 'Blur',
  styleSolid: 'Solid',
  keepBelowLabel: 'Keep the Photo Underneath',
  goneNote: 'What you hide is cut from the photo too. Undo brings it back.',
  goneWithCleanedSourceNote: 'What you hide is cut from the photo, and its hidden original is removed. Undo brings it back.',
  keptBelowNote: 'Files with layers (project, PSD, ORA, SVG) still hold it.',
  privacyFooter: 'Nothing leaves this computer. Finds faces, plates, and writing — never who they belong to.',
  zoomLabel: 'Preview zoom',
  fitView: 'Fit',
  actualView: '100%',
  zoomView: 'Zoom',
  cancel: 'Cancel',
  keep: 'Keep',
  keepDisabledReason: 'Click or drag over something to hide first.',
  keepSuggestedReason: 'Click a dashed box or press Hide All first.',
  keepUnsureReason: 'Click a dashed box or drag over something to hide first.',
  loadingPhoto: 'Reading photo…',
  finding: 'Looking…',
  hiding: 'Hiding…',
  noPhoto: 'Open a photo first.',
  findFailed: 'Could not scan automatically; nothing changed. Drag a box over anything to hide.',
  commitFailed: 'Could not apply the hidden areas; your photo is unchanged. Try Keep again.',
  bentPhoto: (filter: string): string => `${filter} bends the photo, so what you hide cannot be cut from under it. Choose Flatten Image first, or turn on Keep the Photo Underneath.`,
  keptToast: (hidden: number): string => `Hid ${count(hidden, 'area', 'areas').join('')}`,
} as const;
