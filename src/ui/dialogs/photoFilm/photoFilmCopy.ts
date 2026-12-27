import type { MovingPictureFormat } from '@/lib/movingPicture/movingPicturePlan';
import type { FilmShape, FilmTempo, FilmTitleStyle } from '@/lib/movingPicture/photoFilmPlan';
import { countNoun } from '@/lib/shell/copyFormat';

export const PHOTO_FILM_COPY = {
  title: 'Make a Film',
  pickIntro: 'Choose 5 to 60 photos. Your film starts playing right away with calm movement toward what matters in each photo.',
  dropPrompt: 'Drop 5 to 60 photos here, or choose them from your computer',
  choosePhotos: 'Choose Photos…',
  addMore: 'Add Photos',
  openPhotos: 'Open photos',
  removePhoto: (name: string) => `Remove ${name}`,
  needMore: 'Choose at least 5 photos to make a film.',
  tooManyNotice: 'Only the first 60 photos were added.',
  unreadableNotice: (count: number) => `${countNoun(count, 'file')} could not be read as a photo.`,
  startFilm: 'Make Film',

  previewLabel: 'Film preview',
  play: 'Play preview',
  pause: 'Pause preview',
  scrubLabel: 'Film position',
  different: 'Different',
  differentHint: 'Try another set of calm movements',

  timelineLabel: 'Film order and timing',
  titleChip: 'Title',
  closingChip: 'End',
  dragHandleHint: (name: string) => `Drag to change how long ${name} stays on screen`,
  secondsShort: (sec: number) => `${sec.toFixed(1)} s`,
  addPhotosShort: 'Add',

  titleSection: 'Title',
  titlePlaceholder: 'Film title',
  titleStyleSection: 'Title style',
  titleStyles: {
    card: 'Card',
    overlay: 'Over photo',
    editorial: 'Framed',
  } as Readonly<Record<FilmTitleStyle, string>>,

  tempoSection: 'Tempo',
  tempos: {
    slow: 'Unhurried',
    medium: 'Measured',
    brisk: 'Brisk',
  } as Readonly<Record<FilmTempo, string>>,

  shapeSection: 'Shape',
  shapes: {
    wide: 'Wide',
    square: 'Square',
    tall: 'Tall',
  } as Readonly<Record<FilmShape, string>>,

  soundSection: 'Sound',
  addSound: 'Add sound…',
  removeSound: 'Remove sound',
  soundNote: 'Use your own audio file. It fades out softly at the end.',
  soundFadesNote: 'Fades out softly at the end.',
  soundGifNote: 'Sound is kept in MP4. GIF has no sound.',
  soundMp4Unsupported: 'This browser cannot keep sound in MP4 files. The saved file will be silent.',
  soundReadFailed: 'Could not read that audio file. Try MP3, M4A, or WAV.',

  formatSection: 'Format',
  formats: {
    mp4: 'MP4',
    gif: 'GIF',
  } as Readonly<Record<MovingPictureFormat, string>>,
  mp4Unavailable: 'This browser cannot make MP4 files. Saving as GIF instead.',
  gifTooLong: 'GIF is for short films up to 25 seconds. Use MP4 for longer films.',

  savedWithProject: 'Saved with this project.',
  existingProjectFilmNote: 'This project already has a saved film.',
  replaceSavedFilm: 'Replace saved film',
  aboutSize: (size: string) => `About ${size}`,
  saveLabel: (format: MovingPictureFormat, sizeText: string) => `Save ${format === 'mp4' ? 'MP4' : 'GIF'} (${sizeText})`,
  workingLabel: (format: MovingPictureFormat, percent: number | null) => {
    const base = format === 'mp4' ? 'Making MP4' : 'Making GIF';
    return percent === null ? `${base}…` : `${base} · ${percent.toString()}%`;
  },
  cancel: 'Cancel',
  close: 'Close',
  savedNotice: (name: string) => `Saved ${name}`,
  savedWithoutSoundNotice: (name: string) => `Saved ${name} without sound.`,
  encodeFailed: 'Could not make the film file. Try again or pick another format.',
  photoCountLabel: (count: number) => countNoun(count, 'photo'),
} as const;
