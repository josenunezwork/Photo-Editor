/** The words of the Copy the Command dialog. */
export const COMMAND_LINE_COPY = {
  title: 'Run a look from the command line',
  stepSave: 'Save the look to a file: Looks… → Saved Looks → More → Save Look to a File…',
  stepRun: 'In the GIMPshop Web folder, run:',
  placeholders: 'Put your own paths in place of the three names in capitals. The results folder must be new and outside the photos folder.',
  readsLabel: 'It reads',
  reads: 'the look file, and the photos in the folder you name.',
  writesLabel: 'It writes',
  writes: 'only into the results folder you name: the finished photos, a list of what it did, and the photos that need you.',
  sendsLabel: 'It sends',
  sends: 'nothing. No photo is uploaded and no service is called. The first run may download the on-device model; put GIMPSHOP_LOCAL_OBJECT_MODEL=off before the command to stop that.',
  nothingFromProject: 'Nothing from this project is in the command: no names, no paths, no photos.',
  copy: 'Copy the Command',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy. Select the command and copy it.',
  done: 'Done',
} as const;
