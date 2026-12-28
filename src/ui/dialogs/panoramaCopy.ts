import { countNoun } from '@/lib/shell/copyFormat';

const list = (names: readonly string[]) => names.join(', ');

/** The words of File ▸ Join into a Panorama…. */
export const PANORAMA_COPY = {
  title: 'Panorama',
  pickIntro: 'Two to eight photos taken from one spot, each overlapping the next. Any order will do.',
  dropPrompt: 'Drop photos here',
  choosePhotos: 'Choose Photos…',
  addMore: 'Add Photos…',
  openPhotos: 'Open photos',
  removePhoto: (name: string) => `Remove ${name}`,
  needMore: 'Add one more photo.',
  maxEight: 'A panorama takes up to eight photos.',
  unreadable: (names: readonly string[]) => `Could not open ${list(names)}.`,
  leftOut: (names: readonly string[]) => (
    names.length === 1 ? `${list(names)} does not match the others and was left out.` : `${list(names)} do not match the others and were left out.`
  ),
  leftOutReason: (name: string, reason: 'low-detail' | 'too-little-overlap' | 'different-scene') => (
    reason === 'low-detail'
      ? `${name} was left out because it is too smooth to line up automatically.`
      : reason === 'too-little-overlap'
        ? `${name} was left out because it has too little overlap with the others.`
        : `${name} does not match the others and was left out.`
  ),
  placeBeside: (neighbor: string) => `Place beside ${neighbor}`,
  placeSideLeft: (neighbor: string) => `Left of ${neighbor}`,
  placeSideRight: (neighbor: string) => `Right of ${neighbor}`,
  placeSideAbove: (neighbor: string) => `Above ${neighbor}`,
  placeSideBelow: (neighbor: string) => `Below ${neighbor}`,
  overlap: 'Overlap',
  verticalShift: 'Height',
  horizontalShift: 'Sideways',
  keepPlacement: 'Place Photo',
  leaveOut: 'Leave Out',
  edges: 'Border',
  edgeCrop: 'Crop',
  edgeFill: 'Fill',
  edgeKeep: 'Keep ragged',
  fillingBorder: 'Filling the border…',
  fillFailed: 'Could not fill the border. Try Crop or Keep ragged instead.',
  join: 'Join Photos',
  reading: (index: number, total: number) => `Reading photo ${index.toString()} of ${total.toString()}…`,
  changePhotos: 'Change Photos',
  create: 'Create Panorama',
  creating: 'Creating the panorama…',
  cancel: 'Cancel',
  cutToRectangle: 'Cut to a Full Rectangle',
  straighten: 'Straighten',
  tilt: (degrees: number) => `${degrees > 0 ? '+' : ''}${degrees.toFixed(1)}°`,
  reducedSize: (fullW: number, fullH: number) => (
    `Made smaller so this computer can edit it. The full size would be ${fullW.toLocaleString()} × ${fullH.toLocaleString()} px.`
  ),
  subtitlePick: (count: number) => (count === 0 ? '2 to 8 photos' : countNoun(count, 'photo')),
  subtitlePreview: (matched: number, w: number, h: number) => (
    `${countNoun(matched, 'photo')} joined · ${w.toLocaleString()} × ${h.toLocaleString()} px`
  ),
  documentTitle: (firstPhoto: string) => `${firstPhoto} Panorama`,
  rendererUnavailable: 'The photo canvas is not ready yet. Try again in a moment.',
  tooLargeForGpu: (maxTex: number) => `This panorama is larger than the ${maxTex.toLocaleString()} px graphics limit.`,
  memoryRefused: 'There is not enough memory for this panorama. Close other photos and try again.',
  installFailed: 'Could not open the finished panorama.',
} as const;
