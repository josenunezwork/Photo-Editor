import { countNoun } from '@/lib/shell/copyFormat';

/** Plain, calm copy for File ▸ Join into a Panorama…. */
export const PANORAMA_COPY = {
  menuLabel: 'Join into a Panorama…',
  title: 'Join into a Panorama',
  pickIntro: 'Choose two to eight overlapping photos taken from the same spot. Order is found automatically.',
  dropPrompt: 'Drop two to eight photos here',
  choosePhotos: 'Choose Photos…',
  addMore: 'Add Photos…',
  openPhotos: 'Open photos',
  removePhoto: (name: string) => `Remove ${name}`,
  needMore: 'Add at least one more overlapping photo.',
  maxEight: 'Only the first eight photos were kept.',
  unreadablePhotos: (names: readonly string[]) => (
    names.length === 1
      ? `Could not read ${names[0]}. Check that the file is available on this device.`
      : `Could not read ${names.join(', ')}. Check that those files are available on this device.`
  ),
  joinAction: 'Join Photos',
  joining: 'Joining photos…',
  preparingPhoto: (index: number, total: number) => `Preparing photo ${index.toString()} of ${total.toString()}…`,
  changePhotos: 'Change Photos',
  createPanorama: 'Create Panorama',
  creatingPanorama: 'Creating full-size panorama…',
  cancel: 'Cancel',
  cutToRectangle: 'Cut to a Full Rectangle',
  horizonTilt: 'Tilt Horizon',
  horizonDragHint: 'Drag horizontally on the bar or photo to level the horizon.',
  resetHorizon: 'Reset tilt',
  sharpening: 'Sharpening preview…',
  leftOut: (names: readonly string[]) => (
    names.length === 1
      ? `Left out ${names[0]} because it does not match the others.`
      : `Left out ${names.join(', ')} because they do not match the others.`
  ),
  reducedSize: (nativeW: number, nativeH: number, finalW: number, finalH: number) => (
    `Reduced from ${nativeW.toLocaleString()} × ${nativeH.toLocaleString()} to ${finalW.toLocaleString()} × ${finalH.toLocaleString()} px to fit the app’s size limit.`
  ),
  fullSizeLine: (w: number, h: number) => `${w.toLocaleString()} × ${h.toLocaleString()} px`,
  subtitlePick: (count: number) => (count === 0 ? '2 to 8 photos' : countNoun(count, 'photo')),
  subtitlePreview: (matched: number) => `${countNoun(matched, 'photo')} joined`,
  documentTitle: (baseName: string) => `${baseName} Panorama`,
  rendererUnavailable: 'The photo canvas is not ready yet. Try again in a moment.',
  tooLargeForGpu: (maxTex: number) => `This panorama is larger than the ${maxTex.toLocaleString()} px graphics limit.`,
  memoryRefused: 'This panorama would pass the memory limit. Close other photos and try again.',
  installFailed: 'Could not open the finished panorama.',
  projectSelectionNeedRange: 'Choose two to eight photos.',
} as const;
