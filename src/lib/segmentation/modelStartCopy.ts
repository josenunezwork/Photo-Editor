/**
 * What a person reads when an on-device model could not start: usually its files are not on this device yet and the
 * device is offline. Each caller shows `message` in its own place and lets the person try again without a reload.
 */
const needsConnection = 'This feature needs to load once while you’re online.';
const tryAgain = 'Try again when this device has a connection; after a successful first use, its local assets remain available offline.';

export const MODEL_START_COPY = {
  needsConnection,
  tryAgain,
  /** For a screen that has not read the photo yet. */
  nothingRead: 'No image pixels were read or changed.',
  message: `${needsConnection} ${tryAgain}`,
} as const;
