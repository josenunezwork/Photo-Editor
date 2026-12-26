/** Plain, calm screen words for File ▸ New Photo Mosaic. */

import { countNoun } from '@/lib/shell/copyFormat';
import { MIN_MOSAIC_PHOTOS } from '@/lib/image/photoMosaic/photoMosaicTypes';

export const PHOTO_MOSAIC_COPY = {
  title: 'Photo Mosaic',
  subtitleDefault: 'Build one picture out of many photos',
  mainPicture: 'Main picture',
  choosePicture: 'Choose…',
  changePicture: 'Change…',
  noPicture: 'No picture chosen',
  emptyStagePicture: 'Choose a main picture to start',
  openingPicture: 'Opening picture…',
  tilePhotos: 'Tile photos',
  clearPhotos: 'Clear',
  useProject: 'Use Project',
  noProjects: 'No projects with photos yet',
  needMorePhotos: (have: number) =>
    have === 0
      ? `Choose a project or a folder of at least ${countNoun(MIN_MOSAIC_PHOTOS, 'photo')}.`
      : `Add ${countNoun(MIN_MOSAIC_PHOTOS - have, 'more photo')} to build the mosaic.`,
  photosNeeded: (have: number) =>
    `${have.toString()} of ${countNoun(MIN_MOSAIC_PHOTOS, 'photo')} needed`,
  analyzingPhotos: (done: number, total: number) => `Reading photos… ${done.toString()} of ${total.toString()}`,
  matchingTiles: 'Matching tiles…',
  duplicatesSkipped: (count: number) => `Skipped ${countNoun(count, 'duplicate photo')}.`,
  unreadableSkipped: (count: number) => `Skipped ${countNoun(count, 'unreadable file')}.`,
  projectAccessWarning: (count: number) =>
    `${countNoun(count, 'project photo')} use small previews. Grant folder access for full print detail.`,
  projectMissingOriginals: (count: number) =>
    `${countNoun(count, 'project photo')} only have small previews on this device.`,
  grantPhotoAccess: 'Grant Access…',
  previewFallbackNote: (count: number) =>
    `${countNoun(count, 'tile photo')} used small project previews; grant folder access or choose the folder for full detail.`,
  tightSpacingNote: (dist: number) =>
    `Repeats are at least ${dist.toFixed(1)} tiles apart. Add more photos for wider spacing.`,
  swapsClearedForGrid: (count: number) =>
    `Reset ${countNoun(count, 'swapped tile')} for the new grid.`,
  tileShape: 'Tile shape',
  shapeSquare: 'Square',
  shape32: '3:2',
  shapeHex: 'Hexagon',
  tilesLabel: 'Tiles',
  gap: 'Gap',
  gapNone: 'None',
  gapDark: 'Dark',
  gapNeutral: 'Gray',
  gapLight: 'Light',
  tint: 'Blend',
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
  restoreMatch: 'Restore',
  alternativesHeading: 'Good fits for this spot',
  searchAllPhotos: 'Find a photo…',
  allPhotosHeading: 'Matching names',
  openInEditor: 'Open in Editor',
  opening: 'Opening…',
  saveForPrint: 'Save for print',
  savePngLabel: 'PNG',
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
