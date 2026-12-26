import type { MovingPictureFormat, MovingPictureSize } from '@/lib/movingPicture/movingPicturePlan';

export const MOVING_PICTURE_COPY = {
  menu: 'Export Moving Picture…',
  title: 'Export Moving Picture',
  movement: 'Movement',
  kinds: {
    'before-after': {
      label: 'Before and after',
      hint: 'A soft edge travels over the photo and back',
      disabledReason: 'Edit the photo first',
    },
    'slow-zoom': {
      label: 'Slow zoom',
      hint: 'Moves gently nearer to the main subject',
    },
    'built-up': {
      label: 'Built up',
      hint: 'Shows each layer from bottom to top',
      disabledReason: 'Needs at least two visible layers',
    },
  },
  length: 'Length',
  seconds: (value: number) => `${Number.isInteger(value) ? value.toString() : value.toFixed(1)} s`,
  size: 'Size',
  sizes: {
    photo: 'As photo',
    square: 'Square',
    upright: 'Upright',
  } as Readonly<Record<MovingPictureSize, string>>,
  format: 'Format',
  formats: {
    mp4: 'MP4',
    gif: 'GIF',
  } as Readonly<Record<MovingPictureFormat, string>>,
  mp4Unavailable: 'Only GIF is available in this browser.',
  largeGifNote: 'Large GIF file. MP4 is smaller and sharper.',
  gifNoAiNote: 'GIF has no place for the AI note.',
  preparing: 'Preparing preview…',
  previewLabel: 'Moving picture preview',
  play: 'Play preview',
  pause: 'Pause preview',
  scrubLabel: 'Preview position',
  focusHint: 'Click or drag to place the focus point',
  cropHint: 'Drag to adjust framing',
  resetFocus: 'Reset point',
  aboutSize: (size: string) => `About ${size}`,
  saveLabel: (format: MovingPictureFormat, sizeText: string) => `Save ${format.toUpperCase()} · ${sizeText}`,
  workingLabel: (format: MovingPictureFormat, percent: number | null) =>
    percent !== null && percent > 0 && percent < 100
      ? `Making ${format.toUpperCase()} · ${percent.toString()}%`
      : `Making ${format.toUpperCase()}…`,
  cancel: 'Cancel',
  loadFailed: 'Could not read the open photo for a moving picture.',
  encodeFailed: 'Could not create the moving picture. Try again.',
  savedNotice: (fileName: string) => `Saved ${fileName}`,
} as const;
