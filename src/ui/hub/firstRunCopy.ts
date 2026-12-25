import { countNoun } from '@/lib/shell/copyFormat';

/** Copy for a first visit: the one door on Start, its sample row, the sample project and the window drop overlay. */
export const FIRST_RUN_COPY = Object.freeze({
  /** Above the door until this device has a project or a recent file: what the app is for, in one line. */
  promise: 'Edit one photo, or give a whole set the same look.',
  dropHere: 'Drop photos anywhere',
  choose: 'Choose Photos…',
  sampleRow: 'Try a sample',
  samplePhoto: 'Sample photo',
  samplePhotoHint: 'Opens a still life in the editor',
  samplePhotoOpening: 'Opening…',
  sampleProject: 'Sample project · 6 photos',
  more: 'More ways to start',
  groupSamples: 'Samples',
  openSamplePhoto: 'Open Sample Photo',
  openSampleProject: 'Open Sample Project',
  trySamples: 'Try a Sample Project',
  trySamplesHint: 'Makes a project from six product photos drawn on this device',
  /** The hint once this device has the sample project: the same button opens it instead of making a second one. */
  trySamplesOpenHint: 'Opens your sample project of six product photos drawn on this device',
  trySamplesBusy: 'Making the sample project…',
  trySamplesFailed: 'Could not make the sample project because this browser could not draw the photos. Try a folder of your own instead.',
  /** The held files are known photos, so the drag says its one outcome instead of `dropHere` and `dropDetail`. */
  dropCounted: (count: number) => count === 1 ? 'Drop to open this photo' : `Drop to make a project of ${countNoun(count, 'photo')}`,
  /** What a drop does. Only a drop: `chooseDetail` stands under it on the door, for the button beside it does otherwise. */
  dropDetail: 'One photo opens in the editor. Several, or a folder, become a project.',
  chooseDetail: 'Choose Photos opens each in its own tab.',
  chooseHint: 'Choose photos or a .gimpshop project. Each opens in its own tab.',
});
