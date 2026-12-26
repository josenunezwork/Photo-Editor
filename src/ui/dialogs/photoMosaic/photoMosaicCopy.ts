/** Plain, calm screen words for File ▸ New Photo Mosaic. */

import { countNoun } from '@/lib/shell/copyFormat';
import { MIN_MOSAIC_PHOTOS } from '@/lib/image/photoMosaic/photoMosaicTypes';

export const PHOTO_MOSAIC_MENU_TITLE = 'New Photo Mosaic';

export const PHOTO_MOSAIC_COPY = {
  title: 'Photo Mosaic',
  subtitleDefault: 'Build one picture out of many photos',
  mainPicture: 'Main picture',
  choosePicture: 'Choose Picture…',
  changePicture: 'Change…',
  noPicture: 'Choose the large picture to build',
  openTabs: 'Open photos',
  tilePhotos: 'Tile photos',
  chooseFolder: 'Choose Folder…',
  chooseFiles: 'Add Photos…',
  clearPhotos: 'Clear',
  useProject: 'Use Project',
  noProjects: 'No projects with photos yet',
  needMorePhotos: (have: number) =>
    have === 0
      ? `Choose a project or a folder of at least ${countNoun(MIN_MOSAIC_PHOTOS, 'photo')}.`
      : `${countNoun(have, 'photo')} loaded. Add ${countNoun(MIN_MOSAIC_PHOTOS - have, 'more photo')} to build the mosaic.`,
  analyzingPhotos: (done: number, total: number) => `Reading photos… ${done.toString()} of ${total.toString()}`,
  matchingTiles: 'Matching tiles…',
  photosReady: (count: number) => `${countNoun(count, 'photo')} ready`,
  duplicatesSkipped: (count: number) => `${countNoun(count, 'duplicate photo')} already in pool.`,
  unreadableSkipped: (count: number) => `${countNoun(count, 'unreadable file')} skipped.`,
  projectAccessWarning: (count: number) =>
    `${countNoun(count, 'project photo')} currently use small previews. Grant folder access for full print detail.`,
  projectMissingOriginals: (count: number) =>
    `${countNoun(count, 'project photo')} only have small previews on this device.`,
  grantPhotoAccess: 'Grant Access…',
  previewFallbackNote: (count: number) =>
    `${countNoun(count, 'tile photo')} used small project previews; grant folder access or choose the folder for full detail.`,
  tightSpacingNote: (dist: number) =>
    `Tightest repeat spacing is ${dist.toFixed(1)} tiles; add more photos for 5+ spacing.`,
  swapsClearedForGrid: (count: number) =>
    `Cleared ${countNoun(count, 'manual tile swap')} for the new grid.`,
  tileShape: 'Tile shape',
  shapeSquare: 'Square',
  shape32: '3:2',
  shapeHex: 'Hexagon',
  tilesAcross: 'Tiles across',
  gap: 'Gap',
  gapNone: 'None',
  gapFine: 'Fine',
  gapDark: 'Dark',
  gapNeutral: 'Gray',
  gapLight: 'Light',
  tint: 'Photo blend',
  tintTruePhotos: 'True photos',
  tintTruePicture: 'True picture',
  compareOriginal: 'Original',
  fitView: 'Fit',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  clickTileHint: 'Click any tile to inspect or swap it',
  tileInspector: 'Selected tile',
  closeTile: 'Close tile details',
  swappedTag: 'Swapped',
  restoreMatch: 'Restore best match',
  alternativesHeading: 'Good fits for this spot',
  searchAllPhotos: 'Search all photos…',
  allPhotosHeading: 'Matching names',
  openInEditor: 'Open in Editor',
  opening: 'Opening…',
  savePrint: 'Save for Print',
  savePngLabel: 'Print PNG',
  saveA2Label: 'A2 PDF',
  saveA1Label: 'A1 PDF',
  printSizeLabel: 'Long side',
  cancel: 'Cancel',
  stop: 'Stop',
  statusSummary: (tiles: number, used: number, total: number) =>
    `${countNoun(tiles, 'tile')} · ${used.toLocaleString()} of ${countNoun(total, 'photo')} used`,
  savedNotice: (fileName: string) => `Saved ${fileName}`,
  rendererUnavailable: 'The canvas is not ready yet. Try again in a moment.',
  memoryRefused: 'Not enough memory is free for this mosaic size. Try saving for print instead.',
  installFailed: 'Could not open the mosaic in a new tab.',
} as const;
