export const PROJECT_SOURCE_RECOVERY_COPY = {
  title: 'Recover Sources',
  launch: 'Recover Sources…',
  loading: 'Loading source recovery…',
  loadFailed: 'Source recovery could not load. Connect to the network and try again.',
  retryLoad: 'Retry Loading',
  close: 'Return to Project',
  remoteHandle: 'The original file remains on another device. No Cloud archive is available.',
  cloudBadge: 'Cloud copy',
  cloudCopy: 'A Cloud copy can be reviewed for recovery.',
  launchOne: (name: string) => `Review Cloud recovery for “${name.slice(0, 240)}”`,
};
