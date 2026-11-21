export const EDITOR_ACTION_ERROR_COPY = {
  inspectPixel: 'The editor could not inspect this pixel. The photo is unchanged. Try another point or reopen the inspector.',
  newDocumentSetup: 'New Document could not open. Your current work is still open.',
  cut: 'The editor could not confirm the cut. Check the layer and History before trying again.',
  paste: 'The paste could not finish. Check Layers and your clipboard before trying again.',
  sample: 'The editor could not sample that color. Your photo is unchanged. Try another spot.',
  merge: 'The editor could not finish merging the layers. Check Layers and History before trying again.',
  importArchive: (name: string) => `The editor could not finish importing “${name}”. The archive is unchanged. Check Projects for any photos already added before trying again.`,
  deleteImport: 'The editor could not confirm the empty project was deleted. Check Projects before trying again.',
  readBrushTip: 'The saved brush tip could not open. Your current brush is still selected. Choose another tip or import the image again.',
  importBrushTip: 'The brush tip could not be imported. Your current brush is still selected. Choose a valid PNG and try again.',
  downloadRecipes: 'The recipe download could not finish. Your saved recipes are unchanged. Check your downloads before trying again.',
  openSample: 'The sample could not open. Your files are unchanged. Try opening the sample again.',
} as const;
