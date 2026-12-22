export const COMMAND_LINE_RESULTS_COPY = {
  title: 'Open command-line results',
  intro: 'Results from the command line open as their own project. Nothing in this project changes, and none of them is kept here.',
  packLine: '1. Pack the run into one file:',
  copy: 'Copy the Command',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy. Select the command and copy it.',
  openLine: '2. Open that file.',
  openFile: 'Open File…',
  openFileNotReady: 'Open File is not ready yet.',
  why: 'Why they stay apart: the command line and this app read a photo’s file in different ways, and this app has not measured those results. So it cannot show them here as Ready, and Keep cannot take them.',
  close: 'Close',
} as const;
