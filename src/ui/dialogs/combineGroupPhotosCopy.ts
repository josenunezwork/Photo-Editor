import { countNoun } from '@/lib/shell/copyFormat';

/** Plain copy for Edit ▸ Combine Group Photos… */
export const COMBINE_GROUP_COPY = {
  menuLabel: 'Combine Group Photos…',
  title: 'Combine Group Photos',
  pickIntro: 'Choose two to five shots of the same scene. Click anyone on the photo to take them from another shot.',
  dropPrompt: 'Drop two to five photos here',
  choosePhotos: 'Choose Photos…',
  addMore: 'Add Photos…',
  openPhotos: 'Open photos',
  removePhoto: (name: string) => `Remove ${name}`,
  needMore: 'Add at least one more shot of the same scene.',
  maxFive: 'Only the first five photos were kept.',
  alignAction: 'Line Up Photos',
  aligning: 'Lining up photos…',
  preparingPhoto: (index: number, total: number) => `Preparing photo ${index.toString()} of ${total.toString()}…`,
  changePhotos: 'Change Photos',
  createPhoto: 'Create Photo',
  creatingPhoto: 'Creating photo…',
  cancel: 'Cancel',
  undo: 'Undo',
  redo: 'Redo',
  fit: 'Fit',
  actualSize: '100%',
  zoomGroup: 'Zoom',
  hideOutline: 'Hide Outline',
  showOutline: 'Show Outline',
  original: 'Hold for Original',
  basePhoto: 'Base photo',
  bestBadge: 'Best',
  changesHeading: 'Taken parts',
  noPartsYet: 'No parts taken yet.',
  partNumber: (index: number) => `Part ${index.toString()}`,
  clickHint: 'Click anyone on the photo to see that spot from every shot.',
  panHint: 'Drag to pan, or click anyone to choose a shot.',
  spotTitle: 'Choose from shots',
  thisSpot: 'This spot',
  areaSize: 'Area size',
  removePart: 'Remove part',
  closeSpot: 'Done with this spot',
  outsideShot: 'Not in shot',
  notSameSceneAll: 'These photos do not look like the same scene. Choose shots taken from the same spot.',
  leftOut: (names: readonly string[]) => (
    names.length === 1
      ? `Left out ${names[0]} because it does not look like the same scene.`
      : `Left out ${names.join(', ')} because they do not look like the same scene.`
  ),
  subtitlePick: (count: number) => (count === 0 ? '2 to 5 shots' : countNoun(count, 'photo')),
  subtitleEdit: (shots: number, parts: number) => (
    parts === 0
      ? `${countNoun(shots, 'shot')} lined up`
      : `${countNoun(shots, 'shot')} lined up · ${countNoun(parts, 'part')} taken`
  ),
  documentTitle: (baseName: string) => `${baseName} Combined`,
  tooLargeForGpu: (max: number) => `This photo is larger than the ${max.toString()} px graphics limit.`,
  memoryRefused: 'This combined photo would pass the memory limit. Remove a part or close other photos and try again.',
  rendererUnavailable: 'The photo canvas is not ready yet. Try again in a moment.',
  installFailed: 'Could not prepare all layers for the combined photo.',
} as const;
