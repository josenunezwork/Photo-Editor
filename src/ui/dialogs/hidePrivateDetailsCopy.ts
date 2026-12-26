/** Plain-English copy for Edit ▸ Hide Private Details…. */

export const HIDE_PRIVATE_COPY = {
  title: 'Hide Private Details',
  subtitle: (hiddenCount: number, suggestedCount: number): string => {
    if (hiddenCount > 0 && suggestedCount > 0) {
      return `${hiddenCount.toString()} hidden · ${suggestedCount.toString()} suggested`;
    }
    if (hiddenCount > 0) {
      return hiddenCount === 1 ? '1 area hidden' : `${hiddenCount.toString()} areas hidden`;
    }
    if (suggestedCount > 0) {
      return suggestedCount === 1 ? '1 suggestion to check' : `${suggestedCount.toString()} suggestions to check`;
    }
    return 'Click a thing to hide it, or drag a box';
  },
  stageHintIdle: 'Click a thing to hide it, or drag a box',
  stageHintHidden: 'Click a hidden area to show it again',
  findSection: 'Find on this device',
  findButton: 'Find',
  findingButton: 'Finding…',
  hideAllButton: 'Hide All',
  clearButton: 'Clear',
  checkYourself: 'Look for yourself. It can miss some.',
  nothingFound: 'Nothing found. Click or drag over anything you want to hide.',
  faceFinderUnavailable: 'Face finder could not start on this device. Click or drag over any faces.',
  faceFinderUnavailablePartial: 'Face finder could not start; click or drag over any faces.',
  downloadingObjectFinder: (loadedMb: string, totalMb: string): string => (
    totalMb ? `Loading object finder (${loadedMb} / ${totalMb} MB)…` : 'Loading object finder…'
  ),
  foundCounts: (faces: number, plates: number, lines: number): string => {
    const parts: string[] = [];
    if (faces > 0) parts.push(faces === 1 ? '1 face' : `${faces.toString()} faces`);
    if (plates > 0) parts.push(plates === 1 ? '1 plate' : `${plates.toString()} plates`);
    if (lines > 0) parts.push(lines === 1 ? '1 line' : `${lines.toString()} lines`);
    return parts.length > 0 ? `Found ${parts.join(', ')}.` : 'Nothing found.';
  },
  styleSection: 'Style',
  styleBlocks: 'Blocks',
  styleBlur: 'Blur',
  styleSolid: 'Solid',
  projectSection: 'Project file',
  projectBelowNote: 'The untouched photo still lies below in the project file.',
  removeFromProjectLabel: 'Remove It From the Project Too',
  privacyFooter: 'Nothing leaves this computer. Finds where faces are, never whose.',
  fitView: 'Fit',
  actualView: '100%',
  zoomView: 'Zoom',
  cancel: 'Cancel',
  keep: 'Keep',
  keeping: 'Applying…',
  keepDisabledReason: 'Click or drag over something to hide first',
  loadingPhoto: 'Reading photo…',
  findingFaces: 'Looking for faces…',
  findingWriting: 'Looking for plates and writing…',
  buildingFull: 'Hiding details at full size…',
  erasingBelow: 'Removing hidden areas from layers below…',
  uploadingLayer: 'Adding Hidden details layer…',
  noPhoto: 'Open a photo first.',
  commitFailed: 'Could not apply hidden details.',
  keptToast: (count: number, removedBelow: boolean): string => {
    const base = count === 1 ? 'Hid 1 area on "Hidden details"' : `Hid ${count.toString()} areas on "Hidden details"`;
    return removedBelow ? `${base} and removed ${count === 1 ? 'it' : 'them'} from layers below` : base;
  },
} as const;
