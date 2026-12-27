/** One sentence set for a sample that would not open, on the hub and in the editor alike. */
export const SAMPLE_OPEN_FAILED = 'The sample could not open. It needs a connection the first time. Your files are unchanged.';

export const EDITOR_ACTION_ERROR_COPY = {
  inspectPixel: 'The editor could not inspect this pixel. The photo is unchanged. Try another point or reopen the inspector.',
  newDocumentSetup: 'New Canvas could not open, and your current work is still open. Choose Try Again, or use File → New Canvas…',
  cut: 'The editor could not confirm the cut. Check the layer and History before trying again.',
  paste: 'The paste could not finish. Check Layers and your clipboard before trying again.',
  sample: 'The editor could not sample that color. Your photo is unchanged. Try another spot.',
  merge: 'The editor could not finish merging the layers. Check Layers and History before trying again.',
  importArchive: 'Import stopped. The archive is unchanged. Check Projects before retrying.',
  deleteImport: 'The editor could not confirm the empty project was deleted. Check Projects before trying again.',
  readBrushTip: 'The saved brush tip could not open. Your current brush is still selected. Choose another tip or import the image again.',
  importBrushTip: 'The brush tip could not be imported. Your current brush is still selected. Choose a valid PNG and try again.',
  downloadRecipes: 'The recipe download could not finish. Your saved recipes are unchanged. Check your downloads before trying again.',
  strokeCancelledByArrival: 'The stroke you were drawing was canceled because the photo changed while you drew. Draw it again.',
  openSample: SAMPLE_OPEN_FAILED,
} as const;
